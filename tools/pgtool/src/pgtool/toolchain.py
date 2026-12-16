"""Consent, installation and inventory of the Paseo plugin's pg and skills."""
import argparse
from contextlib import contextmanager, ExitStack
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
from textwrap import dedent

from . import __version__
from . import agents as A
from . import core as C
from . import data_paths as D
from . import hooks as H
from . import oscompat as OS
from . import planstore as PS
from .i18n import translator

t = translator(__name__)
SKILLS = ('projectgarden-rules', 'dev-workflow', 'commit-style', 'write-docs', 'pg-grill', 'pg-domain-modeling')
COPY_MARK = '.installed-by-projectgarden'
LAUNCH_MARK = '# projectgarden：managed pg launcher'
PYTHON_CHECK = 'import sys; sys.exit(sys.version_info[0] != 3 or sys.version_info < (3, 9))'
PYTHON_REQUIRED = 'Managed pg needs Python 3.9 or later.'
MANIFEST = 'toolchain.json'
PLUGIN = 'projectgarden'
PASEO_PLUGIN_LIST_TIMEOUT = 2
SOURCE = Path(__file__).resolve().parent
OPTIONS = {
    'status': '[--json]',
    'install': '--skills <directory> [--dir <directory>]… [--json]',
    'refresh': '--skills <directory> [--json]',
    'dir': '<directory> on|off [--json]',
}
BOOT = """import json
import os
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parent
os.environ.setdefault('PASEO_HOME', str(root.parents[3]))
sys.dont_write_bytecode = True
try:
    active = json.loads((root / 'current.json').read_text(encoding='utf-8'))['directory']
    if not re.fullmatch(r'payload-[a-zA-Z0-9_]+', active):
        raise ValueError(active)
    payload = root / active
    if not (payload / 'pgtool' / '__main__.py').is_file():
        raise FileNotFoundError(payload)
except (OSError, ValueError, KeyError, TypeError):
    if sys.argv[1:2] == ['hook']:
        sys.exit(0)
    sys.exit('Managed pg is incomplete. Refresh the Project Garden toolchain in Paseo.')
sys.path.insert(0, str(payload))
from pgtool.cli import main
main()
"""


def absolute(path):
    return Path(os.path.abspath(os.path.expanduser(path)))


def exists(path):
    return os.path.lexists(path)


def agent_dirs():
    home = Path.home().resolve()
    return {home / path: required or (home / path).parent.is_dir()
            for path, required in (('.agents/skills', True), ('.claude/skills', False),
                                   ('.codex/skills', False), ('.gemini/skills', False),
                                   ('.gemini/config/skills', False))}


def manifest():
    path = D.checked_path(D.base_path(), 'runtime', MANIFEST)
    try:
        record = PS.read_json_object(path)
    except FileNotFoundError:
        return None
    if (type(record.get('version')) is not int or record['version'] != 1
            or not isinstance(record.get('source'), str) or not Path(record['source']).is_absolute()
            or record.get('relay_mode') not in ('link', 'copy')
            or not isinstance(record.get('directories'), dict)
            or not isinstance(record.get('created_dirs'), list)):
        raise ValueError(t('Invalid toolchain manifest: {path}', path=path))
    for name, entry in record['directories'].items():
        if (not Path(name).is_absolute() or absolute(name) != Path(name)
                or not isinstance(entry, dict) or type(entry.get('enabled')) is not bool
                or entry.get('mode') not in ('link', 'copy')):
            raise ValueError(t('Invalid toolchain manifest: {path}', path=path))
    if not all(isinstance(name, str) and Path(name).is_absolute() and absolute(name) == Path(name)
               for name in record['created_dirs']):
        raise ValueError(t('Invalid toolchain manifest: {path}', path=path))
    return record


@contextmanager
def mutation(*, create=False):
    """Serialize changes to the toolchain without leaving a lock file behind."""
    base = D.store_path()
    while True:
        if create:
            base.mkdir(parents=True, exist_ok=True)
        with ExitStack() as stack:
            try:
                stack.enter_context(OS.directory_lock(base))
            except FileNotFoundError:
                if create:
                    continue
                yield False
            else:
                yield True
            return


