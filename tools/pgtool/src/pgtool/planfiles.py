# -*- coding: utf-8 -*-
"""托管计划仓的快照、文件保护和带恢复记录的本机提交。调用方持有计划锁。"""
import errno
import json
import os
from pathlib import Path
import re
import stat
import tempfile

from . import attachments as A
from . import delivery
from . import hooks as H
from . import layout as L
from . import layoutgit as LG
from . import oscompat as OS
from . import planstore as PS
from .health_config import Usage as HealthUsage, check_policy
from .i18n import translator


t = translator(__name__)

REQUIRED = {'PLAN.md', 'config.json'}
MACHINE_FIELDS = {'root', 'plan_dir', 'events_dir', 'worktrees', 'ssh_fallback', 'timezone', 'line_limit'}
SANDBOX_ERRNOS = {errno.EACCES, errno.EPERM, errno.EROFS}
PERMISSION_ERRORS = ('permission denied', 'operation not permitted', 'read-only file system')
LITERAL_PATHS = {'GIT_LITERAL_PATHSPECS': '1'}


def sandbox_message(path, *, read_only=False):
    action = t('Cannot read') if read_only else t('Cannot write')
    return t("{action} the plan repository ({path}). If access is blocked by the session sandbox, request permission to rerun this command outside the sandbox or add this directory to the session's writable paths", action=action, path=path)


def result(p, what, location=None):
    if p.returncode:
        err = p.stderr.decode('utf-8', 'replace') if isinstance(p.stderr, bytes) else p.stderr
        if location and any(s in err.lower() for s in PERMISSION_ERRORS):
            raise PermissionError(errno.EACCES, err.strip(), str(location))
        raise ValueError(t('{operation} failed: {error}', operation=what, error=err.strip() or str(p.returncode)))
    return p.stdout


def git(project, *args, **kw):
    return result(PS.plan_git(project, *args, **kw), 'Git ' + args[0], PS.base_path())


def rev(project, ref):
    found = PS.plan_git(project, 'rev-parse', '--verify', '-q', ref)
    return found.stdout.strip() if found.returncode == 0 else ''


def allowed(path):
    parts = path.split('/')
    if any(p.lower() in ('', '.', '..', '.git') for p in parts) or '\\' in path or any(ord(c) < 32 for c in path):
        return False
    return (path in REQUIRED or A.is_asset(path) or L.kind_of(path) in ('inbox', 'idea', 'idea-order')
            or (len(parts) >= 2 and parts[0] in ('requirements', 'steps') and path.endswith('.md')))


def _entries(project, commit, *paths):
    return LG.tree_entries(git(project, 'ls-tree', '-r', '-l', '-z', '--full-tree', commit, '--', *paths, text=False))


def _attachment_values(entries):
    values, problems = {}, []
    for path, entry in entries.items():
        if A.is_asset(path):
            if entry.kind != b'blob' or entry.mode != b'100644':
                problems.append({'path': path, 'code': 'attachment-type'})
            else:
                values[path] = A.Blob(entry.oid.decode('ascii'), entry.size)
    return values, problems


def attachment_index(project, commit='HEAD'):
    """Read committed attachment metadata without loading any content."""
    return _attachment_values(_entries(project, commit, 'assets'))[0]


def _texts(project, entries):
    docs = {}
    for path, entry in entries.items():
        if A.is_asset(path):
            continue
        if not allowed(path) or entry.kind != b'blob' or entry.mode not in (b'100644', b'100755'):
            raise ValueError(t('Unknown or non-regular file in the plan repository: {path}', path=path))
        docs[path] = entry.oid
    return LG.blob_texts(docs, lambda data: git(project, 'cat-file', '--batch', text=False, input=data), errors='strict')


def tree(project, commit):
    """Read the text plan files without loading attachment contents."""
    return _documents(project, _entries(project, commit))


def _documents(project, entries):
    files = _texts(project, entries)
    if missing := REQUIRED - files.keys():
        raise ValueError(t('Missing plan repository files: ') + t(', ').join(sorted(missing)))
    return files


