# -*- coding: utf-8 -*-
"""提交前拦大文件：pg hooks 装的 pre-commit、pre-merge-commit（staged）和 pre-push（pushed）调它。只用 git，不读项目配置，
上限和允许名单由调用的人给（hooks.big_rules：项目配置 repos[] 或本机 hook_repos 那条）。认法的样例在 spec/fixtures/big-files.json。

- 拦：这次新加或改过（git 的 A、M、T）、暂存的那份超过上限的文件；允许名单里的不拦。
- 不算新加：内容（blob）这次之前就在仓库里的。提交时：HEAD 里哪个路径有同样内容（挪动、复制）、主干（gated 的本地分支和
  各远端的跟踪分支）同一路径现在或以前是这份内容（恢复删掉的也算）；合并的另一来源已在哪个远端的主干上的（同步上游、git pull），
  不在主干上的合并（把主干并进分支、解冲突收尾）另认跟任一来源同一路径一样的。
  推主干时：只看哪个远端的主干上都还没有的提交（同步上游、推到新远端不重拦，远端还没有这个分支时也不漏）；远端原来那个主干和各远端主干
  现在或以前同一路径是这份内容的不算；合并提交只算跟每个父提交同一路径都不一样的。
- 推主干逐个提交看：前一个提交加、后一个提交删的也拦（推上去历史里就有了）。
- 不到上限的二进制（git 自己判的，numstat 打「-」的）只提醒，合并的不提醒。
"""
import re
import subprocess
from .i18n import translator

t = translator(__name__)

DEFAULT = 1024 * 1024
UNITS = {'b': 1, 'kb': 1024, 'mb': 1024 ** 2, 'gb': 1024 ** 3}
EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
ZERO = re.compile(r'^0+$')


def parse_limit(s):
    """配置写的上限 -> 字节数；没写是 DEFAULT，写得不认是 None。"""
    if s is None:
        return DEFAULT
    m = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?) ?([KkMmGg]?[Bb])', s.strip()) if isinstance(s, str) else None
    return int(float(m.group(1)) * UNITS[m.group(2).lower()]) if m else None


def human(n):
    if n >= 1024 ** 2:
        return '%.1f MB' % (n / 1024 ** 2)
    if n >= 1024:
        return '%d KB' % round(n / 1024)
    return '%d B' % n


def _glob(pat):
    """同 .gitignore：* 不跨 /，** 跨几层，[abc] 是其中一个字；不带 / 的对哪层的名字都行，结尾 / 是整个目录；不认 ! 取反。"""
    p = pat.strip().lstrip('/')
    anywhere = '/' not in p.rstrip('/')
    if p.endswith('/'):
        p += '**'
    out, i = '', 0
    while i < len(p):
        if p.startswith('**/', i):
            out, i = out + '(?:.*/)?', i + 3
        elif p.startswith('**', i):
            out, i = out + '.*', i + 2
        elif p[i] == '*':
            out, i = out + '[^/]*', i + 1
        elif p[i] == '?':
            out, i = out + '[^/]', i + 1
        elif p[i] == '[' and ']' in p[i + 2:]:
            j = p.index(']', i + 2)
            body = p[i + 1:j]
            body = '^' + body[1:] if body[:1] == '!' else body
            out, i = out + '[' + body.replace('\\', '\\\\') + ']', j + 1
        else:
            out, i = out + re.escape(p[i]), i + 1
    return re.compile(('(?:.*/)?' if anywhere else '') + out + r'\Z')


def allowed(path, pats):
    """路径或它上面哪一层目录对得上名单里的一条（同 .gitignore：名单写目录名，下面的都算）。"""
    if not isinstance(pats, list):
        return False
    parts = path.split('/')
    cands = ['/'.join(parts[:i]) for i in range(1, len(parts) + 1)]
    return any(_glob(p).match(c) for p in pats or [] if isinstance(p, str) and p.strip() for c in cands)