def publish(path, text, *, mode=0o600, new=False):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', newline='', dir=path.parent, delete=False) as fd:
        staged = Path(fd.name)
        try:
            fd.write(text)
            fd.close()
            staged.chmod(mode)
            if new:
                os.link(staged, path)
            else:
                OS.replace(staged, path)
        finally:
            staged.unlink(missing_ok=True)


def save(record):
    publish(D.runtime() / MANIFEST, json.dumps(record, ensure_ascii=False, indent=2) + '\n')


def make_directory(path, record):
    D.checked_path(path)
    for folder in (*reversed(path.parents), path):
        try:
            folder.mkdir()
        except (FileExistsError, PermissionError):
            # Windows reports an existing drive root as access denied.
            if not folder.is_dir():
                raise
        else:
            record['created_dirs'].append(str(folder))


def pg_dir():
    return D.runtime() / 'pgtool'


def launcher_paths():
    posix = D.pg_launcher()
    return (posix, posix.with_suffix('.cmd')) if sys.platform == 'win32' else (posix,)


def launcher_text(path):
    entry = (pg_dir() / 'pg.py').as_posix()
    if path.suffix == '.cmd':
        # Keep the batch command ASCII even when the installed path uses another code page.
        # `pg uninstall` deletes this file, and cmd.exe rereads a batch file before each line. `(goto)` ends the
        # batch on the line that runs pg, after %-expansion, so Python's exit code is the last one cmd.exe returns.
        # -I ignores PYTHONUTF8; -X utf8 keeps piped input and output UTF-8 under any Windows code page.
        boot = ("import runpy; runpy.run_path(bytes.fromhex('%s').decode('utf-8'), run_name='__main__')"
                % entry.encode('utf-8').hex())
        return dedent(f'''\
            @echo off
            @rem {LAUNCH_MARK}
            setlocal DisableDelayedExpansion
            set "pg_python="
            set "pg_python_args="
            for /f "delims=" %%P in ('""%SystemRoot%\\System32\\where.exe" $PATH:python.exe"') do (
              if not defined pg_python if /i not "%%~dpP"=="%LOCALAPPDATA%\\Microsoft\\WindowsApps\\" (
                "%%P" -I -c "{PYTHON_CHECK}" >nul 2>&1 && set "pg_python=%%P"
              )
            ) 2>nul
            if not defined pg_python for /f "delims=" %%P in ('""%SystemRoot%\\System32\\where.exe" $PATH:py.exe"') do (
              if not defined pg_python (
                "%%P" -3 -I -c "{PYTHON_CHECK}" >nul 2>&1 && (
                  set "pg_python=%%P"
                  set "pg_python_args=-3"
                )
              )
            ) 2>nul
            if not defined pg_python (
              if "%~1"=="hook" exit /b 0
              >&2 echo {PYTHON_REQUIRED}
              exit /b 127
            )
            (goto) 2>nul & "%pg_python%" %pg_python_args% -X utf8 -I -c "{boot}" %*
            ''').replace('\n', '\r\n')
    if sys.platform == 'win32':
        return dedent(f'''\
            #!/bin/bash
            {LAUNCH_MARK}
            entry={shlex.quote(entry)}
            [ "${{1-}}" = hook ] && [ ! -f "$entry" ] && exit 0
            find_python() {{
              name=$1
              shift
              shopt -s nocasematch
              type -aP "$name" 2>/dev/null | while IFS= read -r exe; do
                case "$exe" in */windowsapps/python.exe) continue ;; esac
                if "$exe" "$@" -I -c '{PYTHON_CHECK}' >/dev/null 2>&1; then
                  printf '%s\\n' "$exe"
                  break
                fi
              done
            }}
            python=$(find_python python.exe)
            [ -n "$python" ] && exec "$python" -X utf8 -I "$entry" "$@"
            py=$(find_python py.exe -3)
            [ -n "$py" ] && exec "$py" -3 -X utf8 -I "$entry" "$@"
            [ "${{1-}}" = hook ] && exit 0
            echo "{PYTHON_REQUIRED}" >&2
            exit 127
            ''')
    return ('#!/bin/sh\n' + LAUNCH_MARK + '\n'
            'if ! command -v python3 >/dev/null 2>&1; then\n'
            '  [ "${1-}" = hook ] && exit 0\n'
            '  echo "Managed pg needs python3." >&2\n  exit 127\nfi\n'
            'exec python3 -I ' + shlex.quote(entry) + ' "$@"\n')