def read_attachment(project, blob):
    return git(project, 'cat-file', 'blob', blob.oid, text=False)


def _asset_blob(project, path, data, *, write):
    if code := A.content_problem(path, data):
        raise FormatError([{'path': path, 'code': code}])
    flags = ('-w',) if write else ()
    oid = git(project, 'hash-object', *flags, '--no-filters', '--stdin', input=data, text=False)
    return A.Blob(oid.decode('ascii').strip(), len(data))


def asset_blob(project, path, data):
    """Store verified bytes without Git clean filters or line-ending conversion."""
    return _asset_blob(project, path, data, write=True)


def _reject_file(path):
    if A.is_asset(path):
        raise FormatError([{'path': path, 'code': 'attachment-type'}])
    raise ValueError(t('Only regular files can be committed to the plan repository: {path}', path=path))


def _file_value(project, folder, name, path, *, write=False):
    fd = folder.open_read(name)
    try:
        current = os.fstat(fd)
        if not stat.S_ISREG(current.st_mode) or current.st_nlink != 1:
            _reject_file(path)
        if A.is_asset(path):
            if not A.parse_path(path) or current.st_mode & 0o111:
                _reject_file(path)
            with os.fdopen(fd, 'rb', closefd=False) as f:
                return _asset_blob(project, path, f.read(A.SIZE_LIMIT + 1), write=write)
        with os.fdopen(fd, encoding='utf-8', newline='', closefd=False) as f:
            return f.read()
    finally:
        os.close(fd)


def workspace(project):
    """Read plan text and hash only attachments reported as edited by Git."""
    files = {}

    try:
        with OS.open_directory(project.plan) as root:
            for parts, dirs, names, folder in OS.walk(root):
                if not parts:
                    dirs[:] = [name for name in dirs if name not in ('.git', 'assets')]
                for name in names:
                    path = '/'.join((*parts, name))
                    if A.is_asset(path):
                        continue
                    current = folder.lstat(name)
                    if OS.is_link(current) or not stat.S_ISREG(current.st_mode) or not allowed(path):
                        raise ValueError(t('Unknown or non-regular file in the plan repository: {path}', path=path))
                    files[path] = _file_value(project, folder, name, path)
    except OSError as error:
        if error.errno in SANDBOX_ERRNOS:
            raise PermissionError(error.errno, error.strerror, error.filename or project.plan) from error
        raise
    values, problems, _ = _workspace_attachments(project, write=True)
    if problems:
        raise FormatError(problems)
    return {**files, **values}


def selected_paths(project, args):
    root = project.plan
    paths = []
    for arg in args:
        path = Path(arg)
        if path.is_absolute() and path.is_relative_to(root):
            path = path.relative_to(root)
        relative = path.as_posix()
        if not allowed(relative):
            raise ValueError(t('Named path must be a file in the managed plan repository: {path}', path=arg))
        paths.append(relative)
    return tuple(dict.fromkeys(paths))


def _selected_file(project, path, *, write=False):
    root = project.plan
    *parents, name = path.split('/')
    try:
        with OS.open_directory(root, parents) as folder:
            current = folder.lstat(name)
            if OS.is_link(current) or not stat.S_ISREG(current.st_mode):
                _reject_file(path)
            return _file_value(project, folder, name, path, write=write)
    except FileNotFoundError:
        return None
    except OSError as e:
        if e.errno in (errno.ENOTDIR, errno.ELOOP):
            if A.is_asset(path):
                _reject_file(path)
            raise ValueError(t('Named path must not traverse a symlink or nonstandard directory: {path}', path=path)) from e
        if e.errno in SANDBOX_ERRNOS:
            raise PermissionError(e.errno, e.strerror, root / path) from e
        raise


def selected_workspace(project, paths, *, write=False):
    return {path: _selected_file(project, path, write=write) for path in paths}


