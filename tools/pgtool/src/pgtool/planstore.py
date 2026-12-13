# -*- coding: utf-8 -*-
"""外置计划仓、本机索引和代码仓身份。此处的 Git 操作只访问本机。"""
from dataclasses import dataclass
import errno
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Optional
from urllib.parse import urlsplit
import uuid

from . import gitrefs
from . import oscompat as OS
from . import planindex as I
from .i18n import resolve, translator
from .githistory import GitConfig
from .data_paths import base_path, cache, state, store_path as _store_path
from .planindex import INITIAL_LINE_LIMIT, read_index, read_json_object


INITIAL_FILES = {'PLAN.md': '# PLAN\n\n## Open\n'}
VALIDATED = 'refs/pg/validated'
INITIAL = 'refs/pg/initial'
REQ_SESSIONS_VERSION = 2
t = translator(__name__)

_SCP = re.compile(r'(?:[^/@:\s]+@)?(\[[^\]]+\]|[^/@:\s]+):(.+)')
_DRIVE = re.compile(r'^[a-zA-Z]:[/\\]')
_PORTS = {'ssh': 22, 'http': 80, 'https': 443}
_READ_ONLY = {errno.EACCES, errno.EPERM, errno.EROFS}
_NO_HOOKS = 'core.hooksPath=' + os.devnull
_MANAGED_GIT = ('--no-replace-objects', '-c', _NO_HOOKS, '-c', 'core.fsmonitor=false',
                '-c', 'core.attributesFile=' + os.devnull, '-c', 'core.autocrlf=false', '-c', 'commit.gpgSign=false',
                '-c', 'rebase.autoStash=false', '-c', 'rebase.updateRefs=false', '-c', 'rerere.enabled=false')


@dataclass(frozen=True)
class Project:
    key: str
    directory: str
    root: str
    repos: dict

    def __post_init__(self):
        if not I.DIRECTORY.fullmatch(self.directory):
            raise ValueError(t('Invalid plan repository directory name: {path}', path=self.directory))

    @property
    def plan(self) -> Path:
        return _store_path('plans', self.directory)

    @property
    def state(self) -> Path:
        return state(self.directory)

    @property
    def cache(self) -> Path:
        return cache(self.directory)

    @property
    def config(self) -> Path:
        return self.plan / 'config.json'

    @property
    def local(self) -> Path:
        return _store_path('state', self.directory, 'local.json')

    @property
    def req_sessions(self) -> Path:
        return _store_path('state', self.directory, 'req-sessions.json')

    @property
    def events(self) -> Path:
        return _store_path('state', self.directory, 'events')

    @property
    def lock(self) -> Path:
        return _store_path('state', self.directory, 'plan.lock')


def remote_key(url: str) -> Optional[str]:
    """与 Paseo 的远端项目键共用 spec 样例。"""
    url = (url or '').strip()
    if '://' in url:
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in _PORTS or not parsed.hostname:
                return None
            host, path = parsed.hostname, parsed.path
            port = parsed.port if parsed.port != _PORTS[parsed.scheme] else None
        except ValueError:
            return None
    else:
        scp = _SCP.fullmatch(url)
        if not scp or _DRIVE.match(url) or scp[2].startswith(':'):
            return None
        host, path = scp[1].strip('[]'), scp[2]
        port = None
    host = host.lower().rstrip('.')
    path = path.strip('/').removesuffix('.git')
    if not host or not path:
        return None
    if host in ('github.com', 'ssh.github.com'):
        path = path.lower()
    if ':' in host:
        host = '[' + host + ']'
    return 'remote:%s%s/%s' % (host, '' if port is None else ':' + str(port), path)


@lru_cache(maxsize=1)
def _git_local_variables():
    info = subprocess.run(['git', 'rev-parse', '--local-env-vars'], capture_output=True, text=True, check=True)
    return frozenset(info.stdout.split())


def git_env() -> dict:
    """切换仓库时去掉钩子传来的仓库变量，保留本机的 Git 鉴权环境。"""
    if not any(k.startswith('GIT_') for k in os.environ):
        return dict(os.environ)
    local = _git_local_variables()
    return {k: v for k, v in os.environ.items()
            if k not in local and not k.startswith(('GIT_CONFIG_KEY_', 'GIT_CONFIG_VALUE_'))}


