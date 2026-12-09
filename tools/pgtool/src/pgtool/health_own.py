# -*- coding: utf-8 -*-
"""pg health 的派生仓库那部分：只量自家的（代码健康配置顶层 upstream，写法 spec/health.schema.json，规矩见技能 projectgarden-rules 的
references/code-health.md「Derived repositories: measure only your own」）。

比较点：HEAD 能到的对上 <tags> 的上游版本标签里最新的那个（不是别的这样的标签的祖先、版本号最大）；subtrees 里的目录各跟 HEAD
能到的最近一次 subtree --squash 提交（说明里有 git-subtree-dir: <目录> 的）的树比。几棵树拼成一棵「上游树」，工作区跟它比（git diff -M -U0），
新的那边加的、改的行就是自家的行；没忽略的新文件整个算自家的。样例 spec/fixtures/health-own.json。

找不到比较点抛 Unavailable（pg health 退出码 3，这次跑不了）：没有对上的标签，或合并提交合的标签（Merge tag '<标签>'）这里没有，
多半是合上游时标签没推到自家远端（看板的镜像从自家远端拉）。
"""
import contextlib
import fnmatch
import os
import re
import shutil
import subprocess
import tempfile
from .i18n import translator


t = translator(__name__)

MERGED = re.compile(r"^Merge tag '([^']+)'")
HUNK = re.compile(r'^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@')
TRAILER = re.compile(r'^(git-subtree-dir|git-subtree-mainline|git-subtree-split):\s*(\S+)\s*$', re.M)
PUSH = 'from a clone with the tag, run git push origin %s'


class Unavailable(Exception):
    """找不到比较点：这次跑不了（退出码 3）。"""


def git(root, *args, env=None):
    p = subprocess.run(['git', '-C', root] + list(args), capture_output=True, env=env)
    if p.returncode:
        raise RuntimeError(t('git %s: %s') % (' '.join(args), p.stderr.decode('utf-8', 'replace').strip()[-300:]))
    return p.stdout.decode('utf-8', 'surrogateescape')


def resolves(root, ref):
    return subprocess.run(['git', '-C', root, 'rev-parse', '--verify', '-q', ref + '^{commit}'], capture_output=True).returncode == 0


def unquote(name):
    """git 给特殊字符的路径加的 C 风格引号 -> 原样。"""
    if not (name.startswith('"') and name.endswith('"')):
        return name
    raw, out, i = name[1:-1], bytearray(), 0
    simple = {'n': 10, 't': 9, '"': 34, '\\': 92, 'a': 7, 'b': 8, 'f': 12, 'r': 13, 'v': 11}
    while i < len(raw):
        ch = raw[i]
        if ch == '\\' and i + 1 < len(raw):
            nxt = raw[i + 1]
            if nxt in simple:
                out.append(simple[nxt])
                i += 2
                continue
            if re.match(r'[0-7]{3}', raw[i + 1:i + 4]):
                out.append(int(raw[i + 1:i + 4], 8))
                i += 4
                continue
        out += ch.encode('utf-8', 'surrogateescape')
        i += 1
    return out.decode('utf-8', 'surrogateescape')


def upstream_tag(root, pattern, rev):
    """-> (标签, 提交)：rev 能到的对上 pattern 的标签里，去掉是别的这样的标签的祖先的，剩下的取版本号最大的（上游从维护分支的
    v1.9 合到主线的 v2.0，跟 v2.0 比；不用 git describe 的「离得最近」，它会停在提交更少的 v1.9）。
    再查合并提交（Merge tag '<标签>'）合进来的、比较点还没包含的标签这里有没有：合了却没有，比较点会停在旧版本、把上游的改动
    算成自家的，宁可跑不了。"""
    names = git(root, 'tag', '--merged', rev, '--list', pattern, '--sort=-v:refname').split()
    tag = ref = ''
    if names:
        shas = dict(zip(names, git(root, 'rev-parse', *[n + '^{commit}' for n in names]).split()))
        p = subprocess.run(['git', '-C', root, 'rev-list', '--stdin'], input=''.join(c + '^@\n' for c in set(shas.values())),
                           capture_output=True, text=True)
        below = set(p.stdout.split()) if p.returncode == 0 else set()
        tag = next(n for n in names if shas[n] not in below) if any(shas[n] not in below for n in names) else names[0]
        ref = shas[tag]
    for line in git(root, 'log', '--merges', '--format=%h %P%x1f%s', ('^' + ref) if ref else rev, rev).splitlines():
        head, _, subject = line.partition('\x1f')
        sha, *parents = head.split()
        m = MERGED.match(subject)
        if not (m and fnmatch.fnmatchcase(m.group(1), pattern)) or resolves(root, 'refs/tags/' + m.group(1)):
            continue
        if ref and all(ancestor(root, par, ref) for par in parents[1:]):
            continue                        # 合进来的已经在比较点里（更新的版本包含它）
        raise Unavailable(t(
            'Merge {sha} used upstream version {m}, whose tag is missing here. Comparison falls back to {value}, counting '
            "upstream changes as local. Push the upstream tag to this repository's remote: {PUSH}",
            sha=sha, m=m.group(1), value=(' ' + tag) if tag else t('an older version'), PUSH=t(PUSH) % m.group(1),
        ))
    if not tag:
        raise Unavailable(t(
            "No upstream tag reachable from {value} matches {pattern}. Push the upstream tags to this repository's remote: "
            '{PUSH}. Merge upstream with git merge <tag>',
            value='HEAD' if rev == 'HEAD' else rev[:10], pattern=pattern, PUSH=t(PUSH) % t('<tag>'),
        ))
    return tag, ref


