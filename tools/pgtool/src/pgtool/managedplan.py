# -*- coding: utf-8 -*-
"""托管计划仓的同步设置、推送扫描和离线写入。写入口与领活共用计划锁。"""
import os
from pathlib import Path
import sys
import time
from urllib.parse import unquote, urlsplit

from . import agents as A, attachments, commitmsg
from . import core as C
from . import parse as P
from . import planfiles as F
from . import planstore as PS
from . import plansync as S
from .push import DIFF
from .i18n import translator


t = translator(__name__)

STATUS_FIELDS = {
    'visibility': 'unknown', 'visibility_confirmed': False, 'conflict_files': [],
    'last_synced_at': None, 'last_error': None,
}
VISIBILITY_MAX_AGE = 300
_BINARY_PATHS = tuple('assets/**/*' + ext for ext in sorted(attachments.BINARY))


def primary_root(project):
    return dict(C.REPOS).get(C.primary(), project.root)


def target_for(project, local):
    mode = local.get('mode', 'local')
    if mode == 'local':
        return None
    ref = local.get('ref') or S.PLAN_REF
    if mode == 'origin':
        return origin_target(project)
    return S.Target('custom', local['url'], ref)


def origin_target(project):
    root = primary_root(project)
    url = PS.code_origin(root)
    return S.Target('origin', url, S.PLAN_REF, PS.origin_auth(root) if url else ())


def tracked(project, target, local):
    return F.rev(project, S.TRACKING) if target and local.get('tracking_target') == target.id else ''


def status(project):
    local = PS.read_local(project)
    target = target_for(project, local)
    info = dict(STATUS_FIELDS)
    if not target or local.get('target') == target.id:
        info.update({k: local.get(k, default) for k, default in STATUS_FIELDS.items()})
    elif local.get('last_error_target') == target.id:
        info.update(last_error=local.get('last_error'), conflict_files=local.get('conflict_files', []))
    remote = tracked(project, target, local)
    head = F.rev(project, 'HEAD') if remote else ''
    adopted = local.get('synced_head', '') if target and local.get('target') == target.id else ''
    upstream = (S.compacted_base(project, head, remote, adopted) or remote) if head else remote
    pending = (F.git(project, 'rev-list', '--count', 'HEAD', *(['^' + upstream] if upstream else [])) if target else '0')
    return {**info, 'mode': local.get('mode', 'local'), 'ref': target.ref if target else None,
            'url': S.display_url(target.url) if target and target.mode == 'custom' else None,
            'remote_head': remote or None, 'pending_commits': int(pending),
            'conflict': bool(target and (info['conflict_files'] or
                                         (local.get('last_error_target') == target.id and local.get('last_error_kind') == 'conflict'))),
            'private_default': PS.read_index().get('sync_private_default', False)}


def local_url(url):
    if PS.remote_key(url) or '://' in url or '::' in url:
        return url
    return str(Path(url).expanduser().resolve())


def destination(url):
    if url.startswith('file://'):
        url = unquote(urlsplit(url).path)
    return PS.remote_key(url) or local_url(url)


def verify_ref(project, ref):
    if not ref.startswith('refs/') or PS.plan_git(project, 'check-ref-format', ref).returncode:
        raise ValueError(t('Use a full Git ref for sync, for example ') + S.PLAN_REF)


def reset_settings(local, mode):
    fields = ('ref', 'url', 'target', 'tracking_target', 'synced_head', 'visibility_at', 'last_error_target',
              'last_error_kind')
    settings = {k: v for k, v in local.items() if k not in fields}
    return dict(settings, mode=mode, **STATUS_FIELDS)


def _enable(project, local, target, probe_result, confirmed):
    updated = reset_settings(local, target.mode)
    updated.update(ref=target.ref, target=target.id, visibility=probe_result, visibility_at=time.time(),
                   visibility_confirmed=confirmed and probe_result != 'public')
    if target.mode == 'custom':
        updated['url'] = target.url
    if local.get('tracking_target') == target.id:
        updated['tracking_target'] = target.id
    if local.get('target') == target.id and local.get('synced_head'):
        updated['synced_head'] = local['synced_head']
    PS.write_local(project, updated)


