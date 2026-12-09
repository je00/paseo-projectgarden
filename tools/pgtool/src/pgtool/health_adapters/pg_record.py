"""Python 测试适配器共用的进程内记录。由跑法注入，不依赖 pgtool 或测试框架。"""
from collections import Counter, defaultdict
from contextlib import contextmanager
import inspect
import json
import os
import random
import sys
import time

try:
    import resource
except ImportError:
    resource = None

OUT = os.environ.get('PG_HEALTH_DIR')
ROOT = os.environ.get('PG_HEALTH_ROOT', os.getcwd())
ONLY = os.environ.get('PG_HEALTH_ONLY')
SEED = os.environ.get('PG_HEALTH_SEED')
SPAWN = {'subprocess.Popen', 'os.system', 'os.posix_spawn', 'os.fork', 'os.forkpty', 'os.spawn', 'os.exec'}


def relative(path):
    return os.path.relpath(os.path.realpath(path), os.path.realpath(ROOT)).replace(os.sep, '/')


def selected(item):
    return not ONLY or item == ONLY or item.startswith(ONLY + '::')


def ordered(tests, key):
    if not (ONLY or SEED):
        return tests
    groups = defaultdict(list)
    for test in tests:
        item = key(test)
        if selected(item):
            groups[item].append(test)
    names = list(groups)
    if SEED:
        random.Random(int(SEED)).shuffle(names)
    return [test for name in names for test in groups[name]]


class Recorder:
    def __init__(self, runner):
        self.runner = runner
        self.wall, self.cpu, self.spawns = Counter(), Counter(), Counter()
        self.executed, self.failed, self.definitions = Counter(), set(), defaultdict(list)
        self.children = 0
        self.frames = []
        self.complete = False
        sys.addaudithook(self.audit)

    def audit(self, event, args):
        if event in SPAWN:
            self.children += 1

    def now(self):
        if resource is None:
            return time.monotonic(), self.children
        own = resource.getrusage(resource.RUSAGE_SELF)
        child = resource.getrusage(resource.RUSAGE_CHILDREN)
        return time.monotonic(), self.children, own.ru_utime + own.ru_stime + child.ru_utime + child.ru_stime

    def add(self, item, elapsed):
        for counts, value in zip((self.wall, self.spawns, self.cpu), elapsed):
            counts[item] += max(value, 0)

    @contextmanager
    def span(self, item):
        start = self.now()
        nested = [0] * len(start)
        self.frames.append(nested)
        try:
            yield
        finally:
            self.frames.pop()
            elapsed = [end - start for end, start in zip(self.now(), start)]
            self.add(item, [a - b for a, b in zip(elapsed, nested)])
            if self.frames:
                parent = self.frames[-1]
                for i, value in enumerate(elapsed):
                    parent[i] += value

    def seen(self, item, test, identity):
        self.executed[item] += 1
        method = inspect.unwrap(test)
        code = getattr(method, '__code__', None)
        if code and os.path.isfile(code.co_filename):
            self.definitions[f'{relative(code.co_filename)}:{code.co_firstlineno}'].append(identity)

    def dump(self):
        if not OUT or not (self.wall or self.failed):
            return
        record = {'wall': self.wall, 'cpu': self.cpu, 'spawns': self.spawns,
                  'executed': self.executed, 'failed': sorted(self.failed), 'definitions': self.definitions,
                  'complete': self.complete, 'runtime': '%d.%d' % sys.version_info[:2]}
        with open(os.path.join(OUT, '%s-%d.json' % (self.runner, os.getpid())), 'w', encoding='utf-8') as stream:
            json.dump(record, stream, ensure_ascii=False)
