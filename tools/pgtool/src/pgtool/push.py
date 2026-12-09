# -*- coding: utf-8 -*-
"""推主干那道钩子（git pre-push 经 cli.pre_push_hook 调 pre_push）：检查凭证（spec「认凭证」）、真实信息（spec「真实信息」）、
域文档格式、安全路径的审查记录（reviews，spec「审查记录」），缺的一起报；写了 PG_PUSH_REASON 的硬推放行、记在远端。"""
import os
import subprocess
import sys
import time

from . import core as C
from . import gitrefs as GR
from .health import requires_check
from . import layoutgit as LG
from . import parse as P
from . import reviews as R
from . import stamps as S
from .i18n import translator

t = translator(__name__)

ZERO = '0' * 40


def die(msg, code=2):
    sys.stderr.write(msg + '\n')
    sys.exit(code)


def stamped(name, sha):
    """项目自己的合并脚本留的已过印记：配置 repos[].check_stamps 里的目录下，有以这个提交的树哈希命名的文件
    （合并脚本跑过不弱于这个仓库 check 的检查、过了才留，认它）。"""
    tree = subprocess.run(['git', 'rev-parse', sha + '^{tree}'], capture_output=True, text=True).stdout.strip()
    return bool(tree) and any(os.path.exists(os.path.join(os.path.expanduser(d), tree)) for d in C.repo_cfg(name).get('check_stamps', []))


def credential(tw, remote, cwd=None):
    """tw（stamps.twins 给的，近的在前）里第一个有凭证的：先看本机 refs/checks，再问远端；都没有返回空。"""
    mine = S.local_checks(tw, cwd)
    local = [c for c in tw if c in mine]
    there = set() if local else S.remote_checks(remote, tw, cwd)
    return (local or [c for c in tw if c in there] or [''])[0]


def record_unchecked(remote, sha, why):
    """写理由硬推的记成远端 refs/unchecked/<提交>：一个带理由的标签对象，看板从镜像读，哪台机器推的都看得到。"""
    ident = subprocess.run(['git', 'var', 'GIT_COMMITTER_IDENT'], capture_output=True, text=True).stdout.strip()
    body = 'object %s\ntype commit\ntag unchecked-%s\ntagger %s\n\n%s\n' % (sha, sha[:12], ident, why)
    tag = subprocess.run(['git', 'mktag'], input=body, capture_output=True, text=True)
    if tag.returncode:
        return tag.stderr.strip()
    p = subprocess.run(['git', 'push', '-q', remote, '%s:refs/unchecked/%s' % (tag.stdout.strip(), sha)],
                       capture_output=True, text=True)
    return p.stderr.strip()[-200:] if p.returncode else ''


