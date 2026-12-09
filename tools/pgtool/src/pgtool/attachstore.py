# -*- coding: utf-8 -*-
"""Read committed attachments, and transact formal attachments and local drafts."""
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
import errno
import hashlib
import os
from pathlib import Path
import stat
import tempfile

from . import attachments as A
from . import core as C
from . import layout as L
from . import managedplan as MP
from . import oscompat as OS
from . import planfiles as PF
from . import planwrite as W
from .i18n import translator


t = translator(__name__)
DRAFT_DIR = 'draft-attachments'
OWNER_DIRS = {kind: name for name, kind in A.DIRECTORIES.items()}


@dataclass(frozen=True)
class Snapshot:
    head: str
    files: dict
    layout: L.Layout
    index: dict

    @classmethod
    def read(cls, project, *, write=False):
        if write:
            PF.recover(project)
            PF.require_idle(project)
        head = PF.verify_head(project) if write else PF.rev(project, 'HEAD')
        files = PF.tree(project, head)
        return cls(head, files, L.from_files(files), PF.attachment_index(project, head))

    def commit(self, project, changes, title, *, why=''):
        message = 'docs(plan): ' + title + '\n'
        if why.strip():
            message += '\n' + why.strip() + '\n'
        return MP.commit(project, self.head, self.files, changes, message, why=why)


def parsed(path, *, draft=False):
    details = A.parse_path(path, draft=draft)
    if details is None:
        raise ValueError(t('Invalid attachment path: {path} [attachment-type]', path=path))
    return details


def owner(layout, kind, ref, *, draft=False):
    lookup = C.lookup_req if kind == 'req' else C.lookup_step
    item, matches = lookup(layout, ref)
    if item:
        return item
    if draft and L.short_ok(ref) and not any(ref == alias.casefold() for match in matches for alias in match['aliases']):
        return {'name': ref, 'aliases': []}
    raise ValueError(t('No unique attachment owner matches {ref!r}', ref=ref))


def attachment_path(kind, slug, name, *, draft=False):
    prefix = 'draft:' if draft else 'assets/'
    path = f'{prefix}{OWNER_DIRS[kind]}/{slug}/{name}'
    parsed(path, draft=draft)
    return path


def _not_regular(path):
    return ValueError(t('Attachment must be a regular file without links: {path} [attachment-type]', path=path))


def _not_found(path):
    return ValueError(t('Attachment not found: {path}', path=path))


def _size_error(path):
    return ValueError(t('Attachment exceeds 5 MB: {path} [attachment-size]', path=path))


@contextmanager
def directory(root, parts, *, create=False):
    """Resolve each managed directory beneath the attachment root."""
    try:
        with OS.open_directory(root, parts, create=create) as folder:
            yield folder
    except OSError as error:
        path = root.joinpath(*parts)
        if error.errno in (errno.ENOTDIR, errno.EISDIR, errno.ELOOP):
            raise _not_regular(path) from error
        if error.errno in PF.SANDBOX_ERRNOS:
            raise PermissionError(error.errno, error.strerror, path) from error
        raise


def read_regular(path, *, folder=None):
    try:
        fd = OS.open_read(path) if folder is None else folder.open_read(path)
    except OSError as error:
        if error.errno in (errno.EISDIR, errno.ELOOP):
            raise _not_regular(path) from error
        raise
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise _not_regular(path)
        if info.st_size > A.SIZE_LIMIT:
            raise _size_error(path)
        data = stream.read(A.SIZE_LIMIT + 1)
    if len(data) > A.SIZE_LIMIT:
        raise _size_error(path)
    return data


def check_content(path, data):
    canonical = 'assets/' + path[len('draft:'):] if path.startswith('draft:') else path
    if code := A.content_problem(canonical, data):
        raise ValueError(t('Invalid attachment content: {path} [{code}]', path=path, code=code))


def digest(data, algorithm):
    blob = hashlib.new(algorithm)
    blob.update(f'blob {len(data)}\0'.encode('ascii'))
    blob.update(data)
    return A.Blob(blob.hexdigest(), len(data))


def object_format(project):
    return PF.git(project, 'rev-parse', '--show-object-format').strip()


def local_file(project, path, *, draft):
    parsed(path, draft=draft)
    if draft:
        return project.state, (DRAFT_DIR, *path[len('draft:'):].split('/'))
    return project.plan, tuple(path.split('/'))


