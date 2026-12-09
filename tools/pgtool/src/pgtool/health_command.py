# -*- coding: utf-8 -*-
"""pg health 的设置、接入、取结果和测试运行命令。"""
import argparse
from contextlib import contextmanager, ExitStack
import difflib
import json
import math
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile

from . import clock
from . import core as C
from . import gitrefs as GR
from . import health as H, health_runner as R, health_standard as S, health_times as T
from . import health_calibration as Q
from . import layout as L
from . import oscompat as OS
from . import managedplan as MP, planfiles as PF, planstore as PS, planwrite as W
from .health_config import LEVELS, NAME, Usage, check_baseline_metric, check_config, check_policy, load_baseline, load_json, positive
from .health_count import any_match, tracked
from .health_fork import changed_files, fork_point
from .githistory import temporary_checkout
from .health_reporting import budget_lines, show
from .i18n import translator


t = translator(__name__)

USAGES = {
    'init': 'pg health init [--repo <repository>] [--finish [--levels warn|default]]',
    'run': 'pg health run [<suite>…] [--only <item>] [--seed <number>] [--sample]',
    'ratio': 'pg health ratio [<suite>…] [--repo <repository>]',
    'measure': 'pg health measure [<suite>…] [--repo <repository>] [--project <project-key>]',
    'base': 'pg health base [--repo <repository>]',
    'set': (
        'pg health set <group>[/<metric>] (--enabled true|false | --level off|warn|block | --budget <key>=<seconds>) '
        '[--why <reason>] [--repo <repository>] [--project <project-key>]'
    ),
    'show': 'pg health show [--json] [--project <project-key>]',
}


def usage(command):
    return t(USAGES[command])


Refuse = Q.Refuse


def parser(command):
    p = argparse.ArgumentParser(prog='pg health ' + command, usage=usage(command))
    if command in {'init', 'set', 'ratio', 'base', 'measure'}:
        p.add_argument('--repo')
    if command == 'init':
        p.add_argument('--finish', action='store_true')
        p.add_argument('--levels', choices=('warn', 'default'))
    elif command == 'run':
        p.add_argument('suites', nargs='*')
        p.add_argument('--only')
        p.add_argument('--sample', action='store_true')
        p.add_argument('--seed', type=int)
    elif command in {'ratio', 'measure'}:
        p.add_argument('suites', nargs='*')
        if command == 'ratio':
            p.add_argument('--automatic', type=int, help=argparse.SUPPRESS)
            p.add_argument('--refresh-repo', action='append', default=[], help=argparse.SUPPRESS)
    elif command == 'set':
        p.add_argument('target')
        action = p.add_mutually_exclusive_group(required=True)
        action.add_argument('--enabled', choices=('true', 'false'))
        action.add_argument('--level', choices=LEVELS)
        action.add_argument('--budget', action='append')
        p.add_argument('--why', default='')
    elif command == 'show':
        p.add_argument('--json', action='store_true')
    return p


def git_root():
    identity = PS.git_identity(os.getcwd())
    return os.path.realpath(identity.top) if identity else None


def repo_at(root, selected=None):
    local, shared = C.repo_of(root) if root else (None, None)
    if selected:
        match = next(((name, path) for name, path in C.REPOS if selected in (name, C.LABELS[name])), None)
        if not match:
            raise Usage(t('Repository {selected} not found', selected=selected))
        repo, shared = match
        return repo, root if repo == local else os.path.realpath(shared)
    if local:
        return local, root
    if not C.REPOS:
        raise Usage(t('Current Git repository not found'))
    repo, shared = C.REPOS[0]
    return repo, os.path.realpath(shared)


def policy_at(repo, cfg=None):
    configs = C.CFG if cfg is None else cfg
    repository = next(r for r in configs['repos'] if r['name'] == repo)
    return repository.setdefault('health', {}) if cfg is not None else repository.get('health', {})


