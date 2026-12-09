# -*- coding: utf-8 -*-
"""Attachment paths, Markdown references, and deletion rules."""
import re
from pathlib import PurePosixPath
from typing import NamedTuple

from . import layout as L
from .i18n import translator

t = translator(__name__)
SIZE_LIMIT = 5 * 1024 * 1024
REVIEW_SIZE = 100 * 1024 * 1024
DIRECTORIES = {'requirements': 'req', 'steps': 'step'}
FILENAME = re.compile(r'[a-z0-9][a-z0-9._-]{0,79}')
BINARY = {
    '.png': b'\x89PNG', '.jpg': b'\xff\xd8\xff', '.jpeg': b'\xff\xd8\xff',
    '.webp': b'RIFF', '.gif': b'GIF8', '.pdf': b'%PDF-',
}
MIME = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf', '.html': 'text/html', '.txt': 'text/plain',
    '.md': 'text/markdown', '.json': 'application/json', '.csv': 'text/csv',
    '.yaml': 'application/yaml', '.yml': 'application/yaml',
}


class Blob(NamedTuple):
    oid: str
    size: int


def is_asset(path):
    return path == 'assets' or path.startswith('assets/')


def parse_path(path, *, draft=False):
    prefix = 'draft:' if draft else 'assets/'
    if not path.startswith(prefix):
        return None
    parts = path[len(prefix):].split('/')
    if len(parts) == 3:
        directory, owner, name = parts
        if (directory in DIRECTORIES and L.short_ok(owner) and FILENAME.fullmatch(name)
                and PurePosixPath(name).suffix in MIME):
            return DIRECTORIES[directory], owner, name
    return None


def content_problem(path, data):
    if not parse_path(path):
        return 'attachment-type'
    if len(data) > SIZE_LIMIT:
        return 'attachment-size'
    ext = PurePosixPath(path).suffix
    if ext in BINARY:
        valid = data.startswith(BINARY[ext]) and (ext != '.webp' or data[8:12] == b'WEBP')
        return None if valid else 'attachment-type'
    try:
        if '\0' not in data.decode('utf-8'):
            return None
    except UnicodeDecodeError:
        pass
    return 'attachment-type'


def metadata(path, blob):
    kind, owner, name = parse_path(path, draft=path.startswith('draft:'))
    mime = MIME[PurePosixPath(name).suffix]
    return dict(path=path, name=name, owner_kind=kind, owner=owner,
                kind='image' if mime.startswith('image/') else 'mockup' if mime == 'text/html' else 'file',
                mime=mime, size=blob.size, digest=blob.oid)


def _owner_names(item):
    return {item['name'], *(alias.casefold() for alias in item['aliases'])} if item else set()


class Catalog:
    def __init__(self, index):
        self.rows = {}
        for path, blob in sorted(index.items()):
            if owner := parse_path(path, draft=path.startswith('draft:')):
                self.rows.setdefault(owner[:2], []).append(metadata(path, blob))

    def owned(self, item, kind):
        return [row for name in sorted(_owner_names(item)) for row in self.rows.get((kind, name), ())]

    def fields(self, item, kind, *, parent=None):
        return {key: rows for key, rows in (('attachments', self.owned(item, kind)),
                                            ('req_attachments', self.owned(parent, 'req'))) if rows}


def summary(data):
    lines = []
    for key, title in (('attachments', t('Attachments')), ('req_attachments', t('Requirement attachments'))):
        if rows := data.get(key):
            lines.append(title)
            lines.extend(t('  {path} ({size} bytes)', **row) for row in rows)
    if lines:
        lines.append(t('Read an attachment with pg attach show <path> --out <file>.'))
    return lines


class Link(NamedTuple):
    start: int
    label_end: int
    end: int
    path: str


QUOTE = re.compile(r'^[ \t]*(?:>[ \t]*)*')
FENCE = re.compile(r'(?:(?:[-+*]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)')
INLINE = re.compile(r'\\[^\w\s]|\x60+|!?\[|\]')
DEST = re.compile(r'''\(\s*(?:<(assets/[^\s<>()]+)>|(assets/[^\s<>()]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)''')


