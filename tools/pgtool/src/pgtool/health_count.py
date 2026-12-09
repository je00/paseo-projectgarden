# -*- coding: utf-8 -*-
"""pg health 的数法：路径模式怎么认，一个指标怎么数（行数、比值、正则名单、命令）-> measure() 的结果。不比，不读基线。
health.py 调 measure、tracked；test_spec 拿 glob_match、measure 对样例。只量自家的行在 health_own。"""
from io import BytesIO
import json
import os
import re
import subprocess

from . import health_own as O
from .health_times import number
from .i18n import translator


t = translator(__name__)

CMD_TIMEOUT = 300


# ---------- 路径模式 ----------

_GLOBS = {}


def glob_re(pattern):
    """路径模式 -> 正则，对仓库根的相对路径整串比：* 和 ? 不跨 /，**/ 是零层或几层目录，结尾的 /** 是下面所有文件，别的字照字面。"""
    rx = _GLOBS.get(pattern)
    if rx is None:
        out, i = [], 0
        while i < len(pattern):
            if pattern.startswith('**/', i):
                out.append('(?:.*/)?')
                i += 3
            elif pattern.startswith('**', i):
                out.append('.*')
                i += 2
            elif pattern[i] == '*':
                out.append('[^/]*')
                i += 1
            elif pattern[i] == '?':
                out.append('[^/]')
                i += 1
            else:
                out.append(re.escape(pattern[i]))
                i += 1
        rx = _GLOBS[pattern] = re.compile(''.join(out) + r'\Z', re.S)
    return rx


def glob_match(pattern, path):
    return bool(glob_re(pattern).match(path))


def any_match(patterns, path):
    return any(glob_match(g, path) for g in patterns or ())


# ---------- 怎么数 ----------