def read_local(project, path, *, draft):
    root, (*parents, name) = local_file(project, path, draft=draft)
    try:
        with directory(root, parents) as folder:
            return read_regular(name, folder=folder)
    except FileNotFoundError:
        return None


def draft_index(project):
    index = {}

    def unreadable(error):
        if error.errno != errno.ENOENT:
            raise error

    try:
        with directory(project.state, (DRAFT_DIR,)) as root:
            algorithm = object_format(project)
            for parts, dirs, names, folder in OS.walk(root, onerror=unreadable):
                if not parts:
                    dirs[:] = sorted(set(dirs).intersection(OWNER_DIRS.values()))
                elif len(parts) == 2:
                    dirs.clear()
                    for name in sorted(names):
                        path = 'draft:' + '/'.join((*parts, name))
                        if A.parse_path(path, draft=True):
                            try:
                                data = read_regular(name, folder=folder)
                            except FileNotFoundError:
                                continue
                            check_content(path, data)
                            index[path] = digest(data, algorithm)
    except FileNotFoundError:
        pass
    return index


def listing(project, *, req=None, step=None, drafts=False):
    if drafts:
        index = draft_index(project)
    else:
        head = PF.rev(project, 'HEAD')
        index = PF.attachment_index(project, head)
    if req is None and step is None:
        index = {path: blob for path, blob in index.items() if A.parse_path(path, draft=drafts)}
        return {'attachments': [A.metadata(path, index[path]) for path in sorted(index)],
                'total_bytes': sum(blob.size for blob in index.values())}
    if drafts:
        head = PF.rev(project, 'HEAD')
    layout = L.from_files(PF.tree(project, head))
    catalog = A.Catalog(index)
    if step is not None:
        item = owner(layout, 'step', step, draft=drafts)
        parent, _ = C.lookup_req(layout, item.get('req') or '')
        return {'attachments': catalog.owned(item, 'step'), 'req_attachments': catalog.owned(parent, 'req')}
    return {'attachments': catalog.owned(owner(layout, 'req', req, draft=drafts), 'req')}


def inspect(project, paths, *, load_bytes=False):
    """Resolve every path against one committed snapshot and keep the input order."""
    kinds = [path.startswith('draft:') for path in paths]
    for path, draft in zip(paths, kinds):
        parsed(path, draft=draft)
    index, refs, rows, output = {}, {}, [], None
    if not all(kinds):
        snapshot = Snapshot.read(project)
        index, refs = snapshot.index, A.references(snapshot.layout)
    algorithm = object_format(project) if any(kinds) else None
    for path, draft in zip(paths, kinds):
        blob = index.get(path)
        if draft and (data := read_local(project, path, draft=True)) is not None:
            check_content(path, data)
            blob = digest(data, algorithm)
        row = {'path': path, 'found': blob is not None}
        if blob is not None:
            row.update(A.metadata(path, blob), referenced_by=refs.get(path, []))
            if load_bytes:
                output = data if draft else PF.read_attachment(project, blob)
        rows.append(row)
    return rows, output


def local_path(project, path):
    draft = path.startswith('draft:')
    root, parts = local_file(project, path, draft=draft)
    blob = None if draft else PF.attachment_index(project).get(path)
    if not draft and blob is None:
        return None
    data = read_local(project, path, draft=draft)
    if data is None:
        return None
    if draft:
        check_content(path, data)
    elif digest(data, object_format(project)) != blob:
        raise ValueError(t('The working attachment differs from the committed version. Read the committed bytes with pg attach show {path} --out <file>', path=path))
    return root.joinpath(*parts)


def uploads(paths, name, kind, slug, *, draft=False):
    result = {}
    for value in paths:
        source = Path(value).expanduser()
        path = attachment_path(kind, slug, source.name if name is None else name, draft=draft)
        if path in result:
            raise ValueError(t('Multiple input files would write {path}', path=path))
        result[path] = read_regular(source)
    return result


def no_overwrite(index, paths):
    if existing := sorted(index.keys() & paths):
        raise ValueError(t('Attachment already exists: {paths}', paths=', '.join(existing)))


