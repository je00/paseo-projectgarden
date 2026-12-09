# -*- coding: utf-8 -*-
"""计划校验、代码仓域文档的 Git 格式检查，以及暂停记录与 Git 分支的匹配。"""
from collections import Counter
import os
from pathlib import PurePosixPath
import subprocess
from typing import NamedTuple, Optional

from . import agents as A
from . import landfacts as LF
from . import layout as L
from . import planstore as PS
from .githistory import branch_state, path_types


def worktree_created_at(path):
    try:
        st = os.stat(path)
    except OSError:
        return None
    return getattr(st, 'st_birthtime', None) or st.st_mtime


def step_worktrees(branches, work, claims, shared):
    trees = []
    for repo, branch in branches:
        key = repo, branch
        if key in work:
            trees.append(work[key])
        elif key in claims:
            config = PS.code_config(shared[repo])
            bindings = {field: config.last('branch.%s.%s' % (branch, field)).strip()
                        for field in A.BRANCH_SESSION_KEYS.values()}
            trees.append(dict(bindings, line=claims[key]))
    return trees


def stopped_step(title, branches, trees, starts, *, now, **activity):
    observed = A.stopped_activity(title, trees, **activity)
    if observed is None:
        return None
    at, name, sid = observed
    started = max((starts.get(key, {}).get('run_ts', 0) for key in branches), default=0)
    at = max(at, started)
    if not at:
        at = max((worktree_created_at(w['path']) or 0 for w in trees if w.get('path')), default=0)
    if not at or now - at <= L.STOPPED_UNMERGED_SECONDS:
        return None
    name = name or next((w['line'] for w in trees if w.get('line')), None)
    return {'at': at, 'seconds': int(now - at), 'session': name, 'session_id': sid}


def scope_path_types(items, sources):
    """Look up which declared paths are files or directories, in one query per repository."""
    paths = {}
    for repo, path in items:
        if repo is not None and path:
            paths.setdefault(repo, []).append(path)
    known = {}
    for repo, directory, ref in sources:
        if repo in paths:
            known.update(((repo, path), is_file) for path, is_file in path_types(directory, ref, paths[repo]).items())
    return known


def pause_facts(directory, repos, work, fetched, *, observed_at, read_only):
    """给开着的分支取暂停事实。清理时用观察过的引用，避免旧镜像清掉新记录。"""
    current, heads = {}, {}
    for key, pause in LF.paused(directory).items():
        repo, _, branch = key.partition(':')
        rp = repos.get(repo)
        if not rp:
            continue
        head = None
        if branch_state(rp, branch) == 'doing':
            head = work.get((repo, branch), {}).get('head') or rp['remote_heads'].get(branch)
        if head and head == pause['head']:
            current[key] = {k: pause[k] for k in ('at', 'why')}
        if not read_only and rp['head'] and (not rp['mirror'] or pause['at'] <= fetched.get(repo, {}).get('ok', 0)):
            heads[key] = head
    if heads:
        LF.reconcile_paused(directory, heads, observed_at=observed_at)
    return current


def domain_doc(path):
    parts = PurePosixPath(path).parts
    return (parts[-1] in ('GLOSSARY.md', 'GLOSSARY-MAP.md') or
            parts[-3:-1] == ('docs', 'adr') and parts[-1].endswith('.md')) if parts else False