def config(files):
    """配置中的机器字段永远留在计划仓外。主仓相对登记的主检出。"""
    if missing := REQUIRED - files.keys():
        raise ValueError(t('Missing plan repository files: ') + t(', ').join(sorted(missing)))
    raw = json.loads(files['config.json'])
    if not isinstance(raw, dict):
        raise ValueError(t('config.json must contain a JSON object'))
    if private := MACHINE_FIELDS.intersection(raw):
        raise ValueError(t('Move these machine-local fields out of config.json: ') + t(', ').join(sorted(private)))
    if 'health' in raw:
        raise ValueError(t('Unknown config.json key health. Set the modes in repos[].health'))
    project_dir = raw.get('project_dir', '.')
    if not relative_path(project_dir):
        raise ValueError(t('config.json project_dir must be relative to the main repository'))
    repos = raw.get('repos')
    if not isinstance(repos, list) or not repos:
        raise ValueError(t('config.json repos must list the code repositories with the main repository first'))
    names = set()
    for repo in repos:
        if not isinstance(repo, dict) or 'real_info' in repo:
            raise ValueError(t('Each config.json repos entry must be an object. Put real_info in the local local.json file'))
        name, path = repo.get('name'), repo.get('path')
        if (not isinstance(name, str) or not name.strip() or name in ('.', '..') or name in names
                or re.search(r'[/\\\x00-\x1f]', name)):
            raise ValueError(t('Each config.json repos entry must have a unique repository name'))
        if not relative_path(path):
            raise ValueError(t('config.json repos[].path must be relative to the project root'))
        if 'label' in repo and not isinstance(repo['label'], str):
            raise ValueError(t('config.json repos[].label must be a string'))
        try:
            check_policy(repo.get('health', {}))
        except HealthUsage as e:
            raise ValueError(t('Invalid settings for repository {repo} in config.json: {error}', repo=name, error=e)) from e
        names.add(name)
    if os.path.normpath(repos[0]['path']) != '.':
        raise ValueError(t('The first config.json repository must point to the registered main checkout (path must be .)'))
    if 'language' in raw and raw['language'] not in ('en', 'zh'):
        raise ValueError(t('config.json language must be en or zh'))
    if 'name' in raw and not isinstance(raw['name'], str):
        raise ValueError(t('config.json name must be a string'))
    delivery.validate(raw)
    return raw


def relative_path(path):
    return isinstance(path, str) and bool(path.strip()) and not re.match(r'^(?:[/~\\]|[A-Za-z]:)', path) and '\0' not in path


class FormatError(ValueError):
    def __init__(self, problems):
        message = t('Invalid plan format or protected fields:\n') + LG.show(problems)
        if any(problem['code'] == 'hand-resolved' for problem in problems):
            message += '\n' + t('Change resolved inbox items with pg inbox.')
        if any(problem['code'] == 'hand-triage' for problem in problems):
            message += '\n' + t('Change candidate triage with pg step triage.')
        super().__init__(message)
        self.problems = problems
        self.paths = sorted({p['path'] for p in problems})


def validate(files, *, before=None, parents=(), assets=None, attachment_issues=()):
    raw = config(files)
    if any('\0' in text for text in files.values()):
        raise ValueError(t('Plan files must be UTF-8 text'))
    lay = L.from_files(files)
    repos = raw['repos']
    labels = {r['name']: r.get('label', r['name']) for r in repos}
    problems = L.project_problems(lay, labels, repos[0]['name'])
    problems.extend(A.problems(lay, assets or {}))
    problems.extend(attachment_issues)
    if before is not None:
        if 'config.json' in before and delivery.protected(json.loads(before['config.json'])) != delivery.protected(raw):
            raise ValueError(t('Use pg deploy mode set or pg release to change deploy_scope and release'))
        old = L.from_files(before)
        protected = LG.protected_problems(old, lay, parents)
        if problems:
            protected = [finding for finding in protected if finding['code'] == 'hand-resolved']
        else:
            protected.extend(H.step_changes(old, lay, parents))
        problems.extend(protected)
    if problems:
        raise FormatError(problems)
    return lay


def _content_problems(project, assets, before, *, skip=()):
    problems = []
    for path, blob in assets.items():
        if path not in skip and blob != before.get(path) and blob.size <= A.SIZE_LIMIT and A.parse_path(path):
            if code := A.content_problem(path, read_attachment(project, blob)):
                problems.append({'path': path, 'code': code})
    return problems