def add(project, paths, *, kind, ref, name, replace=False, why=''):
    with W.Lock(W.Repo()):
        snapshot = Snapshot.read(project, write=True)
        item = owner(snapshot.layout, kind, ref)
        incoming = uploads(paths, name, kind, item['name'])
        if not replace:
            no_overwrite(snapshot.index, incoming.keys())
        changes = {path: PF.asset_blob(project, path, data) for path, data in incoming.items()}
        changes = {path: blob for path, blob in changes.items() if snapshot.index.get(path) != blob}
        issue = snapshot.commit(project, changes, t('add plan attachments'), why=why)
    return list(incoming), issue


def removal(snapshot, paths, *, clean_refs):
    paths = dict.fromkeys(paths)
    refs = A.references(snapshot.layout)
    active, rewrites = set(), {}
    for path in paths:
        parsed(path)
        if path not in snapshot.index:
            raise _not_found(path)
        for source in refs.get(path, ()):
            if not clean_refs and '/done/' not in source:
                active.add(source)
            rewrites.setdefault(source, set()).add(path)
    if active:
        raise ValueError(t('Active plan files still reference these attachments: {paths}. Use --clean-refs to replace their links.',
                           paths=', '.join(sorted(active))))
    changes = {path: None for path in paths}
    for source, removed in rewrites.items():
        changes[source] = A.clean_document(snapshot.files[source], removed)
    return changes


def remove(project, paths, *, clean_refs=False, dry_run=False, why=''):
    if dry_run:
        return removal(Snapshot.read(project), paths, clean_refs=clean_refs), None
    with W.Lock(W.Repo()):
        snapshot = Snapshot.read(project, write=True)
        changes = removal(snapshot, paths, clean_refs=clean_refs)
        issue = snapshot.commit(project, changes, t('remove plan attachments'), why=why)
    return changes, issue


def draft_add(project, paths, *, kind, ref, name):
    with W.Lock(W.Repo()):
        head = PF.rev(project, 'HEAD')
        layout = L.from_files(PF.tree(project, head))
        item = owner(layout, kind, ref, draft=True)
        incoming = uploads(paths, name, kind, item['name'], draft=True)
        for path, data in incoming.items():
            check_content(path, data)
        _publish_drafts(project, incoming)
    return list(incoming)


def _publish_drafts(project, incoming):
    with tempfile.TemporaryDirectory(dir=project.state, prefix='.draft-stage-') as stage, ExitStack() as stack:
        moves = []
        for i, (path, data) in enumerate(incoming.items()):
            root, (*parents, name) = local_file(project, path, draft=True)
            folder = stack.enter_context(directory(root, parents, create=True))
            try:
                folder.lstat(name)
            except FileNotFoundError:
                pass
            else:
                raise ValueError(t('Draft attachment already exists: {path}', path=path))
            temporary = Path(stage, str(i))
            temporary.write_bytes(data)
            temporary.chmod(0o600)
            moves.append((temporary, folder, name))
        for temporary, folder, name in moves:
            folder.rename_into(temporary, name)


def _drafts(project, paths):
    data = {}
    for path in dict.fromkeys(paths):
        found = read_local(project, path, draft=True)
        if found is None:
            raise _not_found(path)
        data[path] = found
    return data


def _unlink_drafts(project, paths):
    for path in paths:
        root, (*parents, name) = local_file(project, path, draft=True)
        with directory(root, parents) as folder:
            folder.unlink(name)


def draft_remove(project, paths):
    with W.Lock(W.Repo()):
        drafts = _drafts(project, paths)
        _unlink_drafts(project, drafts)
    return list(drafts)


def promote(project, paths, *, name=None, keep=False):
    with W.Lock(W.Repo()):
        snapshot = Snapshot.read(project, write=True)
        drafts = _drafts(project, paths)
        incoming = {}
        for path, data in drafts.items():
            kind, slug, filename = parsed(path, draft=True)
            item = owner(snapshot.layout, kind, slug)
            target = attachment_path(kind, item['name'], filename if name is None else name)
            if target in incoming:
                raise ValueError(t('Multiple input files would write {path}', path=target))
            incoming[target] = data
        # A previous attempt can have committed the same bytes while sync was pending.
        algorithm = object_format(project)
        different = {path: data for path, data in incoming.items() if snapshot.index.get(path) != digest(data, algorithm)}
        no_overwrite(snapshot.index, different.keys())
        changes = {path: PF.asset_blob(project, path, data) for path, data in different.items()}
        issue = snapshot.commit(project, changes, t('promote draft attachments'))
        if issue is None and not keep:
            _unlink_drafts(project, drafts)
    return list(incoming), issue
