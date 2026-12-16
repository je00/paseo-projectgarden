# -*- coding: utf-8 -*-
"""本机并行额度。系统锁判占用，文件里的进程号只用于认嵌套和显示。"""
import argparse
from contextlib import contextmanager, ExitStack
from dataclasses import dataclass, field
from functools import lru_cache
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import time

from . import data_paths as D
from . import oscompat as OS
from .health_times import cpus_now, perf_cores, physical_cores
from .i18n import translator

t = translator(__name__)

USAGE = 'Usage: pg quota [--json] | pg quota set <positive-integer|default> | pg quota run [--max N] -- <command…>'
SLOT = re.compile(r'(slot|over)-([1-9]\d*)')
HOLDER_FORMAT = b'%20d %20d\n'
HOLDER_SIZE = len(HOLDER_FORMAT % (0, 0))
WAIT = 15 * 60
TERM_WAIT = 10


def help_text():
    return t(USAGE)


@lru_cache(maxsize=1)
def _hardware_cores():
    return perf_cores() or physical_cores()


def default_limit():
    return cpus_now(perf=_hardware_cores)


def _settings_path():
    return D.store_path('config', D.MACHINE_SETTINGS)


def _settings(*, read_only=False):
    try:
        path = D.store_path('config', D.MACHINE_SETTINGS) if read_only else _settings_path()
        data = json.loads(path.read_text(encoding='utf-8'))
    except (FileNotFoundError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _configured(*, read_only=False):
    value = _settings(read_only=read_only).get('quota')
    return value if type(value) is int and value > 0 else None


def limit():
    return _configured() or default_limit()


def _directory():
    return D.store_path('machine', D.QUOTA)


def _lock(path, *, shared=False, blocking=False):
    file = OS.open_lock(path, write=not shared, binary=True)
    try:
        OS.lock_file(file, shared=shared, blocking=blocking)
    except BlockingIOError:
        file.close()
        return None
    except BaseException:
        file.close()
        raise
    return file


def _write(file, pid, session=0):
    OS.write_at_start(file, HOLDER_FORMAT % (pid, session))


def _holder(path):
    try:
        with OS.open_lock(path, write=False, binary=True) as source:
            # 无缓冲文件的 readline 会逐字节读，换人时可能拼出祖先 PID。与写入一样整条读一次。
            record = source.read(HOLDER_SIZE)
        if len(record) != HOLDER_SIZE or not record.endswith(b'\n'):
            return 0, 0
        pid, session = map(int, record.split())
    except (FileNotFoundError, ValueError):
        pid, session = 0, 0
    return pid, session


def _paths(directory):
    ordinary, overflow = {}, {}
    try:
        paths = list(directory.iterdir())
    except FileNotFoundError:
        return ordinary, overflow
    for path in paths:
        match = SLOT.fullmatch(path.name)
        if match:
            files = ordinary if match[1] == 'slot' else overflow
            files[int(match[2])] = path
    return ordinary, overflow


def _occupied(paths):
    busy = {}
    for path in paths:
        try:
            file = _lock(path, shared=True)
        except FileNotFoundError:
            continue
        if file is None:
            busy[path] = _holder(path)
        else:
            file.close()
    return busy


def _positive(text):
    try:
        return max(0, int(text)) or None
    except ValueError:
        return None


@dataclass
class Reservation:
    jobs: int
    quota: int
    over: bool = False
    files: dict = field(default_factory=dict)
    signals: object = field(default=None, repr=False)

    @property
    def interrupt_code(self):
        return self.signals.code

    def run(self, command, *, timeout=None, account_cpu=False, **options):
        return self.signals.run(self.files.values(), command, timeout, account_cpu, options)


def _nested(busy, ancestors, session, maximum, quota):
    owned = [path for path, (pid, sid) in busy.items()
             if pid > 0 and (pid in ancestors or sid == session or session is None and sid in ancestors)]
    if owned:
        env = _positive(os.environ.get('PG_QUOTA_JOBS', ''))
        count = len(owned)
        return Reservation(min(count, env or count, maximum or count), quota,
                           over=any(path.name.startswith('over-') for path in owned))
    return None


def _round(directory, ancestors, session, maximum, full):
    mutex = _lock(directory / D.QUOTA_LOCK)
    with ExitStack() as check:
        if mutex is not None:
            check.enter_context(mutex)
        quota = limit()
        ordinary, overflow = _paths(directory)
        over = _occupied(overflow.values())
        if mutex is None:
            busy = {**_occupied(ordinary.values()), **over}
            return _nested(busy, ancestors, session, maximum, quota), busy, False
        busy, free = {}, {}
        numbers = sorted(ordinary.keys() | set(range(1, quota + 1)))
        try:
            for number in numbers:
                path = directory / ('slot-%d' % number)
                if number > quota:
                    busy.update(_occupied([path]))
                elif (file := _lock(path)) is None:
                    busy[path] = _holder(path)
                else:
                    free[path] = file
            occupied = {**busy, **over}
            nested = _nested(occupied, ancestors, session, maximum, quota)
            if nested:
                return nested, occupied, True
            wanted = min(maximum or quota, quota)
            count = min(len(free), quota - len(busy), wanted)
            if count <= 0 or full and (count < wanted or over):
                return None, occupied, True
            files = dict(list(free.items())[:count])
            for file in files.values():
                _write(file, os.getpid())
            for path in files:
                del free[path]
            return Reservation(count, quota, files=files), occupied, True
        finally:
            for file in free.values():
                file.close()


def _overflow(directory):
    number = 1
    while True:
        path = directory / ('over-%d' % number)
        if (file := _lock(path)) is not None:
            try:
                _write(file, os.getpid())
                return Reservation(1, limit(), over=True, files={path: file})
            except BaseException:
                file.close()
                raise
        number += 1


def _take(directory, maximum, full, wait):
    started = time.monotonic()
    deadline = started + float(os.environ.get('PG_QUOTA_WAIT_SECONDS', WAIT))
    next_notice = started + 60
    ancestors, session = OS.ancestors(), OS.session_id()
    while True:
        grant, busy, locked = _round(directory, ancestors, session, maximum, full)
        if grant is not None or not wait:
            return grant
        now = time.monotonic()
        if now >= deadline:
            print(t('Quota wait timed out. Starting with one extra slot.'), file=sys.stderr, flush=True)
            return _overflow(directory)
        if now >= next_notice:
            pids = sorted({pid for pid, _ in busy.values() if pid > 0})
            holders = t(', ').join('PID %d' % pid for pid in pids) or t('allocation lock or another process')
            print(t('Waiting for quota held by {holders}', holders=holders), file=sys.stderr, flush=True)
            next_notice = now + 60
        time.sleep(min(0.2 if locked else 0.02, deadline - now))


class _CommandSignals:
    def __init__(self):
        self.code = 0
        self.term_deadline = None
        self.tree = None
        self.pending = []

    def receive(self, signum, _frame):
        if not self.code:
            self.code = 128 + signum
        if self.tree is None:
            self.pending.append(signum)
        else:
            self._forward(signum)

    def _forward(self, signum):
        if self.term_deadline is None:
            self.term_deadline = time.monotonic() + TERM_WAIT
        self.tree.terminate(signum)

    def run(self, files, command, timeout, account_cpu, options):
        with OS.process_tree(command, **options) as process:
            deadline = time.monotonic() + timeout if timeout is not None else None
            self.tree = process
            try:
                for file in files:
                    _write(file, os.getpid(), process.pid)
                for signum in self.pending:
                    self._forward(signum)
                self.pending.clear()
                code = self._wait(process, deadline, timeout)
                return (code, process.cpu_times()) if account_cpu else code
            finally:
                self.tree = None

    def _wait(self, process, deadline, timeout):
        escalated = False
        while True:
            now = time.monotonic()
            if deadline is not None and now >= deadline and not self.code:
                raise subprocess.TimeoutExpired(process.args, timeout)
            if self.term_deadline is not None and now >= self.term_deadline and not escalated:
                process.terminate(force=True)
                escalated = True
            code = process.poll()
            if code is not None:
                if not self.code or not process.alive():
                    return self.code or (code if code >= 0 else 128 - code)
                time.sleep(0.05)
                continue
            try:
                process.wait(timeout=0.05)
            except subprocess.TimeoutExpired:
                pass


@contextmanager
def reserve(maximum=None, *, full=False, wait=True):
    """领一套运行需要的额度。full 要领足请求的份数，限于本机额度。"""
    signals = _CommandSignals()
    with ExitStack() as stack, ExitStack() as files:
        for signum in OS.stop_signals(keyboard=True):
            previous = signal.signal(signum, signals.receive)
            stack.callback(signal.signal, signum, previous)
        directory = _directory()
        directory.mkdir(parents=True, exist_ok=True)
        grant = _take(directory, maximum, full, wait)
        if grant is not None:
            grant.signals = signals
            for file in grant.files.values():
                files.enter_context(file)
                files.callback(_write, file, 0)
        try:
            yield grant
        finally:
            if grant is not None and len(grant.files) > 1:
                # Hold the allocation lock until the entire reservation is returned.
                with _lock(directory / D.QUOTA_LOCK, blocking=True):
                    files.close()


def _status():
    ordinary, overflow = _paths(D.store_path('machine', D.QUOTA))
    slots, over = (_occupied(path for _, path in sorted(files.items())) for files in (ordinary, overflow))
    processes = OS.process_commands() if slots or over else {}

    def describe(files):
        return [{'slot': int(path.name.partition('-')[2]), 'pid': pid or None,
                 'command': processes.get(sid) or processes.get(pid)} for path, (pid, sid) in files.items()]

    default, configured = default_limit(), _configured(read_only=True)
    return {'quota': configured or default, 'default': default, 'configured': configured,
            'slots': describe(slots), 'over': describe(over)}


def _set(value):
    quota = None if value == 'default' else _positive(value)
    if quota is None and value != 'default':
        raise ValueError(t('Quota must be a positive integer or default'))
    path = _settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    directory = _directory()
    directory.mkdir(parents=True, exist_ok=True)
    with _lock(directory / D.QUOTA_LOCK, blocking=True):
        settings = _settings()
        if quota is None:
            settings.pop('quota', None)
        else:
            settings['quota'] = quota
        with tempfile.TemporaryDirectory(prefix='.pg-quota-', dir=path.parent) as directory:
            candidate = Path(directory, path.name)
            candidate.write_text(json.dumps(settings, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            OS.replace(candidate, path)
    default = default_limit()
    print(t('Local parallel quota: {quota} (default)', quota=default) if quota is None
          else t('Local parallel quota: {quota}', quota=quota))
    if quota is not None and quota > default:
        print(t('Note: A quota above the local default can increase CPU time and cause timing checks to fail.'), file=sys.stderr)


def _run(args):
    parser = argparse.ArgumentParser(prog='pg quota run', usage=t('pg quota run [--max N] -- <command…>'))
    parser.add_argument('--max', type=int, metavar='N')
    split = args.index('--') if '--' in args else len(args)
    flags, command = args[:split], args[split + 1:]
    options = parser.parse_args(flags)
    if not command or options.max is not None and options.max < 1:
        parser.error(t('Provide a command after -- and use a positive integer for --max'))
    with reserve(options.max) as grant:
        jobs = str(grant.jobs)
        return grant.run([arg.replace('{jobs}', jobs) for arg in command], env=dict(os.environ, PG_QUOTA_JOBS=jobs))


def main(args):
    if args[:1] == ['run']:
        return _run(args[1:])
    if args[:1] == ['set'] and len(args) == 2:
        return _set(args[1])
    if args not in ([], ['--json']):
        raise ValueError(help_text())
    status = _status()
    if args:
        print(json.dumps(status, ensure_ascii=False))
        return
    print(t('Local parallel quota: {quota} (default: {default})', quota=status['quota'], default=status['default']))
    for key, label in [('slots', t('Slot')), ('over', t('Extra slot'))]:
        for entry in status[key]:
            holder = 'PID %d' % entry['pid'] if entry['pid'] else t('starting')
            print(t('  {label} {slot}: {holder} {command}', label=label, slot=entry['slot'], holder=holder, command=entry['command'] or ''))