def validate_changes(project, base, files, edits, *, manual=False):
    """Validate one proposed snapshot before building its commit."""
    before, invalid = _attachment_values(_entries(project, base, 'assets'))
    if not edits:
        problems = invalid + A.problems(L.from_files(files or tree(project, base)), before)
        if problems:
            raise FormatError(problems)
        return None
    assets, docs = before.copy(), files.copy()
    for path, value in edits.items():
        target = assets if A.is_asset(path) else docs
        if value is None:
            target.pop(path, None)
        else:
            target[path] = value
    invalid = [item for item in invalid if item['path'] not in edits]
    invalid.extend(_content_problems(project, assets, before))
    return validate(docs, before=files if manual else None, assets=assets, attachment_issues=invalid)


def validate_commit(project, commit, *, before=None, manual=False, parents=()):
    entries = _entries(project, commit)
    assets, invalid = _attachment_values(entries)
    previous = attachment_index(project, before) if assets and before else {}
    invalid.extend(_content_problems(project, assets, previous))
    return validate(_documents(project, entries), before=tree(project, before) if manual else None,
                    parents=parents, assets=assets, attachment_issues=invalid)


def verify_head(project):
    """Hand commits are checked individually, including protected edits undone later."""
    head, trusted = rev(project, 'HEAD'), rev(project, PS.VALIDATED)
    if not head or not trusted:
        raise ValueError(t('No HEAD or previously validated commit in the managed plan repository'))
    if head == trusted:
        return head
    if PS.plan_git(project, 'merge-base', '--is-ancestor', trusted, head).returncode:
        raise ValueError(t('Plan HEAD rewrites validated history. Restore {commit} or one of its descendants first', commit=trusted[:12]))
    for line in git(project, 'rev-list', '--parents', '--reverse', '--topo-order', head, '^' + trusted).splitlines():
        commit, parent, *other = line.split()
        validate_commit(project, commit, before=parent, manual=True,
                        parents=[L.from_files(tree(project, sha)) for sha in other])
    return head


def require_idle(project):
    markers = ('MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer')
    if any((project.plan / '.git' / m).exists() for m in markers):
        raise ValueError(t('Finish or abort the pending Git operation in the plan repository before running pg'))


def _status(project, paths=(), *, read_only=False):
    # read-tree uses the stat information refreshed by status.
    env = dict(LITERAL_PATHS, GIT_OPTIONAL_LOCKS='0') if read_only else LITERAL_PATHS
    return git(project, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignored',
               '--', *paths, env=env)


def dirty(project, *, read_only=False):
    require_idle(project)
    return _status(project, read_only=read_only)


def require_clean(project, *, read_only=False):
    if dirty(project, read_only=read_only):
        raise ValueError(t('The plan repository has uncommitted changes. Run pg plan push to commit them before retrying'))


def _workspace_attachments(project, *, write=False):
    assets, invalid = _attachment_values(_entries(project, 'HEAD', 'assets'))
    if not (assets or invalid or os.path.lexists(project.plan / 'assets')):
        return assets, [], set()
    edited = {row[3:].rstrip('/') for row in _status(project, ('assets',), read_only=not write).split('\0') if row}
    problems = [item for item in invalid if item['path'] not in edited]
    for path in sorted(edited):
        try:
            value = _selected_file(project, path, write=write)
        except FormatError as e:
            problems.extend(e.problems)
            continue
        if value is None:
            assets.pop(path, None)
        else:
            assets[path] = value
    return assets, problems, edited


def check_attachments(project, lay):
    """Check the same attachment candidates as a full push without modifying the plan."""
    assets, problems, edited = _workspace_attachments(project)
    if assets:
        head, trusted = rev(project, 'HEAD'), rev(project, PS.VALIDATED)
        if head != trusted:
            previous = attachment_index(project, trusted) if trusted else {}
            problems.extend(_content_problems(project, assets, previous, skip=edited))
    return problems + A.problems(lay, assets)