def _git(path, *args, env=None, input=None, timeout=None, text=True):
    environment = {**git_env(), 'LC_ALL': 'C'} if env is None else env
    data = input.encode('utf-8', 'surrogateescape') if text and input is not None else input
    result = subprocess.run(['git', '--no-pager', '-C', os.fspath(path), *args], env=environment,
                            input=data, capture_output=True, timeout=timeout)
    if text:
        return subprocess.CompletedProcess(result.args, result.returncode, result.stdout.decode('utf-8', 'surrogateescape'),
                                           result.stderr.decode('utf-8', 'surrogateescape'))
    return result


def _plan_git(path, *args, input=None, env=None, timeout=None, text=True):
    environment = git_env()
    environment.update(LC_ALL='C', GIT_ATTR_NOSYSTEM='1', GIT_CEILING_DIRECTORIES=os.fspath(base_path()))
    if env:
        local = _git_local_variables() - {'GIT_INDEX_FILE'}
        environment.update((k, v) for k, v in env.items() if k not in local)
    return _git(path, *_MANAGED_GIT, *args, env=environment, input=input, timeout=timeout, text=text)


def plan_git(project, *args, cwd=None, input=None, env=None, timeout=None, text=True):
    """在计划仓或其临时检出中跑 Git，env 只传本次要覆写的值。"""
    plan = project.plan
    common = plan / '.git'
    if common.is_symlink() or not common.is_dir() or (common / 'commondir').exists():
        raise ValueError(t('The managed plan repository has no separate Git directory: {path}', path=plan))
    path = plan if cwd is None else Path(cwd).resolve()
    if not path.is_relative_to(plan) and not path.is_relative_to(project.state):
        raise ValueError(t('The Git operation must run inside the managed plan repository or local state directory: {path}', path=path))
    if path != plan:
        actual = _plan_git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')
        if actual.returncode or Path(actual.stdout.removesuffix('\n')).resolve() != common:
            raise ValueError(t('This is not a temporary checkout of the current plan repository: {path}', path=path))
    return _plan_git(path, *args, input=input, env=env, timeout=timeout, text=text)


@dataclass(frozen=True)
class GitIdentity:
    root: str
    common: str
    remote: Optional[str]
    local: Optional[str]
    top: str

    @property
    def key(self) -> Optional[str]:
        return self.remote or self.local


_code_identities = {}
_code_configs = {}


def invalidate_git(*directories):
    """代码仓发生写入后，把主检出及其工作副本的取数一起丢掉。"""
    paths = {os.path.realpath(directory) for directory in directories}
    commons = {identity.common for path, identity in _code_identities.items()
               if paths.intersection((path, identity.top, identity.root))}
    for path, identity in list(_code_identities.items()):
        if identity.common in commons:
            paths.add(identity.top)
            paths.add(identity.root)
            del _code_identities[path]
    for path in paths:
        _code_configs.pop(path, None)


def code_config(checkout) -> GitConfig:
    path = os.path.realpath(checkout)
    if path not in _code_configs:
        output = _git(path, 'config', '--list', '--null', '--show-scope', '--show-origin').stdout
        _code_configs[path] = GitConfig(output, path)
    return _code_configs[path]


