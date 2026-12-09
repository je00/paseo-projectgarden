"""Command-line interface for plan attachments and local drafts."""
from pathlib import Path
import sys

from . import attachstore as store
from . import core as C
from . import managedplan as MP
from . import plancommand
from .i18n import translator
from .query import emit


t = translator(__name__)


def parser():
    root = plancommand.parser('attach')
    actions = root.add_subparsers(dest='action', required=True)
    commands = {'attach': root}

    def command(group, name, description, *, prefix='attach'):
        child = group.add_parser(name, help=t(description), description=t(description), allow_abbrev=False)
        commands[f'{prefix} {name}'] = child
        return child

    def scope(child, *, required=False):
        owner = child.add_mutually_exclusive_group(required=required)
        owner.add_argument('--req', metavar=t('requirement'))
        owner.add_argument('--step', metavar=t('step'))

    def add_options(child):
        scope(child, required=True)
        child.add_argument('files', nargs='+', metavar=t('file'))
        child.add_argument('--name', metavar=t('filename'))

    def list_options(child):
        scope(child)
        child.add_argument('--json', action='store_true')

    p = command(actions, 'add', 'Add files to the shared plan')
    add_options(p)
    p.add_argument('--replace', action='store_true')
    p.add_argument('--why', default='', metavar=t('reason'))

    p = command(actions, 'list', 'List attachments by owner or for the whole project')
    list_options(p)
    p.add_argument('--drafts', action='store_true')

    p = command(actions, 'show', 'Show metadata and references, or export the original bytes')
    p.add_argument('paths', nargs='+', metavar=t('path'))
    p.add_argument('--json', action='store_true')
    p.add_argument('--out', metavar=t('file|-'))

    p = command(actions, 'path', 'Show a local absolute path for an attachment')
    p.add_argument('path', metavar=t('path'))

    p = command(actions, 'rm', 'Remove plan attachments and replace links to them with placeholders')
    p.add_argument('paths', nargs='+', metavar=t('path'))
    p.add_argument('--clean-refs', action='store_true')
    p.add_argument('--dry-run', action='store_true')
    p.add_argument('--why', default='', metavar=t('reason'))

    p = command(actions, 'draft', 'Manage drafts stored on this device')
    drafts = p.add_subparsers(dest='draft_action', required=True)
    p = command(drafts, 'add', 'Copy local files to the draft directory', prefix='attach draft')
    add_options(p)
    p = command(drafts, 'list', 'List local draft attachments', prefix='attach draft')
    list_options(p)
    p = command(drafts, 'rm', 'Remove local draft attachments', prefix='attach draft')
    p.add_argument('paths', nargs='+', metavar=t('draft path'))

    p = command(actions, 'promote', 'Move local drafts into the shared plan')
    p.add_argument('paths', nargs='+', metavar=t('draft path'))
    p.add_argument('--name', metavar=t('filename'))
    p.add_argument('--keep', action='store_true')

    p = command(actions, 'compact', 'Reclaim space used by deleted attachments in plan history')
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument('--dry-run', action='store_true')
    mode.add_argument('--confirm', action='store_true')
    p.add_argument('--drop-backups', action='store_true')
    return root, commands


def help_entries():
    return {name: child.format_help().rstrip() for name, child in parser()[1].items()}


def _rows(rows):
    for row in rows:
        print(t('{path} ({size} bytes)', **row))


def list_attachments(project, opts, *, drafts):
    data = store.listing(project, req=opts.req, step=opts.step, drafts=drafts)
    if opts.json:
        return emit(data)
    if 'req_attachments' in data:
        print(t('Step attachments'))
        _rows(data['attachments'])
        print(t('Requirement attachments'))
        _rows(data['req_attachments'])
    else:
        _rows(data['attachments'])
    if 'total_bytes' in data:
        print(t('Total: {size} bytes', size=data['total_bytes']))


def show(project, opts):
    rows, data = store.inspect(project, opts.paths, load_bytes=opts.out is not None)
    if opts.out is not None:
        if data is None:
            if not opts.json:
                print(t('Attachment not found: {path}', path=opts.paths[0]), file=sys.stderr)
                return 1
        elif opts.out == '-':
            sys.stdout.buffer.write(data)
            return 0
        else:
            Path(opts.out).expanduser().write_bytes(data)
    if opts.json:
        return emit(rows)
    for row in rows:
        if row['found']:
            print(t('{path} ({size} bytes, {kind}, {mime}, {digest})', **row))
            if row['referenced_by']:
                print(t('Referenced by: {paths}', paths=', '.join(row['referenced_by'])))
        else:
            print(t('Attachment not found: {path}', **row))


def _print_paths(paths):
    for path in paths:
        print(path)


def draft(project, opts):
    if opts.draft_action == 'list':
        return list_attachments(project, opts, drafts=True)
    if opts.draft_action == 'add':
        kind, ref = ('req', opts.req) if opts.req is not None else ('step', opts.step)
        paths = store.draft_add(project, opts.files, kind=kind, ref=ref, name=opts.name)
    else:
        paths = store.draft_remove(project, opts.paths)
    _print_paths(paths)


def main(argv):
    root, commands = parser()
    opts = root.parse_args(argv)
    action, project = opts.action, C.MANAGED
    draft_action = getattr(opts, 'draft_action', None)
    child = commands['attach ' + (f'draft {draft_action}' if draft_action else action)]
    if getattr(opts, 'name', None) is not None and len(getattr(opts, 'files', getattr(opts, 'paths', ()))) != 1:
        child.error(t('--name requires exactly one input'))
    if action == 'show':
        if opts.out is not None and len(opts.paths) != 1:
            child.error(t('--out requires exactly one attachment path'))
        if opts.out == '-' and opts.json:
            child.error(t('--out - uses standard output for bytes. Use --out <file> with --json.'))
        return show(project, opts)
    if action == 'list':
        return list_attachments(project, opts, drafts=opts.drafts)
    if action == 'path':
        path = store.local_path(project, opts.path)
        if path is None:
            print(t('Attachment not found: {path}', path=opts.path), file=sys.stderr)
            return 1
        print(path)
        return 0
    if action == 'draft':
        return draft(project, opts)
    if action == 'compact':
        from . import plancompact
        return plancompact.run(project, dry_run=opts.dry_run, drop_backups=opts.drop_backups)
    if action == 'add':
        kind, ref = ('req', opts.req) if opts.req is not None else ('step', opts.step)
        paths, issue = store.add(project, opts.files, kind=kind, ref=ref, name=opts.name,
                                 replace=opts.replace, why=opts.why)
    elif action == 'promote':
        paths, issue = store.promote(project, opts.paths, name=opts.name, keep=opts.keep)
    else:
        changes, issue = store.remove(project, opts.paths, clean_refs=opts.clean_refs,
                                      dry_run=opts.dry_run, why=opts.why)
        paths = [path for path, text in changes.items() if text is None]
        if opts.dry_run:
            print(t('Attachments to remove'))
        _print_paths(paths)
        if rewrites := sorted(changes.keys() - set(paths)):
            print(t('Plan files receiving placeholders'))
            _print_paths(rewrites)
        return MP.outcome(issue)
    _print_paths(paths)
    return MP.outcome(issue, explicit=action == 'promote')
