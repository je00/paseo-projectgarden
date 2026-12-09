# -*- coding: utf-8 -*-
"""托管计划仓的远端探测、精确引用同步和隔离 rebase。调用方持有计划锁。"""
from dataclasses import dataclass, field
import errno
import hashlib
import http.client
import os
import re
import subprocess
import tempfile
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from . import attachments as A
from .planstore import plan_git
from .i18n import translator


t = translator(__name__)


PLAN_REF = 'refs/pg/plan'
TRACKING = 'refs/remotes/sync/plan'
INCOMING = 'refs/pg/incoming'
REMOTE_TIMEOUT = 20
FETCH_TRIES = 3

_OID = re.compile(r'[0-9a-f]{40}(?:[0-9a-f]{24})?')
_COMPACT_PREFIX = 'docs(plan): compact attachment history\n\nCompacted-From: '
_SCP = re.compile(r'(?:[^/@:\s]+@)?(?P<host>\[[^\]\s]+\]|[^/@:\s]+):(?P<path>.+)')
_URL_IN_TEXT = re.compile(r"(?:file|https?|ssh|git)://[^\s'\"<>]+", re.I)
_TRANSPORTS = {'file', 'git', 'http', 'https', 'ssh'}
_KNOWN_SSH = {'github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'}
_NONINTERACTIVE = {
    'LC_ALL': 'C', 'GIT_TERMINAL_PROMPT': '0', 'GIT_ASKPASS': 'false', 'SSH_ASKPASS': 'false',
    'GCM_INTERACTIVE': 'never', 'GIT_ALLOW_PROTOCOL': 'file:git:http:https:ssh',
}


@dataclass(frozen=True)
class Target:
    mode: str
    url: str
    ref: str
    auth: tuple = field(default=(), repr=False)

    @property
    def id(self):
        value = '\0'.join((self.mode, self.url, self.ref))
        return hashlib.sha256(value.encode('utf-8', 'surrogateescape')).hexdigest()


class SyncProblem(Exception):
    def __init__(self, kind, message, files=()):
        super().__init__(message)
        self.kind = kind
        self.files = list(files)


def _split_url(url):
    try:
        parts = urlsplit(url)
        _ = parts.port
        return parts
    except ValueError:
        return None


def display_url(url):
    if '://' in url:
        parts = _split_url(url)
        if parts is None:
            return t('<remote URL>')
        return urlunsplit((parts.scheme, parts.netloc.rsplit('@', 1)[-1], parts.path, '', ''))
    scp = _SCP.fullmatch(url)
    return '%s:%s' % (scp['host'], scp['path']) if scp else url


def _redact(text, target):
    clean = text.replace(target.url, display_url(target.url))
    for key, value in target.auth:
        if value and key.lower().endswith(('.extraheader', '.cookiefile', '.helper')):
            clean = clean.replace(value, t('<redacted>'))
    return _URL_IN_TEXT.sub(lambda match: display_url(match[0]), clean)


def _remote_name(target):
    return 'pg-plan-' + target.id[:16]


def _target_git(project, target, *args):
    name = _remote_name(target)
    url_env = 'PG_PLAN_SYNC_TARGET_URL'
    # 指定同一个 pushurl 让 pushInsteadOf 不会另选目的地，地址留在子进程环境内。
    env = {**_NONINTERACTIVE, url_env: target.url}
    options = []
    for index, (key, value) in enumerate(target.auth):
        var = 'PG_PLAN_SYNC_AUTH_%d' % index
        env[var] = value
        options.append('--config-env=%s=%s' % (key, var))
    return plan_git(project, *options, '--config-env=remote.%s.url=%s' % (name, url_env),
                    '--config-env=remote.%s.pushurl=%s' % (name, url_env), *args,
                    input='', env=env, timeout=REMOTE_TIMEOUT)