class DraftInTheWay(ValueError):
    def __init__(self, paths, *, recovering=False):
        self.paths = sorted(paths)
        message = (
            'Move the uncommitted edits in {paths} outside the plan repository or restore the files, then retry to finish the interrupted commit.'
            if recovering else
            'Uncommitted changes in {paths} blocked this write. Commit them with pg plan push <file> or restore the files, then retry.'
        )
        super().__init__(t(message, paths=t(', ').join(self.paths)))


def _changed_paths(project, old, new):
    return git(project, 'diff-tree', '-r', '--name-only', '--no-renames', '-z', old, new).split('\0')[:-1]


def _indexed_paths(project, paths):
    return set(git(project, 'ls-files', '-z', '--', *paths, env=LITERAL_PATHS).split('\0')[:-1])


def _drafts(project, paths, *, read_only=False):
    if not paths:
        return set()
    blocked = {row[3:] for row in _status(project, paths, read_only=read_only).split('\0') if row}
    present = set()
    # Pathspecs can miss parent obstructions, empty directories, and case aliases.
    for path in paths:
        relative = Path(path)
        for part in (*reversed(relative.parents), relative):
            try:
                mode = (project.plan / part).lstat().st_mode
            except FileNotFoundError:
                break
            if part == relative and stat.S_ISREG(mode):
                if path not in blocked:
                    present.add(path)
            elif part == relative or not stat.S_ISDIR(mode):
                blocked.add(part.as_posix())
                break
    if present:
        blocked.update(present - _indexed_paths(project, sorted(present)))
    return blocked


def require_no_drafts(project, paths, *, read_only=False):
    if blocked := _drafts(project, paths, read_only=read_only):
        raise DraftInTheWay(blocked)


def changes(old, new):
    return {p: new.get(p) for p in sorted(old.keys() | new.keys()) if old.get(p) != new.get(p)}


def commit_object(run, base, edits, message):
    """Construct a commit using a private index, leaving the real index and worktree alone."""
    with tempfile.TemporaryDirectory(prefix='pg-plan-index-') as tmp:
        env = {'GIT_INDEX_FILE': os.path.join(tmp, 'index')}
        run('read-tree', base, env=env)
        for path, text in edits.items():
            if text is None:
                run('update-index', '--force-remove', '--', path, env=env)
            else:
                blob = text.oid if isinstance(text, A.Blob) else run(
                    'hash-object', '-w', '--stdin', input=text.encode('utf-8'), text=False).decode().strip()
                run('update-index', '--add', '--cacheinfo', '100644,%s,%s' % (blob, path), env=env)
        tree_oid = run('write-tree', env=env).strip()
        return run('commit-tree', tree_oid, '-p', base, '-F', '-', input=message).strip()


def _next_index(project, index, old, new):
    """预演更新后的暂存区，用树号识别只更新了暂存区的中断。"""
    with tempfile.TemporaryDirectory(prefix='pg-plan-index-') as tmp:
        env = {'GIT_INDEX_FILE': os.path.join(tmp, 'index')}
        git(project, 'read-tree', index, env=env)
        git(project, 'read-tree', '-i', '-m', old, new, env=env)
        return git(project, 'write-tree', env=env).strip()


def _restore_partial_checkout(project, old, new):
    paths = _changed_paths(project, old, new)
    blocked = _drafts(project, paths)
    if not blocked:
        return
    entries = {path: entry for path, entry in _entries(project, new).items() if path in blocked}
    expected = {**_texts(project, entries), **_attachment_values(entries)[0]}
    partial = []
    for path in sorted(blocked.intersection(paths)):
        try:
            text = _selected_file(project, path)
            mode = (project.plan / path).lstat().st_mode if text is not None else 0
        except (ValueError, FileNotFoundError):
            continue
        executable = path in entries and entries[path].mode == b'100755'
        if text == expected.get(path) and bool(mode & stat.S_IXUSR) == executable:
            partial.append(path)
    if remaining := blocked.difference(partial):
        raise DraftInTheWay(remaining, recovering=True)
    # The journal's index is still in place, so it holds the old versions of these paths.
    tracked = _indexed_paths(project, partial)
    for path in partial:
        if path in tracked:
            git(project, 'checkout-index', '-f', '--', path)
        else:
            (project.plan / path).unlink()
    if blocked := _drafts(project, paths):
        raise DraftInTheWay(blocked, recovering=True)


