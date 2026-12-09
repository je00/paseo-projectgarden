# -*- coding: utf-8 -*-
"""Project Garden 的钩子：该装哪几种、装没装、对不对。`pg hooks`、`pg init --hooks` 和看板对账共用。

四种：
- commit-msg：每个仓库都装，调 `pg hook commit-msg` 查提交说明（技能 commit-style）。配置 commit_msg：
  warn 只提醒（默认）、block 不合规就拦、off 不装（本工具早先装的算过时，`pg hooks` 删掉）；项目里写一份，repos[] 里可以单独改。
- pre-commit、pre-merge-commit：每个仓库都装（`pg hook pre-commit`）。先拦大文件（bigfiles.staged，上限和允许名单见 big_rules）；
  项目仓库还检查改动的域文档格式。
- pre-push：每个仓库都装（`pg hook git-pre-push`）：推 gated 分支（默认 main）先拦这次推的提交里新加的大文件（bigfiles.pushed）；
  写了 check 的仓库再要检查凭证，配了 review_paths 的要安全路径的审查记录（push.py）。两样都没写的仓库已经有别的工具的 pre-push
  （Git LFS 这类）的，不换也不串接，只报一句「推主干那道兜底没装」（notes），不算钩子不对；写了的照旧算（凭证、审查记录跟着不查）。
不在哪个项目里、也要照 commit-style 写说明的仓库，记在本机 projects.json 的 hook_repos：
  [{"path": "~/路径/仓库", "commit_msg": "warn", "big_file_limit": "1 MB", "big_file_allow": []}]，装 commit-msg 和拦大文件的那三种
  （钩子里不带项目配置）；同一个仓库也是哪个项目的仓库的，整条跟着项目走，hook_repos 里重复的只认第一条（standalone_repos）。
  `pg hooks --extras` 只装这些，`pg hooks --all` 先装各项目再装这些。
git 钩子装在共用的 hooks 目录（git rev-parse --git-common-dir），工作副本也走它。
同名钩子不是本工具装的（没有下面的 MARK，也不是早先 commit-style 的 install-hook 装的）不覆盖，报出来。
仓库的 core.hooksPath 指到别处（上游带的 husky、lefthook 这类装依赖时写的）时，git 只跑那里的钩子，pg 的不跑：
照常装进 .git/hooks，不替项目取消，报出来、给两种修法（hooks_path、tip），--check 算没装好。
"""
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shlex
import stat
import subprocess
import sys
import tempfile

from . import oscompat as OS
from . import core as C
from . import data_paths as D
from . import gitrefs as GR
from . import landfacts as LF
from . import layout as L
from . import layoutgit as LG
from . import planstore as PS
from .i18n import translator

t = translator(__name__)

MARK = '# projectgarden：'
LEGACY = ('# commit-style：',)      # 1.2.0 之前 commit-style 的 install-hook 装的，当本工具的旧版换掉
WORD = {'missing': 'missing', 'outdated': 'outdated', 'foreign': 'managed by another tool (left in place)', 'no-repo': 'repository unavailable',
        'bypassed': 'hooks bypassed', 'unreadable': 'unreadable', 'ok': 'up to date'}


def state_text(state):
    return t(WORD[state])


def hooks_dir(repo):
    directory = common_dir(repo)
    return os.path.join(directory, 'hooks') if directory else None


def body(kind, mode='warn', *, managed=False):
    """钩子的内容。托管项目的钩子带 --managed。"""
    executable, *args = C.pg_argv(hook=True)
    argv = [executable, *args]
    if OS.WINDOWS:
        argv = [PureWindowsPath(path).as_posix() for path in argv]
    pg = ' '.join(shlex.quote(arg) for arg in argv)
    guard = '[ %s %s ] || exit 0\n' % ('-f' if OS.WINDOWS else '-x', shlex.quote(argv[0]))
    if args:
        guard += '[ -f %s ] || exit 0\n' % shlex.quote(argv[1])
    elif OS.WINDOWS:
        pg = '/bin/bash ' + pg
    cf = ' --managed' if managed else ''
    if kind == 'commit-msg':
        description = f'Validate commit messages using the commit-style rules ({mode})'
        command = 'commit-msg "$1"' + (' --warn' if mode == 'warn' else '')
    elif kind in ('pre-commit', 'pre-merge-commit'):
        description = 'Reject large files and validate changed domain documents'
        command = 'pre-commit' + (' --merge' if kind == 'pre-merge-commit' else '') + cf
    else:
        description = 'Check file sizes, check stamps and review records before pushing to protected branches'
        command = f'git-pre-push{cf} "$@"'
    return f'#!/bin/sh\n{MARK}{description}\n{guard}exec {pg} hook {command}\n'


