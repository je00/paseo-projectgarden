# -*- coding: utf-8 -*-
"""内置测试健康的时长产物和本地历史。格式见 spec/times.schema.json。
跑法 times 读取 JSON 或 JUnit XML。实测按仓库最早的根提交归档，同一仓库的检出共用历史。
判忙按实测记录的核数和其他进程的平均用核数；缺少平均用核数时按负载估算。
"""
from collections import defaultdict
import ctypes
import ctypes.util
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from . import oscompat as OS
from . import data_paths as D
from .i18n import translator


t = translator(__name__)

KEEP = 200            # 每套留几趟
TAKEN = 3             # 几趟取中位数
OTHERS = 0.75         # 别人平均用的核超过核数的这么多倍算忙（11-17 在 4 性能核的机器上量的：别人 2.6 核以内测试慢不到 5%，4 核起慢 7% 以上）
BUSY = 1.5            # 没交 others 的：负载平均减 1 超过核数的这么多倍算忙
TIMEOUT = 300         # 单独跑一项最多几秒
DETAILS = ('spawns', 'seed', 'flaky', 'alone', 'twice', 'jobs', 'quota', 'over')
KEYS = ('version', 'times', 'totals', 'cpu', 'cpu_totals', 'cpus', 'load', 'others', 'overlap', 'start', 'end', 'wall') + DETAILS
MAX_SEED = (1 << 63) - 1


def number(v):
    return type(v) is int or isinstance(v, float) and math.isfinite(v)


def fmt(n):
    return repr(round(n, 3)) if isinstance(n, float) else str(n)


# ---------- 交来的一趟 ----------

def empty():
    return {'times': {}, 'totals': {}, 'cpu': {}, 'cpu_totals': {}, 'load': None, 'cpus': None, 'others': None, 'overlap': False,
            'start': None, 'end': None, 'wall': None}


def groups(v, key):
    if not (isinstance(v, dict) and all(isinstance(g, dict) and all(number(x) and x >= 0 for x in g.values()) for g in v.values())):
        raise ValueError(t('{key} must be {{group: {{item: seconds}}}} with nonnegative seconds', key=key))
    return {g: dict(items) for g, items in v.items()}


def sums(v, key, of):
    """各组的合计：写了的照写的，没写的是 of 里这组各项相加。"""
    if not (isinstance(v, dict) and all(number(x) and x >= 0 for x in v.values())):
        raise ValueError(t('{key} must be {{group: seconds}} with nonnegative seconds', key=key))
    out = {g: round(sum(items.values()), 6) for g, items in of.items()}
    out.update(v)
    return out