def _git(top, *args, data=None):
    proc = subprocess.run(['git', '-C', top, *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode:
        raise RuntimeError(proc.stderr.decode('utf-8', 'replace').strip())
    return proc.stdout


def changed(top, old, new):
    revisions = (['--cached'] + ([old] if old else [])) if new == ':' else [old, new]
    names = _git(top, 'diff', '--no-renames', '--no-relative', '--name-only', '-z', *revisions, '--')
    return [os.fsdecode(n) for n in names.split(b'\0') if n]


class TreeEntry(NamedTuple):
    mode: bytes
    kind: bytes
    oid: bytes
    size: Optional[int]


def tree_entries(output):
    """Parse a NUL-delimited git ls-tree -r -l listing without reading blobs."""
    entries = {}
    for record in filter(None, output.split(b'\0')):
        header, path = record.split(b'\t', 1)
        mode, kind, oid, size = header.split()
        entries[os.fsdecode(path)] = TreeEntry(mode, kind, oid, None if size == b'-' else int(size))
    return entries


def blob_texts(entries, read, errors='replace', *, missing_ok=False):
    """Read a batch of Git blobs without changing their line endings."""
    if not entries:
        return {}
    objects = read(b'\n'.join(entries.values()) + b'\n')
    result, offset = {}, 0
    for name in entries:
        end = objects.index(b'\n', offset)
        header = objects[offset:end]
        if missing_ok and header.endswith(b' missing'):
            offset = end + 1
            continue
        size = int(header.rsplit(b' ', 1)[-1])
        offset = end + 1 + size
        result[name] = objects[end + 1:offset].decode('utf-8', errors)
        offset += 1
    return result


def step_times(versions):
    """按 Git 日志顺序取登记和细化时刻，计划仓首次导入不算时刻。"""
    if not versions:
        return None, None
    first_at, imported, _ = versions[-1]
    registered_at = None if imported else first_at
    ready_at = None
    for at, root, detailed in versions:
        if not detailed:
            break
        if root:
            return registered_at, None
        ready_at = at
    return registered_at, ready_at


def plan_step_times(directory, step):
    """用一次日志查询和一次对象查询找登记和细化时刻。"""
    possible_paths = [f'{base}/{name}.md' for name in (step['name'], *step['aliases'])
                      if name and not any(c in name for c in '/\r\n\0')
                      for base in ('steps', 'steps/done')]
    paths = list(dict.fromkeys([step['path'], *possible_paths]))
    log = _git(directory, '--literal-pathspecs', 'log', '--no-show-signature', '--no-notes',
               '--format=%H %ct %P', 'HEAD', '--', *paths)
    history = [line.split(' ', 2) for line in log.decode('ascii').splitlines()]
    entries = {(sha, path): os.fsencode(f'{sha}:{path}') for sha, _, _ in history for path in paths}
    texts = blob_texts(entries, lambda data: _git(directory, 'cat-file', '--batch', data=data), missing_ok=True)
    versions = []
    for sha, stamp, parents in history:
        fields = next((L.read_file(path, texts[sha, path])[0] for path in paths if (sha, path) in texts), {})
        versions.append((int(stamp), not parents, bool(fields) and L.has_details(fields)))
    registered_at, ready_at = step_times(versions)
    return registered_at, ready_at if L.has_details(step) else None


def domain_problems(top, rev, paths):
    """域模型文件沿用其技能的 Markdown 标题和正文。删掉的文件没有正文可查。"""
    out = []
    for path in filter(domain_doc, paths):
        result = subprocess.run(['git', '-C', top, 'cat-file', 'blob', '%s:%s' % ('' if rev == ':' else rev, path)],
                                capture_output=True)
        if result.returncode:
            continue
        try:
            text = result.stdout.decode('utf-8')
        except UnicodeError:
            text = ''
        title, *body = text.splitlines() or ['']
        if title == '---':
            rest = next((body[i + 1:] for i, row in enumerate(body) if row == '---'), [])
            title, *body = rest or ['']
        if not title.startswith('# ') or not title[2:].strip() or not any(row.strip() for row in body) or '\0' in text:
            out.append({'path': path, 'code': 'doc-format'})
    return out


def problems(before, after, labels, primary):
    """改过的布局文件须合格，其他文件须不新增问题。"""
    old = L.project_problems(L.from_files(before), labels, primary)
    known = Counter((p['path'], p['code']) for p in old)
    out = []
    for p in L.project_problems(L.from_files(after), labels, primary):
        path, code = p['path'], p['code']
        if before.get(path) != after.get(path) or known[path, code] <= 0:
            out.append(p)
        known[path, code] -= 1
    return out


def _protected(lay):
    values = {(path, 'hand-resolved'): text for path, text in lay.resolved_files.items()}
    values['PLAN.md', 'hand-order'] = lay.plan['open']
    for name, req in lay.reqs.items():
        key = 'requirements/%s.md' % name
        if req['confirmed'] or req['confirmed_with']:
            values[key, 'hand-confirm'] = (req['confirmed'], req['confirmed_with'])
        if req['in_done']:
            values[key, 'hand-done'] = True
    for name, step in lay.steps.items():
        key = 'steps/%s.md' % name
        if step['in_done']:
            values[key, 'hand-done'] = step['done']
        if step['branches']:
            values[key, 'hand-branches'] = step['branches']
        if step['triage'] is not None:
            values[key, 'hand-triage'] = step['triage']
    return values


def protected_problems(before, after, parents=()):
    """手改只准沿用父提交已有的受保护内容。"""
    end = _protected(after)
    sources = [_protected(lay) for lay in (before, *parents)]
    keys = set().union(end, *sources)
    return [{'path': path, 'code': code} for path, code in sorted(keys)
            if all(end.get((path, code)) != source.get((path, code)) for source in sources)]


def show(problems):
    return '\n'.join('  %s [%s]%s' % (p['path'], p['code'], ' · ' + p['attachment'] if p.get('attachment') else '')
                     for p in problems)