def _check_target(project, target):
    url = target.url
    parts = _split_url(url) if '://' in url else None
    protocol = parts and parts.scheme in _TRANSPORTS and (parts.netloc or parts.scheme == 'file')
    if (not url or url.startswith('-') or re.search(r'[\x00-\x1f\x7f]', url)
            or re.match(r'^[\w+.-]+::', url)
            or not (os.path.isabs(url) or protocol or ('://' not in url and _SCP.fullmatch(url)))):
        raise SyncProblem('invalid', t('Invalid remote address. Use a Git URL, SSH address, or absolute path to a local repository'))
    if not target.ref.startswith('refs/') or plan_git(project, 'check-ref-format', target.ref).returncode:
        raise SyncProblem('invalid', t('Invalid sync ref. Specify a full refs/… reference'))
    # 可见性和本机跟踪状态都以同一个目标为准，不能因二次改写而换地址。
    alias = _remote_name(target) + '\t'
    resolved = _remote(project, target, 'remote', '-v')
    addresses = [line for line in resolved.stdout.splitlines() if line.startswith(alias)]
    if resolved.returncode or addresses != [alias + url + ' (fetch)', alias + url + ' (push)']:
        raise SyncProblem('invalid', t('Git rewrote the plan sync address. Use the actual destination: {url}', url=display_url(url)))


def _remote(project, target, *args):
    try:
        return _target_git(project, target, *args)
    except subprocess.TimeoutExpired:
        raise SyncProblem('offline', t('Timed out accessing remote {url}', url=display_url(target.url))) from None


def _probe(project, target):
    result = _remote(project, target, 'ls-remote', '--refs', '--exit-code', '--', _remote_name(target), target.ref)
    if result.returncode == 2:
        return ''
    if result.returncode:
        detail = _redact(result.stderr.strip(), target)
        raise SyncProblem('offline', t('Cannot read remote {url} (repository missing, unreachable, or access denied): {error}', url=display_url(target.url), error=detail))
    for line in result.stdout.splitlines():
        oid, _, ref = line.partition('\t')
        if ref == target.ref:
            if not _OID.fullmatch(oid):
                raise SyncProblem('offline', t('Remote returned no valid commit ID for {ref}', ref=target.ref))
            return oid
    return ''


def probe(project, target):
    """只读确认仓库存在，返回目标引用的对象号。"""
    _check_target(project, target)
    return _probe(project, target)


def _ref(project, name, *, cwd=None):
    result = plan_git(project, 'rev-parse', '--verify', '--quiet', name, cwd=cwd)
    return result.stdout.strip() if result.returncode == 0 else ''


def _local_check(project, result, operation):
    if not result.returncode:
        return
    detail = (result.stderr or result.stdout).strip()
    for message, number in (('Permission denied', errno.EACCES), ('Operation not permitted', errno.EPERM),
                            ('Read-only file system', errno.EROFS)):
        if message in detail:
            raise PermissionError(number, detail, str(project.plan))
    raise SyncProblem('conflict', '%s：%s' % (operation, detail))


def _tracking(project, old, new):
    if old == new:
        return
    args = (TRACKING, new, old) if new else ('-d', TRACKING, old)
    result = plan_git(project, 'update-ref', '--no-deref', *args)
    _local_check(project, result, t('Could not update the sync tracking ref'))


def _require_commit(project, oid):
    result = plan_git(project, 'cat-file', '-t', oid)
    _local_check(project, result, t('Could not read the plan object'))
    if result.stdout.strip() != 'commit':
        raise SyncProblem('conflict', t('The sync ref must point directly to a plan commit'))


def fetch(project, target):
    """只取目标引用。只有探测和实际下载的对象号一致才更新跟踪引用。"""
    _check_target(project, target)
    previous = _ref(project, TRACKING)
    cleared = plan_git(project, 'update-ref', '--no-deref', '-d', INCOMING)
    _local_check(project, cleared, t('Could not remove the temporary fetch ref'))
    try:
        for _ in range(FETCH_TRIES):
            expected = _probe(project, target)
            if not expected:
                _tracking(project, previous, '')
                return ''
            result = _remote(project, target, 'fetch', '--no-tags', '--no-prune', '--no-recurse-submodules',
                             '--no-write-fetch-head', '--no-auto-maintenance', '--', _remote_name(target),
                             '+%s:%s' % (target.ref, INCOMING))
            if result.returncode:
                if str(project.plan) in result.stderr:
                    _local_check(project, result, t('Could not fetch the plan'))
                if _probe(project, target) != expected:
                    continue
                raise SyncProblem('offline', t('Could not fetch the remote plan: ') + _redact(result.stderr.strip(), target))
            if _ref(project, INCOMING) != expected:
                continue
            _require_commit(project, expected)
            _tracking(project, previous, expected)
            return expected
        raise SyncProblem('race', t('The remote ref keeps changing during fetch. Try again later'))
    finally:
        plan_git(project, 'update-ref', '--no-deref', '-d', INCOMING)