def from_json(d):
    if not isinstance(d, dict):
        raise ValueError(t('Expected a JSON object'))
    extra = sorted(set(d) - set(KEYS))
    if extra:
        raise ValueError(t('Unknown keys: {items} (see spec/times.schema.json)', items=t(', ').join(extra)))
    if 'times' not in d:
        raise ValueError(t('Missing times'))
    version = d.get('version', 1)
    if type(version) is not int or version not in (1, 2) or version == 1 and any(key in d for key in DETAILS):
        raise ValueError(t('Timing version must be 1 or 2. Use version 2 for run observations'))
    run = empty()
    run['times'] = groups(d['times'], 'times')
    run['cpu'] = groups(d.get('cpu', {}), 'cpu')
    run['totals'] = sums(d.get('totals', {}), 'totals', run['times'])
    run['cpu_totals'] = sums(d.get('cpu_totals', {}), 'cpu_totals', run['cpu'])
    if 'load' in d:
        if not (isinstance(d['load'], list) and d['load'] and all(number(x) and x >= 0 for x in d['load'])):
            raise ValueError(t('load must be a list of load samples, for example [1.2, 3.4]'))
        run['load'] = list(d['load'])
    if 'cpus' in d:
        if not (isinstance(d['cpus'], int) and not isinstance(d['cpus'], bool) and d['cpus'] >= 1):
            raise ValueError(t('cpus must be a core count of at least 1'))
        run['cpus'] = d['cpus']
    if 'others' in d:
        if not number(d['others']):
            raise ValueError(t('others must be the average cores used by other processes during the run'))
        run['others'] = max(0, d['others'])        # 量出来略小于 0 是计数的颗粒，当 0
    if not isinstance(d.get('overlap', False), bool):
        raise ValueError(t('overlap must be true or false'))
    run['overlap'] = d.get('overlap', False)
    for k in ('start', 'end', 'wall'):
        if k in d:
            if not number(d[k]) or (k == 'wall' and d[k] < 0):
                raise ValueError(t('{k} must be numeric', k=k))
            run[k] = d[k]
    if version == 2:
        run['version'] = version
        for key in ('jobs', 'quota'):
            if key in d:
                if type(d[key]) is not int or d[key] < 1:
                    raise ValueError(t('{key} must be a count of at least 1', key=key))
                run[key] = d[key]
        if 'over' in d:
            if type(d['over']) is not bool:
                raise ValueError(t('over must be true or false'))
            run['over'] = d['over']
        for key in ('flaky', 'alone', 'twice'):
            if key in d:
                value = d[key]
                if not isinstance(value, dict) or not all(isinstance(items, list) and all(isinstance(x, str) for x in items)
                                                         for items in value.values()):
                    raise ValueError(t('{key} must be {{suite: [item]}}', key=key))
                run[key] = value
        if 'spawns' in d:
            spawns = groups(d['spawns'], 'spawns')
            if any(type(n) is not int for items in spawns.values() for n in items.values()):
                raise ValueError(t('spawns must map suites to item counts'))
            run['spawns'] = spawns
        if 'seed' in d:
            if type(d['seed']) is not int or not 1 <= d['seed'] <= MAX_SEED:
                raise ValueError(t('seed must be an integer between 1 and {MAX_SEED:d}', MAX_SEED=MAX_SEED))
            run['seed'] = d['seed']
    return run


def from_junit(text):
    """JUnit XML：同一个 classname 的 testcase 相加成 classes 一组（带 file 属性的项写成 <文件>::<classname>），
    带 time 的 testsuite 另成 suites 一组。"""
    try:
        top = ET.fromstring(text)
    except ET.ParseError as e:
        raise ValueError(t('Invalid JSON and invalid XML ({e})', e=e))
    if top.tag not in ('testsuites', 'testsuite'):
        raise ValueError(t('JUnit XML root must be testsuites or testsuite'))
    classes, suites = {}, {}
    try:
        for s in top.iter('testsuite'):
            if s.get('time') is not None and s.get('name'):
                suites[s.get('name')] = round(suites.get(s.get('name'), 0) + float(s.get('time')), 6)
        for c in top.iter('testcase'):
            cls = c.get('classname') or c.get('name') or '?'
            item = '%s::%s' % (c.get('file'), cls) if c.get('file') else cls
            classes[item] = round(classes.get(item, 0) + float(c.get('time') or 0), 6)
    except ValueError:
        raise ValueError(t('JUnit XML time is not numeric'))
    if not classes:
        raise ValueError(t('JUnit XML has no testcase entries'))
    run = empty()
    run['times'] = {'classes': classes}
    if suites:
        run['times']['suites'] = suites
    run['totals'] = sums({}, 'totals', run['times'])
    return run


def parse(text):
    if text.lstrip().startswith('<'):
        return from_junit(text)
    try:
        d = json.loads(text)
    except ValueError as e:
        raise ValueError(t('Invalid JSON ({e})', e=e))
    return from_json(d)


