# -*- coding: utf-8 -*-
"""提交凭证按树认（spec「认凭证」）：推上去的提交 P 没有自己的凭证时，认一个带凭证的 C，要同时满足：
- C 的树跟 P 的一样；
- C 是 P 本身或祖先，而且 C..P 里每个提交的树都跟 P 的一样（--no-ff 合进主干的合并提交、空提交过；squash 出来的、
  加了又撤的不过：中间有没人查过的历史）。
git 出错、超时一律当没认到（宁可多跑一趟检查）。只读 git，不读项目配置；不看 refs/replace 和 info/grafts（替身能把树和历史都换掉）；
浅克隆只认提交自己的凭证（截掉的历史里可能有加了又撤的）。凭证只认 refs/checks/<提交> 这个全名、指着这个提交的（同名的分支、标签不算）。
段凭证给 pg check 用（spec「检查分段」），按段的定义、内容、依赖检出和历史认。"""
import hashlib
import json
import os
import re
import subprocess
import time
from .i18n import translator

t = translator(__name__)

SHA = re.compile(r'^[0-9a-f]{40}([0-9a-f]{24})?$')
LIMIT = 50          # 往回最多看几个树一样的提交：查过以后只加了一串空提交的，再多不认
STAGES = 'refs/checks/stages/'
MAX_AGE = 14 * 86400


def git(cwd, *args, raw=False, input=None):
    env = dict(os.environ, GIT_GRAFT_FILE=os.devnull + '/no-grafts')     # 不存在的路径：不读 info/grafts
    try:
        return subprocess.run(['git', '--no-replace-objects'] + (['-C', cwd] if cwd else []) + list(args),
                              capture_output=True, text=not raw, input=input, timeout=60, env=env)
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(args, 124, b'' if raw else '', t('git timed out'))


def same_since(c, sha, tree, cwd=None):
    """c 是 sha 本身或祖先，c..sha 里每个提交的树都是 tree。"""
    if git(cwd, 'merge-base', '--is-ancestor', c, sha).returncode != 0:
        return False
    p = git(cwd, 'rev-list', '--format=%T', '%s..%s' % (c, sha))
    if p.returncode:
        return False
    lines = p.stdout.splitlines()
    commits = [l for l in lines if l.startswith('commit ')]
    trees = [l for l in lines if not l.startswith('commit ')]
    return len(trees) == len(commits) and all(t == tree for t in trees)


def twins(sha, cwd=None):
    """跟 sha 同一棵树、能替它认凭证的提交（sha 自己在第一个，往回由近及远）。git 出错返回已经核过的那些（核过的每个单独成立）。"""
    p = git(cwd, 'rev-parse', '-q', '--verify', sha + '^{commit}')
    top = p.stdout.strip()
    t = git(cwd, 'rev-parse', '-q', '--verify', top + '^{tree}') if p.returncode == 0 and top else None
    tree = t.stdout.strip() if t and t.returncode == 0 else ''
    if not SHA.match(top) or not SHA.match(tree):
        return []
    shallow = git(cwd, 'rev-parse', '--is-shallow-repository')
    if shallow.returncode or shallow.stdout.strip() != 'false':
        return [top]
    out, seen, todo = [], set(), [top]
    while todo and len(seen) < LIMIT:
        c = todo.pop(0)
        if c in seen:
            continue
        seen.add(c)
        p = git(cwd, 'show', '-s', '--no-show-signature', '--format=%T %P', c)
        if p.returncode:
            break
        got = p.stdout.split()
        if not got or got[0] != tree:
            continue
        if c == top or same_since(c, top, tree, cwd):
            out.append(c)
        todo += [x for x in got[1:] if SHA.match(x)]
    return out


def credited(sha, has, cwd=None):
    """sha 照树认得到的凭证：twins 里第一个 has(提交) 为真的；没有返回空。"""
    return next((c for c in twins(sha, cwd) if has(c)), '')


def remote_checks(remote, shas, cwd=None):
    """远端有凭证的提交（别的机器 pg check 推上去的 refs/checks/<提交>）。连不上、没给远端就当没有。"""
    shas = sorted({s for s in shas if SHA.match(s)})
    if not remote or not shas:
        return set()
    p = git(cwd, 'ls-remote', remote, *['refs/checks/' + s for s in shas])
    return checks_in(p.stdout if p.returncode == 0 else '', shas)


def local_checks(shas, cwd=None):
    """本机有凭证的提交。"""
    p = git(cwd, 'for-each-ref', '--format=%(objectname)	%(refname)', 'refs/checks/')
    return checks_in(p.stdout if p.returncode == 0 else '', shas)


def checks_in(listing, shas):
    """「对象<TAB>引用」一行一条里，引用全名是 refs/checks/<c>、对象就是 c 的那些 c（ls-remote 按尾巴匹配，
    x/refs/checks/<c> 这类分支也会列出来，不算）。"""
    got = set()
    for l in listing.splitlines():
        obj, _, ref = l.partition('\t')
        c = ref.strip()[len('refs/checks/'):] if ref.strip().startswith('refs/checks/') else ''
        if c == obj.strip() and c in shas:
            got.add(c)
    return got


def worktree_issue(cwd, paths):
    """工作区在段内有提交不包含的输入时，返回原因。paths 是 git pathspec。"""
    p = git(cwd, 'ls-files', '-v', '-o', '-c', '--exclude-standard', '-z', '--', *paths, raw=True)
    if p.returncode:
        return t('Git could not verify working tree files')
    for row in p.stdout.rstrip(b'\0').split(b'\0'):
        if row and not row.startswith(b'H '):
            path = os.fsdecode(row[2:])
            display = path if path.isprintable() else repr(path)
            if row.startswith(b'? '):
                return t('Untracked file: ') + display
            return t('Flagged index entry: ') + display
    return ''