def tracked(root):
    """算得上的文件：跟踪的加没忽略的新文件（.gitignore 照认），工作区里删了的、链接、子模块不算。相对仓库根，排好序。"""
    out = subprocess.run(['git', '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
                         capture_output=True, check=True).stdout
    files = set()
    for raw in out.split(b'\0'):
        rel = raw.decode('utf-8', 'surrogateescape')
        p = os.path.join(root, rel)
        if rel and os.path.isfile(p) and not os.path.islink(p):
            files.add(rel)
    return sorted(files)


def text_of(root, rel):
    """文件的字节；读不了或是二进制（开头 8KB 里有 NUL）返回 None。"""
    try:
        with open(os.path.join(root, rel), 'rb') as f:
            data = f.read()
    except OSError:
        return None
    return None if is_binary(data) else data


def is_binary(data):
    return b'\0' in data[:8192]


def line_count(data):
    return data.count(b'\n') + (1 if data and not data.endswith(b'\n') else 0)


def pick(files, how):
    return [f for f in files if any_match(how['files'], f) and not any_match(how.get('exclude'), f)]


def package_of(rel, patterns):
    """文件归哪个包：从最深的上层目录往上找，第一个对得上包模式的；模式写 "." 是整个仓库。"""
    parts = rel.split('/')[:-1]
    for k in range(len(parts), 0, -1):
        d = '/'.join(parts[:k])
        if any_match(patterns, d):
            return d
    return '.' if '.' in patterns else None


def regular_blobs(root, commit):
    out = subprocess.run(['git', '-C', root, 'ls-tree', '-r', '-z', commit],
                         capture_output=True, check=True, timeout=60).stdout
    blobs = {}
    for row in out.split(b'\0'):
        if row:
            meta, path = row.split(b'\t', 1)
            mode, _, oid = meta.split()
            if mode in (b'100644', b'100755'):
                blobs[path.decode('utf-8', 'surrogateescape')] = oid
    return blobs


def text_blobs(root, oids):
    if not oids:
        return
    out = subprocess.run(['git', '-C', root, 'cat-file', '--batch'], input=b'\n'.join(oids) + b'\n',
                         capture_output=True, check=True, timeout=60).stdout
    with BytesIO(out) as stream:
        for oid in oids:
            header = stream.readline().split()
            if len(header) == 3 and header[:2] == [oid, b'blob']:
                data = stream.read(int(header[2]))
                if stream.read(1) == b'\n':
                    if not is_binary(data):
                        yield oid, data
                    continue
            raise ValueError(t('Cannot read test blob {oid}', oid=oid.decode('ascii')))


def measure_fork_tests(root, ctx, how, *, suite=None):
    """按当前规则量分叉点的测试行。how 是 count.ratio，内置测试套传自己的文件模式和套名。"""
    if not ctx.get('mb') or ctx.get('changed') is None:
        return None
    own = ctx['fork_own']
    if ctx['own'] is not None and own is None:
        return None
    if 'fork_files' not in ctx:
        ctx['fork_files'] = regular_blobs(root, ctx['mb'])
    blobs = ctx['fork_files']
    matches = {}
    for rel in pick(own.lines if own is not None else blobs, how):
        if rel not in blobs:
            continue
        item = suite
        if suite is None and any_match(how['tests'], rel):
            item = package_of(rel, how['packages'])
        if item is not None:
            matches.setdefault(blobs[rel], []).append((rel, item))
    totals = {}
    for oid, data in text_blobs(root, sorted(matches)):
        # 在派生仓库，blob 只用于识别二进制，行数始终取自家的行。
        full_count = line_count(data) if own is None else 0
        for rel, item in matches[oid]:
            count = full_count if own is None else own.count(rel)
            totals[item] = totals.get(item, 0) + count
    return totals


def result(values, tests=None, unmeasured=''):
    return {'values': values, 'tests': tests, 'unmeasured': unmeasured}


def run_cmd(root, cmd, own=None, variables=None):
    """跑数法命令。配了 upstream 时给它 PG_HEALTH_UPSTREAM（上游标签的提交）、PG_HEALTH_UPSTREAM_TREE（拼上 subtree 的上游树）、
    PG_HEALTH_OWN（一行一个有自家的行的文件），{项: 数} 里是路径却没有自家的行的项筛掉；名单命令自己筛。"""
    try:
        with O.cmd_env(own) as env:
            if variables:
                env = dict(env or os.environ, **variables)
            p = subprocess.run(cmd, shell=True, cwd=root, capture_output=True, encoding='utf-8', errors='replace',
                               timeout=CMD_TIMEOUT, env=env)
    except subprocess.TimeoutExpired:
        return result(None, unmeasured=t('Command timed out after {CMD_TIMEOUT:d} seconds', CMD_TIMEOUT=CMD_TIMEOUT))
    if p.returncode:
        tail = (p.stderr.strip() or p.stdout.strip()).splitlines()[-1:]
        return result(None, unmeasured=t(
            'Command exited with status {p:d}{value}',
            p=p.returncode, value=(t(': ') + tail[0][-200:]) if tail else '',
        ))
    try:
        out = json.loads(p.stdout)
    except ValueError:
        return result(None, unmeasured=t('Command output is not JSON'))
    if isinstance(out, list) or (isinstance(out, dict) and all(v is None or number(v) for v in out.values())):
        if own is not None and isinstance(out, dict):
            out = {k: v for k, v in out.items() if own.keep(k)}
        return result(out)
    return result(None, unmeasured=t('Command output must be an item-to-number object or a list'))


def measure(root, cnt, files=None, own=None, variables=None):
    """数一个指标 -> {'values': {项: 数或 None} 或名单, 'tests': 比值的 {包: 测试行}（别的是 None）, 'unmeasured': 量不到的原因或 ''}。
    own 是 health_own.Own（配了 upstream）：行数、比值数自家的行，正则名单只在自家的行上找。"""
    if 'cmd' in cnt:
        return run_cmd(root, cnt['cmd'], own, variables)
    files = tracked(root) if files is None else files
    if own is not None:
        files = [f for f in files if f in own.lines]
    if 'lines' in cnt:
        how, values = cnt['lines'], {}
        for rel in pick(files, how):
            data = text_of(root, rel)
            if data is not None:
                values[rel] = own.count(rel) if own else line_count(data)
        return result(values)
    if 'ratio' in cnt:
        how, tests, code = cnt['ratio'], {}, {}
        for rel in pick(files, how):
            pkg, data = package_of(rel, how['packages']), text_of(root, rel)
            if pkg is None or data is None:
                continue
            side, other = (tests, code) if any_match(how['tests'], rel) else (code, tests)
            side[pkg] = side.get(pkg, 0) + (own.count(rel) if own else line_count(data))
            other.setdefault(pkg, 0)
        return result({p: round(tests[p] / float(max(1, code[p])), 3) for p in tests}, tests=tests)
    how = cnt['regex']
    rx = re.compile(how['pattern'])
    unless = re.compile(how['unless']) if how.get('unless') else None
    found = []
    for rel in pick(files, how):
        data = text_of(root, rel)
        mine = set(own.lines[rel]) if own else None
        for i, line in enumerate((data or b'').decode('utf-8', 'replace').split('\n'), 1):
            if mine is not None and i not in mine:
                continue
            if rx.search(line) and not (unless and unless.search(line)):
                found.append('%s:%d' % (rel, i))
    return result(found)