def hooks_path(repo):
    """core.hooksPath 把 git 跑钩子的目录挪走了：返回配的值；没设、或指的就是这个仓库自己的 hooks 目录，返回空。
    相对路径按仓库根算（git 也这么算）。"""
    if not repo or not os.path.exists(repo):
        return ''
    checkout = PS.git_identity(repo)
    top = checkout.top if checkout else repo
    if not PS.code_config(top).last('core.hookspath'):
        return ''
    v = PS.code_config_path(top, 'core.hooksPath')
    d = hooks_dir(repo) if v else None
    if not d:
        return ''
    full = os.path.join(top, v)
    return '' if os.path.realpath(full) == os.path.realpath(d) else v


def tip(lab, repo, hp, wants):
    """钩子被挪走时给的两种修法。wants 是这个仓库要的 [(种类, 内容)]，不装的（内容为空）不提。"""
    wants = [(k, w) for k, w in wants if w is not None]
    lines = t('; ').join(t('Add `{command}` to {hook}', hook=k, command=w.splitlines()[-1].replace('exec ', '', 1)) for k, w in wants)
    return (t('{repo} sets core.hooksPath to {path}. Git runs hooks from that path and skips these pg hooks in .git/hooks: {hooks}{impact}. To use pg hooks directly, run `git -C {directory} config --unset core.hooksPath` and disable the other tool during dependency installation (for example HUSKY=0). To keep those hooks, add these commands to them: {commands}', repo=lab, path=hp, hooks=t(', ').join(k for k, _ in wants), impact=t(' (including the main branch push check)') if any(k == 'pre-push' for k, _ in wants) else '', directory=short(repo), commands=lines))


def git_state(repo, kind, want):
    """commit_msg 是 off 时仍报告过时或读不了的旧文件。"""
    d = hooks_dir(repo)
    state = file_state(Path(d, kind), want) if d else 'no-repo'
    return state if want is not None or state in ('outdated', 'unreadable') else 'ok'


def hook_file(path):
    before = path.lstat()
    text = (path.read_bytes().decode('utf-8', errors='replace')
            if stat.S_ISREG(before.st_mode) and not OS.is_link(before) and not OS.is_link(path.parent.lstat()) else '')
    return before, text


def marked(text):
    return any(line.startswith((MARK, *LEGACY)) for line in text.splitlines()[:2])


def file_state(path, want):
    try:
        before, have = hook_file(path)
    except FileNotFoundError:
        return 'missing'
    except OSError:
        return 'unreadable'
    if not have:
        return 'foreign'
    if have == want and (OS.WINDOWS or before.st_mode & 0o111 and os.access(path, os.X_OK)):
        return 'ok'
    return 'outdated' if marked(have) else 'foreign'


def remove_git_hook(path):
    """Remove a regular marked hook from the repository's own hook directory."""
    try:
        before, have = hook_file(path)
        if marked(have):
            _check_unchanged(path, before)
            path.unlink()
            return True
    except FileNotFoundError:
        pass
    return False


def outside_env():
    """去别的仓库（或同一仓库的别的工作副本）跑 git 用的环境：去掉 git 给钩子导出的 GIT_DIR、GIT_INDEX_FILE 这类
    （`git rev-parse --local-env-vars` 列的）。不去掉的话，在工作副本里提交时 `git -C <主检出的子目录>` 会把那个子目录当仓库根。"""
    return PS.git_env()


def project_wants():
    """当前载入的项目要的 git 钩子：[(显示名, 仓库目录, 种类, 内容)]；同一个仓库的挨着。"""
    out = []
    for name, path in C.REPOS:
        if not path or not os.path.exists(os.path.join(path, '.git')):
            continue
        rc = C.repo_cfg(name)
        out.append((C.LABELS.get(name, name), path, 'commit-msg', commit_body(rc.get('commit_msg', C.CFG.get('commit_msg', 'warn')))))
        out += [(C.LABELS.get(name, name), path, k, w)
                for k, w in guard_bodies(managed=True)]
    return out


GUARDS = ('pre-commit', 'pre-merge-commit', 'pre-push')
KINDS = ('commit-msg', *GUARDS)