def merge(runs):
    """几份并成一趟：同一项、同一组的合计相加，负载取样接起来，核数取大的，有一份重叠就算重叠，起止取最早最晚。"""
    out = empty()
    grants = set()
    for r in runs:
        for k in ('times', 'cpu'):
            for g, items in r[k].items():
                dst = out[k].setdefault(g, {})
                for item, v in items.items():
                    dst[item] = round(dst.get(item, 0) + v, 6)
        for k in ('totals', 'cpu_totals'):
            for g, v in r[k].items():
                out[k][g] = round(out[k].get(g, 0) + v, 6)
        if r['load'] is not None:
            out['load'] = (out['load'] or []) + r['load']
        for k, f in (('cpus', max), ('others', max), ('start', min), ('end', max), ('wall', max)):
            if r[k] is not None:
                out[k] = r[k] if out[k] is None else f(out[k], r[k])
        out['overlap'] = out['overlap'] or r['overlap']
        if r.get('version') == 2:
            out['version'] = 2
        if 'jobs' in r or 'quota' in r:
            grants.add((r.get('jobs'), r.get('quota')))
        if 'over' in r:
            out['over'] = out.get('over', False) or r['over']
        if 'seed' in r:
            if 'seed' in out and out['seed'] != r['seed']:
                raise ValueError(t('All parts of a run must use the same seed'))
            out['seed'] = r['seed']
        for key in ('flaky', 'alone', 'twice'):
            if key in r:
                dst = out.setdefault(key, {})
                for suite, items in r[key].items():
                    dst[suite] = sorted(set(dst.get(suite, ())) | set(items))
        if 'spawns' in r:
            dst = out.setdefault('spawns', {})
            for suite, items in r['spawns'].items():
                combined = dst.setdefault(suite, {})
                for item, n in items.items():
                    combined[item] = combined.get(item, 0) + n
    if len(grants) == 1:
        jobs, quota = grants.pop()
        out.update((key, value) for key, value in (('jobs', jobs), ('quota', quota)) if value is not None)
    return out


def read_all(texts):
    """几份交来的（JSON 或 JUnit XML 的原文）-> 并好的一趟；不合约定抛 ValueError。没写负载、核数的留 None，存的时候取。"""
    return merge([parse(t) for t in texts])


# ---------- 这台机器 ----------

_LOADS = []


def load_now():
    """1 分钟负载；PG_HEALTH_LOAD 给了就按它（测试用）。"""
    env = os.environ.get('PG_HEALTH_LOAD')
    if env:
        if not _LOADS:
            _LOADS.extend(float(x) for x in env.split(','))
        return _LOADS.pop(0) if len(_LOADS) > 1 else _LOADS[0]
    if not OS.WINDOWS:
        try:
            return os.getloadavg()[0]
        except (AttributeError, OSError):
            pass
    return None


