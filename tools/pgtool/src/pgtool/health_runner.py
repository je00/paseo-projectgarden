# -*- coding: utf-8 -*-
"""运行一套测试，采集适配器的观察，并确认单跑和换序问题。"""
from collections import Counter, defaultdict
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shlex
import shutil
from string import Template
import subprocess
import sys
import tempfile
import time
from typing import Optional
import uuid

from . import health_times as T
from . import oscompat as OS
from . import quota as Q
from .health_config import Usage
from .health_count import any_match
from .health_fork import changed_files
from .i18n import translator


t = translator(__name__)

ADAPTERS = Path(__file__).with_name('health_adapters')
PYTHON_RUNNERS = {'unittest', 'pytest'}
SHUFFLE = PYTHON_RUNNERS | {'go'}
CALIBRATION_TIMEOUT = 30 * 60


@dataclass
class Observation:
    code: int
    record: dict = field(default_factory=dict)
    executed: set = field(default_factory=set)
    failed: list = field(default_factory=list)
    error: str = ''
    complete: bool = False
    runtime: Optional[str] = None
    interrupted: bool = False


def _probe(args, *, cwd=None, env=None):
    try:
        result = subprocess.run(args, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                encoding='utf-8', errors='replace', timeout=5)
    except (OSError, subprocess.SubprocessError):
        return ''
    return result.stdout.strip() if result.returncode == 0 else ''


def _cpu_model(system):
    if system == 'Darwin':
        model = _probe(['sysctl', '-n', 'machdep.cpu.brand_string'])
        if model:
            return model
    elif system == 'Linux':
        try:
            info = Path('/proc/cpuinfo').read_text(encoding='utf-8', errors='replace')
        except OSError:
            info = ''
        for key in ('model name', 'Hardware', 'Processor', 'uarch'):
            match = re.search(r'^' + key + r'[ \t]*:[ \t]*(.+)', info, re.MULTILINE)
            if match:
                return match[1].strip()
    return platform.processor() or platform.machine()


def _version_option(program):
    name = Path(program).name.lower()
    if OS.WINDOWS:
        name = name.removesuffix('.exe')
    if name == 'go':
        return 'version'
    if name in ('node', 'nodejs') or re.fullmatch(r'(?:python|pypy)(?:\d+(?:\.\d+)*)?', name):
        return '--version'
    return None


def _version_args(program, root, env):
    option = _version_option(program)
    path = shutil.which(program, path=env['PATH']) if option else None
    if path is None:
        return None
    path = Path(path).resolve()
    if path.is_relative_to(root) or _version_option(path) != option:
        return None
    return [str(path), option]


def _interpreter(program, env):
    path = shutil.which(program, path=env.get('PATH'))
    if path is None:
        return None
    try:
        with open(path, 'rb') as source:
            line = source.readline(4096)
        if not line.startswith(b'#!'):
            return None
        words = shlex.split(line[2:].decode('utf-8').strip())
    except (OSError, ValueError):
        return None
    if words and Path(words[0]).name == 'env':
        words = words[2:] if words[1:2] == ['-S'] else words[1:]
    return words[0] if words else None


def _runtime_version(root, cwd, command, env, *, package_scripts=True):
    """直接探测命令选的解释器，避免用 pg 自己的版本或启动测试。"""
    try:
        args = shlex.split(command)
    except ValueError:
        return None
    if args[:1] == ['env']:
        args = args[1:]
    env = dict(env, PWD=str(cwd))
    while args and re.match(r'^[a-zA-Z_][a-zA-Z_0-9]*=', args[0]):
        name, _, value = args.pop(0).partition('=')
        env[name] = Template(value).safe_substitute(env)
    if not args:
        return None
    program = args[0]
    env['PATH'] = os.pathsep.join(str(cwd / entry) for entry in env.get('PATH', os.defpath).split(os.pathsep))
    if package_scripts and Path(program).name == 'npm' and args[1:] in (['test'], ['run', 'test']):
        try:
            test = json.loads((cwd / 'package.json').read_text(encoding='utf-8'))['scripts']['test']
        except (OSError, KeyError, TypeError, ValueError):
            return None
        if not isinstance(test, str):
            return None
        bins = [str(path / 'node_modules/.bin') for path in (cwd, *cwd.parents)]
        return _runtime_version(root, cwd, test, dict(env, PATH=os.pathsep.join(bins + [env['PATH']])),
                                package_scripts=False)
    if '/' in program:
        program = str(cwd / program)
    probe = _version_args(program, root, env)
    if probe is None and (interpreter := _interpreter(program, env)):
        probe = _version_args(interpreter, root, env)
    if probe is None:
        return None
    if probe[1] == 'version':
        env['GOPROXY'] = 'off'  # 查看状态时只认已经装好的工具链。
    version = re.search(r'(?:Python\s+|go|v)(\d+\.\d+)', _probe(probe, cwd=cwd, env=env))
    return version[1] if version else None


