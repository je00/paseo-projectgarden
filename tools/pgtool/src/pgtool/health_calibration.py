# -*- coding: utf-8 -*-
"""用同一个主干提交测整趟 CPU 时间，管理后台校准的锁和尝试次数。"""
from contextlib import contextmanager
from dataclasses import dataclass
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time

from . import clock
from . import core as C, health as H, health_runner as R, health_standard as S, health_times as T
from . import gitrefs as GR
from . import oscompat as OS
from . import quota as Q
from .githistory import temporary_checkout
from .health_config import Usage, check_config, check_policy, positive, relative
from .i18n import translator


t = translator(__name__)

SAMPLES = 3
ATTEMPTS = 6
DAILY_ATTEMPTS = 2


class Refuse(Exception):
    """命令读得懂，当前条件下无法实施。"""


@dataclass
class Repository:
    shared: str
    directory: str
    main: str

    def definition(self, commit=None):
        return H.standard_at(self.directory, commit or self.main)

    def checkout(self, reference, base):
        commit = self.main if reference else base.get('commit')
        if not commit:
            raise Refuse(t('No reference measurement. Run pg health ratio on the reference machine'))
        ancestor = subprocess.run(['git', '-C', self.directory, 'merge-base', '--is-ancestor', commit, self.main],
                                  capture_output=True, timeout=60)
        if ancestor.returncode:
            raise Refuse(t('Reference commit {commit} is missing from local main. Sync main first', commit=commit))
        return commit


def repository(repo, *, fetch=False):
    shared = dict(C.REPOS)[repo]
    if fetch and GR.has_origin(shared):
        env = dict(os.environ, GIT_TERMINAL_PROMPT='0')
        result = subprocess.run(['git', '-C', shared, 'fetch', '-q', '--no-tags', 'origin'],
                                env=env, capture_output=True, text=True, timeout=60)
        if result.returncode:
            raise Refuse(t('Could not fetch main: {error}', error=result.stderr.strip()[-500:]))
    directory, _, ref = C.source(repo, shared, use_mirror=not fetch)
    return Repository(shared, directory, C.git(directory, 'rev-parse', '--verify', ref).strip())


def ratio_group(repo, source):
    group = source.definition() if source.main else None
    policy = check_policy(C.repo_cfg(repo).get('health', {}))
    return (group, policy.get(group['name'], {})) if group else (None, {})


def timed_suites(group, setting):
    mids = H.active_levels(setting).keys() & S.TIMING_MARGIN.keys()
    return [suite for suite in group['suites']
            if any(S.supported(mid, suite['runner']) and not (mid == 'class-time' and S.class_time_reason(suite['runner']))
                   for mid in mids)]


def copy_includes(source, checkout):
    """照工作副本名单补本地依赖，保留基准提交里已有的文件。"""
    source, target = Path(source).resolve(), Path(checkout).resolve()
    include = source / '.worktreeinclude'
    if not include.is_file():
        return
    for line in include.read_text(encoding='utf-8').splitlines():
        path = line.strip()
        if not path or path.startswith('#'):
            continue
        if not relative(path):
            raise Usage(t('.worktreeinclude requires paths relative to the repository: {path}', path=path))
        original, copied = source / path, target / path
        if copied.exists() or copied.is_symlink() or not original.exists():
            continue
        if not original.resolve().is_relative_to(source) or not copied.resolve().is_relative_to(target):
            raise Usage(t('.worktreeinclude path points outside the repository: {path}', path=path))
        ignored = subprocess.run(['git', '-C', str(source), 'check-ignore', '-q', '--', path], timeout=60)
        if ignored.returncode != 0:
            continue
        copied.parent.mkdir(parents=True, exist_ok=True)
        if original.is_dir():
            shutil.copytree(original, copied, symlinks=True)
        else:
            shutil.copy2(original, copied)


def failure_tail(output):
    output.seek(max(0, output.tell() - 8000))
    return output.read().decode('utf-8', errors='replace')[-2000:].strip()


def sample_suite(root, suite, env):
    name = suite['name']
    maximum = R.suite_maximum(suite)
    samples, fingerprint = [], None
    for _ in range(ATTEMPTS):
        with Q.reserve(maximum, full=True, wait=False) as grant:
            if grant is None or grant.over or grant.jobs != (maximum or Q.limit()):
                continue
            current = R.fingerprint(root, suite)
            with tempfile.TemporaryFile() as output:
                got = R.run_once(root, suite, variables=env, count_slow=False, grant=grant,
                                 output=output, timeout=R.CALIBRATION_TIMEOUT)
                if got.interrupted:
                    raise KeyboardInterrupt
                if got.code or got.error:
                    detail = '\n'.join(part for part in (got.error, failure_tail(output)) if part)
                    raise Refuse(t(
                        'Tests for {name} failed on the reference commit (exit {got:d}). Add required files to '
                        '.worktreeinclude{value}',
                        name=name, got=got.code, value='\n' + detail if detail else '',
                    ))
            if T.busy(got.record) or got.record.get('overlap'):
                continue
            if grant.jobs != (maximum or Q.limit()):
                continue
            if got.runtime:
                current['runtime'] = got.runtime
            if fingerprint != current:
                samples, fingerprint = [], current
            cpu = got.record.get('cpu_totals', {}).get(name)
            if positive(cpu):
                samples.append(cpu)
            if len(samples) == SAMPLES:
                return min(samples), fingerprint
    raise Refuse(t(
        'Only {count:d} of six {name} attempts passed with enough workers on an idle machine. Rerun pg health ratio {name} when'
        ' idle',
        name=name, count=len(samples),
    ))