def _sysctl_cores(name):
    try:
        p = subprocess.run(['sysctl', '-n', name], capture_output=True, text=True, timeout=5)
        n = int(p.stdout.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return n if n > 0 else None


def perf_cores():
    """macOS 上的性能核数（hw.perflevel0.physicalcpu）；读不到是 None。"""
    return None if OS.WINDOWS else _sysctl_cores('hw.perflevel0.physicalcpu')


def physical_cores():
    """没有性能核数时供额度使用。Linux 按 CPU 插槽和物理核编号合并同核的线程。"""
    if OS.WINDOWS:
        return OS.windows_cpu_count(physical=True)
    if sys.platform == 'darwin':
        return _sysctl_cores('hw.physicalcpu')
    if sys.platform != 'linux':
        return None
    try:
        with open('/proc/cpuinfo', encoding='utf-8', errors='replace') as info:
            processors = info.read().split('\n\n')
    except OSError:
        return None
    cores = set()
    for processor in processors:
        fields = {key.strip(): value.strip() for key, _, value in
                  (line.partition(':') for line in processor.splitlines())}
        if 'processor' in fields:
            socket, core = fields.get('physical id'), fields.get('core id')
            if not socket or not core:
                return None
            cores.add((socket, core))
    return len(cores) or None


def logical_cores():
    return (OS.windows_cpu_count() if OS.WINDOWS else None) or os.cpu_count() or 1


def cpus_now(perf=perf_cores):
    """判忙用的核数：PG_HEALTH_CPUS（测试用）> 性能核数 > 全部核数。大小核的芯片上负载均值看不出测试被挤到能效核上，
    按全部核数判会把这种慢当成不忙。"""
    return int(os.environ.get('PG_HEALTH_CPUS') or perf() or logical_cores())


def busy(run):
    """判忙只看别人：交了 others 的按它；没交的拿负载取样的平均数减 1（这趟自己）。负载会把几段同时跑的检查自己算进去，
    1 分钟负载还滞后，只作兜底。"""
    if run.get('over'):
        return True
    cpus = run.get('cpus') or 1
    if number(run.get('others')):
        return run['others'] > OTHERS * cpus + 1e-9
    loads = run.get('load') or [0]
    return sum(loads) / float(len(loads)) - 1 > BUSY * cpus + 1e-9


def cpu_counters():
    """全机忙的 CPU 累计计数 -> (各项计数, 回绕的模, 每秒格数)；读不到是 None。macOS：host_statistics(HOST_CPU_LOAD_INFO) 的
    user、system、nice（32 位，会回绕）；Linux：/proc/stat 第一行的 user、nice、system、irq、softirq、steal。"""
    if OS.WINDOWS:
        return OS.windows_cpu_counters()
    hz = os.sysconf('SC_CLK_TCK')
    try:
        if os.path.exists('/proc/stat'):
            with open('/proc/stat') as f:
                v = [int(x) for x in f.readline().split()[1:9]]
            return (v[0], v[1], v[2], v[5], v[6], v[7]), 2 ** 64, hz
        libc = ctypes.CDLL(ctypes.util.find_library('c'))
        libc.mach_host_self.restype = ctypes.c_uint
        buf, n = (ctypes.c_uint * 4)(), ctypes.c_uint(4)
        if libc.host_statistics(libc.mach_host_self(), 3, buf, ctypes.byref(n)) != 0:
            return None
        return (buf[0], buf[1], buf[3]), 2 ** 32, hz
    except (OSError, AttributeError, ValueError, IndexError):
        return None


def cpu_between(a, b):
    """两次 cpu_counters() 之间全机忙了多少核秒（各项各自按模取差，回绕了照算）。"""
    return sum((y - x) % a[1] for x, y in zip(a[0], b[0])) / float(a[2])


# ---------- 历史 ----------

def git(root, *args):
    p = subprocess.run(['git', '-C', root] + list(args), capture_output=True, encoding='utf-8', errors='replace')
    if p.returncode:
        raise RuntimeError(t('git %s: %s') % (' '.join(args), (p.stderr or p.stdout).strip()[-300:]))
    return p.stdout


def write_json(path, d):
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False)
    OS.replace(path + '.tmp', path)


def history_key(root, head):
    roots = sorted((int(ct), h) for ct, h in (l.split() for l in git(root, 'log', '--max-parents=0', '--format=%ct %H', head)
                                               .splitlines() if l.strip()))
    return roots[0][1][:12]


def suite_bucket(run):
    if not run or run.get('version') != 2 or not isinstance(run.get('suite_tree'), dict):
        return None
    totals = run.get('cpu_totals')
    if not isinstance(totals, dict) or len(totals) != 1 or not number(run.get('at')) or not isinstance(run.get('id'), str):
        return None
    return next(iter(totals))


