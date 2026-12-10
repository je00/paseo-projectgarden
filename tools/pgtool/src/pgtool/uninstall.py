"""Plan and execute cleanup of the toolchain, keeping user work visible."""
import argparse
from functools import partial
import json
import os
from pathlib import Path
import subprocess
import sys

from . import data_paths as D
from . import hooks as H
from . import landfacts as LF
from . import oscompat as OS
from . import planstore as PS
from . import toolchain as T
from .i18n import translator

t = translator(__name__)


class Cleanup:
    def __init__(self):
        self.actions = []
        self.errors = []

    def add(self, path, kind, run=None, *, reason=None, edit=False):
        row = {'path': str(path), 'kind': kind}
        if reason:
            row['reason'] = reason
        self.actions.append(('edit' if edit else 'remove' if run else 'keep', row, run))

    def error(self, path, kind, error):
        self.errors.append({'path': str(path), 'kind': kind, 'reason': str(error)})

    def preview(self):
        result = {key: [] for key in ('remove', 'keep', 'edit')}
        for operation, row, _ in self.actions:
            result[operation].append(row)
        if self.errors:
            result['errors'] = self.errors
        return result

    def apply(self):
        result = {'removed': [], 'kept': [], 'edited': [], 'failed': list(self.errors)}
        for operation, row, run in self.actions:
            try:
                if run is None:
                    result['kept'].append(row)
                elif run():
                    result['edited' if operation == 'edit' else 'removed'].append(row)
                else:
                    result['kept'].append({**row, 'reason': t('Path changed or was already gone')})
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                result['failed'].append({**row, 'reason': str(error)})
        return result


def git_hooks(plan, repositories, *, keep=False):
    seen = set()
    for repo in repositories:
        for row in repo['hooks']:
            if not row['path'] or row['path'] in seen:
                continue
            seen.add(row['path'])
            path, state = Path(row['path']), row['state']
            if state in ('ok', 'outdated') and not keep:
                plan.add(path, 'git-hook', partial(H.remove_git_hook, path))
            elif state in ('ok', 'outdated', 'foreign'):
                plan.add(path, 'git-hook', reason=t('Kept by --keep-hooks') if state != 'foreign' else t('External file'))
            elif state == 'unreadable':
                plan.error(path, 'git-hook', t('Cannot read hook'))


def remove_launcher(path):
    try:
        before = path.lstat()
        if T.launcher_contents(path) is None:
            return False
        current = path.lstat()
        if not os.path.samestat(before, current) or before.st_mtime_ns != current.st_mtime_ns:
            return False
        path.unlink()
    except FileNotFoundError:
        return False
    return True


def remove_tree(path):
    D.checked_path(path)
    if not path.exists():
        return False
    OS.remove_tree(path)
    return True


def remove_empty(path):
    D.checked_path(path)
    if not path.is_dir() or any(path.iterdir()):
        return False
    path.rmdir()
    return True


def git_worktree(repo, *args):
    result = subprocess.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', str(repo), *args],
                            env=H.outside_env(), capture_output=True, timeout=30)
    if result.returncode:
        raise ValueError(os.fsdecode(result.stderr or result.stdout).strip() or t('Git worktree command failed'))
    return result.stdout