def guard_bodies(*, managed=False):
    """拦大文件和检查代码推送的三种：[(种类, 内容)]。"""
    return [(k, body(k, managed=managed)) for k in GUARDS]


def commit_body(mode):
    """commit-msg 该是什么内容；off 是 None（不装，本工具早先装的要删）。"""
    return None if mode == 'off' else body('commit-msg', mode)


def owned_dirs():
    """本机全部项目仓库的共用 Git 目录。只读配置文件，不动全局量；配置读不了的照索引登记的检出算。"""
    out = set()
    for project in PS.projects():
        try:
            c, root = C.read_config(project)
            dirs = [os.path.join(root, os.path.expanduser(r['path'])) for r in c.get('repos', [])]
        except (OSError, ValueError, subprocess.SubprocessError):
            dirs = list(dict(project.repos).values()) or [project.root]
        out |= {common for d in dirs if (common := common_dir(d))}
    return out


def common_dir(repo):
    return PS.git_common_dir(repo) if repo and os.path.isdir(repo) else ''


def hook_repos(strict=False):
    """本机索引里单独配置钩子的仓库。"""
    try:
        return PS.read_index()['hook_repos']
    except (OSError, ValueError):
        if strict:
            raise
        return []


def standalone_repos(entries, *, owned=None, common=None):
    """hook_repos 里真要单独装的：已是哪个项目的仓库的整条跳过，指向同一仓库的只留第一条。
    按共用 Git 目录比（软链、大小写、工作副本、子目录都归一）；路径不在的比不了，照留（报仓库不在）。"""
    common = common or (lambda path: common_dir(os.path.expanduser(path)))
    owned = owned_dirs() if owned is None else owned
    out, seen = [], set(owned)
    for e in entries:
        if not (isinstance(e, dict) and isinstance(e.get('path'), str) and e['path']):
            continue
        key = common(e['path'])
        if key:
            if key in seen:
                continue
            seen.add(key)
        out.append(e)
    return out


def extra_wants(entries=None):
    """本机 projects.json 的 hook_repos（去重后）：给项目外的仓库装提交说明和大文件钩子。"""
    out = []
    for e in standalone_repos(hook_repos()) if entries is None else entries:
        path = os.path.expanduser(e['path'])
        out += [(e['path'], path, 'commit-msg', commit_body(e.get('commit_msg', 'warn')))]
        out += [(e['path'], path, k, w) for k, w in guard_bodies()]
    return out


def hooks_all(args):
    """pg hooks --all（本机每个项目，加 hook_repos）、--extras（只 hook_repos）。返回退出码。"""
    check_only, bad = '--check' in args, 0
    if '--all' in args and '--extras' in args:
        raise ValueError(t('Use either --all or --extras'))
    for project in PS.projects() if '--all' in args else []:
        cfg = str(project.config)
        try:
            C.load_config(cfg)
        except (OSError, ValueError) as e:
            print(t('{path}: cannot read configuration ({error})', path=short(cfg), error=e))
            bad += 1
            continue
        wants = project_wants()
        ps = problems(wants) if check_only else []
        bad += len(ps)
        msgs = [describe(p) for p in ps] + notes(wants) if check_only else fix(wants)
        print(t('{project}: {result}', project=C.CFG['name'], result=t('; ').join(msgs) or t('All OK')))
    entries = standalone_repos(hook_repos())
    if ex := extra_wants(entries):
        ps = problems(ex, project=False) if check_only else []
        bad += len(ps)
        msgs = [describe(p) for p in ps] + notes(ex) if check_only else fix(ex, project=False)
        print(t('Repositories outside projects (hook_repos, {count}): {result}', count=len(entries), result=t('; ').join(msgs) or t('All OK')))
    return 1 if (check_only and bad) else 0


