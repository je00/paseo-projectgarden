#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Run pgtool tests and optionally write per-class timings in spec/times.schema.json format.

Usage:
  python3 scripts/tests.py [--jobs N] [--out FILE] [--made FILE] [<item>...]
  python3 scripts/tests.py --left <prefix-list>   # verify no leftovers after process exit

<item>: test health item ID such as tools/pgtool/tests/test_health.py::Options, or test_health.Options.
Explicit items run in a single process. Without items, test classes are sharded across --jobs or
PG_QUOTA_JOBS (defaulting to performance cores, or total cores if unavailable).

--out: written only when all tests pass. Records per-class wall time and CPU time (self + reaped
children, user+sys). Load average is sampled at start, after each test module, and at finish.
Concurrent runs set overlap via shared PID markers. Machine core count is omitted so the engine
evaluates busy state against local performance cores. `others` estimates average cores used by
outside processes: (host busy CPU time - total suite CPU time) / wall time, using
host_statistics(HOST_CPU_LOAD_INFO) on macOS or /proc/stat on Linux (omitted if unreadable).

System Python 3.9 unittest lacks --durations, so each class duration sums setUp..tearDown across
its tests (excluding class/module setup). After each shard, tests/harness.py verifies that every
Project was closed and no pgtest- directories or stray processes remain; any unclosed Project is
closed automatically and fails the run. --made writes each shard's temp prefix so a follow-up
--left check can catch leftovers surviving atexit.