def suite_maximum(suite):
    """Go 和显式接入 {jobs} 的套按本机额度领份数，其余领一份。"""
    return None if suite['runner'] == 'go' or '{jobs}' in suite['run'] else 1


def fingerprint(root, suite):
    system = platform.system()
    release = (platform.mac_ver()[0] if system == 'Darwin' else '') or platform.release()
    top = Path(root).resolve()
    cwd = (top / suite.get('dir', '.')).resolve()
    perf = os.environ.get('PG_HEALTH_CPUS')
    perf = int(perf) if perf else T.perf_cores() if system == 'Darwin' else None
    runtime = _runtime_version(top, cwd, suite['run'], os.environ) if cwd.is_relative_to(top) else None
    quota = Q.limit()
    result = {'cpu': _cpu_model(system), 'perf_cores': perf,
              'logical_cores': T.logical_cores(), 'os': '%s %s' % (system, release.partition('.')[0]),
              'runner': suite['runner'], 'runtime': runtime, 'quota': quota}
    # 旧比例都用本机额度量，只让份数实际变了的旧记录失效。
    maximum = suite_maximum(suite)
    if maximum is not None and maximum < quota:
        result['jobs'] = maximum
    return result


def single_template(root, suite, item, env):
    kind = suite['runner']
    file, _, name = item.partition('::')
    if not file or os.path.isabs(file) or '..' in file.split('/'):
        raise Usage(t('Single-item runs require a path inside the repository: {item}', item=item))
    file = os.path.relpath(os.path.join(root, file), os.path.join(root, suite.get('dir', '.'))).replace(os.sep, '/')
    if suite.get('one'):
        return slots(suite['one'], env, item=item, file=file, name=name)
    if kind in PYTHON_RUNNERS:
        return suite['run']
    if kind == 'go':
        return slots('go test {file}', env, file='./' + file)
    if kind == 'node' and simple_node(suite['run']):
        return slots('node --test {file}', env, file='./' + file)
    raise Usage(t('{kind} run for {name} requires a configured one command', name=suite['name'], kind=kind))


def simple_node(command):
    try:
        args = shlex.split(command)
    except ValueError:
        return False
    return args[:2] == ['node', '--test'] and all(re.fullmatch(r'[\w./*?\[\]-]+', arg) and not arg.startswith('-')
                                                  for arg in args[2:])


def slots(command, env, **values):
    if not values:
        return command
    pattern = r'\{(' + '|'.join(values) + r')\}'
    if not OS.WINDOWS:
        return re.sub(pattern, lambda match: shlex.quote(values[match[1]]), command)
    # cmd expands a variable once, including paths containing a literal percent sign.
    def expand(match):
        key = 'PG_HEALTH_ARG_' + match[1].upper()
        env[key] = values[match[1]]
        return '"%' + key + '%"'
    return re.sub(pattern, expand, command)