def ancestor(root, a, b):
    return subprocess.run(['git', '-C', root, 'merge-base', '--is-ancestor', a, b], capture_output=True).returncode == 0


def subtree_commit(root, d, cache, rev):
    """目录 d 的上游：rev 能到的最近一次 subtree 压成一个的提交（说明里有 git-subtree-dir: d、没有 git-subtree-mainline 的）。
    split --rejoin 生成的不算：它的树是自家改过的（同一个 git-subtree-split 的、带 mainline 的 Split 合并提交认出它）。
    要用 --squash 带进来；找不到抛 Unavailable。"""
    if 'log' not in cache:
        recs = []
        for rec in git(root, 'log', '--format=%H%x1f%B%x1e', '--grep=git-subtree-dir:', rev).split('\x1e'):
            sha, _, body = rec.strip('\n').partition('\x1f')
            keys = {}
            for k, v in TRAILER.findall(body):
                keys.setdefault(k, v)
            if sha.strip() and keys.get('git-subtree-dir'):
                recs.append((sha.strip(), keys))
        cache['log'] = recs
        cache['rejoined'] = {k.get('git-subtree-split') for _, k in recs if 'git-subtree-mainline' in k}
    for sha, keys in cache['log']:
        if keys['git-subtree-dir'].rstrip('/') != d or 'git-subtree-mainline' in keys:
            continue
        if keys.get('git-subtree-split') in cache['rejoined']:
            continue
        return sha
    raise Unavailable(t(
        'No upstream subtree commit for {d} (a squash commit with git-subtree-dir: {d}). Add and pull subtrees with --squash, '
        'preserving git-subtree-dir and git-subtree-split in the message',
        d=d,
    ))


def upstream_tree(root, ref, subs):
    """上游标签的树，subtree 目录换成各自上游的树 -> 树的提交号。用临时索引拼，不碰仓库的索引。"""
    tmp = tempfile.mkdtemp(prefix='pg-health-own-')
    try:
        env = dict(os.environ, GIT_INDEX_FILE=os.path.join(tmp, 'index'))
        git(root, 'read-tree', ref, env=env)
        for d, sq in sorted(subs.items()):
            git(root, 'rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', d, env=env)
            git(root, 'read-tree', '--prefix=%s/' % d, sq + '^{tree}', env=env)
        return git(root, 'write-tree', env=env).strip()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def binary(root, rel):
    try:
        with open(os.path.join(root, rel), 'rb') as f:
            return b'\0' in f.read(8192)
    except OSError:
        return True


def own_lines(root, tree, rev=None):
    """工作区（rev 给了是那个提交）跟上游树比 -> ({文件: [自家的行号]}, {文件: (自家的行的内容…)}, 上游树里的文件)：diff 新的那边加的、
    改的行；工作区里没忽略的新文件上游没有的整个算；二进制不算（.gitattributes 写了 -diff 的照样按内容认）。"""
    out = git(root, '-c', 'core.quotePath=false', 'diff', '-M', '-U0', '--text', '--no-color', '--no-ext-diff', '--no-textconv',
              '--src-prefix=a/', '--dst-prefix=b/', tree, *([rev] if rev else []))
    lines, text, cur, header = {}, {}, None, False
    for line in out.split('\n'):
        if line.startswith('diff --git '):
            cur, header = None, True
        elif header and line.startswith('+++ '):       # 只在文件头里认：内容是 "++ …" 的行在 diff 里也是 "+++ "
            name = line[4:]
            name = name[:-1] if name.endswith('\t') else name       # 带空格的路径 git 在后面加一个制表符
            name = unquote(name)
            cur = name[2:] if name.startswith('b/') else None
        elif line.startswith('@@ ') and (header or cur is not None):
            header = False
            m = HUNK.match(line)
            if cur is not None and m:
                start, n = int(m.group(1)), int(m.group(2) if m.group(2) is not None else 1)
                if n:
                    lines.setdefault(cur, []).extend(range(start, start + n))
        elif not header and cur is not None and line.startswith('+'):
            text.setdefault(cur, []).append(line[1:])
    had = set(git(root, 'ls-tree', '-r', '--name-only', '-z', tree).split('\0')) - {''}
    if rev is None:
        for rel in [r for r in lines if binary(root, r)]:
            lines.pop(rel)
            text.pop(rel, None)
        for rel in git(root, 'ls-files', '-z', '--others', '--exclude-standard').split('\0'):
            p = os.path.join(root, rel)
            if not rel or rel in had or os.path.islink(p) or not os.path.isfile(p):
                continue
            with open(p, 'rb') as f:
                data = f.read()
            if b'\0' in data[:8192]:
                continue
            body = data.decode('utf-8', 'surrogateescape').split('\n')
            body = body[:-1] if body and body[-1] == '' else body
            if body:
                lines[rel], text[rel] = list(range(1, len(body) + 1)), body
    return {k: sorted(set(v)) for k, v in lines.items()}, {k: tuple(v) for k, v in text.items()}, had