def big_rules(top, loaded, broken=False):
    """拦大文件按哪条配置：{limit, allow, gated, where, bad, soft}。loaded：载入了项目配置（C.load_config 过）；
    broken：项目配置在却读不了。先找项目配置 repos[] 里这个仓库那条，再找本机 hook_repos 里这个仓库那条，都没有用默认（1 MB、没有允许名单）。
    上限、名单写得不认的照默认拦，bad 里说一句；配置读不了（项目的、本机列表）的 soft：只提醒不拦，允许名单读不到不该误拦。"""
    from . import bigfiles as B
    entry, where, soft = {}, '', broken
    name = C.repo_of(top)[0] if loaded else None
    if name:
        entry, where = C.repo_cfg(name), t('repos entry "{repo}" in project configuration {path}', path=short(C.CONFIG), repo=name)
    else:
        mine = common_dir(top)
        try:
            entries = hook_repos(strict=True)
        except (OSError, ValueError):
            entries, soft = [], True
        for e in entries:
            if mine and common_dir(os.path.expanduser(e.get('path', ''))) == mine:
                entry, where = e, t('this repository’s hook_repos entry in {path}', path=short(str(PS.base_path() / 'projects.json')))
                break
    if not where:
        where = (t('register this repository under repos in {config} or hook_repos in {index}, then update that entry', config=short(C.CONFIG), index=short(str(PS.base_path() / 'projects.json'))) if loaded else t('register this repository under hook_repos in {index}, then update that entry', index=short(str(PS.base_path() / 'projects.json'))))
    limit = B.parse_limit(entry.get('big_file_limit'))
    bad = '' if limit else t('pg: Invalid big_file_limit ({value!r}; {location}). Using the default 1 MB limit.\n', value=entry.get('big_file_limit'), location=where)
    allow = entry.get('big_file_allow') or []
    if not (isinstance(allow, list) and all(isinstance(x, str) for x in allow)):
        bad += t('pg: big_file_allow must be a list of strings (got {value!r}; {location}). Using an empty allowlist.\n', value=allow, location=where)
        allow = []
    if soft:
        bad += t('pg: Configuration is unreadable. File sizes will be reported without blocking because the allowlist is unavailable.\n')
    gated = C.CFG.get('gated', [GR.DEFAULT_BRANCH]) if loaded else [GR.DEFAULT_BRANCH]
    return {'limit': limit or B.DEFAULT, 'allow': allow, 'gated': gated, 'where': where, 'bad': bad, 'soft': soft}


# ---------- 旧会话钩子清理 ----------

CLAUDE_SETTINGS = '.claude/settings.json'
PLUGIN_HOOK_COMMAND = 'command -v pg >/dev/null 2>&1 && pg hook claude || true'


def _legacy_session_command(command):
    if not isinstance(command, str):
        return False
    if command.strip() == PLUGIN_HOOK_COMMAND:
        return True
    try:
        words = shlex.split(command)
    except ValueError:
        return False
    if not words:
        return False
    program = Path(words[0]).name
    if program in ('pg', 'pg.exe'):
        args = words[1:]
    elif re.fullmatch(r'(?:python|pypy)[0-9.]*(?:\.exe)?', program) and words[1:3] == ['-m', 'pgtool']:
        args = words[3:]
    else:
        return False
    return args[:2] == ['hook', 'claude'] and (len(args) == 2 or len(args) == 4 and args[2] == '--config')


def _remove_legacy_session_commands(settings):
    events = settings.get('hooks', {})
    if not isinstance(events, dict):
        raise ValueError(t('Invalid hook settings'))
    removed = False
    for event, groups in list(events.items()):
        if not isinstance(groups, list):
            raise ValueError(t('Invalid hook settings'))
        remaining = []
        for group in groups:
            entries = group.get('hooks') if isinstance(group, dict) else None
            if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
                raise ValueError(t('Invalid hook settings'))
            keep = [entry for entry in entries if not _legacy_session_command(entry.get('command'))]
            if keep == entries:
                remaining.append(group)
            elif keep:
                remaining.append(dict(group, hooks=keep))
        if remaining != groups:
            removed = True
            if remaining:
                events[event] = remaining
            else:
                del events[event]
    if removed and not events:
        del settings['hooks']
    return removed


def _check_unchanged(path, expected):
    current = path.lstat()
    if (not os.path.samestat(current, expected) or current.st_mtime_ns != expected.st_mtime_ns
            or current.st_ctime_ns != expected.st_ctime_ns):
        raise ValueError(t('The file changed during cleanup. Retry the operation'))


def _write_atomic(path, text, mode, *, expected=None):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', newline='\n', dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(text)
            file.close()
            temporary.chmod(mode)
            if expected is not None:
                _check_unchanged(path, expected)
            OS.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def edit_legacy_settings(path, *, dry_run=False):
    """Whether the settings contain obsolete entries, and optionally remove them."""
    try:
        before = path.lstat()
    except FileNotFoundError:
        return False
    if path.parent.is_symlink() or not stat.S_ISREG(before.st_mode):
        raise ValueError(t('Expected a regular settings file without symlinks'))
    settings = PS.read_json_object(path)
    changed = _remove_legacy_session_commands(settings)
    if changed and not dry_run:
        if settings:
            _write_atomic(path, json.dumps(settings, ensure_ascii=False, indent=2) + '\n',
                          stat.S_IMODE(before.st_mode), expected=before)
        else:
            _check_unchanged(path, before)
            path.unlink()
    return changed