def launcher_contents(path):
    try:
        info = path.lstat()
        if path.parent.resolve() == path.parent and stat.S_ISREG(info.st_mode) and not OS.is_link(info):
            with path.open(encoding='utf-8', errors='replace', newline='') as file:
                first = file.readline(256)
                marker = file.readline(256)
                want = '@rem ' + LAUNCH_MARK if path.suffix == '.cmd' else LAUNCH_MARK
                if marker.rstrip('\r\n') == want:
                    return first + marker + file.read()
    except FileNotFoundError:
        pass
    return None


def active_payload():
    try:
        info = PS.read_json_object(D.checked_path(pg_dir(), 'current.json'))
        name, version = info['directory'], info['version']
        package = pg_dir() / name / 'pgtool'
        if (not name.startswith('payload-') or not name[8:].replace('_', '').isalnum()
                or not isinstance(version, str) or not (package / '__main__.py').is_file()
                or not (package / 'cli.py').is_file()):
            return {}
        return info
    except (FileNotFoundError, KeyError, OSError, ValueError, TypeError):
        return {}


def package_digest():
    digest = hashlib.sha256()
    for file in sorted(SOURCE.rglob('*')):
        rel = file.relative_to(SOURCE)
        if file.is_file() and '__pycache__' not in rel.parts and file.suffix not in ('.pyc', '.pyo'):
            digest.update(os.fsencode(rel) + b'\0' + hashlib.sha256(file.read_bytes()).digest())
    return digest.hexdigest()


def sync_pg():
    root = D.checked_path(D.runtime(), 'pgtool')
    root.mkdir(exist_ok=True)
    boot = D.checked_path(root, 'pg.py')
    if not boot.is_file() or boot.read_text(encoding='utf-8') != BOOT:
        publish(boot, BOOT)
    digest = package_digest()
    if active_payload().get('digest') == digest:
        return
    with tempfile.TemporaryDirectory(prefix='.stage-pgtool-', dir=root) as staging:
        entry = Path(staging, 'entry')
        entry.mkdir()
        shutil.copytree(SOURCE, entry / 'pgtool', ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '*.pyo'))
        # Leave each published payload intact for processes that already loaded it.
        target = root / Path(staging).name.replace('.stage-pgtool-', 'payload-', 1)
        entry.rename(target)
        publish(root / 'current.json', json.dumps({'directory': target.name, 'digest': digest, 'version': __version__}))


def install_launchers(record):
    for path in launcher_paths():
        if exists(path) and launcher_contents(path) is None:
            continue
        make_directory(path.parent, record)
        body = launcher_text(path)
        before = launcher_contents(path)
        if before is not None or not exists(path):
            if before != body or sys.platform != 'win32' and not os.access(path, os.X_OK):
                try:
                    publish(path, body, mode=0o755, new=before is None)
                except FileExistsError:
                    pass


def relay():
    return D.runtime() / 'skills'


def point_relay(source):
    path = relay()
    if sys.platform == 'win32':
        if path.is_symlink():
            path.unlink()
        return 'copy'
    if path.is_symlink() and path.readlink() == source:
        return 'link'
    with tempfile.TemporaryDirectory(prefix='.stage-skills-', dir=path.parent) as stage:
        link = Path(stage, 'link')
        try:
            link.symlink_to(source, target_is_directory=True)
        except OSError:
            if path.is_symlink():
                path.unlink()
            return 'copy'
        OS.replace(link, path)
    return 'link'