def git_identity(cwd=None, *, fresh=False) -> Optional[GitIdentity]:
    path = os.path.realpath(cwd or os.getcwd())
    if fresh:
        invalidate_git(path)
    elif path in _code_identities:
        return _code_identities[path]
    repo = _git(path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir')
    if repo.returncode:
        return None
    paths = repo.stdout.removesuffix('\n').split('\n')
    if len(paths) != 3:  # 检出路径本身也可以含换行。
        paths = [_git(path, 'rev-parse', '--path-format=absolute', flag).stdout.removesuffix('\n')
                 for flag in ('--show-toplevel', '--git-dir', '--git-common-dir')]
    top, gitdir, common = map(os.path.realpath, paths)
    root = top
    if gitdir != common:
        worktrees = _git(top, 'worktree', 'list', '--porcelain', '-z').stdout.split('\0\0')
        first = worktrees[0].split('\0')
        if first[0].startswith('worktree ') and 'bare' not in first:
            root = os.path.realpath(first[0].removeprefix('worktree '))
    cfg = code_config(top)
    remotes = cfg.values('remote.origin.url', scope='local')
    # Git 的 --local --get 默认不跟 include；项目键必须写在共用配置本身。
    main_config = os.path.realpath(os.path.join(common, 'config'))
    projectid = cfg.last('pg.projectid', scope='local', file=main_config).strip()
    try:
        local = 'local:' + str(uuid.UUID(projectid)) if projectid else None
    except ValueError:
        local = None
    identity = GitIdentity(root, common, remote_key(remotes[0]) if remotes else None, local, top)
    _code_identities[path] = identity
    _code_identities[top] = identity
    return identity


def git_common_dir(repo):
    checkout = git_identity(repo)
    if checkout:
        return checkout.common
    # 裸仓库没有工作区，仍能装 Git 钩子。
    result = _git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    return os.path.realpath(result.stdout.removesuffix('\n')) if result.returncode == 0 else ''


def code_config_path(checkout, key):
    return _git(checkout, 'config', '--type=path', '--get', key).stdout.strip()


def code_origin(root) -> str:
    """代码仓 Git 实际读取的 origin。相对的本机地址以主检出为基准。"""
    checkout = git_identity(root)
    if not checkout:
        return ''
    found = _git(checkout.root, 'remote', 'get-url', 'origin')
    if found.returncode:
        return ''
    url = found.stdout.removesuffix('\n')
    if not url or '://' in url or (_SCP.fullmatch(url) and not _DRIVE.match(url)):
        return url
    return str((Path(checkout.root) / Path(url).expanduser()).resolve())


def origin_auth(root):
    """Reuse repository-local authentication without importing unrelated repository settings."""
    match = r'^(core\.sshcommand|ssh\.variant|credential\..+|http\..+)$'
    result = _git(root, 'config', '--local', '--includes', '--null', '--get-regexp', match)
    return tuple(tuple(entry.split('\n', 1)) for entry in result.stdout.split('\0') if '\n' in entry)


def read_local(project) -> dict:
    path = project.local
    data = read_json_object(path)
    mode, url, real_info = data.get('mode', 'local'), data.get('url'), data.get('real_info', {})
    if (mode not in ('local', 'origin', 'custom')
            or (mode == 'custom' and (not isinstance(url, str) or not url)) or not isinstance(real_info, dict)
            or not all(isinstance(path, str) for path in real_info.values())):
        raise ValueError(t('Invalid mode, url, or real_info in the local plan state: {path}', path=path))
    I.validate_line_limit(data, path)
    return data


def read_req_sessions(project):
    path = project.req_sessions
    try:
        data = read_json_object(path)
    except FileNotFoundError:
        return {}
    version, raw = data.get('version'), data.get('reqs')
    invalid = t('Invalid requirement session records: {path}', path=path)
    if version not in (1, REQ_SESSIONS_VERSION) or not isinstance(raw, dict):
        raise ValueError(invalid)
    records = {}
    for req, sessions in raw.items():
        if not isinstance(sessions, dict):
            raise ValueError(invalid)
        records[req] = {}
        for sid, value in sessions.items():
            record = {'at': value} if version == 1 else value
            at = record.get('at') if isinstance(record, dict) else None
            if (type(at) not in (int, float) or not 0 <= at < float('inf')
                    or any(type(record.get(flag, False)) is not bool for flag in ('created', 'created_only'))):
                raise ValueError(invalid)
            records[req][sid] = record
    return records


def write_req_sessions(project, records):
    """在计划锁内替换完整记录，读者无需拿锁。"""
    I.write_json(project.req_sessions, {'version': REQ_SESSIONS_VERSION, 'reqs': records})


def default_line_limit():
    return read_index().get('line_limit', INITIAL_LINE_LIMIT)


def effective_line_limit(local, default=None):
    if 'line_limit' in local:
        return local['line_limit']
    return default_line_limit() if default is None else default


def read_plan_config(project):
    committed = plan_git(project, 'show', VALIDATED + ':config.json')
    _check_git(committed, project.config, message=t('Cannot read the validated managed plan configuration'))
    raw = json.loads(committed.stdout)
    root = os.path.normpath(os.path.join(project.root, raw.get('project_dir', '.')))
    return raw, root


def read_managed_config(project, *, plan_config=None):
    raw, root = read_plan_config(project) if plan_config is None else plan_config
    local = read_local(project)
    raw = dict(raw, line_limit=effective_line_limit(local), repos=[dict(repo) for repo in raw['repos']])
    for repo in raw['repos']:
        if listing := local.get('real_info', {}).get(repo['name']):
            repo['real_info'] = listing
        if root != project.root:
            repo['path'] = os.path.relpath(os.path.join(project.root, repo['path']), root)
    for field in ('worktrees', 'ssh_fallback'):
        if local.get(field):
            raw[field] = local[field]
    return raw, root


def write_local(project, data):
    """调用方持有项目计划锁时写本机状态。"""
    I.write_json(project.local, data)


def _update_line_limit(data, limit):
    if limit is None:
        data.pop('line_limit', None)
    else:
        data['line_limit'] = limit


def set_default_line_limit(limit):
    with I.index_lock():
        index = read_index()
        _update_line_limit(index, limit)
        _write_index(index)
        return index.get('line_limit', INITIAL_LINE_LIMIT)


def set_project_line_limit(project, limit):
    """Update the override while the caller holds the project's plan lock."""
    local = read_local(project)
    _update_line_limit(local, limit)
    effective = effective_line_limit(local)
    write_local(project, local)
    return effective


def set_private_default(enabled):
    with I.index_lock():
        index = read_index()
        index['sync_private_default'] = enabled
        _write_index(index)


def set_timezone(value):
    with I.index_lock():
        index = read_index()
        index['timezone'] = value
        _write_index(index)


def set_auto_adopt(enabled):
    with I.index_lock():
        index = read_index()
        index['auto_adopt_git'] = enabled
        _write_index(index)
        return enabled


def _ignored_row(root, key, directory=None):
    row = {'root': root}
    if key and key.startswith('remote:'):
        row['key'] = key
    if directory:
        row['dir'] = directory
    return row


def update_ignored(path, *, ignore):
    root = os.path.realpath(Path(path).expanduser())
    with I.index_lock():
        index = read_index()
        checkout = git_identity(root, fresh=True)
        key = checkout.remote if checkout and checkout.top == root else None
        matches = I.matching_ignored(index, root, key)
        previous = matches[0] if matches else {}
        if ignore:
            directory = next((match['dir'] for match in matches if 'dir' in match), None)
            row = _ignored_row(os.path.realpath(previous.get('root', root)), key or previous.get('key'), directory)
        else:
            row = None
        if matches != ([row] if row else []):
            I.replace_ignored(index, matches, row)
            _write_index(index)


def _project(key, row):
    return Project(key, row['dir'], row['root'], dict(row['repos']))


def projects() -> list[Project]:
    return [_project(key, row) for key, row in read_index()['projects'].items()]


def project_at_directory(index, directory):
    return next((_project(key, row) for key, row in index['projects'].items() if row['dir'] == directory), None)


def unregister(index, project):
    """Detach from the index and remember the checkout in the same locked write."""
    root = os.path.realpath(project.root)
    checkout = git_identity(root, fresh=True)
    key = checkout.remote if checkout and checkout.root == root and checkout.remote else project.key
    row = _ignored_row(root, key, project.directory if project.plan.is_dir() else None)
    if 'dir' in row and project.state.is_dir():
        I.write_json(I.detached_marker(project.directory), {'root': root})
    I.replace_ignored(index, I.matching_ignored(index, root, row.get('key')), row)
    del index['projects'][project.key]
    _write_index(index)
    return True


def clear_purged_directory(index, project):
    if project.plan.exists():
        return
    for row in index['ignored_projects']:
        if row.get('dir') == project.directory and row['root'] == os.path.realpath(project.root):
            del row['dir']
            _write_index(index)
            break


def _replace_keys(items, replacements):
    rows = {replacements.get(key, key): row for key, row in items.items()}
    items.clear()
    items.update(rows)


def _write_index(index, project=None):
    """Keep the plan directory and Git UUID when a local project gains an origin."""
    items = index['projects']
    taken = {*items, *(alias for row in items.values() for alias in row['repos'])}
    upgrades = {}
    for key, row in items.items():
        if not key.startswith('local:'):
            continue
        checkout = git_identity(row['root'], fresh=True)
        if not checkout or checkout.local != key or not checkout.remote or checkout.remote in taken:
            continue
        taken.add(checkout.remote)
        upgrades[key] = checkout.remote
        if project is not None and project.key == key:
            project = _project(checkout.remote, row)
    if upgrades:
        _replace_keys(items, upgrades)
    I.write_json(_store_path('projects.json'), index)
    return project


def project_for_config(path) -> Optional[Project]:
    if not path:
        return None
    config = Path(path).expanduser()
    directory = config.parent.resolve()
    if config.name != 'config.json' or directory.parent != _store_path('plans'):
        return None
    return project_at_directory(read_index(), directory.name)


def _lookup_key(items, key, root=None):
    if key in items:
        return key, None
    matches = [(owner, key) for owner, row in items.items() if key in row['repos']]
    if len(matches) > 1:
        at_root = [(owner, alias) for owner, alias in matches if os.path.realpath(items[owner]['repos'][alias]) == root]
        if len(at_root) == 1:
            return at_root[0]
        raise ValueError(t('Multiple projects register subrepository {repo}', repo=key))
    return matches[0] if matches else None


def _lookup(items, checkout):
    for key in (checkout.remote, checkout.local):
        if key and (match := _lookup_key(items, key, checkout.root)):
            return match
    for key, row in items.items():
        if os.path.realpath(row['root']) == checkout.root:
            return key, None
    for key, row in items.items():
        for alias, root in row['repos'].items():
            if os.path.realpath(root) == checkout.root:
                return key, alias
    return None


def _check_git(result, path, *, message=None):
    if result.returncode == 0:
        return
    error = (result.stderr or result.stdout).strip()
    for words, code in (('Permission denied', errno.EACCES), ('Operation not permitted', errno.EPERM),
                        ('Read-only file system', errno.EROFS)):
        if words in error:
            raise OSError(code, error, os.fspath(path))
    raise ValueError('%s：%s' % (message, path) if message else t('Git operation failed ({operation}): {error}', operation=path, error=error))


def _ensure_local_key(checkout, previous=''):
    try:
        identity = str(uuid.UUID(previous.removeprefix('local:'))) if previous.startswith('local:') else str(uuid.uuid4())
    except ValueError:
        identity = str(uuid.uuid4())
    result = _git(checkout.root, 'config', '--local', 'pg.projectid', identity)
    invalidate_git(checkout.root)
    _check_git(result, checkout.common)
    return 'local:' + identity


def _updated(items, match, checkout, *, explicit=False, save_id=False):
    """同源副本共享计划，主检出路径只在明确接入或旧路径搬走时换。"""
    key, alias = match
    row = items[key]
    old_root = row['root'] if alias is None else row['repos'][alias]
    if (checkout.root != os.path.realpath(old_root) and (alias or not explicit)
            and os.path.exists(os.path.join(old_root, '.git'))):
        return _project(key, row), False
    old_key = key if alias is None else alias
    new_key = checkout.key or (_ensure_local_key(checkout, old_key) if save_id else old_key)
    if old_key == new_key and old_root == checkout.root:
        return _project(key, row), False
    if (claimed := _lookup_key(items, new_key, checkout.root)) and claimed != match:
        raise ValueError(t('Project key {key} is already registered to another project', key=new_key))
    if alias is None:
        row['root'] = checkout.root
        if new_key != key:
            _replace_keys(items, {key: new_key})
        key = new_key
    else:
        del row['repos'][alias]
        row['repos'][new_key] = checkout.root
    return _project(key, row), True


def find_project(cwd=None, key=None, *, read_only=False) -> Optional[Project]:
    index = read_index()
    items = index['projects']
    if key is not None:
        found = _lookup_key(items, key.partition('#subdir:')[0])
        return _project(found[0], items[found[0]]) if found else None
    checkout = git_identity(cwd) if items else None
    match = _lookup(items, checkout) if checkout else None
    if not match:
        return None
    if read_only:
        return _project(match[0], items[match[0]])
    project, changed = _updated(items, match, checkout)
    if not changed and checkout.key:
        return project
    try:
        with I.index_lock():
            index = read_index()
            checkout = git_identity(checkout.root, fresh=True)
            if not checkout:
                return None
            match = _lookup(index['projects'], checkout)
            if not match:
                return None
            project, changed = _updated(index['projects'], match, checkout, save_id=True)
            if changed:
                project = _write_index(index, project)
    except OSError as error:
        if error.errno not in _READ_ONLY:
            raise
    return project


def register_repos(project, repos, root=None) -> Project:
    """按当前配置记录子仓库的 Git 键，便于从它们的工作副本反查。"""
    resolved = [Path(root or project.root, repo['path']).resolve() for repo in repos]
    if not resolved or resolved[0] != Path(project.root).resolve():
        raise ValueError(t('The first managed plan repository path must point to the registered main checkout'))
    checkouts = [checkout for path in resolved[1:] if (checkout := git_identity(path)) and checkout.root == str(path)]
    known = {checkout.key: checkout.root for checkout in checkouts if checkout.key}
    if len(known) == len(checkouts) and known == project.repos:
        return project
    try:
        with I.index_lock():
            index = read_index()
            items = index['projects']
            key = next((key for key, row in items.items() if row['dir'] == project.directory), None)
            if key is None or items[key]['root'] != project.root:
                return project
            aliases = {}
            for original in checkouts:
                checkout = git_identity(original.root, fresh=True)
                if not checkout or checkout.root != original.root:
                    continue
                previous = next((alias for alias, root in items[key]['repos'].items() if root == checkout.root), '')
                alias = checkout.key or _ensure_local_key(checkout, previous)
                if alias == key or (alias in aliases and aliases[alias] != checkout.root):
                    raise ValueError(t('Multiple code repositories in this project use the same project key {key}', key=alias))
                aliases[alias] = checkout.root
            if aliases != items[key]['repos']:
                items[key]['repos'] = aliases
                return _write_index(index, _project(key, items[key]))
            return _project(key, items[key])
    except OSError as error:
        if error.errno not in _READ_ONLY:
            raise
    return project


def seed_plan(plan, files, message):
    plan.mkdir(mode=0o700)
    for directory in ('requirements', 'steps'):
        (plan / directory).mkdir()
    for filename, content in files.items():
        path = plan / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode('utf-8'))
    commands = [('init', '-q', '--template=', '-b', 'plan'),
                ('config', '--local', 'user.name', 'pgtool'),
                ('config', '--local', 'user.email', 'pgtool@example.invalid'),
                ('add', '-f', '--', *files), ('commit', '-q', '-m', message),
                ('update-ref', VALIDATED, 'HEAD'), ('update-ref', INITIAL, 'HEAD')]
    for command in commands:
        _check_git(_plan_git(plan, *command), plan)