def clean_legacy_session_settings(root):
    """只清一份检出的旧 pg 会话钩子，返回清理结果或错误。缺设置或无旧条目时不写文件。"""
    path = Path(root, CLAUDE_SETTINGS)
    try:
        if edit_legacy_settings(path):
            return t('Removed legacy session hooks from {path}', path=path)
    except (OSError, ValueError) as error:
        return t('Could not clean up legacy session hooks in {path}: {error}', path=path, error=error)


def repository_worktrees(repo):
    result = subprocess.run(['git', '-C', repo, 'worktree', 'list', '--porcelain', '-z'],
                            env=outside_env(), capture_output=True, check=True, timeout=60)
    return [dict(field.partition(' ')[::2] for field in record.split('\0'))
            for record in os.fsdecode(result.stdout).split('\0\0') if record]


def clean_legacy_session_hooks(repo):
    """清理仓库根和它已有的工作副本，供 pg hooks 和卸载共用。"""
    roots, messages = [repo], []
    if Path(repo, '.git').exists():
        try:
            roots.extend(wt['worktree'] for wt in repository_worktrees(repo)
                         if 'worktree' in wt and 'bare' not in wt and 'prunable' not in wt)
        except (OSError, subprocess.SubprocessError) as error:
            messages.append(t('Could not list worktrees for {repo}: {error}', repo=repo, error=error))
    for root in dict.fromkeys(map(os.path.realpath, roots)):
        if message := clean_legacy_session_settings(root):
            messages.append(message)
    return messages


# ---------- 副本本机文件名单 ----------

def append_lines(path, lines):
    """保留原字节，在末尾另起一行。"""
    with open(path, 'a+b') as f:
        f.seek(0)
        data = f.read()
        existing = {line.strip() for line in data.splitlines()}
        missing = [line for line in lines if line.encode('utf-8') not in existing]
        if missing:
            prefix = '\n' if data and not data.endswith(b'\n') else ''
            f.write((prefix + '\n'.join(missing) + '\n').encode('utf-8'))


def primary_worktree_include():
    """只在主仓库有本机规矩时查工作副本名单。"""
    primary = C.primary()
    repo = dict(C.REPOS).get(primary)
    required = 'CLAUDE.local.md'
    if not repo or not os.path.isfile(os.path.join(repo, required)):
        return None
    label, path = C.LABELS[primary], os.path.join(repo, '.worktreeinclude')
    try:
        with open(path, 'rb') as f:
            lines = {line.strip() for line in f.read().splitlines()}
    except FileNotFoundError:
        return label, path, 'missing', [required]
    except OSError:
        return label, path, 'unreadable', []
    return (label, path, 'ok', []) if required.encode() in lines else (label, path, 'outdated', [required])


# ---------- 查和装 ----------

def by_repo(wants):
    """[(显示名, 仓库目录, [(种类, 内容)])]，按仓库并起来，照原来的先后。"""
    out = []
    for lab, repo, kind, want in wants:
        if not out or out[-1][1] != repo:
            out.append((lab, repo, []))
        out[-1][2].append((kind, want))
    return out


def unguarded(repo):
    """仓库配置（repos[] 的一条）没写 check、也没配 review_paths：它的 pre-push 只是推主干拦大文件的兜底（提交时那道照拦）。
    写了的不算：凭证检查、审查记录跟着不查。`pg toolchain` 不载入项目配置，直接拿这条判断。"""
    return not (repo.get('check') or repo.get('review_paths'))


def spare(repo, kind):
    """这道钩子被别的工具占着也不算不对（unguarded 的仓库的 pre-push；不在载入项目里的仓库都算）。"""
    name = C.repo_of(repo)[0] if kind == 'pre-push' and C.REPOS else None
    return kind == 'pre-push' and (not name or unguarded(C.repo_cfg(name)))


