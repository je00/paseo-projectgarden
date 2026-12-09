# -*- coding: utf-8 -*-
"""合并锁、当前分支头的合并失败和暂停记录。写入跨仓库串行，读取不用等合并。"""
import json
import os
import tempfile
import time

from . import oscompat as OS
from . import data_paths as D


def lock_path(directory, repo):
    return str(D.checked_path(directory, D.land_lock(repo)))


def lock_holder(directory, repo):
    """只读仍被进程持有的锁。"""
    try:
        with OS.open_lock(lock_path(directory, repo), write=False) as f:
            try:
                OS.lock_file(f, shared=True, blocking=False)
            except BlockingIOError:
                value = json.load(f)
                return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        pass
    return {}


def lock_branch(directory, repo):
    return lock_holder(directory, repo).get('branch')


def deploy_locked(directory, repo):
    value = lock_holder(directory, repo)
    if 'kind' in value:
        return value['kind'] == 'deploy'
    holder = value.get('holder')
    return isinstance(holder, str) and holder.startswith(('上线', '打上线标记'))


def _records(directory, name):
    try:
        with D.checked_path(directory, name + '.json').open(encoding='utf-8') as f:
            value = json.load(f)
            if not isinstance(value, dict):
                return {}
            return {k: v for k, v in value.items() if isinstance(v, dict) and isinstance(v.get('head'), str)
                    and isinstance(v.get('at'), (int, float))}
    except (OSError, ValueError):
        return {}


def failures(directory):
    return _records(directory, D.LAND_FAILED)


def paused(directory):
    return {key: record for key, record in _records(directory, D.PAUSED).items() if isinstance(record.get('why'), str)}


def _update(directory, name, replacements, expected=None):
    os.makedirs(directory, exist_ok=True)
    with OS.open_lock(D.checked_path(directory, name + '.lock')) as lock:
        OS.lock_file(lock)
        before = _records(directory, name)
        after = dict(before)
        for key, record in replacements.items():
            if expected is not None and before.get(key) != expected.get(key):
                continue
            if record is None:
                after.pop(key, None)
            else:
                after[key] = record
        if before == after:
            return
        f = tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=directory, delete=False)
        try:
            with f:
                json.dump(after, f, ensure_ascii=False, indent=2)
                f.write('\n')
            OS.replace(f.name, D.checked_path(directory, name + '.json'))
        finally:
            if os.path.exists(f.name):
                os.unlink(f.name)


def _record(directory, name, repo, branch, head, why):
    if head:
        _update(directory, name, {'%s:%s' % (repo, branch): {'at': time.time(), 'head': head, 'why': why}})


def _clear(directory, name, repo, branch):
    key = '%s:%s' % (repo, branch)
    before = _records(directory, name)
    if key in before:
        _update(directory, name, {key: None}, expected=before)


def _reconcile(directory, name, heads, observed_at):
    """已合并或删除的分支头用 None 表示。观察开始后写下的记录留给下次观察。"""
    before = _records(directory, name)
    stale = {k: None for k, rec in before.items()
             if k in heads and heads[k] != rec.get('head') and
             (observed_at is None or rec.get('at', 0) <= observed_at)}
    if stale:
        _update(directory, name, stale, expected=before)


def fail(directory, repo, branch, head, why):
    _record(directory, D.LAND_FAILED, repo, branch, head, why)


def clear(directory, repo, branch):
    _clear(directory, D.LAND_FAILED, repo, branch)


def reconcile(directory, heads, observed_at=None):
    _reconcile(directory, D.LAND_FAILED, heads, observed_at)


def pause(directory, repo, branch, head, why):
    _record(directory, D.PAUSED, repo, branch, head, why)


def clear_paused(directory, repo, branch):
    _clear(directory, D.PAUSED, repo, branch)


def reconcile_paused(directory, heads, observed_at=None):
    _reconcile(directory, D.PAUSED, heads, observed_at)
