# -*- coding: utf-8 -*-
"""Remove unreferenced attachment blobs from the managed plan's history."""
from dataclasses import dataclass
import os
import re

from . import layoutgit as LG
from . import managedplan as M
from . import planfiles as F
from . import planstore as PS
from . import plansync as S
from . import planwrite as W
from .i18n import translator


t = translator(__name__)

_IMPORT_REF = b'refs/pg/compact-import'
_BACKUPS = 'refs/pg/backup/'


@dataclass(frozen=True)
class Rewrite:
    parent: bytes
    commits: list
    obsolete: int


def _batch(project, names):
    objects = F.git(project, 'cat-file', '--batch', input=b'\n'.join(names) + b'\n', text=False)
    offset = 0
    for _ in names:
        end = objects.index(b'\n', offset)
        size = int(objects[offset:end].rsplit(b' ', 1)[-1])
        next_blob = end + 1 + size
        yield objects[end + 1:next_blob]
        offset = next_blob + 1


def _rewrite(project, head):
    commits = F.git(project, 'rev-list', '--reverse', head, text=False).split()
    asset_trees = F.git(project, 'cat-file', '--batch-check',
                        input=b'\n'.join(oid + b':assets' for oid in commits) + b'\n', text=False).splitlines()
    entries = {}
    snapshots = []
    for line in asset_trees:
        key = line.split(b' ', 1)[0] if not line.endswith(b' missing') else b''
        if key not in entries:
            rows = F.git(project, 'ls-tree', '-r', '-l', '-z', key.decode('ascii'), text=False) if key else b''
            entries[key] = {os.fsencode(path): entry.oid for path, entry in LG.tree_entries(rows).items()}
        snapshots.append(entries[key])
    live = set(snapshots[-1].values())
    previous, prefix, removed, changes = b'', b'', set(), []
    for oid, raw, assets in zip(commits, _batch(project, commits), snapshots):
        header, _, body = raw.partition(b'\n\n')
        fields = [line.split(b' ', 1) for line in header.split(b'\n') if not line.startswith(b' ')]
        parents = [value for key, value in fields if key == b'parent']
        if parents != ([previous] if previous else []):
            raise ValueError(t('Plan compaction requires a complete linear commit history'))
        if any(key.startswith(b'gpgsig') for key, _ in fields):
            raise ValueError(t('Plan compaction cannot rewrite signed commits'))
        previous = oid
        gone = {path: blob for path, blob in assets.items() if blob not in live}
        if not gone and not changes:
            prefix = oid
            continue
        if any(key not in (b'tree', b'parent', b'author', b'committer', b'encoding') for key, _ in fields):
            raise ValueError(t('Plan compaction encountered an unsupported commit header'))
        changes.append((dict(fields), body, tuple(gone)))
        removed.update(gone.values())
    return Rewrite(prefix, changes, len(removed))


def _quote(path):
    return b'"' + re.sub(rb'[^ -~]|["\\]', lambda match: b'\\%03o' % match[0][0], path) + b'"'


def _commit(mark, parent, message, author, committer, encoding=None):
    yield b'commit ' + _IMPORT_REF + b'\nmark ' + mark + b'\n'
    if author:
        yield b'author ' + author + b'\n'
    yield b'committer ' + committer + b'\n'
    if encoding:
        yield b'encoding ' + encoding + b'\n'
    yield b'data %d\n%s\n' % (len(message), message)
    if parent:
        yield b'from ' + parent + b'\n'


def _stream(project, head, rewrite):
    parent = rewrite.parent
    for sequence, (fields, message, gone) in enumerate(rewrite.commits, 1):
        mark = b':%d' % sequence
        yield from _commit(mark, parent, message, fields[b'author'], fields[b'committer'], fields.get(b'encoding'))
        yield b'M 040000 ' + fields[b'tree'] + b' ""\n'
        for path in gone:
            yield b'D ' + _quote(b'assets/' + path) + b'\n'
        yield b'\n'
        parent = mark
    mark = b':%d' % (len(rewrite.commits) + 1)
    author = F.git(project, 'var', 'GIT_AUTHOR_IDENT', text=False).rstrip(b'\n')
    committer = F.git(project, 'var', 'GIT_COMMITTER_IDENT', text=False).rstrip(b'\n')
    yield from _commit(mark, parent, S.compaction_message(head).encode('ascii'), author, committer)
    # Read the object ID and reset the private import ref before Git can publish it.
    yield b'\nget-mark ' + mark + b'\nreset ' + _IMPORT_REF + b'\n\ndone\n'