def _require_oid(oid):
    if not _OID.fullmatch(oid):
        raise SyncProblem('invalid', t('Sync requires a full Git commit ID'))


def _ancestor(project, old, new):
    result = plan_git(project, 'merge-base', '--is-ancestor', old, new)
    if result.returncode != 1:
        _local_check(project, result, t('Could not determine plan commit ancestry'))
    return result.returncode == 0


def compaction_message(old):
    return _COMPACT_PREFIX + old + '\n'


def _only_asset_removals(project, before, after):
    if before == after:
        return True
    diff = plan_git(project, 'diff-tree', '-r', '-z', '--name-status', '--no-renames', before, after)
    _local_check(project, diff, t('Could not read the plan object'))
    fields = diff.stdout.split('\0')
    return all(status == 'D' and A.is_asset(path) for status, path in zip(fields[::2], fields[1::2]))


def _compaction_source(project, marker):
    raw = plan_git(project, 'show', '-s', '--no-show-signature', '--no-notes',
                   '--format=%P%x00%T%x00%B', marker)
    _local_check(project, raw, t('Could not read the plan object'))
    parent, tree, message = raw.stdout.split('\0', 2)
    if not (_OID.fullmatch(parent) and message.startswith(_COMPACT_PREFIX)):
        return ''
    old = message.removeprefix(_COMPACT_PREFIX).rstrip('\n')
    if (not _OID.fullmatch(old) or message != compaction_message(old) + '\n'
            or tree != _ref(project, parent + '^{tree}')):
        return ''
    if source_tree := _ref(project, old + '^{tree}'):
        # A later compaction can remove further assets from older empty markers.
        if not _only_asset_removals(project, source_tree, tree):
            return ''
    return old


def _preserves_anchor(project, anchor, marker):
    if _ancestor(project, anchor, marker):
        return True
    # The old tip may never have reached a lagging peer. Its recorded synced
    # commit still has the same position in the rewritten linear history.
    count = plan_git(project, 'rev-list', '--count', anchor)
    history = plan_git(project, 'rev-list', '--first-parent', '--reverse', marker)
    for result in (count, history):
        _local_check(project, result, t('Could not read the plan object'))
    rank = int(count.stdout)
    ordered = history.stdout.splitlines()
    return rank < len(ordered) and _only_asset_removals(project, anchor, ordered[rank - 1])


def compacted_base(project, head, remote, synced_head):
    """Find the end of the published local history when the remote was compacted."""
    if not remote or remote == head or remote == synced_head:
        return ''
    anchor = (synced_head if isinstance(synced_head, str) and _OID.fullmatch(synced_head)
              and _ref(project, synced_head + '^{commit}') else '')
    if anchor and _ancestor(project, anchor, remote):
        return ''
    markers = plan_git(project, 'log', '--first-parent', '--format=%H', '--no-show-signature',
                       '--grep=^Compacted-From: ', remote, '^' + head, '--')
    _local_check(project, markers, t('Could not read the plan object'))
    for marker in markers.stdout.splitlines():
        old = _compaction_source(project, marker)
        if not old:
            continue
        old_known = _ref(project, old + '^{commit}')
        if old_known and (not anchor or _ancestor(project, anchor, old)) and _ancestor(project, old, head):
            return old
        if anchor and (_ancestor(project, anchor, old) if old_known else _preserves_anchor(project, anchor, marker)):
            base = plan_git(project, 'merge-base', head, anchor)
            if base.returncode == 1:
                continue
            _local_check(project, base, t("Could not find the plans' common history"))
            return base.stdout.strip()
    return ''


def reclaim(project):
    """Release objects after adopting compacted history. Explicit backup refs still protect them."""
    for opts in (('reflog', 'expire', '--expire=now', '--all'), ('gc', '--prune=now')):
        try:
            _local_check(project, plan_git(project, *opts), t('Could not reclaim plan history'))
        except SyncProblem as error:
            raise ValueError(str(error)) from error


