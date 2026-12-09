# -*- coding: utf-8 -*-
"""计划里引用的文档，供复盘对照探路步和开写步、读探路结论。

认引用（build）：
- 步的正文里写的 .md 路径，带不带反引号都认；
- 解析顺序：先相对项目根，再相对配置里每个仓库的目录，光写文件名的到 workdocs 里找；先找现在有的，再找 git 里删过的；
  紧贴在中文后面的（「改了规划.md」）从长往短试，对上了才算；
- 跟工作文件的生命周期同一个认法（parse.owner_branch）：workdocs 里文件名用分支名开头的，也算登记了那个分支的步引用的。
清单里只放 Git 跟踪的文档和删过的文档。

现读（read）：只认引用清单里的键，读之前再查一遍
（realpath 在项目根内、不在 .git 下、只给 .md、所在仓库在 git 里跟踪着、只有一个名字、大小上限），照查的那个真位置从项目根
一级一级打开（read_file：哪级都不跟软链、不阻塞、不读硬链），已删的用 git cat-file 取删之前那版。
"""
import os
import posixpath
import stat
import re
import subprocess

from . import oscompat as OS
from . import parse as P
from .i18n import translator


t = translator(__name__)

LIMIT = 512 * 1024          # 一份文档最多读这么大
# 完整路径后面可以跟反引号和「节名」；节名里的文字不另算引用。
TOKEN = re.compile(r'(?<![\w./\-])((?:[\w.\-]+/)*[\w.\-]+\.md)(?![\w\-])' + r'`?(?:「[^」\n]{1,40}」)?')
_gone_cache = {}            # (仓库目录, HEAD) -> {仓库里的路径: (删掉它的提交, 时刻)}