def set_target(project, value, ref=None, confirmed=False):
    local = PS.read_local(project)
    if value == 'local':
        if ref or confirmed:
            raise ValueError(t('Local-only mode does not use --ref or --confirm-private'))
        PS.write_local(project, reset_settings(local, 'local'))
        return
    origin = origin_target(project)
    if value == 'origin' and not origin.url:
        raise ValueError(t('The main repository has no origin. Select local-only mode or a custom private remote'))
    if value == 'origin' and ref and ref != S.PLAN_REF:
        raise ValueError(t('Origin mode uses the fixed ref ') + S.PLAN_REF)
    target = origin if value == 'origin' else S.Target('custom', local_url(value), ref or S.PLAN_REF)
    verify_ref(project, target.ref)
    if target.mode == 'custom' and origin.url and destination(target.url) == destination(origin.url):
        raise ValueError(t('The custom private remote must differ from the code repository. Use origin mode to sync to the code repository'))
    try:
        S.probe(project, target)
    except S.SyncProblem as e:
        raise ValueError(t('The remote repository is missing or unreadable. {error}', error=e)) from e
    visibility = S.anonymous_visibility(target.url)
    visibility = 'private' if visibility == 'auth_required' else visibility
    if target.mode == 'custom' and visibility == 'public':
        raise ValueError(t('The remote is readable without authentication. Choose a custom private remote or local-only mode'))
    if target.mode == 'origin' and visibility != 'private' and not confirmed:
        PS.write_local(project, dict(local, visibility=visibility, visibility_at=time.time())
                       if not target_for(project, local) else local)
        raise ValueError(t('Anyone with read access to the code repository can fetch a hidden ref. The repository is public or its visibility cannot be confirmed. Use --confirm-private to proceed, or choose a custom private remote'))
    _enable(project, local, target, visibility, confirmed)


def private_default(project):
    if not PS.read_index().get('sync_private_default'):
        return
    local = PS.read_local(project)
    if local.get('mode') != 'local':
        return
    target = origin_target(project)
    if not target.url:
        return
    anon = S.anonymous_visibility(target.url)
    if anon != 'auth_required':
        PS.write_local(project, dict(local, visibility=anon, visibility_at=time.time()))
        return
    try:
        S.probe(project, target)
    except S.SyncProblem:
        return
    _enable(project, local, target, 'private', False)


def _real_words(local):
    words = []
    for path in local.get('real_info', {}).values():
        full = Path(os.path.expanduser(path.replace('{root}', C.ROOT)))
        try:
            found = P.real_info_words(full.read_text(encoding='utf-8'))
        except (OSError, ValueError) as e:
            raise ValueError(t('Cannot read the sensitive-information list: {path} ({error})', path=full, error=type(e).__name__)) from e
        if not found:
            raise ValueError(t('The sensitive-information list is empty: {path}', path=full))
        words.extend(found)
    if not words and not (local.get('visibility') == 'private' or
                          (local.get('visibility') == 'unknown' and local.get('visibility_confirmed'))):
        raise ValueError(t('Configure a sensitive-information list (real_info in the local local.json) before pushing the hidden ref to origin, or use a custom private remote'))
    return P.real_info_compile(words)


def scan(project, target, remote, send, local, why):
    """Inspect every outgoing commit, including content removed by a later commit."""
    if not target:
        return
    commits = F.git(project, 'rev-list', '--reverse', send, *(['^' + remote] if remote else [])).split()
    if not commits:
        return
    words = _real_words(local) if target.mode == 'origin' else []
    secrets, real = [], []
    diff = ('diff-tree', '--root', '--diff-merges=first-parent', '-r', '--no-commit-id', '--no-renames')
    for sha in commits:
        if local.get('visibility') == 'public' and F.git(
                project, *diff, '--name-only', '--diff-filter=AMT', sha, '--',
                *(':(glob)' + path for path in _BINARY_PATHS)):
            raise ValueError(t('Binary attachments require a private plan remote. Nothing was pushed.'))
        patch = F.git(project, *diff, '-p', '-U0', *DIFF, sha, '--', '.',
                      *(':(exclude,glob)' + path for path in _BINARY_PATHS))
        # In the outgoing history, even secrets moved within the same patch must be scanned.
        for path, line, text in P.added_lines(patch)[1]:
            if P.SECRET.search(text):
                secrets.append(t('{commit} {path} line {line}', commit=sha[:8], path=path, line=line))
            if P.real_info_hits(text, words):
                real.append(t('{commit} {path} line {line}', commit=sha[:8], path=path, line=line))
    if real:
        raise ValueError(t('Sensitive-information scan found matches. Nothing was pushed:\n') + '\n'.join(real[:10]))
    if secrets:
        if target.mode != 'custom' or not why.strip():
            hint = t('. For a false positive, give a reason with --why') if target.mode == 'custom' else ''
            raise ValueError(t('Plan changes may contain secrets. Nothing was pushed{hint}:\n{details}', hint=hint, details='\n'.join(secrets[:10])))
        actual = PS.read_local(project)
        actual['secret_override'] = {'target': target.id, 'head': send, 'why': why.strip(), 'at': time.time()}
        PS.write_local(project, actual)