def skill_owner(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if path.is_symlink():
        try:
            if os.readlink(path).startswith(str(relay()) + os.sep):
                return 'link'
        except FileNotFoundError:
            pass
    elif stat.S_ISDIR(info.st_mode) and not OS.is_link(info):
        try:
            marker = (path / COPY_MARK).lstat()
            if stat.S_ISREG(marker.st_mode) and not OS.is_link(marker):
                return 'copy'
        except FileNotFoundError:
            pass
    return None


def skill_state(path):
    if mode := skill_owner(path):
        if not (path / 'SKILL.md').is_file():
            return 'broken'
        return 'managed-copy' if mode == 'copy' else 'managed'
    return 'external' if exists(path) else 'missing'


def remove_skill(path):
    D.checked_path(path.parent)
    owner = skill_owner(path)
    if owner == 'link':
        path.unlink(missing_ok=True)
    elif owner == 'copy':
        OS.remove_tree(path)
    return bool(owner)


def copy_skill(source, path):
    if exists(path) and skill_owner(path) is None:
        return
    with tempfile.TemporaryDirectory(prefix='.stage-skill-', dir=path.parent) as stage:
        copy, previous = Path(stage, 'copy'), Path(stage, 'previous')
        shutil.copytree(source, copy)
        (copy / COPY_MARK).write_text('', encoding='utf-8')
        if exists(path):
            if skill_owner(path) is None:
                return
            path.rename(previous)
        try:
            copy.rename(path)
        except OSError:
            if exists(previous) and not exists(path):
                previous.rename(path)
            raise


def install_skills(source, directory, mode):
    if mode == 'link':
        for name in SKILLS:
            entry, target = directory / name, relay() / name
            if exists(entry):
                if skill_owner(entry) != 'link' or entry.readlink() == target:
                    continue
                entry.unlink()
            try:
                entry.symlink_to(target, target_is_directory=True)
            except FileExistsError:
                continue
            except OSError:
                mode = 'copy'
                break
    if mode == 'copy':
        for name in SKILLS:
            copy_skill(source / name, directory / name)
    return mode


def checked_source(value):
    source = absolute(value).resolve()
    for name in SKILLS:
        if not (source / name / 'SKILL.md').is_file():
            raise ValueError(t('Missing core skill: {path}', path=source / name / 'SKILL.md'))
    return source


def install(source, requested=None, *, first=False, toggle=None):
    if first:
        source = checked_source(source)
    with mutation(create=first) as locked:
        record = manifest() if locked else None
        if record is None and not first:
            if toggle:
                raise ValueError(t('Install the toolchain before changing its skill directories'))
            return
        if not first:
            source = (Path(record['source']) if toggle and not toggle[1]
                      else checked_source(source if source is not None else record['source']))
        if record is None:
            record = {'version': 1, 'accepted_at': datetime.now(timezone.utc).isoformat(), 'source': str(source),
                      'relay_mode': 'link', 'directories': {}, 'created_dirs': []}
        directories = record['directories']
        if requested:
            selected = set(map(str, requested))
            for path in set(directories) | {str(path) for path, found in agent_dirs().items() if found} | selected:
                directories.setdefault(path, {'mode': 'link'})['enabled'] = path in selected
        elif not toggle:
            for path, found in agent_dirs().items():
                if found:
                    directories.setdefault(str(path), {'enabled': True, 'mode': 'link'})
        if toggle:
            path, enabled = toggle
            directories.setdefault(str(path), {'mode': 'link'})['enabled'] = enabled
        D.checked_path(D.runtime()).mkdir(exist_ok=True)
        save(record)
        try:
            if not toggle:
                sync_pg()
                install_launchers(record)
                record['relay_mode'] = point_relay(source)
                record['source'] = str(source)
            for name, entry in sorted(directories.items()):
                if toggle and name != str(toggle[0]):
                    continue
                directory = Path(name)
                if entry['enabled']:
                    make_directory(directory, record)
                    mode = entry['mode'] if record['relay_mode'] == 'link' else 'copy'
                    entry['mode'] = install_skills(source, directory, mode)
                else:
                    for skill in SKILLS:
                        remove_skill(directory / skill)
        finally:
            save(record)


def skill_directories(record):
    choices = (record or {}).get('directories', {})
    defaults = agent_dirs()
    return [{'path': str(path), 'state': 'on' if prefs['enabled'] else 'off', 'mode': prefs['mode'],
             'exists': path.is_dir(), 'skills': [{'name': name, 'path': str(path / name), 'state': skill_state(path / name)}
                                                 for name in SKILLS]}
            for path, prefs in ((path, choices.get(str(path), {'enabled': defaults.get(path, False), 'mode': 'link'}))
                                for path in dict.fromkeys((*defaults, *map(Path, sorted(choices)))))]


def pg_status():
    paths = launcher_paths()
    payload = active_payload()
    entries = []
    for path in paths:
        before = launcher_contents(path)
        if before is not None:
            state = ('managed' if payload and payload['version'] == __version__ and (pg_dir() / 'pg.py').is_file()
                     and before == launcher_text(path) and (sys.platform == 'win32' or os.access(path, os.X_OK)) else 'stale')
        else:
            state = 'external' if exists(path) else 'missing'
        entries.append({'state': state, 'path': str(path), 'version': payload.get('version') if before else None})
    return {**entries[0], 'entrypoints': entries}


def hook_row(kind, path, state, *, off=False, spare=False):
    """status 里一个仓库的一道钩子。commit_msg 是 off 时 commit-msg 只在本工具早先装的还在（过时）或读不了时出；
    spare（仓库没写 check、没配 review_paths）的外部 pre-push 标 exempt：只是推主干拦大文件的兜底，不算不对。"""
    if off and kind == 'commit-msg' and state not in ('outdated', 'unreadable'):
        return None
    row = {'name': kind, 'path': path, 'state': state}
    if spare and kind == 'pre-push' and state == 'foreign':
        row['exempt'] = True
    return row


def repository(path, mode, *, managed=False, name=None, spare=False):
    path = absolute(path)
    git = H.hooks_dir(path) if ((path / '.git').exists() or (path / 'HEAD').is_file() and (path / 'objects').is_dir()) else None
    rows = []
    for kind in H.KINDS:
        target = Path(git, kind) if git else None
        want = H.commit_body(mode) if kind == 'commit-msg' else H.body(kind, mode, managed=managed)
        try:
            state = H.file_state(target, want) if target else 'no-repo'
        except OSError:
            state = 'unreadable'
        if row := hook_row(kind, str(target) if target else None, state, off=want is None, spare=spare):
            rows.append(row)
    moved = H.hooks_path(path) if git else ''
    out = {'name': name or path.name, 'path': str(path), 'hooks_path': str(absolute(path / moved)) if moved else git,
           'hooks': rows}
    return {**out, 'bypassed': True} if moved else out


def repositories(projects=None, *, extras=True):
    groups, standalone, errors = [], [], []
    try:
        projects = PS.projects() if projects is None else projects
        extra = H.standalone_repos(H.hook_repos(strict=True)) if extras else []
    except (OSError, ValueError) as error:
        return groups, standalone, [{'path': str(D.base_path() / 'projects.json'), 'reason': str(error)}]
    for project in projects:
        try:
            config, root = C.read_config(project)
            slug = C.project_slug(config['name'])
            rows = [repository(os.path.join(root, os.path.expanduser(repo['path'])),
                               repo.get('commit_msg', config.get('commit_msg', 'warn')), managed=True, name=repo['name'],
                               spare=H.unguarded(repo))
                    for repo in config['repos']]
            aliases = {name: repo['name'] for repo in config['repos'] for name in (repo['name'], repo.get('label')) if name}
            for row, repo in zip(rows, config['repos']):
                dependency = aliases.get(repo.get('depends_on'))
                if dependency and dependency != row['name']:
                    row['depends_on'] = dependency
            groups.append({'id': slug, 'key': project.key, 'name': config['name'], 'path': root,
                           'worktrees': list(dict.fromkeys(str(absolute(D.worktrees(slug, base)))
                                                          for base in (None, config.get('worktrees')))),
                           'repositories': rows})
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            errors.append({'path': str(project.config), 'reason': str(error)})
            paths = dict(project.repos) or {'': project.root}
            name = Path(project.root).name
            groups.append({'id': C.project_slug(name), 'key': project.key, 'name': name, 'path': project.root,
                           'worktrees': [], 'repositories': [repository(path, 'warn', managed=True, name=repo)
                                                             for repo, path in paths.items()]})
    standalone += [repository(entry['path'], entry.get('commit_msg', 'warn'), spare=True) for entry in extra]
    return groups, standalone, errors


def checkout_rows(groups, extra):
    return [*(row for group in groups for row in group['repositories']), *extra]


def legacy_settings(rows):
    found, errors, checked = [], [], set()
    for row in rows:
        if not row['hooks_path']:
            continue
        root = Path(row['path'])
        roots = {root.resolve()}
        try:
            if (root / '.git').exists():
                roots.update(Path(wt['worktree']).resolve() for wt in H.repository_worktrees(root)
                             if 'worktree' in wt and 'bare' not in wt and 'prunable' not in wt)
        except (OSError, subprocess.SubprocessError) as error:
            errors.append({'path': str(root), 'reason': str(error)})
        for path in sorted({root / H.CLAUDE_SETTINGS for root in roots} - checked):
            checked.add(path)
            try:
                if H.edit_legacy_settings(path, dry_run=True):
                    found.append(str(path))
            except (OSError, ValueError) as error:
                errors.append({'path': str(path), 'reason': str(error)})
    return found, errors


def data_status(groups):
    roots = {absolute(D.worktree_base())}
    roots.update(Path(path).parent for group in groups for path in group['worktrees'])
    return [{'path': str(path), 'kind': kind, 'exists': exists(path)}
            for kind, paths in (('plugin-data', [D.base_path()]), ('worktrees', sorted(roots)))
            for path in paths]


def status():
    groups, extra, errors = repositories()
    legacy, legacy_errors = legacy_settings(checkout_rows(groups, extra))
    try:
        record = manifest()
    except (OSError, ValueError) as error:
        errors.append({'path': str(D.runtime() / MANIFEST), 'reason': str(error)})
        record = None
    dirs, pg = skill_directories(record), pg_status()
    pointer = relay()
    source = (Path(record['source']) if record and record['relay_mode'] == 'copy' else pointer)
    relay_state = 'ok' if source.is_dir() else 'dangling' if exists(pointer) or source != pointer else 'missing'
    state = 'absent'
    if record:
        complete = all(skill['state'] not in ('missing', 'broken')
                       for entry in dirs if entry['state'] == 'on' for skill in entry['skills'])
        launchers = all(entry['state'] in ('managed', 'external') for entry in pg['entrypoints'])
        state = 'installed' if complete and launchers and active_payload() and relay_state == 'ok' else 'needs-repair'
    elif exists(D.runtime() / MANIFEST):
        state = 'needs-repair'
    elif pg['state'] == 'external' and any(all(skill['state'] == 'external' for skill in entry['skills']) for entry in dirs):
        state = 'external'
    return {'state': state, 'runtime': {'path': str(D.runtime()), 'exists': exists(D.runtime()),
                                        'pgtool': str(pg_dir()), 'manifest': str(D.runtime() / MANIFEST)},
            'relay': {'path': str(pointer), 'state': relay_state, 'mode': (record or {}).get('relay_mode'),
                      'target': str(pointer.readlink()) if pointer.is_symlink() else (record or {}).get('source')},
            'pg': pg, 'skills': dirs, 'hooks': groups, 'hook_repos': extra,
            'legacy': legacy, 'data': data_status(groups), 'errors': errors + legacy_errors}


def _other_plugin(item):
    path = item.get('path') if isinstance(item, dict) else None
    if not isinstance(path, str) or not Path(path).is_absolute():
        return False
    manifest = json.loads((Path(path) / 'paseo-plugin.json').read_text(encoding='utf-8'))
    identity = manifest.get('id') if isinstance(manifest, dict) else None
    return isinstance(identity, str) and bool(identity) and identity != PLUGIN


def plugin_removed(*, which=None, run=None):
    command = which('paseo') if which else A.paseo_command()
    if not command:
        return False
    env = dict(os.environ)
    env.pop('PASEO_HOST', None)
    try:
        result = (run or subprocess.run)(A.paseo_argv(command, ['plugin', 'ls', '--json'], env),
                                         timeout=PASEO_PLUGIN_LIST_TIMEOUT, stdin=subprocess.DEVNULL,
                                         capture_output=True, encoding='utf-8', env=env)
        items = json.loads(result.stdout) if result.returncode == 0 else None
        return isinstance(items, list) and all(_other_plugin(item) for item in items)
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def skip_git_hook():
    if pg_dir() not in SOURCE.parents or relay().is_dir():
        return False
    try:
        record = manifest()
        if record and record['relay_mode'] == 'copy' and Path(record['source']).is_dir():
            return False
    except (OSError, ValueError):
        pass
    if plugin_removed():
        errors = []
        try:
            current = H.hooks_dir(os.getcwd())
            if current:
                for kind in H.KINDS:
                    try:
                        H.remove_git_hook(Path(current, kind))
                    except (OSError, ValueError) as error:
                        errors.append(str(error))
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            errors.append(str(error))
        print(t('Project Garden was removed from Paseo. Run pg uninstall --yes to clean up remaining files.'),
              *errors, sep='\n', file=sys.stderr)
    else:
        print(t('Project Garden is unavailable. Git will continue and the hooks will stay in place.'), file=sys.stderr)
    return True


def main(args):
    parser = argparse.ArgumentParser(prog='pg toolchain', allow_abbrev=False)
    sub = parser.add_subparsers(dest='command', required=True)
    for command in OPTIONS:
        child = sub.add_parser(command, allow_abbrev=False)
        child.add_argument('--json', action='store_true')
        if command in ('install', 'refresh'):
            child.add_argument('--skills', required=True)
        if command == 'install':
            child.add_argument('--dir', action='append', type=absolute)
        if command == 'dir':
            child.add_argument('directory', type=absolute)
            child.add_argument('state', choices=('on', 'off'))
    opts = parser.parse_args(args)
    if opts.command == 'install':
        install(opts.skills, opts.dir, first=True)
    elif opts.command == 'refresh':
        install(opts.skills)
    elif opts.command == 'dir':
        install(None, toggle=(opts.directory, opts.state == 'on'))
    data = status()
    if opts.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        print(t('Toolchain: {state}', state=t(data['state'])))
        print(t('  Runtime: {path}', path=data['runtime']['path']))
        for item in (*data['pg']['entrypoints'], data['relay']):
            print(f"  {item['path']}  {t(item['state'])}")
        for item in data['data']:
            print(t('  Data: {path}  {state}', path=item['path'], state=t('present' if item['exists'] else 'missing')))
        for directory in data['skills']:
            print(f"  {directory['path']}  {t(directory['state'])}")
            for skill in directory['skills']:
                print(f"    {skill['name']}  {t(skill['state'])}")
        for repo in checkout_rows(data['hooks'], data['hook_repos']):
            for row in repo['hooks']:
                path = row['path'] or f"{repo['path']} ({row['name']})"
                print(f"  {path}  {H.state_text(row['state'])}")
        for path in data['legacy']:
            print(t('  Legacy session hooks: {path}', path=path))
        for error in data['errors']:
            print(f"  {error['path']}  {error['reason']}", file=sys.stderr)