def project_language(configured=None):
    """Templates use the project language, with locale variables as the default."""
    return configured if configured in ('en', 'zh') else resolve()


def _skeleton(plan, root, name, language):
    language = project_language(language)
    name = (name or '').strip() or os.path.basename(root).strip() or 'project'
    config = {'name': name, 'repos': [{'name': 'main', 'path': '.'}],
              'deploy': True, 'language': language}
    branch = gitrefs.default_branch(root)
    if branch != gitrefs.DEFAULT_BRANCH:
        config['gated'] = [branch]
    files = {**INITIAL_FILES,
             'config.json': json.dumps(config, indent=2, ensure_ascii=False) + '\n'}
    seed_plan(plan, files,
              t('docs(plan): initialize the plan'))


def directory_name(root, key):
    stem = re.sub(r'[^a-zA-Z0-9.-]+', '-', os.path.basename(root)).strip('.-')
    stem = stem[:244].rstrip('.-') or 'project'
    return '%s-%s' % (stem, hashlib.sha256(key.encode('utf-8', 'surrogateescape')).hexdigest()[:10])


def _install(index, project, name, language, ignored):
    """索引最后发布。先发布的 state 带接入标记，可恢复被杀断的接入。"""
    plan, state = project.plan, project.state
    marker = _store_path('state', project.directory, '.initializing')
    interrupted = marker.is_file() and marker.read_text(encoding='utf-8') == project.key
    complete = plan.is_dir() and state.is_dir()
    restoring = complete and not interrupted
    if complete:
        read_plan_config(project)
        read_local(project)
    elif (plan.exists() or state.exists()) and not interrupted:
        raise ValueError(t('Cannot register the project because the plan directory already exists: {path}', path=project.directory))
    created = []
    try:
        if not restoring:
            _stage_plan(project, name, language, marker, created)
        index['projects'][project.key] = {'dir': project.directory, 'root': project.root, 'repos': project.repos}
        I.replace_ignored(index, ignored)
        project = _write_index(index, project)
    except BaseException:
        # 可能刚换完索引就被中断。只有确定索引没发布时才收回本趟搬出的目录。
        try:
            published = project_at_directory(read_index(), project.directory) is not None
        except (OSError, ValueError):
            published = True
        if not published:
            for path in reversed(created):
                OS.remove_tree(path, ignore_errors=True)
        raise
    try:
        marker.unlink(missing_ok=True)
        I.detached_marker(project.directory).unlink(missing_ok=True)
    except (OSError, ValueError):
        pass  # 索引已经发布，接入完成。清不掉的标记留在本机状态里。
    return project, not restoring