Exit code: 0 if all tests and cleanup checks pass, 1 otherwise.
"""
import argparse
from contextlib import nullcontext
from functools import partial
import json
import os
from pathlib import Path
import resource
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.normpath(os.path.join(HERE, '..', 'tools', 'pgtool'))
TESTS = os.path.join(PKG, 'tests')
PREFIX = 'tools/pgtool/tests/'
RUNNING = os.path.expanduser('~/.cache/projectgarden/tests-running')
SCRIPT = os.path.abspath(__file__)

sys.path.insert(0, os.path.join(PKG, 'src'))
from pgtool.health_times import cpu_between, cpu_counters, perf_cores


def cpu():
    me, kids = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
    return me.ru_utime + me.ru_stime + kids.ru_utime + kids.ru_stime


class Run:
    """State for one test run: per-class timings, load samples, and overlap detection."""

    def __init__(self, worker):
        self.wall, self.cpu, self.load, self.overlap = {}, {}, [], False
        self.owner = str(os.getppid() if worker else os.getpid())
        self.mark = None
        if not worker:
            os.makedirs(RUNNING, exist_ok=True)
            self.mark = Path(RUNNING, self.owner)
            self.mark.touch()
        self.start, self.began, self.cpu0 = time.time(), time.monotonic(), cpu()
        self.machine0 = None if worker else cpu_counters()
        self.sample()

    def sample(self):
        self.load.append(round(os.getloadavg()[0], 2))
        for name in os.listdir(RUNNING):
            if name == self.owner or not name.isdigit():
                continue
            try:
                os.kill(int(name), 0)
                self.overlap = True
            except ProcessLookupError:          # stale marker from a dead process
                try:
                    os.remove(os.path.join(RUNNING, name))
                except OSError:
                    pass
            except PermissionError:
                self.overlap = True

    def include(self, record):
        self.wall.update(record['times']['classes'])
        self.cpu.update(record['cpu']['classes'])
        self.load.extend(record['load'])
        self.overlap |= record['overlap']

    def finish(self):
        self.sample()
        self.end, self.elapsed = time.time(), time.monotonic() - self.began
        self.others = None
        if self.mark is not None:
            machine1 = cpu_counters()
            if self.machine0 and machine1 and self.elapsed > 0:
                # All shards have been waited on, so RUSAGE_CHILDREN includes their reaped children.
                others = cpu_between(self.machine0, machine1) - (cpu() - self.cpu0)
                self.others = round(max(0.0, others / self.elapsed), 2)
            self.mark.unlink(missing_ok=True)

    def record(self):
        r = lambda d: {k: round(v, 3) for k, v in sorted(d.items())}
        rec = {'version': 1, 'times': {'classes': r(self.wall)}, 'cpu': {'classes': r(self.cpu)}, 'load': self.load,
               'overlap': self.overlap, 'start': round(self.start, 3), 'end': round(self.end, 3),
               'wall': round(self.elapsed, 3)}
        if self.others is not None:
            rec['others'] = self.others
        return rec


class Timed(unittest.TextTestResult):
    def __init__(self, run, *args):
        super().__init__(*args)
        self.run = run
        self.module = None

    def startTest(self, test):
        cls = type(test)
        if self.module is not None and cls.__module__ != self.module:
            self.run.sample()                  # finished a test module
        self.module = cls.__module__
        self._began = (time.monotonic(), cpu())
        super().startTest(test)

    def stopTest(self, test):
        super().stopTest(test)
        cls = type(test)
        item = PREFIX + cls.__module__.replace('.', '/') + '.py::' + cls.__name__
        self.run.wall[item] = self.run.wall.get(item, 0) + (time.monotonic() - self._began[0])
        self.run.cpu[item] = self.run.cpu.get(item, 0) + (cpu() - self._began[1])


def name_of(item):
    """Convert a test health file-and-class item to its unittest name."""
    if '::' in item:
        path, cls = item.split('::', 1)
        path = path[len(PREFIX):] if path.startswith(PREFIX) else os.path.basename(path)
        module = path[:-3].replace('/', '.')
        return module if cls == '(module)' else module + '.' + cls
    if item.startswith(PREFIX) and item.endswith('.py'):
        return item[len(PREFIX):-3].replace('/', '.')
    return item


def cases(suite):
    for test in suite:
        if isinstance(test, unittest.TestSuite):
            yield from cases(test)
        else:
            yield test


def split_suite(suite, jobs):
    classes = {}
    for case in cases(suite):
        classes.setdefault(type(case), []).append(case.id())
    shards = [[] for _ in range(min(jobs, len(classes)))]
    for i, tests in enumerate(classes.values()):
        shards[i % len(shards)].extend(tests)
    return shards


def run_suite(run, suite):
    import harness
    result = unittest.TextTestRunner(stream=sys.stderr, resultclass=partial(Timed, run)).run(suite)
    unclosed, left = harness.close_all(), harness.leftovers()
    for d in unclosed:
        sys.stderr.write('Unclosed temporary project (Project.close() not called; closed automatically): %s\n' % d)
    for x in left:
        sys.stderr.write('Leftover after test run: %s\n' % x)
    return result.wasSuccessful() and not (unclosed or left)


def run_shards(run, shards, made):
    from harness import mine, stop_group

    with tempfile.TemporaryDirectory(prefix='pg-test-shards-') as tmp:
        workers = []
        try:
            for i, tests in enumerate(shards, 1):
                out, log = Path(tmp, f'{i}.json'), Path(tmp, f'{i}.log')
                with log.open('wb') as stream:
                    proc = subprocess.Popen([sys.executable, SCRIPT, '--worker', '--out', str(out), *tests],
                                            stdout=stream, stderr=subprocess.STDOUT, start_new_session=True)
                workers.append((proc, out, log))
                if made is not None:
                    print(mine(proc.pid), file=made, flush=True)
            results = []
            for i, (proc, out, log) in enumerate(workers, 1):
                code = proc.wait()
                problem = ''
                if code:
                    problem = f'exit code {code}'
                elif out.is_file():
                    run.include(json.loads(out.read_text(encoding='utf-8')))
                else:
                    problem = 'missing timing record'
                results.append((i, log, problem))
            passed = not any(problem for _, _, problem in results)
            for i, log, problem in results:
                if passed or problem:
                    detail = f' failed ({problem})' if problem else ''
                    print(f'Shard {i}/{len(shards)}{detail}:', file=sys.stderr)
                    sys.stderr.write(log.read_text(encoding='utf-8', errors='replace'))
            return passed
        finally:
            for proc, _, _ in workers:
                if proc.poll() is None:
                    stop_group(proc)


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--jobs', type=int)
    parser.add_argument('--out')
    parser.add_argument('--made')
    parser.add_argument('--left')
    parser.add_argument('--worker', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('items', nargs='*')
    args = parser.parse_intermixed_args(argv)
    if args.jobs is not None and args.jobs < 1:
        parser.error('--jobs must be at least 1')
    # Consume outer quota for sharding; temporary projects spawned by tests acquire their own.
    quota = os.environ.pop('PG_QUOTA_JOBS', '')
    sys.path.insert(0, TESTS)
    if args.left is None:
        os.chdir(PKG)
    import harness                               # cleans stale temp dirs from killed runs on import
    if args.left is not None:
        left = [item for prefix in args.left.splitlines() if prefix for item in harness.leftovers(prefix)]
        for item in left:
            print(f'Leftover after test process exit: {item}', file=sys.stderr)
        return int(bool(left))

    run = Run(args.worker)
    try:
        loader = unittest.TestLoader()
        if args.items:
            suite = loader.loadTestsFromNames([name_of(item) for item in args.items])
            shards = []
        else:
            suite = loader.discover(TESTS, top_level_dir=TESTS)
            jobs = args.jobs or (int(quota) if quota.isdecimal() else 0) or perf_cores() or os.cpu_count() or 1
            shards = split_suite(suite, jobs) if jobs > 1 and not loader.errors else []
        with open(args.made, 'w', encoding='utf-8') if args.made else nullcontext() as made:
            if len(shards) > 1:
                passed = run_shards(run, shards, made)
            else:
                if made is not None:
                    print(harness.mine(), file=made, flush=True)
                passed = run_suite(run, suite)
    finally:
        run.finish()

    rec = run.record()
    if not args.worker:
        print('%d test classes, serial sum %.1fs (CPU %.1fs), wall %.1fs, others avg %s cores, max load %s%s'
              % (len(run.wall), sum(run.wall.values()), sum(run.cpu.values()), rec['wall'],
                 rec.get('others', '?'), max(rec['load']), ', overlapping run detected' if rec['overlap'] else ''),
              file=sys.stderr)
    if args.out and passed:
        with open(args.out + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(rec, f, ensure_ascii=False, indent=1)
        os.replace(args.out + '.tmp', args.out)
    return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