def push(project, target, commit, old, *, replace=False):
    """把已校验的提交推到唯一的目标，远端引用须仍等于 old。"""
    _check_target(project, target)
    _require_oid(commit)
    _require_commit(project, commit)
    if old:
        _require_oid(old)
        if not replace and not _ancestor(project, old, commit):
            raise SyncProblem('conflict', t('The local commit does not include the observed remote commit. Integrate the remote plan first'))
    previous = _ref(project, TRACKING)
    # 服务端可能在推送时自动新建仓库。即使远端引用为空也要先证明仓库存在。
    if _probe(project, target) != old:
        raise SyncProblem('race', t('The remote plan changed. Fetch it again before pushing'))
    result = _remote(project, target, 'push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no',
                     '--no-signed', '--no-mirror', '--force-with-lease=%s:%s' % (target.ref, old),
                     '--', _remote_name(target), '%s:%s' % (commit, target.ref))
    if not result.returncode:
        _tracking(project, previous, commit)
        return
    states = [line.split('\t', 2)[-1] for line in result.stdout.splitlines() if line.startswith('!\t')]
    rejection = next((state for state in states if state.startswith('[remote rejected]')), '')
    if rejection:
        # 两次推送都拿到同一个旧引用时，服务端也可能在更新引用那一步才发现竞态。
        if '(failed to update ref)' in rejection and _probe(project, target) != old:
            raise SyncProblem('race', t('The remote plan changed. Fetch it again before pushing'))
        words = [line.strip() for line in result.stderr.splitlines() if line.startswith('remote:')]
        message = _redact('\n'.join([rejection, *words]), target)
        raise SyncProblem('rejected', t('The remote rejected plan ref {ref}: {error}\nYou can switch to local-only mode or a custom private remote.', ref=target.ref, error=message))
    if any(state.startswith('[rejected]') and any(reason in state for reason in
           ('fetch first', 'non-fast-forward', 'stale info')) for state in states):
        raise SyncProblem('race', t('The remote plan changed. Fetch it again before pushing'))
    detail = _redact('\n'.join([*states, result.stderr.strip()]).strip(), target)
    raise SyncProblem('offline', t('Could not push the plan: ') + detail)


def _clear_checkout(project, checkout):
    if checkout.is_symlink():
        raise SyncProblem('conflict', t('The temporary sync directory is a symlink: {path}', path=checkout))
    result = plan_git(project, 'worktree', 'list', '--porcelain', '-z')
    _local_check(project, result, t('Could not find the temporary sync checkout'))
    if 'worktree %s' % checkout in result.stdout.split('\0'):
        removed = plan_git(project, 'worktree', 'remove', '--force', str(checkout))
        _local_check(project, removed, t('Could not remove the temporary sync checkout'))
    elif checkout.exists():
        try:
            checkout.rmdir()
        except OSError as error:
            if error.errno != errno.ENOTEMPTY:
                raise
            raise SyncProblem('conflict', t('Temporary sync directory is in use: {path}', path=checkout)) from None


def _rebase(project, checkout, remote, base):
    # The contents of a PDF can look like text to Git. Use the binary merge
    # driver for every binary attachment, including intermediate replay commits.
    with tempfile.TemporaryDirectory(prefix='sync-attributes-', dir=project.state) as stage:
        attrs = os.path.join(stage, 'attributes')
        with open(attrs, 'w', encoding='ascii', newline='\n') as file:
            file.writelines(f'assets/**/*{ext} -merge\n' for ext in A.BINARY)
        onto = ('--onto', remote, base) if base else (remote,)
        return plan_git(project, '-c', 'core.attributesFile=' + attrs,
                        'rebase', '--merge', '--no-autostash', '--no-autosquash', '--no-rebase-merges',
                        '--no-gpg-sign', '--no-fork-point', '--reapply-cherry-picks', '--keep-empty', '--empty=keep',
                        *onto, cwd=checkout)