def _stage_plan(project, name, language, marker, created):
    plan, state = project.plan, project.state
    with tempfile.TemporaryDirectory(prefix='.init-', dir=base_path()) as stage:
        staging = Path(stage)
        if not state.exists():
            local = staging / 'state'
            (local / 'events').mkdir(mode=0o700, parents=True)
            (local / marker.name).write_text(project.key, encoding='utf-8')
            I.write_json(local / 'local.json', {'mode': 'local', 'ref': None, 'visibility': 'unknown',
                                                'visibility_confirmed': False, 'conflict_files': [],
                                                'last_synced_at': None, 'last_error': None, 'real_info': {}})
            state.parent.mkdir(mode=0o700, exist_ok=True)
            local.rename(state)
            created.append(state)
        if not plan.exists():
            _skeleton(staging / 'plan', project.root, name, language)
            plan.parent.mkdir(mode=0o700, exist_ok=True)
            (staging / 'plan').rename(plan)
            created.append(plan)


def _checkout_to_register(path, *, explicit):
    checkout = git_identity(path, fresh=True)
    return checkout if checkout and (not explicit or checkout.top == str(path)) else None


def _init_code_git(path):
    if os.path.lexists(path / '.git') or _git(path, 'rev-parse', '--is-bare-repository').stdout.strip() == 'true':
        raise ValueError(t('Specify the Git repository to register'))
    empty = all(entry.name == '.DS_Store' for entry in path.iterdir())
    _check_git(_git(path, 'init', '-q', '--template=', '-b', gitrefs.DEFAULT_BRANCH), path)
    if empty:
        # A missing Git identity leaves an unborn branch, ready for the user's first commit.
        _git(path, '-c', _NO_HOOKS, '-c', 'commit.gpgSign=false',
             'commit', '-q', '--only', '--allow-empty', '-m', 'chore: initialize repository')