def environment(root, suite, temp, only, seed, variables):
    env = dict(os.environ, **(variables or {}), PG_HEALTH_DIR=str(temp), PG_HEALTH_ROOT=root)
    for key, value in (('ONLY', only), ('SEED', str(seed) if seed else None)):
        var = 'PG_HEALTH_' + key
        if value is None:
            env.pop(var, None)
        else:
            env[var] = value
    kind = suite['runner']
    if kind in PYTHON_RUNNERS:
        env['PG_HEALTH_PYTHON'] = kind
        env['PYTHONDONTWRITEBYTECODE'] = '1'
        env['PYTHONPATH'] = os.pathsep.join(filter(None, (str(ADAPTERS), env.get('PYTHONPATH'))))
        if kind == 'pytest':
            env['PYTEST_ADDOPTS'] = (env.get('PYTEST_ADDOPTS', '') + ' -p pg_pytest').strip()
    elif kind == 'go':
        adapter = str(ADAPTERS / 'go_exec.py')
        if OS.WINDOWS:
            interpreter = Path(sys.executable)
            env['PATH'] = os.pathsep.join((str(interpreter.parent), env.get('PATH', os.defpath)))
            env['PG_HEALTH_GO_EXEC'] = adapter
            # Go splits GOFLAGS, then splits the value of -exec without shell escaping.
            wrapper = (f'{interpreter.name} -I -c '
                       "__import__('runpy').run_path(__import__('os').environ['PG_HEALTH_GO_EXEC'],run_name='__main__')")
        else:
            script = temp / 'go-exec'
            script.write_text('#!/bin/sh\nexec %s %s "$@"\n' % (shlex.quote(sys.executable), shlex.quote(adapter)), encoding='utf-8')
            script.chmod(0o700)
            wrapper = str(script)
        flags = [env.get('GOFLAGS', ''), '-count=1']
        if seed:
            flags.append('-shuffle=%d' % seed)
        flags.append('"-exec=%s"' % wrapper)
        env['GOFLAGS'] = ' '.join(filter(None, flags))
    elif kind == 'node':
        url = (ADAPTERS / 'node.mjs').resolve().as_uri()
        env['NODE_OPTIONS'] = (env.get('NODE_OPTIONS', '') + ' --import ' + url).strip()
    return env


def execute(command, cwd, env, quiet, *, output=None, timeout=None, grant=None, account_cpu=False):
    """执行有时限的命令时，把测试和它的子进程一起收。"""
    if not account_cpu and not quiet and output is None and timeout is None and grant is None:
        return subprocess.run(command, cwd=cwd, env=env, shell=True).returncode
    stdout, stderr = ((output, subprocess.STDOUT) if output is not None else
                      (subprocess.DEVNULL, subprocess.DEVNULL) if quiet else (None, None))
    if timeout is None and quiet:
        timeout = T.TIMEOUT
    if grant is not None:
        return grant.run(command, timeout=timeout, account_cpu=account_cpu, shell=True,
                         cwd=cwd, env=env, stdout=stdout, stderr=stderr)
    with OS.process_tree(command, shell=True, cwd=cwd, env=env, stdout=stdout, stderr=stderr) as process:
        code = process.wait(timeout=timeout)
        return (code, process.cpu_times()) if account_cpu else code


def observe(command, cwd, env, quiet, *, output=None, timeout=None, grant=None):
    machine = T.cpu_counters()
    load = T.load_now()
    start, began = time.time(), time.monotonic()
    code, cpu_times = execute(command, cwd, env, quiet, output=output, timeout=timeout, grant=grant, account_cpu=True)
    wall = time.monotonic() - began
    cpu = sum(cpu_times)
    end = T.cpu_counters()
    loads = [value for value in (load, T.load_now()) if value is not None]
    record = {'start': start, 'end': time.time(), 'wall': wall, 'cpus': T.cpus_now()}
    if loads:
        record['load'] = loads
    if 'PG_HEALTH_OTHERS' in os.environ:
        record['others'] = float(os.environ['PG_HEALTH_OTHERS'])
    elif machine and end and wall > 0:
        record['others'] = max(0, (T.cpu_between(machine, end) - cpu) / wall)
    return code, cpu, record