def outcome(issue, *, explicit=False):
    if not issue:
        return 0
    if issue.kind in ('offline', 'draft'):
        print(t('Saved locally and pending sync. {issue}', issue=issue), file=sys.stderr)
        return 3 if explicit else 0
    print(str(issue), file=sys.stderr)
    if issue.files:
        print(t('Conflicting files: ') + t(', ').join(issue.files), file=sys.stderr)
    if issue.kind == 'conflict':
        print(t('Run pg plan pull --use-remote to use the remote version and back up the local copy. To keep the local version, see pg plan push --help.'),
              file=sys.stderr)
    return 3


class Sync:
    def __init__(self, project):
        self.project = project
        self.local = PS.read_local(project)
        self.target = target_for(project, self.local)
        self.remote = tracked(project, self.target, self.local)
        self.issue = None

    def save(self, issue, synced=False):
        self.issue = issue
        # reload to keep the installation journal and any recorded override in one local file
        data = PS.read_local(self.project)
        target_id = self.target.id if self.target else None
        if not issue or issue.kind != 'offline' or data.get('last_error_target') != target_id:
            data['conflict_files'] = list(issue.files) if issue else []
            data['last_error_kind'] = issue.kind if issue else None
        data.update(last_error=str(issue) if issue else None, last_error_target=target_id)
        if synced:
            data['last_synced_at'] = time.time()
            self._remember_remote(data)
        PS.write_local(self.project, data)
        self.local = data
        return issue

    def _remember_remote(self, data):
        if self.remote:
            data['synced_head'] = self.remote
        else:
            data.pop('synced_head', None)

    def _record_install(self):
        data = PS.read_local(self.project)
        self._remember_remote(data)
        PS.write_local(self.project, data)
        self.local = data

    def _mark_reclaim(self):
        data = PS.read_local(self.project)
        data['compact_gc_pending'] = True
        PS.write_local(self.project, data)
        self.local = data

    def _reclaim(self):
        if not self.local.get('compact_gc_pending'):
            return
        try:
            S.reclaim(self.project)
        except (OSError, ValueError) as error:
            print(t('Plan synced. Local cleanup will retry on the next sync: {error}', error=error), file=sys.stderr)
            return
        data = PS.read_local(self.project)
        data.pop('compact_gc_pending', None)
        PS.write_local(self.project, data)
        self.local = data

    def fetch(self):
        if not self.target:
            return
        if not self.target.url:
            self.save(S.SyncProblem('offline', t('The main repository has no origin. Select a target with pg plan sync set')))
            return
        try:
            self.remote = S.fetch(self.project, self.target)
        except S.SyncProblem as e:
            self.save(e)
            return
        local = PS.read_local(self.project)
        local['tracking_target'] = self.target.id
        if (local.get('target') == self.target.id and
                time.time() - local.get('visibility_at', 0) >= VISIBILITY_MAX_AGE):
            found = S.anonymous_visibility(self.target.url)
            local.update(visibility='private' if found == 'auth_required' else found, visibility_at=time.time())
            if found == 'public':
                local['visibility_confirmed'] = False
        PS.write_local(self.project, local)
        self.local = local
        self.issue = None

    def _compacted_base(self, head):
        return S.compacted_base(self.project, head, self.remote, self.local.get('synced_head', ''))

    def scan(self, sha, why, *, preparing=False):
        if self.target and self.local.get('target') != self.target.id:
            return  # a changed destination must be confirmed before any push
        if self.target and self.target.mode == 'custom' and self.local.get('visibility') == 'public':
            raise ValueError(t('The plan remote is now readable without authentication. Switch to a private remote or local-only mode'))
        previous = self._compacted_base(sha) if preparing and self.target and not self.issue else ''
        scan(self.project, self.target, previous or self.remote, sha, self.local, why)

    def finish(self, head, *, push=False, why='', use_remote=False, replace_remote=None):
        if not self.target or self.issue:
            return self.issue
        project, target = self.project, self.target
        if self.local.get('target') != target.id:
            return self.save(S.SyncProblem('rejected', t('The sync address changed. Your local commit was kept. Run pg plan sync set again to confirm the target')))
        for _ in range(5):
            try:
                compacted_base = ''
                # A push can replace an already-validated ancestor written under an older layout.
                # Any remote changes outside that history, or a tree being adopted, still get checked.
                if self.remote and (not push or use_remote or replace_remote or PS.plan_git(
                        project, 'merge-base', '--is-ancestor', self.remote, F.rev(project, PS.VALIDATED)).returncode):
                    F.validate_commit(project, self.remote, before=head)
                if use_remote:
                    if not self.remote:
                        raise S.SyncProblem('conflict', t('The remote has no plan ref to use'))
                    F.git(project, 'update-ref', 'refs/pg/backup/' + head, head)
                    merged = self.remote
                elif replace_remote:
                    F.git(project, 'update-ref', 'refs/pg/backup/' + self.remote, self.remote)
                    merged = head
                else:
                    compacted_base = self._compacted_base(head)
                    merged = S.integrate(project, head, self.remote, replace_empty=head == F.rev(project, PS.INITIAL),
                                         compacted_base=compacted_base)
                if merged not in (head, self.remote):
                    F.validate_commit(project, merged, before=head)
                if push:
                    self.scan(merged, why)
                config_changed = (head != merged and F.rev(project, head + ':config.json') !=
                                  F.rev(project, merged + ':config.json'))
                if compacted_base and not self.local.get('compact_gc_pending'):
                    self._mark_reclaim()
                F.install(project, head, merged)
                if push and not replace_remote and self.remote and self.remote != self.local.get('synced_head'):
                    self._record_install()
                if config_changed:
                    C.load_config(project.config)
                head = merged
                if push and head != self.remote:
                    S.push(project, target, head, self.remote, replace=bool(replace_remote))
                    self.remote = head
                self.save(None, synced=True)
                self._reclaim()
                return None
            except F.DraftInTheWay as e:
                return self.save(S.SyncProblem('draft', t(
                    'Remote changes overlap with drafts in {paths}. Sync will retry after you commit those files with pg plan push <file>.',
                    paths=t(', ').join(e.paths))))
            except S.SyncProblem as e:
                if e.kind != 'race':
                    return self.save(e)
                if replace_remote:
                    return self.save(S.SyncProblem('race', t('The remote commit just changed. It was not replaced. Run pg plan status --json to review')))
                self.fetch()
                if self.issue:
                    return self.issue
            except F.FormatError as e:
                return self.save(S.SyncProblem('conflict', str(e), files=e.paths))
            except ValueError as e:
                self.save(S.SyncProblem('rejected', str(e)))
                raise
        return self.save(S.SyncProblem('race', t('The remote plan keeps changing. Your local commit was kept. Run pg plan push again later')))


