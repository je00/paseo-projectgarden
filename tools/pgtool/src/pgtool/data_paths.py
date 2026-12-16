"""Paths for the local plugin store and separately configured user worktrees."""
import os
from pathlib import Path

from .i18n import translator

t = translator(__name__)

REFRESH = 'refresh.json'
REFRESH_LOCK = 'refresh.lock'
LAND_FAILED = 'land-failed'
LAND_LOGS = 'land-logs'
DEPLOY_LOGS = 'deploy-logs'
RELEASE_LOGS = 'release-logs'
CHECK_LOGS = 'check-logs'
EFFORT = 'effort.jsonl'
EFFORT_SINCE = 'effort-since'
PAUSED = 'paused'
HEALTH = 'health.json'
LOC = 'loc.json'
TEST_DURATION = 'test-duration.json'
HEALTH_TEMP = 'pg-health-'

MACHINE_SETTINGS = 'machine.json'
QUOTA = 'quota'
QUOTA_LOCK = 'take.lock'
HEALTH_TIMES = 'health-times'
HEALTH_MACHINE = 'health-machine'
HEALTH_RATIO = 'health-ratio'
MODEL_LOCK = '.models.lock'
MODEL_LOG = 'models-log.jsonl'
MODEL_LIST = 'model-list.json'


def base_path():
    home = Path(os.environ.get('PASEO_HOME') or '~/.paseo').expanduser().resolve()
    return home / 'plugin-data' / 'projectgarden'


def checked_path(directory, *parts):
    path = Path(directory).joinpath(*parts)
    try:
        if path.resolve() == path:
            return path
    except RuntimeError:  # A cyclic symlink cannot be resolved.
        pass
    raise ValueError(t('Managed plan paths must not traverse symlinks: {path}', path=path))


def store_path(*parts):
    return checked_path(base_path(), *parts)


def state(directory):
    return store_path('state', directory)


def cache(directory):
    return store_path('cache', directory)


def runtime():
    return base_path() / 'runtime'


def pg_launcher():
    return Path.home().resolve() / '.local' / 'bin' / 'pg'


def worktree_base(configured=None):
    return os.path.expanduser(configured or '~/.cache/projectgarden')


def worktrees(slug, configured=None):
    return os.path.join(worktree_base(configured), slug)


def worktree_at(directory, repo, branch, dependency=None):
    suffix = '--%s-main' % dependency if dependency else ''
    return os.path.join(directory, '%s-%s%s' % (repo, branch.replace('/', '-'), suffix))


def land_lock(repo):
    return f'land-{repo}.lock'


def mirror(repo):
    return f'{repo}.git'


def health_checkout(repo):
    return f'wt-{repo}'


def model_table(slug=None):
    return f'models.{slug}.json' if slug else 'models.json'