def go_spawns(root, cwd, env, packages, grant=None, timeout=T.TIMEOUT):
    if not packages:
        return {}
    items = {os.path.realpath(os.path.join(root, key.split('::', 1)[0])): key for key in packages}
    args = ['./' + os.path.relpath(path, cwd).replace(os.sep, '/') for path in items]
    command = ['go', 'list', '-f', '{{.Dir}}\t{{range .TestImports}}{{.}} {{end}}{{range .XTestImports}}{{.}} {{end}}', *args]
    try:
        if grant is None:
            result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, encoding='utf-8', timeout=timeout)
            code, listing = result.returncode, result.stdout
        else:
            with tempfile.TemporaryFile() as output:
                code = grant.run(command, cwd=cwd, env=env, stdout=output, stderr=subprocess.DEVNULL, timeout=timeout)
                output.seek(0)
                listing = output.read().decode('utf-8', errors='replace')
    except (OSError, subprocess.SubprocessError):
        return None
    if code:
        return None
    out = {}
    for line in listing.splitlines():
        path, sep, imports = line.partition('\t')
        if sep and path and os.path.realpath(path) in items:
            out[items[os.path.realpath(path)]] = int('os/exec' in imports.split())
    return out if len(out) == len(items) else None


def fragments(temp, kind):
    totals = {key: Counter() for key in ('wall', 'cpu', 'spawns', 'executed')}
    sources, failed, versions = defaultdict(list), set(), set()
    complete = []
    for path in sorted(temp.glob(kind + '-*.json')):
        data = json.loads(path.read_text(encoding='utf-8'))
        for key, counter in totals.items():
            counter.update(data.get(key, {}))
        failed.update(data.get('failed', []))
        if data.get('runtime'):
            versions.add(data['runtime'])
        complete.append(data.get('complete', False))
        for source, identities in data.get('definitions', {}).items():
            sources[source].extend(identities)
    twice = [source for source, identities in sources.items()
             if (len(set(identities)) if kind == 'pytest' else len(identities)) > 1]
    totals['runtime'] = ','.join(sorted(versions)) or None
    return totals, sorted(twice), sorted(failed), bool(complete) and all(complete)


def custom_times(path, name):
    run = T.read_all([path.read_text(encoding='utf-8')])
    parts = run['times']
    group = name if name in parts else 'classes' if 'classes' in parts else next(iter(parts)) if len(parts) == 1 else None
    if group is None:
        raise ValueError(t('Timing artifacts require suite key {name}, classes, or a single group', name=name))
    return ({'wall': parts[group], 'cpu': run['cpu'].get(group, {}), 'executed': parts[group].keys(),
             'spawns': run.get('spawns', {}).get(group, {}), 'overlap': run['overlap']},
            run.get('twice', {}).get(group, []), [], False)


def run_once(root, suite, *, only=None, seed=None, measured=True, quiet=False, count_slow=True, variables=None,
             grant=None, output=None, timeout=None):
    name, kind = suite['name'], suite['runner']
    deadline = time.monotonic() + timeout if timeout is not None else None
    cwd = os.path.realpath(os.path.join(root, suite.get('dir', '.')))
    if os.path.commonpath([root, cwd]) != root:
        return Observation(2, error=t('Test working directory is outside the repository: {cwd}', cwd=cwd))
    try:
        with tempfile.TemporaryDirectory(prefix='pg-health-') as directory:
            temp = Path(directory)
            env = environment(root, suite, temp, only, seed, variables) if measured else dict(os.environ)
            command = single_template(root, suite, only, env) if only else suite['run']
            out = temp / 'times.json'
            command = slots(command, env, out=str(out))
            if grant is not None:
                jobs = 1 if only else grant.jobs
                command = slots(command, env, jobs=str(jobs))
                env = dict(env, PG_QUOTA_JOBS=str(jobs))
                if kind == 'go':
                    env['GOFLAGS'] = (env.get('GOFLAGS', '') + ' -p=%d' % jobs).strip()
            if not measured:
                return Observation(execute(command, cwd, env, quiet, output=output, timeout=timeout))
            code, cpu, meta = observe(command, cwd, env, quiet, output=output, timeout=timeout, grant=grant)
            record = dict(meta, version=2, times={name: {}}, cpu_totals={name: cpu})
            if grant is not None:
                record.update(jobs=jobs, quota=grant.quota, over=grant.over)
                if grant.interrupt_code:
                    return Observation(grant.interrupt_code, record, interrupted=True)
            try:
                data, twice, failed, complete = custom_times(out, name) if kind == 'times' and code == 0 else fragments(temp, kind)
            except (OSError, ValueError) as e:
                return Observation((code or 2) if only else code, record, error=t('Cannot read test observations: {e}', e=e))
            spawns = data['spawns']
            if kind == 'go' and count_slow and not code:
                remaining = min(T.TIMEOUT, deadline - time.monotonic()) if deadline is not None else T.TIMEOUT
                spawns = go_spawns(root, cwd, env, data['executed'], grant, remaining) if remaining > 0 else None
            elif kind == 'node' and '(suite)' in data['executed']:
                spawns = None
            record['times'][name] = dict(data['wall'])
            if data.get('overlap'):
                record['overlap'] = True
            if data['cpu']:
                record['cpu'] = {name: dict(data['cpu'])}
            if spawns is not None and kind not in ('plain', 'times'):
                record['spawns'] = {name: dict(spawns)}
            if kind in PYTHON_RUNNERS:
                record['twice'] = {name: twice}
            executed = set(data['executed'])
            found = not only or any(item == only or item.startswith(only + '::') for item in executed)
            if only and kind == 'unittest' and only.endswith('::(module)') and only in data['wall']:
                found |= any(item.startswith(only.split('::', 1)[0] + '::') for item in executed)
            if not found and not failed:
                return Observation(2, record, executed, failed, t('Test did not run: {only}', only=only), runtime=data.get('runtime'))
            return Observation(code, record, executed, failed, complete=complete, runtime=data.get('runtime'))
    except (Usage, OSError, ValueError, subprocess.SubprocessError) as e:
        return Observation(2, error=str(e))