def _written_reqs(lay, before, changes):
    """这次写到的未收口需求各自是否新建、是否只建了需求页。"""
    active = {name: req['path'] for name, req in lay.reqs.items() if not req['in_done']}
    written = {name for name, path in active.items() if path in changes}
    created = {name for name in written if active[name] not in before}
    edited = {step['req'] for step in lay.steps.values()
              if not step['in_done'] and step['path'] in changes and step['req'] in active}
    return active, {name: (name in created, name in created and name not in edited) for name in sorted(written | edited)}


def _record_req_sessions(project, lay, before, changes):
    """计划提交已装入本机，调用方还持有 plan.lock。记录留到需求收口（挪进 requirements/done/ 或删掉）。"""
    try:
        old = PS.read_req_sessions(project)
        active, changed = _written_reqs(lay, before, changes)
        records = {name: sessions.copy() for name, sessions in old.items() if name in active}
        sid = A.paseo_session_id()
        binding = A.BRANCH_SESSION_KEYS[A.PASEO]
        if sid and changed and not any(value == sid for _, repo in C.REPOS if os.path.isdir(repo)
                                       for _, value in PS.code_config(repo).branches(binding)):
            now = time.time()
            for name, (created, created_only) in changed.items():
                record = {'at': now}
                sessions = records.setdefault(name, {})
                previous = sessions.get(sid, {})
                if created or previous.get('created') or previous.get('created_only'):
                    record['created'] = True
                if created_only:
                    record['created_only'] = True
                sessions[sid] = record
        if records != old:
            PS.write_req_sessions(project, records)
    except (OSError, ValueError) as error:
        print(t('Could not record requirement sessions: {error}', error=error), file=sys.stderr)


