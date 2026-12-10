# -*- coding: utf-8 -*-
"""合并锁、当前分支头的合并失败和暂停记录。写入跨仓库串行，读取不用等合并。"""
import json
import os
import tempfile
import time
from hashlib import sha256
from pathlib import Path
from stat import S_ISDIR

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


def _deferred_dir(root):
    key = sha256(os.fsencode(os.path.normcase(root))).hexdigest()
    return D.store_path('deferred-worktrees', key)


def _empty_directory(path):
    info = path.lstat()
    if S_ISDIR(info.st_mode) and not OS.is_link(info) and not any(path.iterdir()):
        return [info.st_dev, info.st_ino]
    return None


def defer_worktree(root, path):
    """Record the empty directory left after Git has removed a managed worktree."""
    path = Path(path)
    root = Path(root).resolve()
    if path.parent != root or not (identity := _empty_directory(path)):
        return False
    directory = _deferred_dir(root)
    directory.mkdir(parents=True, exist_ok=True)
    receipt = D.checked_path(directory, path.name)
    f = tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=directory, delete=False)
    staging = Path(f.name)
    try:
        with f:
            json.dump(identity, f)
        OS.replace(staging, receipt)
    finally:
        staging.unlink(missing_ok=True)
    return True


def deferred_worktrees(root):
    """Yield only unchanged empty directories, excluding the caller's current directory."""
    root = Path(root).resolve()
    current = Path.cwd().resolve()
    directory = _deferred_dir(root)
    if not directory.is_dir():
        return
    for receipt in directory.iterdir():
        path = root / receipt.name
        if current.is_relative_to(path):
            continue
        try:
            identity = json.loads(D.checked_path(receipt).read_text(encoding='utf-8'))
            if identity is not None and _empty_directory(path) == identity:
                yield path, receipt, identity
        except (OSError, ValueError):
            continue


def remove_deferred_worktree(path, receipt, identity):
    try:
        if _empty_directory(D.checked_path(path)) != identity:
            return False
        path.rmdir()
    except FileNotFoundError:
        return False
    receipt.unlink(missing_ok=True)
    return True


def reap_deferred_worktrees(root):
    try:
        for candidate in deferred_worktrees(root):
            try:
                remove_deferred_worktree(*candidate)
            except (OSError, ValueError):
                pass  # A directory still in use can be retried by a later command.
    except (OSError, ValueError):
        pass