def suite_path(suite, path):
    return any_match(suite['tests'], path) or any_match(suite['code'], path)


def suite_trees(suites, entries):
    """Hash suite definitions and matching entries of a NUL-delimited Git tree."""
    digests = [hashlib.sha256(json.dumps(suite, sort_keys=True).encode()) for suite in suites]
    for entry in entries.split(b'\0'):
        if not entry:
            continue
        metadata, path = entry.split(b'\t', 1)
        mode, _, oid = metadata.split()
        filename = path.decode('utf-8', 'surrogateescape')
        for suite, digest in zip(suites, digests):
            if suite_path(suite, filename):
                digest.update(b'\0'.join((path, mode, oid, b'')))
    return {suite['name']: digest.hexdigest() for suite, digest in zip(suites, digests)}


def trees_at(root, commit, suites):
    if not suites:
        return {}
    entries = subprocess.run(['git', '-C', root, 'ls-tree', '-r', '-z', commit],
                             capture_output=True, check=True, timeout=60).stdout
    return suite_trees(suites, entries)


def snapshot(root, suite, files):
    """让未提交的迁移样本只用于同一测试命令、文件和被测代码。"""
    digest = hashlib.sha256(json.dumps(suite, sort_keys=True).encode())
    for file in files:
        if suite_path(suite, file):
            digest.update(os.fsencode(file) + b'\0' + hashlib.sha256(Path(root, file).read_bytes()).digest())
    return digest.hexdigest()


def choose_seed(seed):
    return seed if seed is not None else secrets.randbelow(T.MAX_SEED) + 1


def observe_suite(history, suite, tree, levels, changed, seed, *, definition_path, sample=None, **options):
    """Run a suite and persist the successful or reproducibly order-sensitive observation."""
    root, head, name = history.root, history.head, suite['name']
    dirty = set(changed_files(root, head))
    got = run_suite(root, suite, levels, changed, seed, use_quota=True, sampling=sample is not None, **options)
    if got.interrupted or not got.record or got.code and not got.record.get('flaky', {}).get(name):
        return got, None, None
    if T.git(root, 'rev-parse', 'HEAD').strip() != head:
        return got, None, t('HEAD changed during the check')
    dirty.update(changed_files(root, head))
    fingerprint = {name: tree} if tree is not None else {}
    stored = history.store(T.from_json(got.record), definition_path in dirty or any(suite_path(suite, path) for path in dirty),
                           uuid.uuid4().hex, suite_tree=fingerprint, sample=sample)
    return got, stored, None