def _retained_directory(checkout, key, ignored):
    if directory := next((row['dir'] for row in ignored if 'dir' in row), None):
        return directory
    directory = directory_name(checkout.root, key)
    if _store_path('plans', directory).exists():
        return directory
    if checkout.local and checkout.local != key:
        old_directory = directory_name(checkout.root, checkout.local)
        if _store_path('plans', old_directory).is_dir():
            return old_directory
    return I.detached_directory(checkout.root) or directory


def init(root=None, name=None, language=None, *, init_git=False) -> tuple[Project, bool]:
    """Return the registered project and whether its plan was initialized."""
    path = Path(os.path.realpath(Path(root or os.getcwd()).expanduser()))
    if not path.is_dir() or path.is_relative_to(base_path()):
        raise ValueError(t('Specify the Git repository to register'))
    explicit = root is not None
    with I.index_lock():
        index = read_index()
        items = index['projects']
        checkout = _checkout_to_register(path, explicit=explicit)
        if not checkout and init_git:
            _init_code_git(path)
            checkout = _checkout_to_register(path, explicit=True)
        if not checkout or Path(checkout.root).is_relative_to(base_path()):
            raise ValueError(t('Specify a Git repository or pass --init-git to initialize this directory'))
        ignored = I.matching_ignored(index, checkout.root, checkout.remote)
        if match := _lookup(items, checkout):
            project, changed = _updated(items, match, checkout, explicit=True, save_id=True)
            if changed or ignored:
                I.replace_ignored(index, ignored)
                project = _write_index(index, project)
            return project, False
        key = checkout.key or _ensure_local_key(checkout)
        directory = _retained_directory(checkout, key, ignored)
        if (any(row['dir'] == directory for row in items.values())
                or any(row.get('dir') == directory and row not in ignored for row in index['ignored_projects'])):
            raise ValueError(t('Project directory is already registered: {directory}', directory=directory))
        project = Project(key, directory, checkout.root, {})
        return _install(index, project, name, language, ignored)