def notes(wants):
    """不算不对、但要说一句的：别的工具占着 pre-push、pg 没换的仓库。"""
    return [t('{repo} uses another tool’s pre-push hook. Add pg’s pre-push command to it to check large files on pushes to main. The commit hook still checks file sizes.', repo=lab)
            for lab, repo, kind, want in wants if spare(repo, kind) and git_state(repo, kind, want) == 'foreign']


def problems(wants, *, project=True):
    """[(在哪, 种类, 状态)]，只列不对的（notes 那几条不算）；core.hooksPath 挪走了钩子的，一个仓库一条 (在哪, 'core.hooksPath', 'bypassed', 挪到哪, 修法)。"""
    out = [(lab, kind, st) for lab, repo, kind, want in wants for st in [git_state(repo, kind, want)]
           if st != 'ok' and not (st == 'foreign' and spare(repo, kind))]
    for lab, repo, ws in by_repo(wants):
        hp = hooks_path(repo)
        if hp:
            out.append((lab, 'core.hooksPath', 'bypassed', hp, tip(lab, repo, hp, ws)))
    if project and (include := primary_worktree_include()):
        lab, _, state, missing = include
        if state != 'ok':
            out.append((lab, '.worktreeinclude', state, missing))
    return out


def project_problem_text(problem):
    """网页看板上的钩子对账原文。"""
    return t('Hook: ') + describe(problem) + ('' if problem[2] == 'bypassed' else t(' (run `pg hooks` from the project root to install)'))


def project_reminder(problem):
    lab, hook, state = problem[:3]
    if state == 'bypassed':
        return 'hook-bypassed', lab
    if hook == '.worktreeinclude':
        return 'hook-worktree', lab
    return 'hook-git', {'repo': lab, 'hook': hook}


def fix_repository(lab, repo, states, changed):
    msgs = []
    for kind, want, st in states:
        if want is None:
            if st == 'outdated' and remove_git_hook(Path(hooks_dir(repo), kind)):
                changed.add(repo)
                msgs.append(t('{repo} {hook}: {state}', repo=lab, hook=kind, state=t('removed')))
            continue
        if st in ('ok', 'no-repo', 'foreign'):
            if st == 'foreign' and spare(repo, kind):
                msgs += notes([(lab, repo, kind, want)])
            elif st != 'ok':
                msgs.append(t('{repo} {hook}: {state}', repo=lab, hook=kind, state=state_text(st)) + (t('. To chain it, add this line: {command}', command=want.splitlines()[-1]) if st == 'foreign' else ''))
            continue
        path = Path(hooks_dir(repo), kind)
        path.parent.mkdir(parents=True, exist_ok=True)
        _write_atomic(path, want, 0o755)
        changed.add(repo)
        msgs.append(t('{repo} {hook}: {state}', repo=lab, hook=kind, state=t('installed') if st == 'missing' else t('updated')))
    return msgs


def fix(wants, *, project=True):
    """装上没装的、换掉过时的；先查同一个仓库的所有钩子，读不了就跳过该仓库。"""
    msgs, changed, skipped = [], set(), set()
    repositories = by_repo(wants)
    for lab, repo, ws in repositories:
        states = [(kind, want, git_state(repo, kind, want)) for kind, want in ws]
        unreadable = [describe((lab, kind, st)) for kind, _, st in states if st == 'unreadable']
        if unreadable:
            msgs += unreadable
            skipped.add(os.path.realpath(repo))
            continue
        msgs += fix_repository(lab, repo, states, changed)
    PS.invalidate_git(*changed)
    if project:
        primary = dict(C.REPOS).get(C.primary())
        if primary and os.path.realpath(primary) not in skipped:
            msgs += fix_worktree_include()
        roots = [C.ROOT] + [repo for _, repo in C.REPOS if repo]
        for root in dict.fromkeys(map(os.path.realpath, roots)):
            if root not in skipped:
                msgs += clean_legacy_session_hooks(root)
    for lab, repo, ws in repositories:          # 挪走了的不替项目取消：两种修法让项目自己选
        if os.path.realpath(repo) in skipped:
            continue
        hp = hooks_path(repo)
        if hp:
            msgs.append(tip(lab, repo, hp, ws))
    return msgs


def fix_worktree_include():
    include = primary_worktree_include()
    if not include:
        return []
    lab, path, state, missing = include
    label = '.worktreeinclude' if os.path.dirname(path) == C.ROOT else lab + t(' .worktreeinclude')
    if missing:
        try:
            append_lines(path, missing)
        except OSError as error:
            return [t('Could not write {label}: {error}', label=label, error=error)]
        return [t('{label} {action}: {items}', label=label, action=t('created') if state == 'missing' else t('updated entries'), items=t(', ').join(missing))]
    if state == 'unreadable':
        return [t('Could not read {label}: {path}', label=label, path=path)]
    return []


