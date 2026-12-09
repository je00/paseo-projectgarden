# -*- coding: utf-8 -*-
"""安全路径配置、pg reviewed、检查和推送钩子的审查提醒。补丁和记录的认法在 reviewpatch。"""
import sys

from . import core as C
from . import gitrefs as G
from .reviewpatch import (bad_paths, branch_patch, git, known, local, norm, patch, push_verdict, record, ref, remote,
                          specs, touched, who)  # 部分接口由检查、合并和样例调用
from .i18n import translator

t = translator(__name__)

# ---------- 读配置的那层：pg reviewed、pg check 的提醒、推主干的钩子 ----------

FIX_MESSAGE = 'Have a review subagent review these changes. After it passes, run `pg reviewed --by "<reviewer>" --note "<summary>"` in the branch worktree'


def fix_message():
    return t(FIX_MESSAGE)


def scope_hits(cwd, ref, scope, paths):
    """一步的范围（这个仓库里的路径，空串是整个仓库）碰到的安全路径：ref 上那些路径下面落在安全路径里的文件，
    加上本身就在不带通配的安全路径下面的范围（还没有文件的）。git 出错当没碰。-> 名字列表。"""
    if not scope or not paths or bad_paths(paths):
        return []
    p = git(cwd, 'ls-tree', '-r', '--name-only', '--full-tree', ref, '--', *specs(paths))
    files = p.stdout.splitlines() if p.returncode == 0 else []
    under = lambda f, d: not d or f == d or f.startswith(d + '/')
    hits = [f for f in files if any(under(f, d) for d in scope)]
    plain = [norm(x).rstrip('/') for x in paths if not any(ch in x for ch in '*?[')]
    hits += [d + '/' for d in scope if d and any(under(d, x) for x in plain) and not any(under(f, d) for f in hits)]
    return sorted(set(hits))


def paths_of(name):
    """仓库配的安全路径（repos[].review_paths）；没配是空列表。"""
    v = C.repo_cfg(name).get('review_paths') if name else None
    return v if isinstance(v, list) else ([v] if v else [])


def main_ref(cwd):
    """用来计算分支补丁的主干引用。还没有主干提交时返回空串。"""
    ref_ = G.main_ref(cwd, G.gated_branches(C.CFG)[0])
    return ref_ if git(cwd, 'rev-parse', '-q', '--verify', ref_ + '^{commit}').returncode == 0 else ''


def short_list(files, n=5):
    return '、'.join(files[:n]) + (t(' and {count} more', count=len(files)) if len(files) > n else '')


def check_note(here, name):
    """pg check 过了以后的一行提醒：这个分支碰了安全路径、还没有审查记录。没配、没碰、有记录、算不出都是空串（不改退出码）。"""
    paths = paths_of(name)
    if not paths or bad_paths(paths):
        return ''
    ref_ = main_ref(here)
    bp = branch_patch(here, ref_, paths) if ref_ else {'patch': None}
    remote_name = 'origin' if ref_.startswith(G.ORIGIN_HEADS) else None
    if not bp['patch'] or known(remote_name, here)([bp['patch']]):
        return ''
    message = ('Warning: this branch touches protected paths ({paths}) and has no review record. A push to main '
               'will be rejected: {fix}' if remote_name else
               'Warning: this branch touches protected paths ({paths}) and has no review record. {fix}')
    return t(message, paths=short_list(bp['files'] or []), fix=fix_message())


def reviewed_main(args):
    """pg reviewed [--by <谁审的>] [--note <一句>]：给这个分支在安全路径上的补丁记一笔审查记录。-> 退出码。"""
    opt = lambda k: args[args.index(k) + 1] if k in args and args.index(k) + 1 < len(args) else None
    by, note = opt('--by'), opt('--note')
    here = git(None, 'rev-parse', '--show-toplevel').stdout.strip()
    if not here:
        return say(t('Run pg reviewed from the branch worktree'), 2)
    name, _ = C.repo_of(here)
    paths = paths_of(name)
    if not paths:
        print(t('Repository {repo} has no protected paths configured (repos[].review_paths). No review record needed', repo=name or here))
        return 0
    bad = bad_paths(paths)
    if bad:
        return say(t('Invalid protected paths: {paths} (repos[].review_paths; see the review record section of the spec)', paths='、'.join(repr(x) for x in bad)), 2)
    dirty = git(here, 'status', '--porcelain', '--untracked-files=no').stdout
    if dirty.strip():
        return say(t('Commit your changes first. The review record applies to the committed patch:\n') + dirty.rstrip(), 2)
    if G.has_origin(here):
        git(here, 'fetch', '-q', '--prune', 'origin')
    ref_ = main_ref(here)
    bp = branch_patch(here, ref_, paths) if ref_ else {'patch': None}
    if bp['patch'] is None:
        return say(t('Cannot compute the protected-path patch: no merge base with {main}', main=ref_ or t('(none)')), 3)
    if not bp['patch']:
        print(t('No protected paths changed ({paths}). No review record needed', paths='、'.join(paths)))
        return 0
    pid = bp['patch']
    remote_name = 'origin' if ref_.startswith(G.ORIGIN_HEADS) else None
    mine, there = local([pid], here), remote(remote_name, [pid], here)
    if mine or there:
        err = ''
        if remote_name and not there:
            err = git(here, 'push', '-q', remote_name, '%s:%s' % (ref(pid), ref(pid))).stderr.strip()
        print(t('This patch already has a review record ({location}{record}). No new record needed{error}', location=who(here, pid) or t('on the remote'), record='' if there else t(', local'), error=t('; could not push the record: {error}', error=err[-120:]) if err else ''))
        return 0
    if not by:
        by = git(here, 'config', 'user.name').stdout.strip() or t('(unspecified)')
    branch = git(here, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.strip() or t('(not on a branch)')
    head = git(here, 'rev-parse', 'HEAD').stdout.strip()
    try:
        err = record(here, pid, head, by, note or '', branch, bp['files'] or [], remote_name=remote_name)
    except RuntimeError as e:
        return say(t('Could not save the review record: {error}', error=e), 3)
    print(t('Recorded review of {branch} on protected paths ({paths}) as {record}', branch=branch, paths=short_list(bp['files'] or []), record=ref(pid)))
    if err:
        print(t('Could not push the review record ({error}). Only this machine will accept the record for a push to main. When connected, run `git push origin {ref}`', error=err, ref=ref(pid)))
    elif remote_name:
        print(t('The record is available locally and remotely. Merging the latest main requires no new review when the protected-path patch stays the same'))
    else:
        print(t('The review record is available locally. It remains valid while the protected-path patch stays the same'))
    return 0


def say(msg, code):
    sys.stderr.write(msg + '\n')
    return code


def push_missing(name, remote_name, old, new):
    """推主干钩子用：old → new 碰了安全路径、认不到审查记录的，返回给人看的一段（差什么）；不用拦是空串。"""
    paths = paths_of(name)
    if not paths:
        return ''
    bad = bad_paths(paths)
    if bad:
        return t('Invalid protected paths: {paths} (repos[].review_paths). Fix the configuration and retry the push to main', paths='、'.join(repr(x) for x in bad))
    v = push_verdict(None, old, new, paths, known(remote_name))
    if v['ok']:
        return ''
    if v['error']:
        return v['error']
    return '；'.join(t('{branch} changes {paths}', branch=c[:8], paths=short_list(f)) for c, _, f in v['need'])
