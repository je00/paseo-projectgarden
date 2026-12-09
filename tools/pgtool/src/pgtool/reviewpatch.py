# -*- coding: utf-8 -*-
"""安全路径要审查记录（spec「审查记录」）：仓库配置 repos[].review_paths 列安全路径，推主干的提交碰了它们，要有认得到的审查记录。

- 路径：git 的 glob 路径写法，从仓库根算（bad_paths 挡不认的）。不带通配的等于它或在它下面（`pay/`、`pay`、`README.md`）；
  带通配的要对上整条路径，`*` 不跨 `/`，`**` 跨几层。
- 补丁：两个提交之间、只看安全路径的 diff，算 `git patch-id --stable`（patch）。diff 的样子由这里钉死（DIFF），本机的 git 配置改不了算出来的值。
  分支上记的是「跟主干的分叉点 → 分支头」那份（branch_patch）；推主干时认「远端原来的 → 推上去的」整份，对不上就逐个按第一父链上每个提交
  「第一父 → 它」那份认（push_verdict：--no-ff 的合并提交就是合进来的那个分支的补丁）。记录跟补丁走：并进最新主干、rebase 以后补丁没变照认。
- 记录：refs/reviews/<patch> 指向标签对象（谁审的、备注、分支和提交），保存在本机，远端模式同时推送。只认这个全名。
git 出错、超时一律当没认到（宁可多审一次）。取数、审查命令和钩子共用。"""
import os
import re
import subprocess
import time
from .i18n import translator

t = translator(__name__)

PID = re.compile(r'^[0-9a-f]{40}([0-9a-f]{24})?$')
DIFF = ('--no-color', '--no-ext-diff', '--no-textconv', '--text', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/',
        '--no-renames', '--diff-algorithm=myers', '--indent-heuristic', '-U3', '--submodule=short', '--ignore-submodules=none')
# 改得了路径怎么认、diff 长什么样的环境变量：钩子里一律去掉
DROP_ENV = ('GIT_LITERAL_PATHSPECS', 'GIT_GLOB_PATHSPECS', 'GIT_NOGLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS', 'GIT_DIFF_OPTS', 'GIT_EXTERNAL_DIFF')


def git(cwd, *args, stdin=None):
    env = {k: v for k, v in os.environ.items() if k not in DROP_ENV}
    env['GIT_GRAFT_FILE'] = os.devnull + '/no-grafts'
    try:
        return subprocess.run(['git', '--no-replace-objects', '-c', 'core.quotepath=true'] + (['-C', cwd] if cwd else []) + list(args),
                              input=stdin, capture_output=True, encoding='utf-8', errors='surrogateescape', timeout=120, env=env)
        # surrogateescape：二进制文件按文字比出来的 diff 原样字节交给 patch-id，不因解不了码出错
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(args, 124, '', t('git timed out'))


def norm(p):
    """开头的 ./、连着的 / 不算；结尾的 / 留着（只认目录）。"""
    segs = [s for s in p.split('/') if s and s != '.']
    return '/'.join(segs) + ('/' if p.endswith('/') and segs else '')


def bad_paths(paths):
    """不认的写法（原样）：不是字符串、空的、绝对路径、带 .. 段、以 : 开头（git 的路径魔法）、带反斜杠。"""
    return [p for p in paths if not isinstance(p, str) or not norm(p) or p.startswith(('/', ':')) or '\\' in p
            or '..' in p.split('/')]


def specs(paths):
    return [':(top,glob)' + norm(p) for p in paths]


def empty_tree(cwd):
    p = git(cwd, 'hash-object', '-t', 'tree', '--stdin', stdin='')
    return p.stdout.strip() if p.returncode == 0 else ''


def side(cwd, rev):
    """diff 的一头：提交（全 0 或空是空树）。"""
    return empty_tree(cwd) if not rev or re.fullmatch('0+', rev) else rev


def touched(cwd, a, b, paths):
    """a → b 改到的安全路径上的文件，按名字排；git 出错是 None。"""
    p = git(cwd, 'diff', '--name-only', '--no-renames', '--no-relative', side(cwd, a), b, '--', *specs(paths))
    return sorted(p.stdout.splitlines()) if p.returncode == 0 else None


def patch(cwd, a, b, paths):
    """a → b、只看安全路径的补丁号；没改到是空串，git 出错是 None。"""
    d = git(cwd, 'diff', *DIFF, side(cwd, a), b, '--', *specs(paths))
    if d.returncode:
        return None
    if not d.stdout.strip():
        return ''
    p = git(cwd, 'patch-id', '--stable', stdin=d.stdout)
    pid = (p.stdout.split() or [''])[0] if p.returncode == 0 else ''
    return pid if PID.match(pid) else None