def norm(item):
    path = str(item).split('::', 1)[0]
    while path.startswith('./'):
        path = path[2:]
    return path


class Own:
    """这次自家的东西：lines {文件: [行号]}，比较点 tag、ref，subtree 目录 subs {目录: 提交}，拼好的上游树 tree。"""

    def __init__(self, root, tag, ref, subs, tree, lines, upstream_files, text=None):
        self.root, self.tag, self.ref, self.subs, self.tree, self.lines = root, tag, ref, subs, tree, lines
        self.text = text or {}
        self.upstream_files = upstream_files
        self._dirs = None

    def count(self, rel):
        return len(self.lines.get(rel, ()))

    def has(self, path):
        """path（文件或目录，'.' 是整个仓库）里有没有自家的行。"""
        path = path.rstrip('/')
        if path in ('', '.'):
            return bool(self.lines)
        return path in self.lines or any(f.startswith(path + '/') for f in self.lines)

    def is_path(self, path):
        """是不是仓库里（工作区或上游树里）的文件或目录。"""
        path = path.rstrip('/')
        if path in ('', '.') or os.path.exists(os.path.join(self.root, path)) or path in self.upstream_files:
            return True
        if self._dirs is None:
            self._dirs = {f.rsplit('/', 1)[0] for f in self.upstream_files if '/' in f}
            for d in list(self._dirs):
                while '/' in d:
                    d = d.rsplit('/', 1)[0]
                    self._dirs.add(d)
        return path in self._dirs

    def keep(self, item):
        """命令打的 {项: 数} 留不留：项是路径（或 <路径>::<名>，开头的 ./ 不算）的只留有自家的行的；不是路径的照留。"""
        path = norm(item)
        return self.has(path) or not self.is_path(path)

    def changed_since(self, old, changed):
        """分叉点以来改到的文件里，自家的行变了的（old 是分叉点那时的 Own）：上游带进来的改动不算改到。"""
        return [f for f in changed if self.text.get(f) != old.text.get(f)]

    def note(self):
        return t(
            'upstream: compared with {tag} ({self2}){items}',
            tag=self.tag, self2=self.ref[:10],
            items=''.join(t('; {d} compared with {sq}', d=d, sq=sq[:10]) for d, sq in sorted(self.subs.items())),
        )

    def info(self):
        return {'tag': self.tag, 'commit': self.ref, 'subtrees': self.subs, 'tree': self.tree}


def bad_config(up):
    """配置的 upstream 哪儿不对（键在 health_config.check_config 查过）-> 说明或 ''。"""
    if not (isinstance(up.get('tags'), str) and up['tags'].strip()):
        return t('upstream tags must be an upstream tag pattern such as v[0-9]*')
    subs = up.get('subtrees', [])
    if not (isinstance(subs, list) and all(isinstance(d, str) and d.strip('/') for d in subs)):
        return t('upstream subtrees must be a list of subtree paths relative to the repository root')
    return ''


@contextlib.contextmanager
def cmd_env(own):
    """数法命令的环境：配了 upstream 加 PG_HEALTH_UPSTREAM（上游标签的提交）、PG_HEALTH_UPSTREAM_TREE（拼上 subtree 的上游树）、
    PG_HEALTH_OWN（一个临时文件，一行一个有自家的行的文件，跑完删）；没配是 None（照原样）。"""
    if own is None:
        yield None
        return
    fd, listing = tempfile.mkstemp(prefix='pg-health-own-')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', errors='surrogateescape') as f:
            f.write(''.join(rel + '\n' for rel in sorted(own.lines)))
        yield dict(os.environ, PG_HEALTH_UPSTREAM=own.ref, PG_HEALTH_UPSTREAM_TREE=own.tree, PG_HEALTH_OWN=listing)
    finally:
        os.remove(listing)


def find(root, up, rev=None):
    """照配置的 upstream 找比较点、算自家的行 -> Own；rev 不给是工作区，给了是那个提交（「只看改到的项」比分叉点那时用）。
    找不到抛 Unavailable。"""
    at = rev or 'HEAD'
    tag, ref = upstream_tag(root, up['tags'], at)
    subs, cache = {}, {}
    for d in up.get('subtrees') or ():
        d = d.strip('/')
        present = subprocess.run(['git', '-C', root, 'cat-file', '-e', '%s:%s' % (at, d)], capture_output=True).returncode == 0
        if present or (rev is None and os.path.isdir(os.path.join(root, d))):
            subs[d] = subtree_commit(root, d, cache, at)
    tree = upstream_tree(root, ref, subs) if subs else git(root, 'rev-parse', ref + '^{tree}').strip()
    lines, text, had = own_lines(root, tree, rev)
    return Own(root, tag, ref, subs, tree, lines, had, text)