def _paragraphs(text):
    start = pos = 0
    fence = ''
    depth = 0
    for line in text.splitlines(keepends=True):
        prefix = QUOTE.match(line)
        quotes = prefix[0].count('>')
        raw = line[prefix.end():].rstrip('\r\n')
        mark = FENCE.fullmatch(raw)
        if fence and quotes < depth:
            fence = ''
        if fence:
            if mark and mark[1].startswith(fence) and not mark[2].strip():
                fence = ''
        elif mark and (mark[1][0] != '`' or '`' not in mark[2]):
            if start < pos:
                yield start, text[start:pos]
            fence, depth = mark[1], quotes
        elif not raw:
            if start < pos:
                yield start, text[start:pos]
        else:
            pos += len(line)
            continue
        pos += len(line)
        start = pos
    if start < pos:
        yield start, text[start:pos]


def links(text):
    """Recognize inline attachment links and images outside Markdown code."""
    if 'assets/' not in text:
        return
    for offset, paragraph in _paragraphs(text):
        cursor, labels = 0, []
        while mark := INLINE.search(paragraph, cursor):
            cursor = mark.end()
            token = mark[0]
            if token.startswith('`'):
                if close := re.compile(r'(?<!`)' + token + r'(?!`)').search(paragraph, cursor):
                    cursor = close.end()
            elif token in ('[', '!['):
                labels.append(mark.start())
            elif token == ']' and labels:
                start = labels.pop()
                if dest := DEST.match(paragraph, cursor):
                    path = dest[1] or dest[2]
                    yield Link(offset + start, offset + mark.start(), offset + dest.end(), path)
                    cursor = dest.end()


def placeholders(text, paths):
    paths = set(paths)
    edits = []
    for link in links(text):
        if link.path in paths:
            if text[link.start] == '!':
                edits.append((link.start, link.start + 1, ''))
            edits.append((link.label_end, link.end, f'](#attachment-removed "{link.path}")'))
    for start, end, replacement in sorted(edits, reverse=True):
        text = text[:start] + replacement + text[end:]
    return text


def clean_document(text, paths):
    """Rewrite the body and leave the plan properties and line endings intact."""
    properties = re.match(r'---[ \t]*\r?\n.*?\r?\n---[ \t]*\r?\n', text, re.DOTALL)
    end = properties.end() if properties else 0
    return text[:end] + placeholders(text[end:], paths)


def _documents(lay):
    return (*lay.reqs.values(), *lay.steps.values())


def references(lay):
    graph = {}
    for item in sorted(_documents(lay), key=lambda item: item['path']):
        for path in dict.fromkeys(link.path for link in links(item['body'])):
            graph.setdefault(path, []).append(item['path'])
    return graph


def problems(lay, index):
    graph = references(lay)
    names = {kind: set().union(*map(_owner_names, items.values()))
             for kind, items in (('req', lay.reqs), ('step', lay.steps))}
    out = [dict(path=doc, code='attachment-missing', attachment=path)
           for path, docs in graph.items() if path not in index for doc in docs]
    for path, blob in sorted(index.items()):
        owner = parse_path(path)
        if not owner:
            out.append(dict(path=path, code='attachment-type'))
        elif blob.size > SIZE_LIMIT:
            out.append(dict(path=path, code='attachment-size'))
        elif owner[1] not in names[owner[0]] and path not in graph:
            out.append(dict(path=path, code='attachment-orphan'))
    return out


def removal(lay, index, deleted):
    """Preview owned attachments that can go and archived links to rewrite."""
    deleted = set(deleted)
    names = {kind: set().union(*(_owner_names(item) for item in items.values() if item['path'] in deleted))
             for kind, items in (('req', lay.reqs), ('step', lay.steps))}
    archived = {item['path'] for item in _documents(lay) if item['in_done']} - deleted
    graph = references(lay)
    removed, kept, rewrite = [], [], set()
    for path in sorted(index):
        if not (owner := parse_path(path)) or owner[1] not in names[owner[0]]:
            continue
        refs = set(graph.get(path, ())) - deleted
        if active := sorted(refs - archived):
            kept.append(dict(path=path, referenced_by=active))
        else:
            removed.append(path)
            rewrite.update(refs)
    return dict(removed=removed, kept=kept, placeholders=sorted(rewrite))
