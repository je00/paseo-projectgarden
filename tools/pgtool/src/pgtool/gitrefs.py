"""Code repository default branches and the switch between local and origin refs."""
import subprocess


DEFAULT_BRANCH = 'main'
LOCAL_HEADS = 'refs/heads/'
ORIGIN_HEADS = 'refs/remotes/origin/'


def _git(directory, *args):
    return subprocess.run(['git', '-C', directory, *args], capture_output=True, text=True, timeout=60)


def gated_branches(config):
    return config.get('gated') or [DEFAULT_BRANCH]


def origin_url(directory):
    result = _git(directory, 'remote', 'get-url', 'origin')
    return result.stdout.strip() if result.returncode == 0 else ''


def has_origin(directory):
    return bool(origin_url(directory))


def has_ref(directory, ref):
    return _git(directory, 'show-ref', '--verify', '--quiet', ref).returncode == 0


def uses_origin(directory, branch):
    return main_ref(directory, branch).startswith(ORIGIN_HEADS)


def main_ref(directory, branch, *, refs=None):
    tracking = ORIGIN_HEADS + branch
    found = has_ref(directory, tracking) if refs is None else tracking in refs
    return tracking if found else LOCAL_HEADS + branch


def branch_tips(directory, *refs):
    """Read the requested full branch refs in one Git call."""
    result = _git(directory, 'for-each-ref', '--format=%(refname) %(objectname)', *refs)
    return {ref: sha for ref, sha in (line.split(' ', 1) for line in result.stdout.splitlines()) if ref in refs}


def main_tip(directory, branch):
    tips = branch_tips(directory, LOCAL_HEADS + branch, ORIGIN_HEADS + branch)
    ref = main_ref(directory, branch, refs=tips)
    return ref, tips.get(ref, '')


def origin_default_branch(directory):
    origin_head = _git(directory, 'symbolic-ref', '-q', ORIGIN_HEADS + 'HEAD').stdout.strip()
    return origin_head[len(ORIGIN_HEADS):] if origin_head.startswith(ORIGIN_HEADS) else ''


def default_branch(directory, *, keep_main=False):
    origin_branch = origin_default_branch(directory)
    if origin_branch:
        return origin_branch
    if keep_main and (uses_origin(directory, DEFAULT_BRANCH) or has_ref(directory, LOCAL_HEADS + DEFAULT_BRANCH)):
        return DEFAULT_BRANCH
    head = _git(directory, 'symbolic-ref', '-q', 'HEAD').stdout.strip()
    return head.removeprefix(LOCAL_HEADS) if head.startswith(LOCAL_HEADS) else DEFAULT_BRANCH


def zero_commit(directory):
    return _git(directory, 'rev-parse', '-q', '--verify', 'HEAD^{commit}').returncode != 0


def short_ref(ref):
    return ref.removeprefix(LOCAL_HEADS) if ref.startswith(LOCAL_HEADS) else ref.removeprefix('refs/remotes/')
