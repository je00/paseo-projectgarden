# -*- coding: utf-8 -*-
"""Commands for managed plans, their local settings, and plan page bodies."""
import argparse
from functools import partial
from pathlib import Path
import re
import subprocess
import sys
import time

from . import agents as A
from . import attachments as AT
from . import core as C
from . import detach
from . import layout as L
from . import managedplan as M
from . import planedit as E
from . import planfiles as PF
from . import planstore as PS
from . import planwrite as W
from . import stepstate as S
from .query import FLAGS, emit
from .i18n import translator


t = translator(__name__)

USAGES = {
    'plan init': '[--root <directory>] [--name <project>] [--language en|zh] [--init-git]',
    'plan ignore': '<path>',
    'plan restore': '<path>',
    'plan ignored': '[--json]',
    'plan auto-adopt': '[on|off] [--json]',
    'plan path': '[--json]',
    'plan check': '[--json]',
    'plan push': '[<path> …] [--why "<reason>"] [--replace-remote <full remote commit ID>]',
    'plan pull': '[--use-remote]',
    'plan status': '[--json]',
    'plan sync': '<show|set|default> …',
    'plan sync show': '[--json]',
    'plan sync set': '<local|origin|URL> [--ref <ref>] [--confirm-private]',
    'plan sync default': '<on|off>',
    'req show': '<requirement slug|alias> [--json]',
}


def usage(command):
    return t(USAGES[command])


def _command_words(args):
    words = list(args[:args.index('--')] if '--' in args else args)
    for option in ('--config', '--project'):
        if option in words:
            i = words.index(option)
            del words[i:i + 2]
    return words


def removal_read_only(args):
    words = _command_words(args)
    return ' '.join(words[:2]) in E.REMOVALS and ('--preview' in words or '--dry-run' in words)


def attach_read_only(args):
    if args[:1] != ['attach']:
        return False
    words = _command_words(args)
    return (words[1:2] in (['list'], ['show'], ['path']) or words[1:3] == ['draft', 'list']
            or words[1:2] in (['compact'], ['rm']) and '--dry-run' in words)


def is_read_only(args):
    command = ' '.join(args[:2])
    return (command in FLAGS or command in ('limit show', 'plan check', 'plan path', 'plan status', 'plan ignored', 'req show')
            or command == 'plan auto-adopt' and not {'on', 'off'}.intersection(args[2:])
            or (args[:1] == ['detach'] or command == 'plan detach') and '--dry-run' in args
            or args[:3] == ['plan', 'sync', 'show'] or removal_read_only(args) or attach_read_only(args))


def parser(command):
    return argparse.ArgumentParser(prog='pg ' + command, allow_abbrev=False)


def bootstrap(root=None, name=None, language=None, *, init_git=False):
    before = PS.find_project(root, read_only=True)
    project, created = PS.init(root, name, language, init_git=init_git)
    if created or not before or before.directory != project.directory:
        C.load_config(project.config)
    if created:
        with W.Lock(W.Repo()):
            M.private_default(project)
    return str(project.config)


def init_args(argv):
    p = parser('plan init')
    p.add_argument('--root')
    p.add_argument('--name')
    p.add_argument('--language', choices=('en', 'zh'))
    p.add_argument('--init-git', action='store_true')
    return p.parse_args(argv)


def detach_main(argv, config, *, command='detach'):
    p = parser(command)
    for flag in ('purge-data', 'dry-run', 'json'):
        p.add_argument('--' + flag, action='store_true')
    args = p.parse_args(argv)
    return detach.run(PS.project_for_config(config), purge=args.purge_data, dry_run=args.dry_run, as_json=args.json)


def set_ignored(argv, *, ignore):
    p = parser('plan ignore' if ignore else 'plan restore')
    p.add_argument('path')
    PS.update_ignored(p.parse_args(argv).path, ignore=ignore)


def show_ignored(argv):
    p = parser('plan ignored')
    p.add_argument('--json', action='store_true')
    args = p.parse_args(argv)
    rows = PS.read_index()['ignored_projects']
    if args.json:
        emit({'ignored_projects': rows})
    else:
        for row in rows:
            print(row['root'])


def auto_adopt(argv):
    p = parser('plan auto-adopt')
    p.add_argument('value', choices=('on', 'off'), nargs='?')
    p.add_argument('--json', action='store_true')
    args = p.parse_args(argv)
    enabled = PS.read_index()['auto_adopt_git'] if args.value is None else PS.set_auto_adopt(args.value == 'on')
    if args.json:
        emit({'auto_adopt_git': enabled})
    else:
        print('on' if enabled else 'off')