def commit(project, base, files, changes, message, *, manual=False, why='', replace_remote=None, paths=(),
           require_synced=False, allow_empty=False):
    """Validate and scan before publishing a new local commit, then synchronize."""
    why = (why or os.environ.get('PG_PUSH_REASON', '')).strip()
    lay = F.validate_changes(project, base, files, changes, manual=manual)
    if changes or allow_empty:
        bad = commitmsg.check(message)
        if bad:
            raise ValueError('\n'.join(bad))
        candidate = F.commit_object(lambda *a, **kw: F.git(project, *a, **kw), base, changes, message)
    else:
        candidate = base
    session = Sync(project)
    session.fetch()
    if require_synced and session.target and (session.issue or session.remote != base
                                             or session.local.get('target') != session.target.id):
        raise ValueError(t('The remote plan differs from the validated local version. Sync status must be verified before migrating'))
    if replace_remote:
        if not session.target or session.local.get('target') != session.target.id:
            raise ValueError(t('Configure and confirm the plan sync target before replacing the remote plan'))
        if session.issue:
            return session.issue
        if session.remote != replace_remote:
            return session.save(S.SyncProblem('race', t('The remote commit differs from the confirmed commit and was not replaced. Run pg plan status --json to review')))
    try:
        session.scan(candidate, why, preparing=not replace_remote)
    except ValueError as e:
        session.save(S.SyncProblem('invalid', str(e)))
        raise
    F.install(project, base, candidate, manual=manual, paths=paths)
    if changes:
        _record_req_sessions(project, lay, files, changes)
    if 'config.json' in changes:
        C.load_config(project.config)
    return session.finish(candidate, push=True, why=why, replace_remote=replace_remote)


def push(project, why='', replace_remote=None, *, paths=()):
    F.recover(project)
    base = F.verify_head(project)
    files = F.tree(project, base)
    committed = {**files, **F.attachment_index(project, base)}
    if paths:
        paths = F.selected_paths(project, paths)
        drafts = F.selected_workspace(project, paths, write=True)
        for path, text in drafts.items():
            if text is None and path not in committed:
                raise ValueError(t('Named file was not found in the plan repository: {path}', path=path))
        changes = F.changes({path: committed.get(path) for path in paths}, drafts)
    else:
        changes = F.changes(committed, F.workspace(project))
        if not changes and F.dirty(project):
            raise ValueError(t('The plan has only index or file mode changes. Resolve them before running pg plan push'))
    msg = t('docs(plan): save plan changes\n')
    return commit(project, base, files, changes, msg, manual=True, why=why, replace_remote=replace_remote, paths=paths)


def sync_committed(project, *, push=False, use_remote=False):
    if PS.read_local(project).get('mode', 'local') == 'local':
        if use_remote:
            raise ValueError(t('Configure the remote first with pg plan sync set'))
        return None
    F.recover(project)
    if use_remote:
        F.require_clean(project)
    else:
        F.require_idle(project)
    if F.rev(project, 'HEAD') != F.rev(project, PS.VALIDATED):
        raise ValueError(t('The plan repository has changes pg has not validated. Run pg plan push first'))
    session = Sync(project)
    session.fetch()
    head = F.verify_head(project)
    override = session.local.get('secret_override', {})
    why = override.get('why', '') if session.target and (override.get('target'), override.get('head')) == (session.target.id, head) else ''
    return session.finish(head, push=push, why=why, use_remote=use_remote)