# 钩子自己定 diff 的样子：本机配的彩色、外部 diff、textconv、-diff 属性、换前缀、只看子目录都会让扫的人看不到新加的行
DIFF = ('--no-color', '--no-ext-diff', '--no-textconv', '--text', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/')


def check_domain_docs(old, new, branch):
    """检查这次快进推送改动的域文档格式。"""
    if not old or old == ZERO:
        return
    base = subprocess.run(['git', 'merge-base', '--is-ancestor', old, new], capture_output=True)
    if base.returncode:
        return
    top = os.getcwd()
    problems = LG.domain_problems(top, new, LG.changed(top, old, new))
    if problems:
        die(t('pg: Push to {branch} rejected because domain documents are invalid. Fix the listed problems and retry:\n{problems}', branch=branch, problems=LG.show(problems)), 1)


EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'


def real_info_push(name, remote, old, new, branch):
    """配了 real_info（清单路径，认 ~ 和 {root}）的仓库推 gated 分支：在认凭证、印记之前，这次推上去的每个提交（合并的按第一个父提交比）
    新加的行都扫一遍清单（spec「真实信息」）。命中、清单读不到或一个词也没有，返回拒的那段话；没配、没命中返回空。
    不走凭证、不认 PG_PUSH_REASON：公开仓库推上去就收不回来；逐个提交扫，前一个加、后一个改掉的历史里照样公开。
    挪动不扫：命中的那段在这次删掉的行里原样有，而那行远端原来（old）就有（git grep 取出来对整行）。"""
    path = C.repo_cfg(name).get('real_info')
    if not path:
        return ''
    full = os.path.expanduser(path.replace('{root}', C.ROOT))
    try:
        with open(full, encoding='utf-8') as f:
            words = P.real_info_words(f.read())
    except (OSError, ValueError) as e:
        return (t('pg: Push to {branch} rejected. The sensitive-information list configured in repos[].real_info ({setting}) is missing or unreadable at {path} ({error}).\nCopy it from a machine with the list to this path, then retry. Keep the list outside the repository.', branch=branch, setting=path, path=full, error=type(e).__name__))
    if not words:
        return (t('pg: Push to {branch} rejected. The sensitive-information list {path} has no entries.\nRestore its entries from a working copy of the list, then retry.', branch=branch, path=full))
    env = {k: v for k, v in os.environ.items() if k not in ('GIT_DIFF_OPTS', 'GIT_EXTERNAL_DIFF')}
    git = lambda *a: subprocess.run(['git', '-c', 'core.quotepath=off'] + list(a), capture_output=True, env=env)
    known = old and old != ZERO and git('cat-file', '-e', old + '^{commit}').returncode == 0
    revs = git('rev-list', new, '--not', *([old] if known else ['--remotes=' + remote]))
    if revs.returncode:
        return t('pg: Push to {branch} rejected. Git could not list the outgoing commits ({error}). Fix the Git error and retry.', branch=branch, error=revs.stderr.decode('utf-8', 'replace').strip()[-200:])
    chunks = []
    for sha in revs.stdout.decode().split():
        par = git('rev-parse', '-q', '--verify', sha + '^1').stdout.decode().strip() or EMPTY_TREE
        d = git('diff', *DIFF, '-U0', par, sha)
        if d.returncode:
            return t('pg: Push to {branch} rejected. git diff failed while scanning commit {commit}. Fix the Git error and retry.', branch=branch, commit=sha[:8])
        chunks.append((sha, d.stdout.decode('utf-8', 'replace')))
    res = P.real_info_compile(words)
    removed = {l for _, d in chunks for l in P.added_lines(d)[0].split('\n') if P.real_info_hits(l, res)}
    was = lambda l: l in git('grep', '-h', '--no-color', '--no-line-number', '--no-column', '-a', '-F', '-e', l, old, '--').stdout.decode('utf-8', 'replace').split('\n')
    gone = '\n'.join(l for l in removed if known and was(l))
    hits, seen = [], set()
    for sha, d in reversed(chunks):              # 从早到晚
        for f, n, w in P.real_info_added(d, res, gone):
            if (f, w) not in seen:
                seen.add((f, w))
                hits.append(t('  {path}, line {line} (commit {commit}): "{term}"', path=f, line=n, commit=sha[:8], term=w))
    if not hits:
        return ''
    return (t('pg: Push to {branch} rejected. Outgoing commits add text from the sensitive-information list:\n{matches}\nRewrite the unpushed commits using rebase or reset and recommit to remove the listed text from history. If an entry is incorrect, update the list at {path} and retry.', branch=branch, matches='\n'.join(hits), path=path))


def pre_push(args, lines):
    """git pre-push：参数「远端 地址」，标准输入每行「本地引用 本地提交 远端引用 远端提交」（lines）。只管推到 gated 分支的。
    写了 check 的：配了 real_info 的仓库先逐个提交扫真实信息（real_info_push），命中就拒；凭证先看本地 refs/checks，再看合并脚本的印记；
    最后问远端（别的机器查过推上去的凭证）。
    配了 review_paths 的：碰了安全路径要有认得到的审查记录（reviews.push_missing，本机或远端）。两样缺的一起报；写了理由的硬推放行、记下。"""
    gated = {GR.LOCAL_HEADS + b for b in C.CFG.get('gated', [GR.DEFAULT_BRANCH])}
    name, _ = C.repo_of(os.getcwd())
    checked = bool(name and requires_check(C.repo_cfg(name)))
    remote = args[0] if args else 'origin'
    why = os.environ.get('PG_PUSH_REASON', '').strip()
    bad, unreviewed = [], []
    for line in lines:
        parts = line.split()
        if len(parts) != 4 or parts[2] not in gated or parts[1] == ZERO:
            continue
        branch = parts[2][len('refs/heads/'):]
        tw = needs_check(name, remote, parts, checked)
        if tw:
            bad.append((branch, parts[1], tw))
        miss = R.push_missing(name, remote, parts[3], parts[1])
        if miss:
            unreviewed.append((branch, parts[1], miss))
    there = S.remote_checks(remote, [c for _, _, tw in bad for c in tw])
    bad = [(b, s) for b, s, tw in bad if not there.intersection(tw)]
    if not bad and not unreviewed:
        return
    if why:
        for sha in dict.fromkeys([s for _, s in bad] + [s for _, s, _ in unreviewed]):
            err = record_unchecked(remote, sha, '%d %s' % (time.time(), why))
            if err:
                die(t('pg: Push rejected. The override reason must be recorded remotely before skipping a check or review. Recording failed ({error}). Fix the remote error and retry.', error=err), 1)
        what = ([t('without passing checks')] if bad else []) + ([t('without review (protected paths: {paths})', paths='；'.join(m for _, _, m in unreviewed))] if unreviewed else [])
        sys.stderr.write(t('pg: Pushing {branch_notice} to {branch}. The override reason was recorded remotely and will appear on the dashboard: {reason}\n', branch_notice='、'.join(what), branch='、'.join(dict.fromkeys(b for b, *_ in bad + unreviewed)), reason=why))
        return
    msg = []
    if bad:
        msg.append(t('pg: Push to {branch} requires a check stamp. No local or remote stamp covers {commit}. Commit your changes, run `pg check` in this repository, then retry.', branch='、'.join(b for b, _ in bad), commit='、'.join(s[:8] for _, s in bad)))
    for b, _, m in unreviewed:
        msg.append(t('pg: Push to {branch} touches protected paths (review_paths) and has no local or remote review record: {paths}.\n  {fix}, then retry. The record applies to the patch. Keep the existing merge commit, and reuse the review if merging latest main leaves the protected-path patch unchanged.', branch=b, paths=m, fix=R.fix_message()))
    die('\n'.join(msg) + t('\nFeature branches can be pushed without check stamps or review records. For a production incident, use PG_PUSH_REASON="<reason>" git push. The override appears on the dashboard.'), 1)


def needs_check(name, remote, parts, checked):
    """推 gated 时查域文档格式。配了检查的仓库还要认检查凭证。"""
    sha, branch = parts[1], parts[2][len('refs/heads/'):]
    if checked:
        ri = real_info_push(name, remote, parts[3], sha, branch)
        if ri:
            die(ri, 1)
    check_domain_docs(parts[3], sha, branch)
    if not checked:
        return None
    tw = S.twins(sha) or [sha]
    if credential(tw, None) or stamped(name, sha):
        return None
    return tw
