# -*- coding: utf-8 -*-
"""Backfill missing test health observations at the local main commit."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile

from . import core as C, health as H, health_calibration as Q, health_runner as R, health_standard as S, health_times as T
from . import gitrefs as GR
from .githistory import temporary_checkout
from .health_command import ratio_one
from .health_config import Usage
from .health_count import tracked
from .i18n import translator


t = translator(__name__)


def targets(checkout, source, group, setting, names):
    """Discover suites that need observations, local ratios, or both."""
    levels = {mid: level for mid, level in H.active_levels(setting).items() if mid in S.RUNTIME}
    if not levels:
        return set(), set()
    with tempfile.TemporaryDirectory(prefix='pg-health-targets-') as temp:
        report, runs = (Path(temp, name) for name in ('result.json', 'missing-runs.json'))
        opts = H.parse_args(['--base', 'HEAD', '--json', str(report), '--missing-suites', str(runs)])
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            branch = GR.gated_branches(C.CFG)[0]
            code = H.evaluate(checkout, opts, branch, {group['name']: dict(setting, levels=levels)}, strict=True,
                              fingerprint_root=source.shared, confirm_timing=False)
        result = json.loads(report.read_text(encoding='utf-8'))['groups'][0]
        if code == 2:
            raise Usage('\n'.join(result['unmeasured']))
        missing_runs = set(json.loads(runs.read_text(encoding='utf-8'))) & names if runs.exists() else set()
    unmet = set(result['missing']) & names
    timed = {row['suite'] for metric in result['metrics'] if metric['id'] in S.TIMING_MARGIN
             for row in metric.get('details', []) if row['status'] == 'unmeasured'}
    machine = S.Machine(source.shared, setting.get('budget', {}))
    missing_ratios = {suite['name'] for suite in group['suites'] if suite['name'] in (unmet & timed)
                      and machine.rating(suite)['status'] in S.MISSING_RATIOS}
    return missing_runs, missing_ratios


def calibrate(local, repo, source, names):
    if not names:
        return {}
    failures = {}
    with Q.lock() as fd:
        if fd is None:
            return dict.fromkeys(names, t('This project is already calibrating test ratios'))
        for name in names:
            errors = io.StringIO()
            try:
                with redirect_stdout(io.StringIO()), redirect_stderr(errors):
                    if ratio_one(local, repo, [name], source=source):
                        failures[name] = errors.getvalue().strip() or t('Could not calibrate the local ratio')
            except Q.Refuse as error:
                failures[name] = str(error)
    return failures


def run_missing(checkout, source, suites, levels, env, names, failures):
    if not names:
        return
    history = T.History(checkout, source.main)
    trees = R.trees_at(checkout, source.main, [suites[name] for name in names])
    files = tracked(checkout)
    seed = R.choose_seed(None) if levels.get('flaky', 'off') != 'off' else None
    for name in names:
        with tempfile.TemporaryFile() as output:
            got, stored, discard = R.observe_suite(history, suites[name], trees[name], levels, files, seed,
                                                  definition_path=H.CONFIG, variables=env, output=output,
                                                  timeout=R.CALIBRATION_TIMEOUT)
            if got.interrupted:
                raise KeyboardInterrupt
            if got.code or got.error:
                detail = '\n'.join(part for part in (got.error, Q.failure_tail(output)) if part)
                failures[name] = t(
                    'tests failed on main {commit} (exit {code:d}). Add required files to .worktreeinclude{detail}',
                    commit=source.main[:10], code=got.code, detail='\n' + detail if detail else '',
                )
            elif not stored or stored['dirty']:
                failures[name] = discard or t('The test run did not leave a clean measurement')


def measure(local, repo, selected):
    with Q.cancel_on_signal(), Q.lock(path=C.MANAGED.state / 'health-measure.lock') as fd:
        if fd is None:
            raise Q.Refuse(t('This project is already measuring missing test results'))
        source = Q.repository(repo)
        if not source.main:
            raise Usage(t('Cannot read local main for {repo}', repo=repo))
        group, setting = Q.ratio_group(repo, source)
        if not group:
            raise Usage(t('Main has no built-in test health definition. Run pg health init first'))
        suites = {suite['name']: suite for suite in group['suites']}
        names = list(dict.fromkeys(selected or suites))
        unknown = set(names) - suites.keys()
        if unknown:
            raise Usage(t('Test suites not found: {items}', items=t(', ').join(sorted(unknown))))
        with ExitStack() as stack:
            checkout = stack.enter_context(temporary_checkout(source.directory, source.main))
            Q.copy_includes(local, checkout)
            if local != source.shared:
                Q.copy_includes(source.shared, checkout)
            runs, ratios = targets(checkout, source, group, setting, set(names))
            if not runs and not ratios:
                print(t('Main has no missing test measurements'))
                return 0
            failures = calibrate(local, repo, source, [name for name in names if name in ratios])
            runnable = [name for name in names if name in runs and name not in failures]
            if runnable:
                env = stack.enter_context(Q.dependency_checkout(C.dependency_of(repo)))
                run_missing(checkout, source, suites, H.active_levels(setting), env, runnable, failures)
        for name in names:
            if name in failures:
                print(t('{name}: {reason}', name=name, reason=failures[name]), file=sys.stderr, flush=True)
            elif name in runs and name in ratios:
                print(t('{name}: calibrated local ratio and measured missing results', name=name), flush=True)
            elif name in runs:
                print(t('{name}: measured missing results', name=name), flush=True)
            elif name in ratios:
                print(t('{name}: calibrated local ratio', name=name), flush=True)
        return int(bool(failures))