def _git(*a, inp=None):
    p = subprocess.run(['git', '-c', 'core.quotepath=off'] + list(a), input=inp, capture_output=True,
                       encoding='utf-8', errors='surrogateescape')
    if p.returncode:
        raise RuntimeError(t('git {command} failed: {error}', command=a[0], error=p.stderr.strip()[-200:]))
    return p.stdout


def _raw(out):
    """git 的 -z --raw 输出 -> [(提交或 None, 状态, 新模式, 新内容, 路径)]；diff-tree --stdin 的提交号单独一段。"""
    rows, sha, parts, i = [], None, out.split('\0'), 0
    while i < len(parts):
        t = parts[i]
        if t.startswith(':'):
            meta = t[1:].split()
            rows.append((sha, meta[4][0], meta[1], meta[3], parts[i + 1]))
            i += 2
        else:
            if t.strip():
                sha = t.strip()
            i += 1
    return rows


def _changed(rows):
    """新加、改过、换了类型的普通文件（子模块、空内容不算）。"""
    return [r for r in rows if r[1] in 'AMT' and r[2] != '160000' and not ZERO.match(r[3])]


def _sizes(oids):
    if not oids:
        return {}
    out = _git('cat-file', '--batch-check=%(objectname) %(objectsize)', inp='\n'.join(sorted(set(oids))) + '\n')
    return {a: int(b) for a, b in (l.split() for l in out.splitlines() if len(l.split()) == 2 and l.split()[1].isdigit())}


def _tree_oids(rev):
    return set(re.findall(r'^\S+ blob (\S+)\t', _git('ls-tree', '-r', '--full-tree', rev), re.M))


def _at(revs, paths):
    """{(版本, 路径): 内容}，版本里没这个路径的不列。"""
    keys = [(r, p) for r in revs for p in paths]
    if not keys:
        return {}
    out = _git('cat-file', '--batch-check=%(objectname)', inp=''.join('%s:%s\n' % k for k in keys)).splitlines()
    return {k: v for k, v in zip(keys, out) if not v.endswith(' missing') and ' ' not in v}


def main_refs(gated, local=True):
    """主干的提交：各远端的跟踪分支（local 再加本地的 gated 分支）。"""
    pats = [x for g in gated for x in (['refs/heads/' + g] if local else []) + ['refs/remotes/*/' + g]]
    return _git('for-each-ref', '--format=%(objectname)', *pats).split()


def _was(revs, path, oid):
    """这些版本的历史里这个路径有没有是过这份内容（恢复删掉的、改回去的）。只对命中的那几个文件查。"""
    if not revs:
        return False
    return (' %s ' % oid) in _git('log', '--format=', '--raw', '--no-abbrev', '--no-renames', *revs, '--', ':(literal)' + path)


def _on_main(sha, revs):
    """这个提交已在哪个远端的主干上（是它的祖先）。"""
    return any(subprocess.run(['git', 'merge-base', '--is-ancestor', sha, r], capture_output=True).returncode == 0 for r in revs)


def staged(limit, allow, gated, others=(), merge=False):
    """这次要提交的（暂存的）-> (拦的 [(路径, 字节)], 提醒的 [路径])。others 是合并、挑提交的另一来源（hooks.other_parents）；
    merge 是 pre-merge-commit 调的。"""
    head = subprocess.run(['git', 'rev-parse', '-q', '--verify', 'HEAD^{commit}'], capture_output=True, text=True).stdout.strip()
    rows = _changed(_raw(_git('diff-index', '--cached', '-z', '--raw', '--no-renames', '--no-abbrev', head or EMPTY_TREE)))
    if not rows:
        return [], []
    size = _sizes([r[3] for r in rows])
    big = [r for r in rows if size.get(r[3], 0) > limit and not allowed(r[4], allow)]
    if big:
        old = _tree_oids(head) if head else set()
        branch = subprocess.run(['git', 'symbolic-ref', '-q', '--short', 'HEAD'], capture_output=True, text=True).stdout.strip()
        remote = main_refs(gated, local=False)
        pushed_others = [o for o in others if _on_main(o, remote)]       # 同步上游、git pull：带进来的已在远端主干上
        revs = main_refs(gated) + (pushed_others if branch in gated else list(others))
        there = _at(revs, sorted({r[4] for r in big}))
        big = [r for r in big if r[3] not in old and not any(there.get((v, r[4])) == r[3] for v in revs)
               and not _was(main_refs(gated), r[4], r[3])]
    warn = []
    if not (merge or others):
        small = {r[4] for r in rows if r not in big and size.get(r[3], 0) <= limit}
        num = _git('diff-index', '--cached', '-z', '--numstat', '--no-renames', head or EMPTY_TREE).split('\0')
        warn = [l.split('\t', 2)[2] for l in num if l.startswith('-\t-\t') and l.split('\t', 2)[2] in small]
    return [(r[4], size[r[3]]) for r in big], warn