def branch_patch(cwd, main, paths, head='HEAD'):
    """分支在安全路径上的补丁：跟 main 的分叉点 → head。-> {base, patch, files}；patch 空串是没碰，None 是算不出。"""
    mb = git(cwd, 'merge-base', main, head)
    base = mb.stdout.strip() if mb.returncode == 0 else ''
    if not base:
        return {'base': '', 'patch': None, 'files': None}
    return {'base': base, 'patch': patch(cwd, base, head, paths), 'files': touched(cwd, base, head, paths)}


def first_parents(cwd, old, new):
    """old → new 第一父链上的提交和它的第一父（近的在前）：[(提交, 第一父或空)]。"""
    p = git(cwd, 'rev-list', '--first-parent', '--parents', new, *([] if not old or re.fullmatch('0+', old) else ['^' + old]))
    if p.returncode:
        return None
    return [(x[0], x[1] if len(x) > 1 else '') for x in (l.split() for l in p.stdout.splitlines()) if x]


def push_verdict(cwd, old, new, paths, known):
    """推主干 old → new 认不认得到审查记录。known(补丁号们) -> 有记录的那些。
    -> {ok, files（这次改到的安全路径上的文件）, need（还差记录的 [(提交, 补丁号, 文件)]）, error}。"""
    files = touched(cwd, old, new, paths)
    whole = patch(cwd, old, new, paths)
    if files is None or whole is None:
        return {'ok': False, 'files': files or [], 'need': [], 'error': t('Could not compute the outgoing protected-path patch. Fetch the remote to obtain {commit}, then retry', commit=(old or '')[:8])}
    if not whole:
        return {'ok': True, 'files': files, 'need': [], 'error': ''}
    parts = []
    for c, parent in first_parents(cwd, old, new) or []:
        pid = patch(cwd, parent, c, paths)
        if pid is None:
            return {'ok': False, 'files': files, 'need': [(new, whole, files)], 'error': t('Could not compute the protected-path patch for {commit}. Verify the local Git objects and retry', commit=c[:8])}
        if pid:
            parts.append((c, pid))
    have = known([whole] + [pid for _, pid in parts])
    if whole in have:
        return {'ok': True, 'files': files, 'need': [], 'error': ''}
    need = [(c, pid, touched(cwd, parent_of(cwd, c), c, paths) or []) for c, pid in parts if pid not in have]
    if not parts:
        need = [(new, whole, files)]
    return {'ok': not need, 'files': files, 'need': need, 'error': ''}


def parent_of(cwd, c):
    p = git(cwd, 'rev-parse', '-q', '--verify', c + '^1')
    return p.stdout.strip() if p.returncode == 0 else ''


# ---------- 记录 ----------

def ref(pid):
    return 'refs/reviews/' + pid


def local(pids, cwd=None):
    """本机有记录的补丁号。"""
    p = git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/reviews/')
    names = set(p.stdout.split()) if p.returncode == 0 else set()
    return {x for x in pids if PID.match(x or '') and ref(x) in names}


def remote(name, pids, cwd=None):
    """远端有记录的补丁号（别的机器 pg reviewed 推上去的）。连不上、没给远端当没有。只认全名 refs/reviews/<补丁号>。"""
    pids = sorted({x for x in pids if PID.match(x or '')})
    if not name or not pids:
        return set()
    p = git(cwd, 'ls-remote', name, *[ref(x) for x in pids])
    got = {l.partition('\t')[2].strip() for l in p.stdout.splitlines()} if p.returncode == 0 else set()
    return {x for x in pids if ref(x) in got}


def known(name, cwd=None):
    """给 push_verdict 用的：先看本机，本机没有的再问远端。"""
    def f(pids):
        mine = local(pids, cwd)
        return mine | remote(name, [x for x in pids if x not in mine], cwd)
    return f


def record(cwd, pid, head, by, note, branch, files, remote_name='origin'):
    """把标签对象写进 refs/reviews/<补丁号>，有远端时推过去。返回推送错误或空串，记不下抛 RuntimeError。"""
    ident = git(cwd, 'var', 'GIT_COMMITTER_IDENT').stdout.strip()
    body = ('object %s\ntype commit\ntag review-%s\ntagger %s\n\n审查过：%s%s\n\npatch %s\nbranch %s\nfiles %s\nat %d\n'
            % (head, pid[:12], ident, by, '：' + note if note else '', pid, branch, ' '.join(files), time.time()))
    tag = git(cwd, 'mktag', stdin=body)
    if tag.returncode:
        raise RuntimeError(tag.stderr.strip())
    up = git(cwd, 'update-ref', ref(pid), tag.stdout.strip())
    if up.returncode:
        raise RuntimeError(up.stderr.strip())
    if not remote_name:
        return ''
    p = git(cwd, 'push', '-q', remote_name, '%s:%s' % (ref(pid), ref(pid)))
    return (p.stderr or p.stdout).strip()[-200:] if p.returncode else ''


def who(cwd, pid):
    """本机那笔记录的第一行（「审查过：谁：备注」），没有是空串。"""
    p = git(cwd, 'for-each-ref', '--format=%(contents:subject)', ref(pid))
    return p.stdout.strip() if p.returncode == 0 else ''