def _finish_install(project, journal, *, repairing):
    if (not isinstance(journal, dict) or type(journal.get('manual')) is not bool or
            any(not isinstance(oid, str) or not re.fullmatch(r'[0-9a-f]{40}(?:[0-9a-f]{24})?', oid)
                for oid in (journal.get('old'), journal.get('new'), journal.get('validated'), journal.get('index'),
                            journal.get('next_index', journal.get('index'))))):
        raise ValueError(t('Invalid local plan commit recovery record: {path}', path=project.local))
    old, new = journal['old'], journal['new']
    head = rev(project, 'HEAD')
    if head == new and rev(project, PS.VALIDATED) == new:
        return
    if head != old:
        raise ValueError(t('Plan HEAD changed during the commit. Keep the current edits and inspect the plan repository history'))
    index = git(project, 'write-tree').strip()
    scoped = 'next_index' in journal
    next_index = journal['next_index'] if scoped else rev(project, new + '^{tree}')
    if index != next_index:
        if index != journal['index']:
            raise ValueError(t('The plan index has new changes and the interrupted commit cannot be recovered'))
        if journal['manual']:
            args = ('-i', '-m', old, new) if scoped else ('--reset', new)
        else:
            if repairing:
                _restore_partial_checkout(project, old, new)
            args = ('-m', '-u', old, new)
        git(project, 'read-tree', *args)
    git(project, 'update-ref', '--stdin', input='start\nupdate HEAD %s %s\nupdate %s %s %s\nprepare\ncommit\n' %
        (new, old, PS.VALIDATED, new, journal['validated']))


def recover(project, *, repairing=True):
    local = PS.read_local(project)
    if journal := local.get('pending_install'):
        if repairing:
            require_idle(project)
        _finish_install(project, journal, repairing=repairing)
        del local['pending_install']
        PS.write_local(project, local)


def install(project, old, new, *, manual=False, paths=()):
    """Promote the validated candidate. Git updates both refs atomically after checkout."""
    trusted = rev(project, PS.VALIDATED)
    if old == new == trusted:
        return
    if rev(project, 'HEAD') != old:
        raise ValueError(t('Plan HEAD just changed. Try again'))
    if not manual:
        require_idle(project)
        require_no_drafts(project, _changed_paths(project, old, new))
    elif paths:
        dirty(project)
        entries = _entries(project, new)
        current = selected_workspace(project, paths)
        expected = {**_documents(project, entries), **_attachment_values(entries)[0]}
        if any(expected.get(path) != text for path, text in current.items()):
            raise ValueError(t('A named file changed before the commit. Review the changes and try again'))
    else:
        status = dirty(project)
        if any(row[0] not in ' ?!' and row[1] != ' ' for row in status.split('\0') if row):
            raise ValueError(t('The plan repository has partially staged changes. Resolve them before running pg plan push'))
        entries = _entries(project, new)
        if workspace(project) != {**_documents(project, entries), **_attachment_values(entries)[0]}:
            raise ValueError(t('The plan worktree changed before the commit. Review the changes and try again'))
    local = PS.read_local(project)
    index = git(project, 'write-tree').strip()
    journal = {'old': old, 'new': new, 'validated': trusted, 'index': index, 'manual': manual}
    if paths or not manual:
        journal['next_index'] = _next_index(project, index, old, new)
    local['pending_install'] = journal
    PS.write_local(project, local)
    try:
        recover(project, repairing=False)
    except (OSError, ValueError):
        # A checkout can have updated files even if it did not finish writing the index.
        if manual and rev(project, 'HEAD') == old and PS.plan_git(project, 'write-tree').stdout.strip() == index:
            del local['pending_install']
            PS.write_local(project, local)
        raise