def _candidate(project, head, rewrite):
    stream = b''.join(_stream(project, head, rewrite))
    candidate = F.git(project, 'fast-import', '--quiet', '--done', text=False, input=stream).decode('ascii').strip()
    if not candidate or F.rev(project, candidate + '^{tree}') != F.rev(project, head + '^{tree}'):
        raise ValueError(t('Plan compaction changed the current plan tree'))
    return candidate


def _backups(project):
    return dict(line.split(' ', 1) for line in F.git(project, 'for-each-ref', '--format=%(refname) %(objectname)',
                                                    _BACKUPS).splitlines())


def _git_bytes(project):
    return sum(os.lstat(os.path.join(folder, name)).st_size
               for folder, _, names in os.walk(project.plan / '.git') for name in names)


def _report(rewrite, backups, *, dry_run, drop_backups, before, after=None):
    template = ('Attachment history: {blobs} retired blobs, {commits} commits to rewrite' if dry_run else
                'Attachment history: {blobs} retired blobs removed, {commits} commits rewritten')
    print(t(template, blobs=rewrite.obsolete, commits=len(rewrite.commits)))
    if backups:
        print(t('Local plan backup refs to drop:') if drop_backups else t('Local plan backup refs to keep:'))
        for ref in backups:
            print('  ' + ref)
    if dry_run:
        print(t('Plan .git size: {before} bytes', before=before))
    else:
        print(t('Plan .git size: {before} → {after} bytes', before=before, after=after))
    print(t('Space in the remote repository is reclaimed by the server’s own Git garbage collection.'))


def _ready(project, *, dry_run):
    F.require_clean(project, read_only=True)
    head = F.rev(project, 'HEAD')
    if not head or head != F.rev(project, PS.VALIDATED) or PS.read_local(project).get('pending_install'):
        raise ValueError(t('Validate the local plan with pg plan push before compacting its history'))
    session = M.Sync(project)
    if session.target:
        if session.local.get('target') != session.target.id:
            raise ValueError(t('Confirm the plan sync target before compacting history'))
        if dry_run:
            remote = S.probe(project, session.target)
        else:
            session.fetch()
            if session.issue:
                raise session.issue
            remote = session.remote
        if remote != head:
            raise ValueError(t('Sync the local plan with the remote before compacting history'))
        if not dry_run:
            session.scan(head, '')
    return head, session


def _apply(project, head, session, rewrite, backups):
    new = _candidate(project, head, rewrite) if rewrite.commits else head
    updates = []
    if new != head:
        if session.target:
            S.push(project, session.target, new, head, replace=True)
            session.remote = new
        else:
            # A previously disabled sync target should not pin compacted local history.
            if tracking := F.rev(project, S.TRACKING):
                updates.append(f'delete {S.TRACKING} {tracking}\n')
        updates.extend((f'update HEAD {new} {head}\n', f'update {PS.VALIDATED} {new} {head}\n'))
    updates.extend(f'delete {ref} {oid}\n' for ref, oid in backups.items())
    local = PS.read_local(project)
    if updates or local.get('compact_gc_pending'):
        PS.write_local(project, {**local, 'compact_gc_pending': True})
        if updates:
            F.git(project, 'update-ref', '--stdin', input='start\n' + ''.join(updates) + 'prepare\ncommit\n')
        if session.target:
            session.save(None, synced=True)
        S.reclaim(project)
        local = PS.read_local(project)
        local.pop('compact_gc_pending', None)
        PS.write_local(project, local)


def _run(project, *, dry_run, drop_backups):
    head, session = _ready(project, dry_run=dry_run)
    rewrite = _rewrite(project, head)
    backups = _backups(project)
    before = _git_bytes(project)
    if not dry_run:
        _apply(project, head, session, rewrite, backups if drop_backups else {})
    _report(rewrite, backups, dry_run=dry_run, drop_backups=drop_backups,
            before=before, after=None if dry_run else _git_bytes(project))


def run(project, *, dry_run, drop_backups):
    try:
        if dry_run:
            return _run(project, dry_run=True, drop_backups=drop_backups)
        with W.Lock(W.Repo()):
            return _run(project, dry_run=False, drop_backups=drop_backups)
    except S.SyncProblem as error:
        raise ValueError(str(error)) from error