def git(d, *args, timeout=20):
    try:
        p = subprocess.run(['git', '-C', d, '-c', 'core.quotepath=off'] + list(args), capture_output=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        return 1, b''
    return p.returncode, p.stdout


def ok_rel(rel):
    """写法上能要的路径：相对、没有 . .. 和 .git 这一级、.md 结尾。"""
    if not isinstance(rel, str) or not rel.endswith('.md') or rel.startswith('/') or '\x00' in rel or '\\' in rel:
        return False
    return all(x not in ('', '.', '..', '.git') for x in rel.split('/'))


def under(path, top):
    return path == top or path.startswith(top.rstrip(os.sep) + os.sep)


def repo_dirs(cfg, root):
    """能放文档的仓库 [(相对项目根的目录, 仓库顶层的 realpath)]：项目根自己是仓库的算上，加配置里的仓库；
    顶层不在项目根里的不要。"""
    rr = os.path.realpath(root)
    cands = ['.'] if os.path.exists(os.path.join(root, '.git')) else []
    cands += [r.get('path') or '.' for r in cfg.get('repos') or []]
    out, seen = [], set()
    for c in cands:
        d = os.path.realpath(os.path.join(root, os.path.expanduser(c)))
        code, top = git(d, 'rev-parse', '--show-toplevel')
        top = os.path.realpath(top.decode('utf-8', 'replace').strip()) if code == 0 and top.strip() else ''
        if not top or top in seen or not under(top, rr):
            continue
        seen.add(top)
        out.append((os.path.relpath(top, rr).replace(os.sep, '/'), top))
    return out


def owner(rr, dirs, full):
    """realpath 落在哪个仓库里（最深的那个）-> (相对项目根的目录, 仓库顶层, 仓库里的路径) 或 None。"""
    best = max((x for x in dirs if under(full, x[1])), key=lambda x: len(x[1]), default=None)
    if not best:
        return None
    return best[0], best[1], os.path.relpath(full, best[1]).replace(os.sep, '/')


def check_now(root, dirs, rel, tracked):
    """现在有的文件能不能给看：-> ({'repo', 'path'}, 真位置相对项目根的路径) 或 (None, None)。tracked(仓库顶层, 仓库里的路径) 判 git 跟踪没有。
    读的时候照这次查的真位置读（read_file 一级一级打开），查完被换掉的读不到。"""
    if not ok_rel(rel):
        return None, None
    rr = os.path.realpath(root)
    full = os.path.realpath(os.path.join(rr, *rel.split('/')))
    if not under(full, rr) or full == rr or not full.endswith('.md') or not os.path.isfile(full):
        return None, None
    real = os.path.relpath(full, rr).replace(os.sep, '/')
    if not ok_rel(real) or links(full) != 1:
        return None, None
    o = owner(rr, dirs, full)
    if not o or not ok_rel(o[2]) or not tracked(o[1], o[2]):
        return None, None
    return {'repo': o[0], 'path': o[2]}, real


def allowed_now(root, dirs, rel, tracked):
    """check_now 的头一样：-> {'repo', 'path'} 或 None。"""
    return check_now(root, dirs, rel, tracked)[0]


def links(full):
    try:
        return os.stat(full).st_nlink
    except OSError:
        return 0


def ls_md(d):
    code, out = git(d, 'ls-files', '-z', '--', '*.md')
    return {x.decode('utf-8', 'replace') for x in out.split(b'\0') if x} if code == 0 else set()


def deleted(d):
    """仓库里删过的 .md -> {仓库里的路径: (删它的提交, 时刻)}，最近一次删的为准；按 HEAD 缓存。"""
    code, head = git(d, 'rev-parse', 'HEAD')
    key = (d, head.strip())
    if key not in _gone_cache:
        code, out = git(d, 'log', '--no-renames', '--diff-filter=D', '--name-only', '--format=@%H %ct', '--', '*.md', timeout=60)
        got, cur = {}, None
        for l in out.decode('utf-8', 'replace').split('\n') if code == 0 else []:
            if l.startswith('@'):
                sha, _, ts = l[1:].partition(' ')
                cur = (sha, int(ts or 0))
            elif l.strip() and cur:
                got.setdefault(l.strip(), cur)
        _gone_cache.clear() if len(_gone_cache) > 32 else None
        _gone_cache[key] = got
    return _gone_cache[key]


def join(base, rel):
    return posixpath.normpath(posixpath.join(base, rel)) if base != '.' else posixpath.normpath(rel)


def build(cfg, root, rows):
    """rows：[(步, [登记的分支名])]，每步写上 docs（引用的文档键，照出现先后，再加分支名开头挂上的）。
    返回 {相对项目根的路径: {'repo', 'path', 'gone': [提交, 时刻]（删了的才有）}}。"""
    dirs = repo_dirs(cfg, root)
    ls = {d: ls_md(d) for _, d in dirs}
    now, gone = {}, {}
    for base, d in dirs:
        for p in ls[d]:
            now.setdefault(join(base, p), None)
        for p, (sha, ts) in deleted(d).items():
            rel = join(base, p)
            if p not in ls[d] and ok_rel(p) and ok_rel(rel):
                gone.setdefault(rel, {'repo': base, 'path': p, 'gone': [sha, ts]})
    files, checked = {}, {}

    def ok(rel):
        if rel in now:
            if rel not in checked:
                checked[rel] = allowed_now(root, dirs, rel, lambda d, p: p in ls.get(d, ()))
            if checked[rel]:
                files[rel] = checked[rel]
                return True
        return False

    def ok_gone(rel):
        if rel in gone and rel not in now:
            files[rel] = gone[rel]
            return True
        return False
    bases = [b for b, _ in dirs]
    bases = ['.'] + [b for b in bases if b != '.']
    wds = [posixpath.normpath(w) for w in cfg.get('workdocs') or []]
    resolved = {}

    def resolve(tok):
        if tok in resolved:
            return resolved[tok]
        first = tok.split('/')[0]
        for i in range(max(1, len(first) - 3) if '/' not in tok else max(1, len(first))):
            cand = tok[i:]
            if not cand or cand.startswith('/'):
                break
            for test in (ok, ok_gone):
                for rel in [join(b, cand) for b in bases] + ([join(w, cand) for w in wds] if '/' not in cand else []):
                    if ok_rel(rel) and test(rel):
                        resolved[tok] = rel
                        return rel
        resolved[tok] = None
        return None
    # 工作文件按分支名挂到步上（跟 core.orphan_docs 同一个认法：最长的分支名赢）
    wfiles = sorted({r for r in list(now) + list(gone) if posixpath.dirname(r) in wds})
    branches = {b for _, bs in rows for b in bs}
    by_branch = {}
    for rel in wfiles:
        b = P.owner_branch(posixpath.basename(rel), branches)
        if b:
            by_branch.setdefault(b, []).append(rel)
    for r, bs in rows:
        keys = []
        for match in TOKEN.finditer(r.get('body') or ''):
            rel = resolve(match.group(1))
            if rel and rel not in keys:
                keys.append(rel)
        for b in bs:
            for rel in by_branch.get(b, []):
                if rel not in keys and (ok(rel) or ok_gone(rel)):
                    keys.append(rel)
        r['docs'] = keys
    return files


def read(cfg, root, key, meta, limit=LIMIT):
    """现读清单里的一份：-> {'text', 'gone': [提交, 时刻] 或 None, 'big': 字节数（超上限时，text 为空）}，读不到返回 None。"""
    if not ok_rel(key) or not isinstance(meta, dict):
        return None
    dirs = repo_dirs(cfg, root)
    if meta.get('gone'):
        sha, ts = (list(meta['gone']) + [None, None])[:2]
        top = dict(dirs).get(meta.get('repo'))
        path = meta.get('path')
        if not top or not ok_rel(path) or not re.fullmatch(r'[0-9a-f]{40}', str(sha)) or join(meta['repo'], path) != key:
            return None
        code, row = git(top, 'ls-tree', '-z', sha + '^', '--', path)
        if code or not row.startswith(b'100'):              # 只给普通文件（软链读出来是目标路径那串字）
            return None
        spec = '%s^:%s' % (sha, path)
        code, kind = git(top, 'cat-file', '-t', spec)
        if code or kind.strip() != b'blob':
            return None
        code, size = git(top, 'cat-file', '-s', spec)
        n = int(size.strip() or 0) if code == 0 else 0
        if n > limit:
            return {'text': '', 'gone': [sha, ts], 'big': n}
        code, out = git(top, 'cat-file', 'blob', spec)
        return None if code else {'text': out.decode('utf-8', 'replace'), 'gone': [sha, ts], 'big': 0}
    m, real = check_now(root, dirs, key, lambda d, p: git(d, 'ls-files', '-z', '--', ':(literal)' + p) == (0, p.encode('utf-8') + b'\0'))
    return read_file(os.path.realpath(root), real, limit) if m else None


def read_file(top, rel, limit=LIMIT):
    """查过的一份文件现读：top 是允许的根（真位置），rel 是查的时候它的真位置相对 top 的路径。
    -> {'text', 'gone': None, 'big'（超上限时的字节数，text 为空）} 或 None。
    一级一级打开、不跟软链、不阻塞；只读只有一个名字的普通文件（硬链能把根外的文件带进来）。"""
    try:
        *parts, name = rel.split('/')
        with OS.open_directory(top, parts) as folder:
            fd = folder.open_read(name)
    except (OSError, ValueError, TypeError, AttributeError):
        return None
    with os.fdopen(fd, 'rb') as f:
        fs = os.fstat(f.fileno())
        if not stat.S_ISREG(fs.st_mode) or fs.st_nlink != 1:
            return None
        if fs.st_size > limit:
            return {'text': '', 'gone': None, 'big': fs.st_size}
        return {'text': f.read(limit + 1).decode('utf-8', 'replace'), 'gone': None, 'big': 0}