def direct_run(root, repo, args):
    definition = load_json(Path(root, H.CONFIG), t('Code health configuration'))
    check_config(definition)
    group = S.standard_group(definition['groups'])
    if not group:
        raise Usage(t('No built-in test health definition. Run pg health init'))
    branch = GR.gated_branches(C.CFG)[0] if repo else GR.default_branch(root, keep_main=True)
    setting = check_policy(policy_at(repo)).get(group['name'], {}) if repo else {}
    use_quota = setting.get('enabled') is True or args.sample
    levels = H.active_levels(setting)
    all_suites = {suite['name']: suite for suite in group['suites']}
    names = list(dict.fromkeys(args.suites or all_suites))
    missing = set(names) - all_suites.keys()
    if missing:
        raise Usage(t(
            'Test suites not found: {items}. Available: {value2}',
            items=t(', ').join(sorted(missing)), value2=t(', ').join(all_suites),
        ))
    if args.only and (len(names) != 1 or args.sample or args.seed is not None):
        raise Usage(t('--only requires exactly one suite and cannot be combined with --sample or --seed'))
    if args.seed is not None and not 1 <= args.seed <= T.MAX_SEED:
        raise Usage(t('--seed must be an integer from 1 to {T:d}', T=T.MAX_SEED))
    history, changed, files, trees = None, [], [], {}
    if use_quota and not args.only:
        head = T.git(root, 'rev-parse', '--verify', 'HEAD').strip()
        history = T.History(root, head)
        fork, _, _ = fork_point(root, None, branch)
        changed = changed_files(root, fork) if fork else tracked(root)
        files = tracked(root) if args.sample else []
        try:
            committed = H.standard_at(root, head)
        except (Usage, ValueError):
            committed = None
        trees = R.trees_at(root, head, committed['suites'] if committed else [])
    seed = R.choose_seed(args.seed) if levels.get('flaky', 'off') != 'off' else None
    exit_code = 0
    for name in names:
        suite = all_suites[name]
        fingerprint = R.snapshot(root, suite, files) if args.sample else None
        stored, discard = None, None
        if history:
            result, stored, discard = R.observe_suite(history, suite, trees.get(name), levels, changed, seed,
                                                      definition_path=H.CONFIG, sample=fingerprint)
        else:
            result = R.run_suite(root, suite, levels, changed, seed, use_quota=use_quota, only=args.only)
        if result.error and not result.interrupted:
            print(t('pg health run %s: %s') % (name, result.error), file=sys.stderr)
        if discard:
            print(t('pg health run {name}: HEAD changed during the check. Run discarded', name=name), file=sys.stderr)
        if args.sample:
            reason = discard or (t('Tests interrupted') if result.interrupted else t('No usable measurements'))
            standard = S.Standard(root, group, {}, {}, {'files': files, 'timing': history, 'dirty': changed_files(root, history.head)})
            print_sample(standard, suite, stored, reason)
        if result.interrupted:
            return result.code
        if result.code and not exit_code:
            exit_code = result.code if result.code > 0 else 128 - result.code
    return exit_code