def pushed(limit, allow, gated, old, new):
    """推 gated 分支：这次推上去的提交里新加的超限文件 -> [(路径, 字节, 头一个带它的提交)]，同一路径同一内容只报一次。
    old 是远端原来那个提交（全 0 或本地没有的不算）；哪个远端的主干上已有的提交都不查。"""
    known = bool(old) and not ZERO.match(old) and subprocess.run(
        ['git', 'cat-file', '-e', old + '^{commit}'], capture_output=True).returncode == 0
    mains = main_refs(gated, local=False) + ([old] if known else [])
    revs = _git('rev-list', '--reverse', '--parents', new, '--not', *mains).splitlines()
    if not revs:
        return []
    parents = {l.split()[0]: l.split()[1:] for l in revs}
    feed = ''.join('%s %s\n' % (s, ps[0]) if ps else '%s\n' % s for s, ps in parents.items())
    rows = _changed(_raw(_git('diff-tree', '--stdin', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', '--root', inp=feed)))
    size = _sizes([r[3] for r in rows])
    big = [r for r in rows if size.get(r[3], 0) > limit and not allowed(r[4], allow)]
    if not big:
        return []
    had = _tree_oids(old) if known else set()
    out, seen = [], set()
    for sha, _, _, oid, path in big:
        ps = parents.get(sha, [])
        if oid in had or (path, oid) in seen:
            continue
        if ps and oid in _tree_oids(ps[0]):              # 这个提交里挪动、复制原有的
            continue
        if len(ps) > 1 and any(v == oid for v in _at(ps[1:], [path]).values()):     # 合并带进来的：在那个父提交里就有
            continue
        if _was(mains, path, oid):                       # 主干上以前就有过（恢复删掉的）
            continue
        seen.add((path, oid))
        out.append((path, size[oid], sha))
    order = list(parents)
    return sorted(out, key=lambda x: order.index(x[2]))


def block_commit(hits, limit, where, soft=False):
    return (t('pg: This commit contains files over the limit ({limit}); {outcome}:\n{files}\nAdd generated or downloaded files to .gitignore. If staged, first run git rm --cached <file>. Store large assets outside Git (artifact storage or release attachments). To track an exception, add it to big_file_allow ({config}). The same entry controls big_file_limit.\n', limit=human(limit), outcome=t('allowing the commit because the configuration is unreadable') if soft else t('commit rejected'), files='\n'.join('  %s  %s' % (p, human(n)) for p, n in hits), config=where))


def block_push(hits, limit, branch, where, soft=False):
    return (t('pg: Commits pushed to {branch} add files over the limit ({limit}); {outcome} (this can happen when committing without hooks):\n{files}\nRewrite the unpushed commits to remove these files using rebase or reset and recommit. Deleting them in a later commit leaves them in history. Ignore generated or downloaded files, or add an intentional exception to big_file_allow ({config}) and retry. PG_PUSH_REASON cannot override the file size limit.\n', branch=branch, limit=human(limit), outcome=t('allowing the push because the configuration is unreadable') if soft else t('push rejected'), files='\n'.join(t('  {path}  {size} (commit {commit})', path=p, size=human(n), commit=s[:8]) for p, n, s in hits), config=where))


def warn_text(paths):
    return t('pg: Warning: added or changed binary files below the limit: {files}. Verify they belong in Git (for example images or fonts). Add generated or downloaded files to .gitignore.\n', files=t(', ').join(paths))
