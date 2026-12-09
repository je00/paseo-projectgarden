# -*- coding: utf-8 -*-
"""依赖别的仓库（repos[].depends_on，spec「范围和领活」「检查分段」「合并」）：一个仓库的检查、合并命令要对着另一个仓库的最新主干跑。

- 那份检出：一步一份，被依赖仓库主干的游离检出，放在这一步的工作副本旁边 <工作副本目录>/<仓库>-<分支>--<被依赖仓库>-main；
  pg take 领到时开（ensure），pg land 合之前换到最新主干（ensure(refresh=True)），合完、pg pause 时删（remove）。
- 交给命令：{dep} 换成它的路径（加好引号），环境变量 PG_MAIN_<被依赖仓库的名字>（大写，字母数字以外换成 _）也给它（apply）。
  pg check 在没有这份的地方跑（共用检出、领活早于配这个键），用被依赖仓库的共用检出，说一句（use）。
"""
import os
import shlex
import subprocess

from . import core as C
from . import data_paths as D
from . import gitrefs as G
from . import planstore as PS
from .core import dependency_of as dep_of, dependency_env as env_name
from .i18n import translator


t = translator(__name__)


def git(cwd, *a, shared=None):
    try:
        return subprocess.run(['git', '-C', cwd, *a], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    finally:
        if a[0] in ('checkout', 'fetch', 'worktree'):
            PS.invalidate_git(shared or cwd)


def path_of(rp, b, dep):
    return D.worktree_at(C.WTROOT, rp, b, dep)


def ensure(rp, b, refresh=False):
    """打开或刷新这一步（仓库 rp 的分支 b）依赖的主干检出。refresh 在配有 origin 时先取远端。
    -> {dep, path, env}。没配是 None，被依赖仓库不在本机或 Git 出错抛 ValueError。"""
    d = dep_of(rp)
    if not d:
        return None
    dep, shared = d
    if not shared or not os.path.isdir(shared):
        raise ValueError(t(
            'Cannot create a main checkout: {rp} depends on local repository {dep}, which is unavailable (repos[].path)',
            rp=rp, dep=dep,
        ))
    path = path_of(rp, b, dep)
    if refresh and G.has_origin(shared):
        p = git(shared, 'fetch', '-q', '--prune', 'origin')
        if p.returncode:
            raise ValueError(t('Fetch failed ({shared}): {error}', shared=shared, error=(p.stderr or p.stdout).strip()[-300:]))
    _, _, ref = C.source(dep, shared, use_mirror=False)
    top = git(shared, 'rev-parse', '-q', '--verify', ref + '^{commit}').stdout.strip()
    if not top:
        raise ValueError(t('Cannot create a checkout for {dep}: no main branch commit ({ref})', dep=dep, ref=ref))
    if not os.path.isdir(path):
        git(shared, 'worktree', 'prune')
        p = git(shared, 'worktree', 'add', '-q', '--detach', path, top)
        if p.returncode:
            raise ValueError(t(
                'Could not create a checkout of latest main for {dep}: {error}',
                dep=dep, error=(p.stderr or p.stdout).strip()[-300:],
            ))
    elif git(path, 'rev-parse', 'HEAD').stdout.strip() != top:
        p = git(path, 'checkout', '-q', '--force', '--detach', top, shared=shared)
        if p.returncode:
            raise ValueError(t(
                'Could not update {path} to latest main: {error}',
                path=path, error=(p.stderr or p.stdout).strip()[-300:],
            ))
    return {'dep': dep, 'path': path, 'env': env_name(dep)}


def remove(rp, b):
    """删这一步那份被依赖仓库的检出（在的话）。-> 删了的路径或 None。"""
    try:
        d = dep_of(rp)
    except ValueError:
        return None
    if not d or not os.path.isdir(path_of(rp, b, d[0])):
        return None
    path = path_of(rp, b, d[0])
    git(d[1], 'worktree', 'remove', '--force', path)
    return path


def use(name, branch):
    """pg check 用哪份：这一步那份在就用它，不然用被依赖仓库的共用检出（说一句）。-> (路径, 环境变量名) 或 None。"""
    try:
        d = dep_of(name)
    except ValueError as e:
        print(str(e), flush=True)
        return None
    if not d:
        return None
    path = path_of(name, branch, d[0])
    if os.path.isdir(path):
        return path, env_name(d[0])
    print(t(
        'Dependency {d}: no checkout of latest main for this step ({path}). Using the shared checkout {d2}',
        d=d[0], path=path, d2=d[1],
    ), flush=True)
    return d[1], env_name(d[0])


def apply(cmd, dep):
    """命令里的 {dep} 换成加好引号的路径，环境变量带上。dep 是 (路径, 环境变量名) 或 None。-> (命令, 环境)。"""
    if not dep:
        return cmd, None
    return cmd.replace('{dep}', shlex.quote(dep[0])), dict(os.environ, **{dep[1]: dep[0]})