def integrate(project, head, remote, *, replace_empty=False, compacted_base=''):
    """合入已经校验的远端历史，返回候选提交。正式检出和分支一直保留。"""
    checkout = project.state / 'sync-worktree'
    if checkout.exists() or checkout.is_symlink():
        _clear_checkout(project, checkout)
    _require_oid(head)
    if not remote:
        return head
    _require_oid(remote)
    if compacted_base:
        _require_oid(compacted_base)
        if head == compacted_base or _ancestor(project, head, remote):
            return remote
    else:
        if head == remote or _ancestor(project, remote, head):
            return head
        if _ancestor(project, head, remote):
            return remote
        base = plan_git(project, 'merge-base', head, remote)
        if base.returncode == 1:
            if replace_empty:
                return remote
            raise SyncProblem('conflict', t('The local and remote plans share no history. Both were kept. Choose the version to use before retrying'))
        _local_check(project, base, t("Could not find the plans' common history"))
    merges = plan_git(project, 'rev-list', '--merges', '--max-count=1', (compacted_base or remote) + '..' + head)
    _local_check(project, merges, t('Could not read local plan history'))
    if merges.stdout.strip():
        raise SyncProblem('conflict', t('The unsynced local plan contains a merge commit. Resolve that history before retrying'))
    _clear_checkout(project, checkout)
    added = plan_git(project, 'worktree', 'add', '--detach', '--quiet', str(checkout), head)
    _local_check(project, added, t('Could not create the temporary sync checkout'))
    candidate = ''
    try:
        rebased = _rebase(project, checkout, remote, compacted_base)
        if rebased.returncode:
            unmerged = plan_git(project, 'diff', '--name-only', '--diff-filter=U', '-z', cwd=checkout)
            files = sorted(set(filter(None, unmerged.stdout.split('\0'))))
            plan_git(project, 'rebase', '--abort', cwd=checkout)
            if files:
                raise SyncProblem('conflict', t('The local and remote plans changed the same content. The rebase was aborted'), files)
            _local_check(project, rebased, t('Could not integrate the remote plan'))
        candidate = _ref(project, 'HEAD', cwd=checkout)
        _require_oid(candidate)
        return candidate
    finally:
        removed = plan_git(project, 'worktree', 'remove', '--force', str(checkout))
        if candidate:
            _local_check(project, removed, t('Could not remove the temporary sync checkout'))


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _visibility_endpoint(url):
    parts = _split_url(url) if '://' in url else None
    if parts and parts.scheme in ('http', 'https') and parts.hostname and not (parts.query or parts.fragment):
        path = quote(parts.path.rstrip('/'), safe='/%:@!$&\'()*+,;=-._~')
        base = urlunsplit((parts.scheme, parts.netloc.rsplit('@', 1)[-1], path, '', ''))
    else:
        scp = _SCP.fullmatch(url) if not parts else None
        if parts and parts.scheme == 'ssh' and parts.port in (None, 22) and not (parts.query or parts.fragment):
            host, path = parts.hostname or '', parts.path
        elif scp:
            host, path = scp['host'], scp['path']
        else:
            return ''
        host = host.lower().rstrip('.')
        if host not in _KNOWN_SSH or not path.strip('/'):
            return ''
        base = 'https://%s/%s' % (host, quote(path.strip('/'), safe='/%'))
    return base + '/info/refs?service=git-upload-pack'


def anonymous_visibility(url):
    """返回 public、auth_required 或 unknown；只有认证 Git 探测成功才可确认 private。"""
    endpoint = _visibility_endpoint(url)
    if not endpoint:
        return 'unknown'
    opener = build_opener(ProxyHandler({}), _NoRedirect())
    try:
        with opener.open(Request(endpoint), timeout=5) as response:
            if response.status == 200:
                data = response.read(512)
                kind = response.headers.get_content_type()
                if kind == 'application/x-git-upload-pack-advertisement' and data.startswith(
                        b'001e# service=git-upload-pack\n0000'):
                    return 'public'
                if kind == 'text/plain' and re.match(rb'[0-9a-f]{40}(?:[0-9a-f]{24})?\trefs/[^\r\n]+\r?\n', data):
                    return 'public'
    except HTTPError as error:
        with error:
            challenges = ','.join(error.headers.get_all('WWW-Authenticate', []))
            if error.code == 401 and re.search(r'(?:^|,)\s*Basic(?:\s|$)', challenges, re.I):
                return 'auth_required'
    except (OSError, ValueError, http.client.HTTPException):
        pass
    return 'unknown'