def take_measurements(repo, source, commit, names, local):
    measurements, failures = {}, {}
    with temporary_checkout(source.directory, commit) as checkout:
        copy_includes(local, checkout)
        if local != source.shared:
            copy_includes(source.shared, checkout)
        top = H.load_json(Path(checkout, H.CONFIG), t('Code health configuration at the reference commit'))
        check_config(top)
        group = S.standard_group(top['groups'])
        suites = {suite['name']: suite for suite in group['suites']} if group else {}
        dependency = C.dependency_of(repo)
        with dependency_checkout(dependency) as env:
            for name in names:
                try:
                    if name not in suites:
                        raise Refuse(t(
                            'No suite definition for {name} at the reference commit. Update the measurement on the reference '
                            'machine',
                            name=name,
                        ))
                    measurements[name] = sample_suite(checkout, suites[name], env)
                except Refuse as e:
                    print(str(e), file=sys.stderr, flush=True)
                    failures[name] = str(e).splitlines()[0]
    return measurements, failures


@contextmanager
def dependency_checkout(dependency):
    if not dependency:
        yield None
        return
    source = repository(dependency[0])
    if not source.main:
        raise Refuse(t('Cannot read main for dependency {dependency}', dependency=dependency[0]))
    with temporary_checkout(source.directory, source.main) as checkout:
        copy_includes(source.shared, checkout)
        yield {C.dependency_env(dependency[0]): checkout}


@contextmanager
def cancel_on_signal():
    def interrupt(*_):
        raise KeyboardInterrupt
    signals = OS.stop_signals()
    old = {sig: signal.signal(sig, interrupt) for sig in signals}
    try:
        yield
    finally:
        for sig, handler in old.items():
            signal.signal(sig, handler)


def lock_path():
    return C.MANAGED.state / 'health-ratio.lock'


@contextmanager
def lock(inherited=None, *, path=None):
    path = path or lock_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    handoff = OS.WINDOWS and inherited == 0
    if OS.WINDOWS and inherited is not None and not handoff:
        raise Usage(t('The background calibration lock has expired'))
    use_fd = inherited is not None and not handoff
    with (os.fdopen(inherited, 'r+') if use_fd else OS.open_lock(path)) as handle:
        if use_fd and not os.path.samestat(os.fstat(handle.fileno()), path.stat()):
            raise Usage(t('The background calibration lock has expired'))
        try:
            OS.lock_file(handle, blocking=handoff)
        except BlockingIOError:
            yield None
        else:
            yield handle.fileno()


def attempts_today():
    path = C.MANAGED.state / 'health-ratio-attempts.json'
    today = clock.local_date().isoformat()
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if isinstance(data, dict) and data.get('date') == today and type(data.get('n')) is int:
            return data['n']
    except (OSError, ValueError):
        pass
    return 0


def count_attempt():
    T.write_json(str(C.MANAGED.state / 'health-ratio-attempts.json'),
                 {'date': clock.local_date().isoformat(), 'n': attempts_today() + 1})


def idle_now():
    if 'PG_HEALTH_OTHERS' in os.environ:
        return not T.busy({'cpus': T.cpus_now(), 'others': float(os.environ['PG_HEALTH_OTHERS'])})
    start = T.cpu_counters()
    if start:
        began = time.monotonic()
        time.sleep(0.2)  # wait: 取两次 CPU 计数之间的后台占用
        end = T.cpu_counters()
        if end:
            return not T.busy({'cpus': T.cpus_now(), 'others': T.cpu_between(start, end) / (time.monotonic() - began)})
    load = T.load_now()
    return load is not None and not T.busy({'cpus': T.cpus_now(), 'load': [load]})


def due_repos(eligible):
    for repo, shared in C.REPOS:
        if repo not in eligible:
            continue
        policy = C.repo_cfg(repo).get('health', {})
        if not any(H.active_levels(s).keys() & S.TIMING_MARGIN.keys() and s.get('budget', {}).get('machine')
                   for s in policy.values()):
            continue
        group, setting = ratio_group(repo, repository(repo))
        if group:
            machine = S.Machine(shared, setting.get('budget', {}))
            if machine.due(timed_suites(group, setting), today=clock.local_date()):
                yield repo


def schedule(eligible):
    """POSIX passes the held lock. The Windows worker acquires it after launch."""
    if not eligible:
        return
    with lock() as fd:
        if fd is None or attempts_today() >= DAILY_ATTEMPTS:
            return
        due = list(due_repos(eligible))
        if not due or not idle_now():
            return
        flags = [part for repo in due for part in ('--refresh-repo', repo)]
        inherited = 0 if OS.WINDOWS else fd
        cmd = [*C.pg_argv(), 'health', 'ratio', '--config', str(C.MANAGED.config), '--automatic', str(inherited), *flags]
        with (C.MANAGED.state / 'health-ratio.log').open('a' if OS.WINDOWS else 'w') as log:
            OS.spawn_detached(cmd, lock_fd=fd, cwd=C.ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