def describe(p):
    if p[2] == 'bypassed':
        return p[4]
    if p[1] == '.worktreeinclude' and p[3]:
        return t('{repo} {file} is missing {items}', repo=p[0], file=p[1], items=t(', ').join(p[3]))
    return t('{repo} {hook}: {state}', repo=p[0], hook=p[1], state=state_text(p[2]))


def as_dict(p):
    """`pg hooks --check --json` 的一条：where 是仓库名，kind 哪种钩子，state 见 WORD 的键；
    core.hooksPath 挪走了钩子的，kind 是 core.hooksPath，另带 path（配的值）。"""
    d = {'where': p[0], 'kind': p[1], 'state': p[2]}
    if p[2] == 'bypassed':
        d['path'] = p[3]
    if p[1] == '.worktreeinclude' and p[3]:
        d['missing'] = p[3]
    return d


def short(path):
    return re.sub('^' + re.escape(os.path.expanduser('~')), '~', path)


def other_parents(gd):
    """这次提交除了 HEAD 以外的来源：git 跑 pre-merge-commit 时还没写 MERGE_HEAD，只给环境变量 GITHEAD_<提交>；
    有冲突、由 git commit 收尾的读 MERGE_HEAD（几行）；cherry-pick 解完冲突的读 CHERRY_PICK_HEAD。"""
    out = [k[len('GITHEAD_'):] for k in os.environ if k.startswith('GITHEAD_') and re.fullmatch(r'[0-9a-f]{7,64}', k[len('GITHEAD_'):])]
    for f in ('MERGE_HEAD', 'CHERRY_PICK_HEAD'):
        try:
            with open(os.path.join(gd, f)) as fh:
                out += [l.strip() for l in fh if l.strip()]
        except OSError:
            pass
    return list(dict.fromkeys(out))


# ---------- 计划校验与代码仓域文档 ----------

def merged_branch_names(repo=None):
    """主干第一父链上出现过的分支，全项目或指定仓库。"""
    out = set()
    env = outside_env()
    mains = C.main_branch_names()
    branch = GR.gated_branches(C.CFG)[0]
    for name, shared in C.REPOS:
        if (repo is not None and repo != name) or not os.path.isdir(shared):
            continue
        for ref in (GR.ORIGIN_HEADS + branch, GR.LOCAL_HEADS + branch):
            raw = C.git(shared, 'log', '--first-parent', '--merges', '--format=%s', ref, env=env)
            out.update(merged for line in raw.splitlines() if (merged := C.merged_branch(line, mains=mains)))
    return out


def unavailable_step_names():
    """主干本身和已在主干历史里占用的短名。"""
    return merged_branch_names() | C.main_branch_names()


def branch_seen(repo, branch):
    """本机分支、跟踪分支、暂停记录或主干合并历史里是否有过它。"""
    shared = dict(C.REPOS).get(repo)
    if not shared or not os.path.isdir(shared):
        return False
    env = outside_env()
    for ref in (GR.LOCAL_HEADS + branch, GR.ORIGIN_HEADS + branch):
        if C.git(shared, 'rev-parse', '--verify', '-q', ref, env=env).strip():
            return True
    if '%s:%s' % (repo, branch) in LF.paused(C.MANAGED.state):
        return True
    return branch in merged_branch_names(repo)


def step_started(step):
    return any(branch_seen(repo, branch) for repo, branch in C.layout_branches(step))


STEP_DETAILS = ('difficulty', 'types', 'hits')


def _step_fields(step):
    return tuple(step[field] for field in ('req', 'kind', 'after', *STEP_DETAILS)) + (set(C.layout_branches(step)),)