def dependency_tree(cwd):
    """依赖检出干净时取树号。读不到或实际参与检查的内容无法由树号代表时返回空。"""
    p = git(cwd, 'rev-parse', '--verify', 'HEAD^{tree}')
    tree = p.stdout.strip()
    if p.returncode or not SHA.fullmatch(tree):
        return ''
    status = git(cwd, 'status', '--porcelain', '--untracked-files=no')
    return tree if not (status.returncode or status.stdout or worktree_issue(cwd, ())) else ''


def stage_refs(cwd, sha, stages, scopes, dep_tree, health=None):
    """段名到段凭证引用。用 NUL 分隔的原始 diff 清单取内容号，文件名按 Git 中的字节算。"""
    if not stages:
        return {}
    empty = git(cwd, 'hash-object', '-t', 'tree', os.devnull)
    if empty.returncode:
        return {}
    refs = {}
    for stage in stages:
        name = stage['name']
        p = git(cwd, 'diff-tree', '-r', '-z', '--raw', '--no-commit-id', '--no-renames', '--no-abbrev', '--no-relative',
                '--ignore-submodules=none', '-O' + os.devnull, empty.stdout.strip(), sha, '--', *scopes[name], raw=True)
        if p.returncode == 0:
            content = hashlib.sha256(p.stdout).hexdigest()
            parts = [name, stage['run'], stage['paths'], content, dep_tree]
            if health:
                parts.append(health)
            key = json.dumps(parts, separators=(',', ':'), sort_keys=True)
            refs[name] = STAGES + hashlib.sha256(key.encode('ascii')).hexdigest()
    return refs


def stage_commits(listing, refs):
    """按引用全名取对象号。ls-remote 也会列出名字后半段一样的分支。"""
    out = {}
    for line in listing.splitlines():
        oid, _, ref = line.partition('\t')
        if ref in refs and SHA.fullmatch(oid):
            out[ref] = oid
    return out


def stage_matches(cwd, sha, refs, scopes, *, remote='origin'):
    """每个能复用的段对应哪次检查。远端模式下，缺本机引用的合在一条 ls-remote 查。"""
    if not refs:
        return {}
    shallow = git(cwd, 'rev-parse', '--is-shallow-repository')
    if shallow.returncode or shallow.stdout.strip() != 'false':
        return {}
    wanted = set(refs.values())
    p = git(cwd, 'for-each-ref', '--format=%(objectname)%09%(refname)', STAGES)
    known = stage_commits(p.stdout, wanted) if p.returncode == 0 else {}
    missing = wanted - known.keys()
    if missing and remote:
        p = git(cwd, 'ls-remote', '--refs', remote, *sorted(missing))
        if p.returncode == 0:
            known.update(stage_commits(p.stdout, missing))
    ancestors, matched = {}, {}
    for name, ref in refs.items():
        c = known.get(ref)
        if not c:
            continue
        if c not in ancestors:
            # 对象必须是本机的提交。远端清理滞后时，过期的引用也当没认到。
            p = git(cwd, 'show', '-s', '--no-show-signature', '--format=%H%x09%ct', c)
            oid, _, ts = p.stdout.strip().partition('\t')
            recent = p.returncode == 0 and oid == c and ts.isdigit() and time.time() - int(ts) <= MAX_AGE
            ancestors[c] = recent and (c == sha or git(cwd, 'merge-base', '--is-ancestor', c, sha).returncode == 0)
        if not ancestors[c]:
            continue
        if c != sha:
            history = git(cwd, 'log', '--full-history', '--root', '-c', '--name-only', '-z', '--no-renames', '--no-show-signature',
                          '--no-relative', '--ignore-submodules=none', '--format=', c + '..' + sha, '--', *scopes[name], raw=True)
            if history.returncode or history.stdout:
                continue
        matched[name] = c
    return matched


def save(cwd, sha, stages, *, commit_ok, remote='origin'):
    """先写本机凭证。远端模式下，整趟通过后再一起推。"""
    commit_ref = 'refs/checks/' + sha
    save_commit = commit_ok and sha not in local_checks([sha], cwd)
    refs = ([commit_ref] if save_commit else []) + stages
    if not refs:
        return False, ''
    p = git(cwd, 'update-ref', '--stdin', input=''.join('update %s %s\n' % (ref, sha) for ref in refs))
    if p.returncode:
        raise ValueError(p.stderr.strip() or t('Git exited with code {code}', code=p.returncode))
    err = ''
    if commit_ok and remote:
        refspecs = ['%s:%s' % (sha, commit_ref)] if save_commit else []
        refspecs += ['+%s:%s' % (sha, ref) for ref in stages]
        p = git(cwd, 'push', '-q', remote, *refspecs)
        if p.returncode:
            err = (p.stderr or p.stdout).strip()[-120:] or t('Git exited with code {code}', code=p.returncode)
    old = git(cwd, 'for-each-ref', '--format=%(refname) %(objectname) %(committerdate:unix)', 'refs/checks/')
    for line in old.stdout.splitlines() if old.returncode == 0 else ():
        ref, oid, ts = line.split(' ', 2)
        if ts.isdigit() and time.time() - int(ts) > MAX_AGE:
            git(cwd, 'update-ref', '-d', ref, oid)
    return save_commit, err