SETTINGS_COMMANDS = {
    ('plan', 'ignore'): (partial(set_ignored, ignore=True), None),
    ('plan', 'restore'): (partial(set_ignored, ignore=False), None),
    ('plan', 'ignored'): (show_ignored, None),
    ('plan', 'auto-adopt'): (auto_adopt, None),
}


def sync_default(argv):
    p = parser('plan sync default')
    p.add_argument('value', choices=('on', 'off'))
    PS.set_private_default(p.parse_args(argv).value == 'on')


def limit_parser():
    p = parser('limit')
    actions = p.add_subparsers(dest='action', required=True)
    show = actions.add_parser('show', help=t('Show parallel step limits and occupied steps'), allow_abbrev=False)
    setter = actions.add_parser('set', help=t('Change the parallel step limit'), allow_abbrev=False)
    for action in (show, setter):
        action.add_argument('--project', metavar=t('slug'), help=t('Select a project by short name'))
    show.add_argument('--json', action='store_true')
    setter.add_argument('value', metavar=t('positive-integer|default'))
    return p, actions.choices


def parse_line_limit(value):
    if value == 'default':
        return None
    if not re.fullmatch(r'[1-9][0-9]*', value):
        raise ValueError(t('Provide a positive integer or default for the parallel step limit'))
    return int(value)


def limit_projects(slug):
    projects = C.portfolio()
    if slug is None:
        return projects
    matches = [row for row in projects if (row['slug'] or row['name']) == slug]
    if not matches:
        raise ValueError(t('No such project {project!r}', project=slug))
    if len(matches) > 1:
        raise ValueError(t('Multiple projects match {project!r}', project=slug))
    return matches


def limit_rows(projects, default):
    now = time.time()
    paseo = A.paseo_snapshot() if projects else None
    for row in projects:
        try:
            if 'error' in row:
                raise ValueError(row['error'])
            C.load_config(row['config'], read_only=True)
            local = PS.read_local(C.MANAGED)
            effective = PS.effective_line_limit(local, default)
            data = C.collect(use_mirror=False, plan_only=True, now=now, paseo=paseo)
            queue, _, _ = S.evaluate(dict(data, line_limit=effective))
            yield {'id': C.SLUG, 'key': C.MANAGED.key, 'name': C.CFG['name'],
                   'override': local.get('line_limit'), 'effective': effective, 'used': queue['used']}
        except (OSError, ValueError, subprocess.TimeoutExpired) as error:
            yield {'id': row['slug'] or row['name'], 'name': row['name'], 'error': str(error)}


def limit_show(args):
    default = PS.default_line_limit()
    rows = list(limit_rows(limit_projects(args.project), default))
    if args.json:
        emit({'initial': PS.INITIAL_LINE_LIMIT, 'default': default, 'projects': rows})
        return
    print(t('Machine default parallel step limit: {limit}', limit=default))
    for row in rows:
        if 'error' in row:
            print(t('{name}: cannot read project ({error})', **row))
        else:
            source = t('project override') if row['override'] is not None else t('machine default')
            print(t('{name}: {effective} ({source}, {used} active steps)', source=source, **row))


def limit_main(argv):
    p, _ = limit_parser()
    args = p.parse_args(argv)
    if args.action == 'show':
        return limit_show(args)
    value = parse_line_limit(args.value)
    if args.project is None:
        effective = PS.set_default_line_limit(value)
        print(t('Machine default parallel step limit: {limit}', limit=effective))
        return
    row, = limit_projects(args.project)
    if 'error' in row:
        raise ValueError(row['error'])
    C.load_config(row['config'], read_only=True)
    with W.Lock(W.Repo(), progress_file=sys.stderr):
        effective = PS.set_project_line_limit(C.MANAGED, value)
    source = t('project override') if value is not None else t('machine default')
    print(t('{name}: parallel step limit {limit} ({source})', name=C.CFG['name'], limit=effective, source=source))


def preflight_req_add(argv):
    try:
        _, pos, opts = E.parse_args(argv)
        if opts.get('dry-run'):
            raise E.Refuse(t('This repository is unregistered. Run pg plan init first'))
        E.req_add(PS.INITIAL_FILES, L.from_files(PS.INITIAL_FILES), pos, opts, W.edit_ctx())
    except E.Refuse as e:
        raise ValueError(str(e)) from e


def path_report(project, argv):
    p = parser('plan path')
    p.add_argument('--json', action='store_true')
    if p.parse_args(argv).json:
        emit({'key': project.key, 'dir': str(project.plan), 'plan': str(project.plan / 'PLAN.md'),
              'inbox': str(project.plan / 'inbox'), 'requirements': str(project.plan / 'requirements'),
              'steps': str(project.plan / 'steps'), 'config': str(project.config), 'state': str(project.state),
              'local': str(project.local), 'events': str(project.events)})
    else:
        print(project.plan)