class History:
    """一个项目的本地测试健康跑次。"""

    def __init__(self, root, head, top=None):
        self.root, self.head = root, head
        self.key = history_key(root, head)
        if top:
            self.dir = os.path.join(top, self.key)
            self.lock = os.path.join(str(top).rstrip(os.sep) + '-locks', self.key)
        else:
            self.dir = str(D.store_path('machine', D.HEALTH_TIMES, self.key))
            self.lock = str(D.store_path('machine', D.HEALTH_TIMES + '-locks', self.key))

    def names(self):
        try:
            return sorted(n for n in os.listdir(self.dir) if n.endswith('.json'))
        except FileNotFoundError:
            return []

    def read(self, name):
        try:
            with open(os.path.join(self.dir, name), encoding='utf-8') as f:
                d = json.load(f)
            return d if isinstance(d, dict) else None
        except (OSError, ValueError):
            return None

    def store(self, run, dirty, stamp='', *, suite_tree, sample=None):
        """存一趟实测。stamp 区分数据恰好相同的独立跑次。时间段交叠的两趟都标记为重叠。"""
        os.makedirs(self.dir, exist_ok=True)
        os.makedirs(os.path.dirname(self.lock), exist_ok=True)
        with OS.open_lock(self.lock) as lock:
            OS.lock_file(lock)
            return self._store(run, dirty, stamp, suite_tree, sample)

    def _store(self, run, dirty, stamp, suite_tree, sample):
        hashes = json.dumps([run, suite_tree, bool(dirty), self.head, stamp, sample], sort_keys=True)
        ident = hashlib.sha1(hashes.encode('utf-8')).hexdigest()[:12]
        rec = dict(run, id=ident, commit=self.head, dirty=bool(dirty), at=time.time(), suite_tree=suite_tree)
        existing, buckets = [], defaultdict(list)
        for name in self.names():
            other = self.read(name)
            bucket = suite_bucket(other)
            if bucket is None:
                os.remove(os.path.join(self.dir, name))
                continue
            buckets[bucket].append((other['at'], name))
            existing.append((name, other))
        previous = next((other for _, other in existing if other['id'] == ident), None)
        if previous is not None:
            return previous
        if sample:
            rec['sample'] = sample
        if rec['load'] is None and (load := load_now()) is not None:
            rec['load'] = [round(load, 2)]
        if rec['cpus'] is None:
            rec['cpus'] = cpus_now()
        if number(rec['start']) and number(rec['end']):
            for name, other in existing:
                if number(other.get('start')) and number(other.get('end')) \
                        and other['start'] < rec['end'] and rec['start'] < other['end']:
                    rec['overlap'] = True
                    if not other.get('overlap'):
                        other['overlap'] = True
                        write_json(os.path.join(self.dir, name), other)
        name = '%s-%s-%s.json' % (time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()), self.head[:10], ident)
        write_json(os.path.join(self.dir, name), rec)
        buckets[suite_bucket(rec)].append((rec['at'], name))
        for bucket in buckets.values():
            for _, old in sorted(bucket)[:-KEEP]:
                os.remove(os.path.join(self.dir, old))
        return rec

    def standard_runs(self):
        """Read fingerprinted runs, tagging commits reachable from this head."""
        records = [run for name in self.names() if suite_bucket(run := self.read(name)) is not None]
        if not records:
            return []
        ancestors = set(git(self.root, 'rev-list', self.head).splitlines())
        for run in records:
            run['ancestor'] = run.get('commit') in ancestors
        return sorted(records, key=lambda run: run['at'], reverse=True)


def summary(timing, *, date_of):
    """pg health --runs：按生效时区的日期统计跑次，列出忙、重叠和可用于评估的趟数。"""
    days, total = {}, {'n': 0, 'busy': 0, 'overlap': 0, 'calm': 0}
    for name in timing.names():
        r = timing.read(name)
        if suite_bucket(r) is None:
            continue
        kind = 'overlap' if r.get('overlap') else 'busy' if busy(r) else 'calm'
        day = date_of(r['at']).isoformat()
        for c in (days.setdefault(day, dict.fromkeys(total, 0)), total):
            c['n'] += 1
            c[kind] += 1
    cpus = cpus_now()
    pct = lambda k: t('%d (%d%%)') % (total[k], round(total[k] * 100.0 / total['n'])) if total['n'] else '0'
    return ([t(
        'Local timing uses {cpus:d} performance cores. A run is busy when others average more than {OTHERS:g} cores, or load '
        'minus one exceeds {BUSY:g} without others. Each run uses its recorded core count',
        cpus=cpus, OTHERS=OTHERS * cpus, BUSY=BUSY * cpus,
    )]
            + [t(
                '{d}  {n:d} runs: {busy:d} busy, {overlap:d} overlapping, {calm:d} usable',
                d=d, n=c['n'], busy=c['busy'], overlap=c['overlap'], calm=c['calm'],
            ) for d, c in sorted(days.items())]
            + [t(
                '{n:d} timing runs (latest {KEEP:d} per suite): {pct} busy, {pct2} overlapping, {pct3} usable',
                n=total['n'], KEEP=KEEP, pct=pct('busy'), pct2=pct('overlap'), pct3=pct('calm'),
            )])


def median(vals):
    return round(statistics.median(vals), 3)
