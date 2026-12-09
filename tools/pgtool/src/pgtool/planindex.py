"""Machine-local plan index storage and ignored project records."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import tempfile

from . import oscompat as OS
from .data_paths import store_path
from .i18n import translator


t = translator(__name__)
DIRECTORY = re.compile(r'[a-zA-Z0-9.-]+-[a-f0-9]{10}')
INITIAL_LINE_LIMIT = 4


def _json_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError(t('Duplicate JSON key {key!r}', key=key))
        value[key] = item
    return value


def read_json_object(path):
    """Read a JSON object with unique keys."""
    try:
        with path.open(encoding='utf-8') as file:
            value = json.load(file, object_pairs_hook=_json_object)
        if not isinstance(value, dict):
            raise ValueError(t('Expected a JSON object'))
    except ValueError as error:
        raise ValueError(t('Cannot read {path} ({error})', path=path, error=error)) from error
    return value


def write_json(path, value):
    file = tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False)
    temporary = Path(file.name)
    try:
        with file:
            json.dump(value, file, indent=2, ensure_ascii=False)
            file.write('\n')
            file.flush()
            os.fsync(file.fileno())
        OS.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def validate_line_limit(data, path):
    value = data.get('line_limit', INITIAL_LINE_LIMIT)
    if type(value) is not int or value < 1:
        raise ValueError(t('Invalid line_limit in {path}. Expected an integer of at least 1', path=path))


def _absolute(path):
    return isinstance(path, str) and '\0' not in path and os.path.isabs(path)


def _directory(name):
    return isinstance(name, str) and DIRECTORY.fullmatch(name)


def _valid_ignored(row):
    return (isinstance(row, dict) and not row.keys() - {'root', 'key', 'dir'} and _absolute(row.get('root'))
            and ('key' not in row or isinstance(row['key'], str) and re.fullmatch(r'remote:[^/]+/.+', row['key']))
            and ('dir' not in row or _directory(row['dir'])))


def read_index() -> dict:
    path = store_path('projects.json')
    defaults = {'version': 1, 'sync_private_default': False, 'timezone': '', 'hook_repos': [], 'ssh_fallback': '',
                'projects': {}, 'ignored_projects': [], 'auto_adopt_git': False}
    try:
        index = read_json_object(path)
    except FileNotFoundError:
        return defaults
    if (type(index.get('version')) is not int or index['version'] != 1 or not isinstance(index.get('projects'), dict)
            or any(type(index.get(key, defaults[key])) is not type(defaults[key])
                   for key in ('sync_private_default', 'timezone', 'hook_repos', 'ssh_fallback'))):
        raise ValueError(t('The plan index requires version 1 and a projects object: {path}', path=path))
    index = {**defaults, **index}
    if (type(index['auto_adopt_git']) is not bool or not isinstance(index['ignored_projects'], list)
            or not all(_valid_ignored(row) for row in index['ignored_projects'])):
        raise ValueError(t('Invalid ignored project list or automatic adoption setting in the plan index: {path}', path=path))
    validate_line_limit(index, path)
    directories = set()
    for entry in index['projects'].values():
        if (not isinstance(entry, dict) or not _directory(entry.get('dir')) or entry['dir'] in directories
                or not _absolute(entry.get('root')) or not isinstance(entry.get('repos'), dict)
                or not all(_absolute(root) for root in entry['repos'].values())):
            raise ValueError(t('Invalid project directory, main checkout, or subrepository in the plan index: {path}', path=path))
        directories.add(entry['dir'])
    return index


@contextmanager
def index_lock():
    path = store_path('projects.lock')
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with OS.open_lock(path) as lock:
        OS.lock_file(lock)
        yield


def matching_ignored(index, root, key):
    rows = index['ignored_projects']
    by_key = [row for row in rows if key and row.get('key') == key]
    return by_key + [row for row in rows if row not in by_key and os.path.realpath(row['root']) == root]


def replace_ignored(index, matches, replacement=None):
    rows = index['ignored_projects']
    if replacement is not None:
        position = rows.index(matches[0]) if matches else len(rows)
        rows.insert(position, replacement)
    index['ignored_projects'] = [row for row in rows if row is replacement or row not in matches]


def detached_marker(directory):
    return store_path('state', directory, '.detached')


def detached_directory(root):
    """Keep the retained plan findable after the independent ignore entry is cleared."""
    states = store_path('state')
    if not states.is_dir():
        return None
    for state in sorted(states.iterdir()):
        if not _directory(state.name):
            continue
        try:
            saved = read_json_object(detached_marker(state.name))
            if saved.get('root') == root and store_path('plans', state.name).is_dir():
                return state.name
        except (FileNotFoundError, ValueError):
            continue
    return None