def step_changes(before, after, parents):
    out = []
    inherited = {name for name, step in after.steps.items() if any(
        name in parent.steps and _step_fields(step) == _step_fields(parent.steps[name]) for parent in parents)}
    added = after.steps.keys() - before.steps.keys() - inherited
    if added:
        for name in sorted(added & unavailable_step_names()):
            out.append({'path': after.steps[name]['path'], 'code': 'branch-name-taken'})
    for name, step in after.steps.items():
        if name in inherited:
            continue
        old = before.steps.get(name)
        req = after.reqs.get(step['req'])
        if (not old or old['req'] != step['req']) and req and not req['confirmed']:
            out.append({'path': step['path'], 'code': 'req-unconfirmed'})
        if not old:
            continue
        if any(old[field] != step[field] for field in STEP_DETAILS) and step_started(old):
            out.append({'path': step['path'], 'code': 'started-detail'})
        if old['after'] != step['after'] and (old['in_done'] or step_started(old)):
            out.append({'path': step['path'], 'code': 'started-after'})
        if (old['req'], old['kind']) != (step['req'], step['kind']) and step_started(old):
            out.append({'path': step['path'], 'code': 'started-placement'})
        original = set(C.layout_branches(old))
        registered = set(C.layout_branches(step))
        if ((registered - original and step_started(old)) or
                any(branch_seen(*branch) for branch in original - registered)):
            out.append({'path': step['path'], 'code': 'started-branches'})
    for name, step in before.steps.items():
        if name not in after.steps and step_started(step):
            out.append({'path': step['path'], 'code': 'started-name'})
    return out


def domain_commit(merge=False):
    """检查改动的域文档。并主干进工作分支时跳过。"""
    git = lambda *a: subprocess.run(['git'] + list(a), capture_output=True, text=True).stdout.strip()
    on_main = git('symbolic-ref', '-q', '--short', 'HEAD') in C.CFG.get('gated', [GR.DEFAULT_BRANCH])
    if merge and not on_main:
        return 0
    gd = git('rev-parse', '--path-format=absolute', '--git-dir')
    if not on_main and gd and os.path.exists(os.path.join(gd, 'MERGE_HEAD')):
        return 0
    top = git('rev-parse', '--show-toplevel')
    if not top or not C.repo_of(top)[0]:
        return 0
    head = git('rev-parse', '--verify', '-q', 'HEAD')
    paths = LG.changed(top, head, ':')
    problems = LG.domain_problems(top, ':', paths)
    if problems:
        sys.stderr.write(t('pg: Commit rejected because domain documents are invalid. Fix the listed problems and commit again:\n{problems}\n', problems=LG.show(problems)))
        return 1
    return 0


# ---------- 拦大文件（钩子里跑的） ----------

def big_staged(merge, loaded, broken=False):
    """pre-commit、pre-merge-commit：拦就返回 True（话已经打了）。钩子自己出错放行、说一句（同查域文档）。"""
    from . import bigfiles as B
    try:
        git = lambda *a: subprocess.run(['git'] + list(a), capture_output=True, text=True).stdout.strip()
        r = big_rules(git('rev-parse', '--show-toplevel'), loaded, broken)
        hits, warn = B.staged(r['limit'], r['allow'], r['gated'], other_parents(git('rev-parse', '--path-format=absolute', '--git-dir')), merge)
        sys.stderr.write(r['bad'] + (B.warn_text(warn) if warn else '') + (B.block_commit(hits, r['limit'], r['where'], r['soft']) if hits else ''))
        return bool(hits) and not r['soft']
    except Exception as e:       # noqa: BLE001（什么错都放行）
        sys.stderr.write(t('pg: Large file check failed ({kind}: {error}). Allowing this commit.\n', kind=type(e).__name__, error=e))
        return False


def big_pushed(lines, loaded, broken=False):
    """pre-push：推 gated 分支的提交里有新加的大文件，返回拒的那段话；没有返回空。钩子自己出错放行、说一句。"""
    from . import bigfiles as B
    try:
        r = big_rules(subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True).stdout.strip(), loaded, broken)
        gated = {'refs/heads/' + b for b in r['gated']}
        for line in lines:
            parts = line.split()
            if len(parts) == 4 and parts[2] in gated and not re.fullmatch('0+', parts[1]):
                hits = B.pushed(r['limit'], r['allow'], r['gated'], parts[3], parts[1])
                if hits and r['soft']:
                    sys.stderr.write(B.block_push(hits, r['limit'], parts[2][len('refs/heads/'):], r['where'], soft=True))
                elif hits:
                    return B.block_push(hits, r['limit'], parts[2][len('refs/heads/'):], r['where'])
    except Exception as e:       # noqa: BLE001
        sys.stderr.write(t('pg: Large file check failed ({kind}: {error}). Allowing this push.\n', kind=type(e).__name__, error=e))
        return ''
    sys.stderr.write(r['bad'])
    return ''