def worktree_block(path, *, locked=False):
    D.checked_path(path)
    if locked:
        return t('Git worktree is locked')
    if Path.cwd().is_relative_to(path):
        return t('Current worktree')
    if git_worktree(path, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored', '--ignore-submodules=none'):
        return t('Worktree contains local files or uncommitted changes')
    return None


def remove_worktree(repo, path):
    if not path.is_dir():
        return False
    if reason := worktree_block(path):
        raise ValueError(reason)
    git_worktree(repo, 'worktree', 'remove', '--', str(path))
    return True


def claimed_worktrees(group):
    """Match pg's branch records and checkout names to the repositories that own the Git metadata."""
    expected = set()
    for repo in group['repositories']:
        if not repo['hooks_path']:
            continue
        git = PS.code_config(repo['path'])
        local = str(Path(H.common_dir(repo['path']), 'config').resolve())
        for branch, _ in git.branches('line'):
            if not git.last(f'branch.{branch}.line', scope='local', file=local):
                continue
            for directory in map(Path, group['worktrees']):
                linked = Path(D.worktree_at(directory, repo['name'], branch))
                if linked.parent == directory:
                    expected.add((repo['name'], linked, 'refs/heads/' + branch))
                if dependency := repo.get('depends_on'):
                    detached = Path(D.worktree_at(directory, repo['name'], branch, dependency))
                    if detached.parent == directory:
                        expected.add((dependency, detached, None))
    return expected


def list_worktrees(groups, plan):
    candidates, seen, registered = set(), set(), set()
    for group in groups:
        expected = claimed_worktrees(group)
        roots = set(map(Path, group['worktrees']))
        for repo in group['repositories']:
            shared = Path(repo['path'])
            if not repo['hooks_path']:
                continue
            try:
                trees = H.repository_worktrees(shared)
            except (OSError, subprocess.SubprocessError) as error:
                plan.error(shared, 'worktrees', error)
                continue
            registered.update(Path(tree['worktree']) for tree in trees)
            for tree in trees[1:]:
                path = Path(tree['worktree'])
                if path.parent not in roots or not path.is_dir() or path in seen:
                    continue
                if (repo['name'], path, tree.get('branch')) not in expected:
                    plan.add(path, 'worktree', reason=t('Worktree ownership could not be confirmed'))
                    continue
                seen.add(path)
                try:
                    reason = worktree_block(path, locked='locked' in tree)
                    if reason:
                        plan.add(path, 'worktree', reason=reason)
                    else:
                        plan.add(path, 'worktree', partial(remove_worktree, shared, path))
                        candidates.add(path)
                except (OSError, ValueError, subprocess.SubprocessError) as error:
                    plan.error(path, 'worktree', error)
    for root in {Path(path) for group in groups for path in group['worktrees']}:
        try:
            for path, receipt, identity in LF.deferred_worktrees(D.checked_path(root)):
                if path not in registered:
                    plan.add(path, 'worktree', partial(LF.remove_deferred_worktree, path, receipt, identity))
                    candidates.add(path)
        except (OSError, ValueError) as error:
            plan.error(root, 'worktrees', error)
    return candidates


def worktree_data(plan, groups):
    candidates = list_worktrees(groups, plan)
    default = T.absolute(D.worktree_base())
    roots = {Path(path) for group in groups for path in group['worktrees']} | {default}
    protected = []
    for path in sorted(roots, key=lambda path: (-len(path.parts), str(path))):
        try:
            if not T.exists(path):
                continue
            D.checked_path(path)
            if path.is_dir() and all(entry in candidates for entry in path.iterdir()):
                plan.add(path, 'worktrees', partial(remove_empty, path))
                candidates.add(path)
            else:
                plan.add(path, 'worktrees', reason=t('Contains retained or unrecognized files'))
        except (OSError, ValueError) as error:
            plan.error(path, 'worktrees', error)
        if path.is_relative_to(D.base_path()):
            protected.append(path)
    return protected


def purge_plugin_data(path, protected):
    if any(T.exists(root) for root in protected):
        raise ValueError(t('Retained worktree paths are inside the plugin data directory'))
    return remove_tree(path)


def plan_uninstall(*, purge=False, keep_hooks=False):
    plan = Cleanup()
    groups, extra, errors = T.repositories()
    rows = T.checkout_rows(groups, extra)
    for error in errors:
        plan.error(error['path'], 'repository', error['reason'])
    try:
        record = T.manifest()
    except (OSError, ValueError) as error:
        record = None
        plan.error(D.runtime() / T.MANIFEST, 'runtime', error)
    for directory in T.skill_directories(record):
        for entry in directory['skills']:
            path = Path(entry['path'])
            if entry['state'] in ('managed', 'managed-copy', 'broken'):
                plan.add(path, 'skill', partial(T.remove_skill, path))
            elif entry['state'] == 'external':
                plan.add(path, 'skill', reason=t('External file'))
    git_hooks(plan, rows, keep=keep_hooks)
    legacy, errors = T.legacy_settings(rows)
    for error in errors:
        if not keep_hooks:
            plan.error(error['path'], 'legacy-hook', error['reason'])
    for name in legacy:
        path = Path(name)
        if keep_hooks:
            plan.add(path, 'legacy-hook', reason=t('Kept by --keep-hooks'))
        else:
            plan.add(path, 'legacy-hook', partial(H.edit_legacy_settings, path), edit=True)
    for path in T.launcher_paths():
        try:
            if T.launcher_contents(path) is not None:
                plan.add(path, 'pg', partial(remove_launcher, path))
            elif T.exists(path):
                plan.add(path, 'pg', reason=t('External file'))
        except OSError as error:
            plan.error(path, 'pg', error)
    removable = {Path(row['path']) for operation, row, _ in plan.actions if operation == 'remove'}
    for directory in sorted(map(Path, (record or {}).get('created_dirs', [])),
                            key=lambda path: (-len(path.parts), str(path))):
        try:
            if directory.is_dir() and not directory.is_symlink():
                if all(path in removable for path in directory.iterdir()):
                    plan.add(directory, 'directory', partial(remove_empty, directory))
                    removable.add(directory)
                else:
                    plan.add(directory, 'directory', reason=t('Directory contains retained files'))
        except OSError as error:
            plan.error(directory, 'directory', error)
    if T.exists(D.runtime()):
        plan.add(D.runtime(), 'runtime', partial(remove_tree, D.runtime()))
    if purge:
        protected = worktree_data(plan, groups)
        if T.exists(D.base_path()):
            plan.add(D.base_path(), 'plugin-data', partial(purge_plugin_data, D.base_path(), protected))
    else:
        for entry in T.data_status(groups):
            if entry['exists']:
                plan.add(entry['path'], entry['kind'], reason=t('Kept without --purge-data'))
    return plan


def report(result, as_json):
    if as_json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        for key, rows in result.items():
            for row in rows:
                reason = '  ' + row['reason'] if row.get('reason') else ''
                print(f"  {t(key)}  {row['path']}  ({t(row['kind'])}){reason}")
    return int(bool(result.get('failed') or result.get('errors')))


def main(args):
    parser = argparse.ArgumentParser(prog='pg uninstall', allow_abbrev=False)
    for flag in ('dry-run', 'yes', 'purge-data', 'keep-hooks', 'json'):
        parser.add_argument('--' + flag, action='store_true')
    opts = parser.parse_args(args)
    if opts.dry_run or not opts.yes:
        result = plan_uninstall(purge=opts.purge_data, keep_hooks=opts.keep_hooks).preview()
        if not opts.yes and not opts.dry_run:
            print(t('Preview only. Pass --yes to remove the listed files.'), file=sys.stderr if opts.json else sys.stdout)
    else:
        with T.mutation():
            result = plan_uninstall(purge=opts.purge_data, keep_hooks=opts.keep_hooks).apply()
    return report(result, opts.json)


def hooks_main(args, config):
    parser = argparse.ArgumentParser(prog='pg hooks --remove', allow_abbrev=False)
    parser.add_argument('--remove', action='store_true', required=True)
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument('--all', action='store_true')
    scope.add_argument('--extras', action='store_true')
    parser.add_argument('--json', action='store_true')
    opts = parser.parse_args(args)
    project = None if opts.all or opts.extras else PS.project_for_config(config) if config else None
    if not (opts.all or opts.extras or project):
        raise ValueError(t('Choose a managed project or use pg hooks --remove --all'))
    groups, extra, errors = T.repositories(None if opts.all else [] if opts.extras else [project],
                                           extras=opts.all or opts.extras)
    plan = Cleanup()
    for error in errors:
        plan.error(error['path'], 'repository', error['reason'])
    git_hooks(plan, T.checkout_rows(groups, extra))
    return report(plan.apply(), opts.json)
