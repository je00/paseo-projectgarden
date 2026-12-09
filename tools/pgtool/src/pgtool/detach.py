"""Preview or detach one project, with optional cleanup of its local data."""
from contextlib import nullcontext
from functools import partial
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

from . import data_paths as D
from . import hooks as H
from . import planindex as I
from . import planstore as PS
from . import planwrite as W
from . import toolchain as T
from . import uninstall as U
from .i18n import translator


t = translator(__name__)


def _current(index, project):
    current = PS.project_at_directory(index, project.directory)
    if not current or current.root != project.root:
        raise ValueError(t('The selected project is no longer registered at this path'))
    return current


def _other_checkouts(index, project):
    paths = {path for key, row in index['projects'].items() if key != project.key
             for path in (row['root'], *row['repos'].values())}
    paths.update(os.path.expanduser(row['path']) for row in index['hook_repos']
                 if isinstance(row, dict) and isinstance(row.get('path'), str) and row['path'])
    return paths


def _hooks(plan, groups, other_checkouts):
    shared = {directory for path in other_checkouts if (directory := H.hooks_dir(path))}
    owned = []
    for repo in T.checkout_rows(groups, []):
        if H.hooks_dir(repo['path']) not in shared:
            owned.append(repo)
            continue
        for hook in repo['hooks']:
            if hook['state'] in ('ok', 'outdated', 'foreign'):
                plan.add(hook['path'], 'git-hook', reason=t('Hook directory is shared with another registered checkout'))
    U.git_hooks(plan, owned)


def _contains_checkout(path, checkouts, worktree_roots, removing=()):
    return (any(checkout.is_relative_to(path) and checkout not in removing and T.exists(checkout) for checkout in checkouts)
            or any(root.is_relative_to(path) and root.is_dir() and any(entry not in removing for entry in root.iterdir())
                   for root in worktree_roots))


def _remove_data(path, kind, project, checkouts, worktree_roots):
    if kind == 'state' and project.plan.exists():
        raise ValueError(t('The corresponding plan still exists. Its local state was kept'))
    if _contains_checkout(path, checkouts, worktree_roots):
        raise ValueError(t('A code checkout or retained worktree is inside this data directory'))
    return U.remove_tree(path)


def _data(plan, groups, project, other_checkouts, purge):
    repositories = T.checkout_rows(groups, [])
    checkouts = {os.path.realpath(path) for path in other_checkouts}
    checkouts.update(repo['path'] for repo in repositories)
    worktree_roots = {Path(root) for group in groups for root in group['worktrees']}
    removing = set()
    if purge:
        removing = U.list_worktrees(groups, plan)
        for repo in repositories:
            if not repo['hooks_path']:
                continue
            try:
                checkouts.update(os.path.realpath(tree['worktree']) for tree in H.repository_worktrees(repo['path']))
            except (OSError, subprocess.SubprocessError) as error:
                plan.error(repo['path'], 'worktrees', error)
    code_paths = {Path(path) for path in checkouts}
    for kind, directory in (('plan', 'plans'), ('state', 'state'), ('cache', 'cache')):
        path = D.base_path() / directory / project.directory
        try:
            D.checked_path(path)
            if not path.exists():
                continue
            if purge:
                if _contains_checkout(path, code_paths, worktree_roots, removing):
                    raise ValueError(t('A code checkout or retained worktree is inside this data directory'))
                plan.add(path, kind, partial(_remove_data, path, kind, project, code_paths, worktree_roots))
            else:
                plan.add(path, kind, reason=t('Kept without --purge-data'))
        except (OSError, ValueError) as error:
            plan.error(path, kind, error)


def _phases(index, project, purge):
    hooks, registry, data = U.Cleanup(), U.Cleanup(), U.Cleanup()
    groups, _, errors = T.repositories([project], extras=False)
    for error in errors:
        hooks.error(error['path'], 'repository', error['reason'])
    others = _other_checkouts(index, project)
    _hooks(hooks, groups, others)
    unregister = partial(PS.unregister, index, project)
    registry.add(D.store_path('projects.json'), 'project-index', unregister, edit=True)
    _data(data, groups, project, others, purge)
    return hooks, registry, data


def _preview(phases):
    combined = U.Cleanup()
    for phase in phases:
        combined.actions.extend(phase.actions)
        combined.errors.extend(phase.errors)
    return combined.preview()


def _apply(phases):
    result = {'removed': [], 'kept': [], 'edited': [], 'failed': [error for phase in phases for error in phase.errors]}
    if result['failed']:
        return result
    for phase in phases:
        for key, rows in phase.apply().items():
            result[key].extend(rows)
        if result['failed']:
            break
    return result


def run(project, *, purge, dry_run, as_json):
    if not project:
        raise ValueError(t('Choose a managed project to detach'))
    if dry_run:
        index = PS.read_index()
        return U.report(_preview(_phases(index, _current(index, project), purge)), as_json)
    lock = W.Lock(SimpleNamespace(managed=project), progress_file=sys.stderr) if project.state.is_dir() else nullcontext()
    with lock, I.index_lock():
        index = PS.read_index()
        project = _current(index, project)
        result = _apply(_phases(index, project, purge))
        if purge and result['edited']:
            try:
                PS.clear_purged_directory(index, project)
            except (OSError, ValueError) as error:
                result['failed'].append({'path': str(D.store_path('projects.json')), 'kind': 'project-index', 'reason': str(error)})
    return U.report(result, as_json)