def single_python_command(suite):
    """单个 Python 测试命令才可用进程内的完成数确认整套跑完。"""
    command, kind = suite['run'], suite['runner']
    if kind not in PYTHON_RUNNERS or re.search(r'[;&|<>\x60$\n]', command):
        return False
    try:
        args = shlex.split(command)
    except ValueError:
        return False
    if not args:
        return False
    program = Path(args[0]).name
    return (kind == 'pytest' and program == 'pytest' or
            bool(re.fullmatch(r'python(?:\d+(?:\.\d+)*)?', program)) and args[1:3] == ['-m', kind])


def flaky_attempt(suite, result, grant, run, announce):
    if not result.code:
        return result, []
    failed = result.failed
    recovered = [item for item in failed if not grant.interrupt_code and
                 run(only=item, quiet=True, count_slow=False).code == 0]
    if grant.interrupt_code:
        return result, []
    if failed and result.complete and single_python_command(suite) and len(recovered) == len(failed):
        return result, recovered
    if announce:
        print(t('pg health run {name}: rerunning the entire suite in its original order', name=suite['name']), flush=True)
    original = run()
    if original.code:
        return result, []
    return original, failed or ['(suite)']


def can_isolate_node(suite):
    return 'one' in suite or simple_node(suite['run'])


def run_alone(root, suite, result, changed, grant, run):
    kind = suite['runner']
    if kind not in PYTHON_RUNNERS and not (kind == 'node' and '(suite)' in result.executed):
        return None
    changed_tests = {path for path in changed if any_match(suite['tests'], path) and Path(root, path).is_file()}
    if kind in PYTHON_RUNNERS:
        changed_tests &= {item.partition('::')[0] for item in result.executed}
    if kind == 'node' and not can_isolate_node(suite):
        return None
    return [path for path in sorted(changed_tests) if not grant.interrupt_code and
            (one := run(only=path, quiet=True, count_slow=False)).code and not one.error]


def run_suite(root, suite, levels, changed, seed, *, use_quota, only=None, sampling=False,
              variables=None, output=None, timeout=None):
    if not use_quota:
        return run_once(root, suite, only=only, measured=bool(only))
    maximum = suite_maximum(suite)
    if suite['runner'] == 'node' and maximum is not None and output is None:
        print(t(
            'note: {name} Node runner lacks {{jobs}}. Use --test-concurrency={{jobs}} to honor local capacity',
            name=suite['name'],
        ),
              file=sys.stderr)
    with Q.reserve(1 if only else maximum, full=sampling) as grant:
        deadline = time.monotonic() + timeout if timeout is not None else None
        timed_out = Observation(124, error=t('Test suite exceeded {timeout:g} seconds', timeout=timeout)) if deadline is not None else None

        def run(**opts):
            if grant.interrupt_code:
                return Observation(grant.interrupt_code, interrupted=True)
            remaining = deadline - time.monotonic() if deadline is not None else None
            if remaining is not None:
                if remaining <= 0:
                    return timed_out
                if opts.get('quiet'):
                    remaining = min(T.TIMEOUT, remaining)
            return run_once(root, suite, variables=variables, output=output, timeout=remaining, grant=grant, **opts)

        result = (run(only=only) if only else
                  _run_suite(root, suite, levels, changed, seed, sampling, grant, run, output is None))
        if grant.interrupt_code:
            result.code, result.interrupted = grant.interrupt_code, True
        elif deadline is not None and time.monotonic() >= deadline:
            return timed_out
        return result


def _run_suite(root, suite, levels, changed, seed, sampling, grant, run, announce):
    name = suite['name']
    flaky = levels.get('flaky', 'off') if suite['runner'] in SHUFFLE else 'off'
    shuffled = seed if flaky != 'off' else None
    if shuffled is not None and announce:
        print(t('pg health run %s: seed %d') % (name, shuffled), flush=True)
    full = run(seed=shuffled)
    if full.interrupted or full.error and not full.record:
        return full
    result, problems = flaky_attempt(suite, full, grant, run, announce) if shuffled is not None else (full, [])
    if result.code and not problems:
        return result
    if shuffled is not None:
        result.record.update(seed=shuffled, flaky={name: problems})
    if sampling or levels.get('alone', 'off') != 'off':
        alone = run_alone(root, suite, result, changed, grant, run)
        if alone is not None:
            result.record['alone'] = {name: alone}
    result.code = full.code if flaky == 'block' else 0
    return result