def status(project, argv, command):
    p = parser(command)
    p.add_argument('--json', action='store_true')
    info = M.status(project)
    if p.parse_args(argv).json:
        emit(info)
        return
    print(t('Plan sync {mode} · visibility {visibility} · pending commits: {count}', mode=info['mode'], visibility=info['visibility'], count=info['pending_commits']))
    if info['url'] or info['ref']:
        print(' '.join(x for x in (info['url'], info['ref']) if x))
    if info['conflict_files']:
        print(t('Sync conflicts: ') + t(', ').join(info['conflict_files']))
    if info['last_error']:
        print(info['last_error'])


def check_plan(project, argv):
    p = parser('plan check')
    p.add_argument('--json', action='store_true')
    opts = p.parse_args(argv)
    data = C.collect(use_mirror=False, findings_only=True)
    findings = [*data['plan_check'], *(dict(finding, level='red') for finding in PF.check_attachments(project, data['layout']))]
    red = sum(1 for finding in findings if finding['level'] == 'red')
    if opts.json:
        emit({'findings': findings})
    else:
        for finding in findings:
            detail = finding.get('detail') or finding.get('attachment')
            print(t('{level} {path}: {code}{detail}', level=finding['level'], path=C.layout_path(finding['path']),
                    code=finding['code'], detail=' · ' + detail if detail else ''))
        print(t('Plan format: {errors} error(s), {notes} reminder(s)', errors=red, notes=len(findings) - red))
    return 1 if red else 0


def main(argv):
    project = C.MANAGED
    action, *args = argv
    if action == 'path':
        return path_report(project, args)
    if action == 'check':
        return check_plan(project, args)
    if action == 'status' or (action == 'sync' and args[:1] == ['show']):
        return status(project, args[1:] if action == 'sync' else args,
                      'plan sync show' if action == 'sync' else 'plan status')
    if action == 'sync':
        if args[:1] != ['set']:
            raise ValueError(t('Usage: pg plan sync ') + usage('plan sync'))
        p = parser('plan sync set')
        p.add_argument('value')
        p.add_argument('--ref')
        p.add_argument('--confirm-private', action='store_true')
        opts = p.parse_args(args[1:])
        with W.Lock(W.Repo()):
            M.set_target(project, opts.value, opts.ref, opts.confirm_private)
        return
    p = parser('plan ' + action)
    if action == 'push':
        p.add_argument('paths', nargs='*', metavar=t('path'), help=t('Commit only these files, using paths relative to the plan repository or absolute paths'))
        p.add_argument('--why', default='')
        p.add_argument('--replace-remote', metavar=t('full remote commit ID'),
                       help=t('Back up the local plan, then use it to replace the specified remote commit'))
        opts = p.parse_intermixed_args(args)
    else:
        p.add_argument('--use-remote', action='store_true')
        opts = p.parse_args(args)
    with W.Lock(W.Repo()):
        issue = (M.push(project, opts.why, opts.replace_remote, paths=opts.paths) if action == 'push'
                 else M.sync_committed(project, use_remote=opts.use_remote))
    return M.outcome(issue, explicit=True)


def show_document(group, argv):
    p = parser(group + ' show')
    p.add_argument('ref')
    p.add_argument('--json', action='store_true')
    p.add_argument('--body', action='store_true')
    args = p.parse_args(argv)
    lay = C.layouts()
    lookup = C.lookup_req if group == 'req' else C.lookup_step
    item, candidates = lookup(lay, args.ref)
    if not item:
        suggestion = t('. Possible matches: ') + t(', ').join(row['name'] for row in candidates) if candidates else ''
        raise ValueError(t('No match for "{ref}"{suggestion}', ref=args.ref, suggestion=suggestion))
    with Path(C.PLAN_DIR, item['path']).open(encoding='utf-8', newline='') as f:
        text = f.read()
    attachments = AT.Catalog(PF.attachment_index(C.MANAGED)).fields(
        item, group, parent=lay.reqs.get(item.get('req')))
    if args.json:
        data = {group: item['name'], 'title': item['title'], 'path': C.layout_path(item['path']), 'body': text}
        if group == 'req':
            data['from_idea'] = item['from_idea']
        emit(dict(data, **attachments))
    else:
        sys.stdout.write(text)
        if not args.body and (summary := AT.summary(attachments)):
            print('\n' + '\n'.join(summary))