def print_sample(standard, suite, stored, reason):
    samples = standard.samples(suite)
    if stored:
        reason = ''
        if not any(run.get('id') == stored['id'] for run in samples):
            current = next((run for run in standard.history_rows if run.get('id') == stored['id']), stored)
            reason = standard.sample_rejection(suite, current) or t('No measurement for this version')
    count = len(samples)
    status = t('excluded ({reason})', reason=reason) if reason else t('accepted')
    print(t(
        '{name} sampling: {status}, {count:d} runs recorded, {max:d} more needed',
        name=suite['name'], status=status, count=count, max=max(0, T.TAKEN - count),
    ), flush=True)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def write_text(path, contents):
    """原子替换，文件与目标在同一目录。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.pg-health-', dir=path.parent) as directory:
        candidate = Path(directory, path.name)
        candidate.write_text(contents, encoding='utf-8')
        OS.replace(candidate, path)


def new_suite(name, runner, command, directory, test_files, code_files, **kw):
    base = '' if directory == '.' else directory.rstrip('/') + '/'
    suite = {'name': name, 'runner': runner, 'run': command, 'tests': [base + pattern for pattern in test_files],
             'code': [base + pattern for pattern in code_files]}
    if directory != '.':
        suite['dir'] = directory
    return dict(suite, **kw)


def pytest_configs(root, files):
    choices = ('pyproject.toml', 'setup.cfg', 'tox.ini', 'pytest.ini', '.pytest.ini')
    sections = ('[tool.pytest.ini_options]', '[tool.pytest]', '[tool.pytest.ini]', '[pytest]', '[tool:pytest]')
    for rel in files:
        path = Path(rel)
        if path.name in choices and (path.name.endswith('pytest.ini') or
                                     any(section in Path(root, rel).read_text(encoding='utf-8', errors='replace')
                                         for section in sections)):
            yield path.parent.as_posix()


def detect_suites(root):
    files = tracked(root)
    tests = [f for f in files if any_match(['**/test_*.py', '**/*_test.py'], f)]
    suites = []
    if tests:
        configs = sorted(set(pytest_configs(root, files)))
        for i, directory in enumerate(configs, 1):
            name = 'unit' if i == 1 else 'unit-%d' % i
            suites.append(new_suite(name, 'pytest', 'python3 -m pytest', directory,
                                    ['**/test_*.py', '**/*_test.py'], ['**/*.py']))
        if not suites:
            test_dir = 'tests' if any(f.startswith('tests/') for f in tests) else '.'
            suites.append(new_suite('unit', 'unittest', 'python3 -m unittest discover -s ' + test_dir, '.',
                                    ['**/test_*.py', '**/*_test.py', 'tests/**/*.py'], ['**/*.py']))
    for i, path in enumerate((f for f in files if Path(f).name == 'go.mod'), 1):
        name = 'go' if i == 1 else 'go-%d' % i
        suites.append(new_suite(name, 'go', 'go test ./...', Path(path).parent.as_posix(), ['**/*_test.go'], ['**/*.go']))
    for i, (directory, run, lifecycle) in enumerate(node_scripts(root, files), 1):
        runner = 'node' if re.search(r'\b(?:node|tsx)\b.*\s--test(?:\s|$)', run) else 'plain'
        name = 'web' if i == 1 else 'web-%d' % i
        one = node_one(run) if runner == 'node' else {}
        suites.append(new_suite(name, runner, node_run(run) if one and not lifecycle else 'npm test', directory,
                                ['**/*.test.*', '**/*.spec.*', 'test/**', 'tests/**'], ['**/*.js', '**/*.ts', '**/*.mjs', '**/*.mts',
                                                                                      '**/*.tsx', '**/*.jsx', '**/*.cjs', '**/*.cts'],
                                **one))
    return suites


def node_scripts(root, files):
    for rel in files:
        if Path(rel).name != 'package.json':
            continue
        try:
            data = load_json(Path(root, rel), 'package.json')
            scripts = data.get('scripts') if isinstance(data, dict) else None
        except Usage:
            continue
        if not isinstance(scripts, dict):
            continue
        command = scripts.get('test')
        if isinstance(command, str) and command.strip():
            # pretest 和 posttest 是 npm 运行的一部分，直接执行 node 会漏掉。
            lifecycle = any(isinstance(scripts.get(key), str) and scripts[key].strip() for key in ('pretest', 'posttest'))
            yield Path(rel).parent.as_posix(), command, lifecycle


def node_one(command):
    if R.simple_node(command):
        return {'one': 'node --test {file}'}
    if re.search(r'[;&|<>\x60\n]', command):
        return {}
    try:
        args = shlex.split(command)
    except ValueError:
        return {}
    if not args or args[0] not in {'node', 'tsx'} or '--test' not in args:
        return {}
    before, tail = args[:args.index('--test') + 1], args[args.index('--test') + 1:]
    # 保留有值的预加载与测试选项。第一个非选项起是原来的测试路径。
    while tail and tail[0].startswith('--'):
        option = tail.pop(0)
        before.append(option)
        if option in {'--import', '--require', '--test-name-pattern', '--test-skip-pattern', '--test-concurrency',
                      '--test-isolation', '--test-reporter', '--test-reporter-destination'}:
            if not tail:
                return {}
            before.append(tail.pop(0))
    if any(arg.startswith('-') for arg in tail):
        return {}
    return {'one': ' '.join(shlex.quote(arg) for arg in before) + ' {file}'}


def node_run(command):
    """在文件路径前给直接运行的 Node 测试传份数，保留脚本的预加载参数和路径展开。"""
    if not re.match(r'^\s*node[ \t]+', command):
        return 'npm test'
    flag = '--test-concurrency={jobs}'
    existing = r'(?<!\S)--test-concurrency(?:=|[ \t]+)\S+'
    if re.search(existing, command):
        return re.sub(existing, flag, command, count=1)
    return re.sub(r'(?<!\S)--test(?=\s|$)', '--test ' + flag, command, count=1)


def init_definition(root):
    path = Path(root, H.CONFIG)
    top = load_json(path, t('Code health configuration')) if path.exists() else {'groups': []}
    check_config(top)
    current = S.standard_group(top['groups']) or next((g for g in top['groups'] if g['name'] == 'test'), None)
    suites = detect_suites(root)
    if not suites:
        if current:
            print(t('{H} already defines test health', H=H.CONFIG))
            return 0
        raise Refuse(t('No test suites discovered. Register suites in {H}', H=H.CONFIG))
    proposed = {'name': 'test', 'title': t('Test health'), 'standard': 'test', 'baseline': 'scripts/test-baseline.json',
                'suites': suites, 'metrics': []}
    if current:
        print(t('{H} already defines test health. Keeping the existing configuration. Detected differences:', H=H.CONFIG))
        diff = difflib.unified_diff(
            json_text(current).splitlines(), json_text(proposed).splitlines(),
            fromfile=t('Current configuration'), tofile=t('Detected configuration'),
        )
        print('\n'.join(diff))
    else:
        top['groups'].append(proposed)
        write_text(path, json_text(top))
        print(t(
            'Test health added to {H}. Verify the suite commands, then collect three runs per suite with pg health run --sample',
            H=H.CONFIG,
        ))
    return 0


@contextmanager
def plan_config():
    project = C.MANAGED
    with W.Lock(W.Repo()):
        PF.recover(project)
        PF.require_idle(project)
        base = PF.verify_head(project)
        files = PF.tree(project, base)
        yield project, base, files, json.loads(files['config.json'])


def save_config(project, base, files, cfg, subject, why=''):
    new_text = json_text(cfg)
    if json.loads(files['config.json']) == cfg:
        return 0
    message = 'docs(plan): ' + subject + '\n' + ('\n' + why.strip() + '\n' if why.strip() else '')
    return MP.outcome(MP.commit(project, base, files, {'config.json': new_text}, message, why=why))


@contextmanager
def main_checkout(repo):
    shared = dict(C.REPOS)[repo]
    branch = GR.gated_branches(C.CFG)[0]
    if GR.has_origin(shared):
        fetch = subprocess.run(['git', '-C', shared, 'fetch', '-q', '--no-tags', 'origin'],
                               env=dict(os.environ, GIT_TERMINAL_PROMPT='0'), capture_output=True, text=True, timeout=60)
        if fetch.returncode:
            raise Refuse(t('Could not fetch main: {error}', error=fetch.stderr.strip()[-300:]))
    ref = GR.main_ref(shared, branch)
    if not H.fork_point(shared, ref, branch)[0]:
        raise Refuse(t('Main branch {branch} not found', branch=branch))
    with temporary_checkout(shared, ref) as root:
        Q.copy_includes(shared, root)
        yield root, branch


def validate_main(repo, name, setting, mids, *, draft=None, reject_unsupported=True):
    if not mids:
        return
    narrowed = dict(setting, enabled=True, levels=dict.fromkeys(mids, 'block'))
    with ExitStack() as stack:
        root, branch = stack.enter_context(main_checkout(repo))
        dependency = C.dependency_of(repo)
        env = None
        if dependency:
            checkout, _ = stack.enter_context(main_checkout(dependency[0]))
            env = {C.dependency_env(dependency[0]): checkout}
        if draft is not None:
            original, baseline = draft
            path = Path(root, H.CONFIG)
            if path.exists():
                _, groups, _ = H.config_groups(root, path)
                target = Path(root, original['baseline'])
                if groups.get(name) == original and os.path.commonpath([root, str(target.resolve())]) == root:
                    write_text(target, json_text(baseline))
        report = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='pg-health-levels-')), 'result.json')
        opts = H.parse_args(['--base', 'HEAD', '--json', str(report)])
        code = H.evaluate(root, opts, branch, {name: narrowed}, strict=True, test_env=env)
        metrics = json.loads(report.read_text(encoding='utf-8'))['groups'][0]['metrics']
        for metric in metrics:
            if metric.get('status') == 'unsupported':
                mid = metric['id']
                if draft is not None:
                    setting['levels'][mid] = 'warn'
                elif reject_unsupported:
                    reason = S.say(next(row['reason'] for row in metric['details'] if row['reason']))
                    raise Refuse(t('{name}/{mid} is unsupported: {reason}', name=name, mid=mid, reason=reason))
        needed = {row['suite'] for metric in metrics if metric['id'] in S.TIMING_MARGIN
                  for row in metric.get('details', []) if row['suite'] and row['status'] != 'unsupported'}
        if needed:
            _, groups, _ = H.config_groups(root, Path(root, H.CONFIG))
            machine = S.Machine(root, setting.get('budget', {}))
            short = [s['name'] for s in groups[name]['suites'] if s['name'] in needed and machine.rating(s)['ratio'] is None]
            if short:
                raise Refuse(t('No calibrated speed ratio for {items} on this machine. Run pg health ratio', items=t(', ').join(short)))
        if code:
            raise Refuse(t('Main failed code health checks. Settings were not saved'))
    current = C.repo_cfg(repo)
    if current.get('merge_runs_check') or current.get('check_stamps'):
        print(t('The merge script runs its own checks and records them. Have it run pg health and stop on blocking issues'))


def early_budget_changes(setting, args):
    budget = setting.setdefault('budget', {})
    stricter, reason = set(), False
    for entry in args.budget:
        key, _, text = entry.partition('=')
        usage = t('Use --budget class=<seconds>, class.<suite>=<seconds>, or total.<suite>=<seconds>')
        try:
            value = float(text)
        except ValueError:
            raise Usage(usage) from None
        if not positive(value):
            raise Usage(t('A time limit must be greater than zero CPU seconds'))
        if key == 'class':
            old = [budget.get(key, S.CLASS_SECONDS), *budget.pop('class_suites', {}).values()]
            mid = 'class-time'
            budget[key] = value
        elif key.startswith('class.') and NAME.fullmatch(key[6:]):
            name = key[6:]
            old, mid = [S.class_limit(budget, name)], 'class-time'
            budget.setdefault('class_suites', {})[name] = value
        elif key.startswith('total.') and NAME.fullmatch(key[6:]):
            name = key[6:]
            totals = budget.setdefault('total', {})
            old, mid = [totals.get(name, value)], 'total-time'
            totals[name] = value
        else:
            raise Usage(usage)
        if value < max(old):
            stricter.add(mid)
        reason |= value > min(old)
    budget.setdefault('machine', S.local_machine())
    return stricter, reason


def configured_setting(policy, args):
    name, sep, mid = args.target.partition('/')
    if not NAME.fullmatch(name) or (sep and not NAME.fullmatch(mid)) or bool(sep) != bool(args.level):
        raise Usage(t('Use <group>/<metric> for --level and <group> for other options'))
    setting = policy.setdefault(name, {})
    levels = setting.setdefault('levels', {})
    if args.level is not None:
        old = levels.get(mid, 'off')
        levels[mid] = args.level
        strict = {mid} if args.level == 'block' and old != 'block' else set()
        return name, setting, strict, LEVELS.index(args.level) < LEVELS.index(old)
    if args.enabled is not None:
        old, enabled = setting.get('enabled') is True, args.enabled == 'true'
        setting['enabled'] = enabled
        strict = {key for key, level in levels.items() if level == 'block'} if enabled and not old else set()
        return name, setting, strict, old and not enabled
    strict, reason = early_budget_changes(setting, args)
    return name, setting, strict, reason


def set_command(root, repo, args):
    with plan_config() as (project, base, files, cfg):
        policy = policy_at(repo, cfg)
        name, setting, strict, reason = configured_setting(policy, args)
        check_policy(policy)
        if reason and not args.why.strip():
            raise Refuse(t('Provide --why <reason> to lower a level or raise a time limit'))
        validate_main(repo, name, setting, strict, reject_unsupported=args.budget is None)
        rc = save_config(project, base, files, cfg, t('Set code health level or time limit for {args}', args=args.target), args.why)
    print(t('Saved code health settings for {args}', args=args.target))
    if args.budget and Path(root, H.CONFIG).exists():
        _, groups, _ = H.config_groups(root, Path(root, H.CONFIG))
        group = groups.get(name, {})
        if group.get('standard') == 'test':
            budget = setting['budget']
            for line in budget_lines(budget, S.Machine(root, budget).status(group['suites'])):
                print(line)
    return rc


def save_reference(repo, name, previous, commit, measurements):
    existing = previous.get('base', {})
    totals = dict(existing['total']) if existing.get('commit') == commit else {}
    totals.update({suite: cpu for suite, (cpu, _) in measurements.items()})
    with plan_config() as (project, parent, files, cfg):
        budget = policy_at(repo, cfg).get(name, {}).get('budget', {})
        if (budget.get('machine'), budget.get('base')) != (previous.get('machine'), previous.get('base')):
            raise Refuse(t('Reference measurement changed during calibration. Rerun pg health ratio'))
        budget['base'] = {'commit': commit, 'total': totals, 'at': clock.local_date().isoformat()}
        return save_config(project, parent, files, cfg, t('Record test timing reference for {repo}', repo=repo))


def save_ratios(machine, commit, measurements, failures):
    saved = machine.saved
    suites, errors = saved.setdefault('suites', {}), saved.setdefault('failures', {})
    common = {'machine': machine.budget['machine'], 'commit': commit}
    for name, (cpu, fingerprint) in measurements.items():
        ratio = cpu / machine.base['total'][name]
        suites[name] = dict(common, ratio=ratio, cpu=cpu, fingerprint=fingerprint, at=clock.local_date().isoformat())
        errors.pop(name, None)
        print(t(
            '{name}: ratio {ratio:.6g}, {T} local CPU seconds / {T2} reference CPU seconds',
            name=name, ratio=ratio, T=T.fmt(cpu), T2=T.fmt(machine.base['total'][name]),
        ))
    for name, reason in failures.items():
        errors[name] = dict(common, reason=reason)
    write_text(machine.path, json_text(saved))


def ratio_one(root, repo, selected, *, automatic=False, source=None):
    can_fetch = source is None and not automatic
    source = source or Q.repository(repo)
    group, setting = Q.ratio_group(repo, source)
    if not group and can_fetch:
        source = Q.repository(repo, fetch=True)
        group, setting = Q.ratio_group(repo, source)
    if not group:
        raise Refuse(t('Main has no built-in test health definition. Merge .health.json first'))
    budget = setting.get('budget', {})
    if not budget.get('machine'):
        raise Refuse(t('Set a time limit with pg health set {name} --budget total.<suite>=<seconds>', name=group['name']))
    machine = S.Machine(root, budget)
    if can_fetch and machine.reference:
        source = Q.repository(repo, fetch=True)
        group, setting = Q.ratio_group(repo, source)
        if not group:
            raise Refuse(t('Latest main has no built-in test health definition'))
        budget = setting.get('budget', {})
        if not budget.get('machine'):
            raise Refuse(t('Set a time limit with pg health set {name} --budget total.<suite>=<seconds>', name=group['name']))
        machine = S.Machine(root, budget)
    suites = {s['name']: s for s in group['suites']}
    names = machine.due(Q.timed_suites(group, setting), today=clock.local_date()) if automatic else list(dict.fromkeys(selected or suites))
    if not names:
        return 0
    unknown = set(names) - suites.keys()
    if unknown:
        raise Usage(t('Test suites not found: {items}', items=t(', ').join(sorted(unknown))))
    try:
        commit = source.checkout(machine.reference, machine.base)
    except Refuse:
        if not can_fetch or machine.reference or not machine.base:
            raise
        source = Q.repository(repo, fetch=True)
        commit = source.checkout(False, machine.base)
    missing = [name for name in names if not machine.reference and name not in machine.base['total']]
    for name in missing:
        print(t('{name} has no reference timing. Run pg health ratio {name} on the reference machine', name=name), file=sys.stderr)
    names = [name for name in names if name not in missing]
    if not names:
        return 1
    measurements, failures = Q.take_measurements(repo, source, commit, names, root)
    rc = 0
    if machine.reference:
        if measurements:
            rc = save_reference(repo, group['name'], budget, commit, measurements)
            for name, (cpu, _) in measurements.items():
                print(t('{name}: reference commit {commit}, full run {T} CPU seconds', name=name, commit=commit[:10], T=T.fmt(cpu)))
    else:
        save_ratios(machine, commit, measurements, failures)
    return int(bool(rc or missing or failures))


def ratio_command(root, repo, args):
    automatic = args.automatic is not None
    with Q.cancel_on_signal(), Q.lock(args.automatic) as fd:
        if fd is None:
            raise Refuse(t('This project is already measuring its ratio'))
        if not automatic:
            return ratio_one(root, repo, args.suites)
        if Q.attempts_today() >= Q.DAILY_ATTEMPTS:
            return 0
        eligible = set(Q.due_repos(args.refresh_repo)) if OS.WINDOWS else set(args.refresh_repo)
        if not eligible:
            return 0
        Q.count_attempt()
        rc = 0
        for name, shared in C.REPOS:
            if name not in eligible:
                continue
            try:
                rc |= ratio_one(shared, name, (), automatic=True)
            except (Refuse, Usage, OSError, ValueError, RuntimeError, subprocess.SubprocessError) as e:
                print(t('%s: %s') % (name, e), file=sys.stderr)
                rc = 1
        return rc


def base_command(root, repo):
    with Q.cancel_on_signal(), Q.lock() as fd, plan_config() as (project, parent, files, cfg):
        if fd is None:
            raise Refuse(t('This project is already measuring its ratio'))
        _, groups, _ = H.config_groups(root, Path(root, H.CONFIG))
        group = S.standard_group(groups.values())
        if not group:
            raise Refuse(t('Register test suites with pg health init first'))
        budget = policy_at(repo, cfg).get(group['name'], {}).get('budget', {})
        machine = S.Machine(root, budget)
        if not budget.get('machine'):
            raise Refuse(t('Set a time limit with pg health set first'))
        if machine.reference:
            print(t('This machine is already the reference'))
            return 0
        suites = group['suites']
        missing = [s['name'] for s in suites if machine.rating(s)['status'] != 'ready']
        ratings = {s['name']: machine.rating(s)['ratio'] for s in suites}
        configured = budget.get('total', {}).keys() | budget.get('class_suites', {}).keys()
        missing.extend(sorted(configured - ratings.keys()))
        if missing:
            raise Refuse(t(
                'These suites need a local ratio for the same reference commit: {items}. Run pg health ratio',
                items=t(', ').join(missing),
            ))
        fallback = budget.get('class', S.CLASS_SECONDS) * next(iter(ratings.values()))
        local_class = {name: S.class_limit(budget, name) * ratio for name, ratio in ratings.items()}
        budget['class'] = fallback
        overrides = {name: limit for name, limit in local_class.items() if limit != fallback}
        if overrides:
            budget['class_suites'] = overrides
        else:
            budget.pop('class_suites', None)
        budget['total'] = {name: n * ratings[name] for name, n in budget.get('total', {}).items()}
        units = budget.setdefault('class_units', {})
        units.update({name: units.get(name, 1) * ratio for name, ratio in ratings.items()})
        budget['machine'] = S.local_machine()
        measured = {name: machine.measurement(name) for name in ratings}
        budget['base'] = {'commit': machine.base['commit'], 'total': {name: row['cpu'] for name, row in measured.items()},
                          'at': min(row['at'] for row in measured.values())}
        check_policy(policy_at(repo, cfg))
        baseline = load_baseline(root, group) or {}
        check_baseline_metric(baseline, 'class-time')
        classes = baseline.get('class-time', {})
        if not isinstance(classes, dict):
            raise Usage(t('The class-time baseline must record CPU seconds by item'))
        target = Path(root, group['baseline'])
        original = None
        if classes:
            if target.is_symlink() or not target.resolve().is_relative_to(Path(root)):
                raise Usage(t('The baseline file must be inside the repository'))
            original = target.read_text(encoding='utf-8')
            baseline['class-time'] = S.scale_classes(classes, S.class_factors(baseline, budget, ratings))
            baseline['class-time:units'] = units
            check_baseline_metric(baseline, 'class-time')
        try:
            if original is not None:
                write_text(target, json_text(baseline))
            rc = save_config(project, parent, files, cfg, t('Switch the reference machine for {repo} test timing', repo=repo))
        except BaseException:
            if original is not None and PF.rev(project, 'HEAD') == parent:
                write_text(target, original)
            raise
    print(t('This machine is now the reference. All test-suite ratios are 1'))
    if original is not None:
        print(t(
            'Converted the class timing baseline for {baseline}. Include {name}-baseline: Switch reference machine and convert '
            'CPU seconds in the commit message',
            baseline=group['baseline'], name=group['name'],
        ))
    return rc


def finish_setup(root, repo, args):
    _, groups, own = H.config_groups(root, Path(root, H.CONFIG))
    group = S.standard_group(groups.values())
    if not group:
        raise Usage(t('Register test suites with pg health init first'))
    head = T.git(root, 'rev-parse', 'HEAD').strip()
    timing = T.History(root, head)
    existing = load_baseline(root, group) or {}
    files = tracked(root)
    standard = S.Standard(root, group, {}, existing, {'files': files, 'timing': timing, 'own': own, 'dirty': changed_files(root, head)})
    samples = {suite['name']: standard.samples(suite)[:3] for suite in group['suites']}
    short = [t('%s (%d/3)') % (name, len(runs)) for name, runs in samples.items() if len(runs) < 3]
    if short:
        raise Refuse(t(
            'Each suite requires three idle, non-overlapping samples of the same version with enough workers: {items}. Run pg '
            'health run --sample',
            items=t(', ').join(short),
        ))
    totals = {name: max(1, math.ceil(T.median([run['cpu_totals'][name] for run in runs]) * 1.3))
              for name, runs in samples.items()}
    budget = {'class': S.CLASS_SECONDS, 'total': totals, 'machine': S.local_machine()}
    definitions = S.metric_definitions(group, budget)
    mode = (args.levels or 'warn')
    levels = {mid: 'block' if mode == 'default' and met['stable'] else 'warn' for mid, met in definitions.items()
              if mode == 'default' or any(S.supported(mid, suite['runner']) for suite in group['suites'])}
    setting = dict(enabled=True, budget=budget, levels=levels)
    new = {**existing, **standard.draft(samples)}
    target = Path(root, group['baseline'])
    if os.path.commonpath([root, str(target.resolve())]) != root:
        raise Usage(t('The baseline file must be inside the repository'))
    old = target.read_text(encoding='utf-8') if target.exists() else None
    with plan_config() as (project, base, plan, cfg):
        policy = policy_at(repo, cfg)
        if policy.get(group['name'], {}).get('enabled') is True:
            raise Refuse(t('Test health is already enabled. Adjust settings with pg health set'))
        validate_main(repo, group['name'], setting, {mid for mid, level in levels.items() if level == 'block'}, draft=(group, new))
        policy[group['name']] = setting
        write_text(target, json_text(new))
        try:
            rc = save_config(project, base, plan, cfg, t('Enable test health for {repo} and save initial time limits', repo=repo))
        except Exception:
            if PF.rev(project, 'HEAD') == base:
                if old is None:
                    target.unlink()
                else:
                    write_text(target, old)
            raise
    print(t('Wrote baseline {baseline} with class limit {S} CPU seconds', baseline=group['baseline'], S=S.CLASS_SECONDS))
    for name, limit in totals.items():
        print(t('  {name}: {limit:d} CPU seconds', name=name, limit=limit))
    print(t('Metric levels: {items}', items=t(', ').join(mid + '=' + level for mid, level in levels.items())))
    return rc


def remove_warning_candidates():
    """按创建提交识别旧自动候选。提交前由托管计划写入流程检查工作区。"""
    created_by_refresh = {
        'docs(plan): register code health warnings from main',
        'docs(plan): 登记主干代码健康提醒',
    }
    with plan_config() as (project, base, files, _):
        changes = {}
        for step in L.from_files(files).steps.values():
            if step['in_done'] or step['kind'] != 'candidate' or not step['name'].startswith('health-'):
                continue
            path = step['path']
            subject = PF.git(project, 'log', '-1', '--format=%s', '--no-renames', '--diff-filter=A', base, '--', path)
            if subject.strip() in created_by_refresh:
                changes[path] = None
        if not changes:
            return 0
        message = t(
            'docs(plan): remove automatic health candidates\n\n'
            'Test health warnings now appear only in project data.\n'
        )
        return MP.outcome(MP.commit(project, base, files, changes, message))


def main(command, argv, config=None):
    args = parser(command).parse_args(argv)
    try:
        if config:
            C.load_config(config)
        root = git_root()
        if config:
            repo, root = repo_at(root, getattr(args, 'repo', None))
        else:
            repo = None
            if not root:
                raise Usage(t('Run in a Git repository or choose a project with --project'))
            if getattr(args, 'repo', None):
                raise Usage(t('--repo requires a registered project'))
        if command == 'run':
            return direct_run(root, repo, args)
        if command == 'show':
            return show(root, repo, args)
        if command == 'measure':
            from .health_measure import measure
            if not config:
                raise Usage(t('Register the project before measuring tests'))
            return measure(root, repo, args.suites)
        if command == 'init' and not args.finish:
            if args.levels:
                raise Usage(t('--levels requires --finish'))
            return init_definition(root)
        if not config:
            raise Usage(t('Register the project with pg init before changing levels'))
        if command == 'init':
            return finish_setup(root, repo, args)
        if command == 'ratio':
            return ratio_command(root, repo, args)
        if command == 'base':
            return base_command(root, repo)
        return set_command(root, repo, args)
    except KeyboardInterrupt:
        print(t('pg health {command}: cancelled', command=command), file=sys.stderr)
        return 130
    except Refuse as e:
        print(t('pg health %s: %s') % (command, e), file=sys.stderr)
        return 1
    except (Usage, OSError, RuntimeError, ValueError, subprocess.SubprocessError) as e:
        print(t('pg health %s: %s') % (command, e), file=sys.stderr)
        return 2
