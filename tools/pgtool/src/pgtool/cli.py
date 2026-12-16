# -*- coding: utf-8 -*-
"""Command-line entry point for Project Garden."""
import argparse
from functools import partial
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from . import __version__
from . import agents as A
from . import clock, delivery, release, releaserun
from . import core as C
from . import effort as F
from . import githistory as G
from . import gitrefs as GR
from . import graph
from . import hooks as H
from . import inbox
from . import managedplan as MP
from . import parse as P
from . import planfiles as PF
from . import planstore as PS
from . import words as WD
from . import push as X
from . import reviews as R
from . import seats as ST
from . import stepstate as S
from . import attachcommand, checks, commitmsg, deploy, deploymode, health, health_command, land, plancommand, planedit, planwrite
from . import projectdata, query, quota, take, testduration, toolchain, uninstall
from .health_config import Usage as HealthUsage
from .health_calibration import schedule as schedule_health_ratio
from .health_reporting import project_test_health
from .i18n import known_language, language, resolve, translator, using
from .i18n.help import GENERAL, HELP as LEGACY_ENGLISH_HELP

t = translator(__name__)

GROUPS_USAGE = 'Usage: pg groups [--config <path>] [--layers] (outputs grouped JSON)'
STEP_DATA_USAGE = 'Usage: pg step-data <slug-or-alias> [--config <path>] (outputs step detail JSON)'
PROJECT_DATA_USAGE = 'Usage: pg project-data [--config <path>] (outputs project JSON)'
REFRESH_USAGE = 'Usage: pg refresh [--json] [--config <path>] (runs project background tasks once)'
GRAPH_USAGE = 'Usage: pg graph [--json] [--req <requirement>] [--config <path>]'


def init(argv):
    parser = plancommand.parser('init')
    parser.add_argument('--name')
    parser.add_argument('--language', choices=('en', 'zh'))
    parser.add_argument('--hooks', action='store_true')
    parser.add_argument('--init-git', action='store_true')
    args = parser.parse_args(argv)
    new_project = PS.find_project() is None
    C.load_config(plancommand.bootstrap(name=args.name, language=args.language, init_git=args.init_git))
    if args.hooks:
        for message in H.fix(H.project_wants()) or [t('Hooks are installed')]:
            print(message)
    print(t('Registered "{project}". Plan: {path}', project=C.CFG['name'], path=C.PLAN_DIR))
    if new_project and not GR.zero_commit(C.MANAGED.root) and project_test_health(include_machines=False)[0] != 'on':
        print(t('Test health is off by default. Run pg health init to configure it.'))


def find_config(args, *, read_only=False):
    if '--project' in args:
        if '--config' in args:
            die(t('Use only one of --project and --config'))
        project = PS.find_project(key=opt(args, '--project') or '')
        if not project:
            die(t('No managed project matches --project'))
        return str(project.config)
    if '--config' in args:
        i = args.index('--config')
        if i + 1 == len(args):
            die(t('--config requires a project configuration path'))
        p = args[i + 1]
        del args[i:i + 2]
        return os.path.expanduser(p)
    if project := PS.find_project(read_only=read_only):
        return str(project.config)
    return os.environ.get('PG_CONFIG')


def health_context(root):
    project = PS.find_project(root)
    if not project:
        return GR.default_branch(root, keep_main=True), {}
    C.load_config(project.config)
    if 'health' in C.CFG:
        raise HealthUsage(t('Unsupported top-level key health. Set health levels in repos[].health'))
    name, _ = C.repo_of(root)
    return GR.gated_branches(C.CFG)[0], C.repo_cfg(name).get('health', {})


def health_subcommand(command, args):
    return health_command.main(command, args, find_config(args))


def opt(args, name, default=None):
    if name in args:
        i = args.index(name)
        v = args[i + 1] if i + 1 < len(args) else default
        del args[i:i + 2]
        return v
    return default


def die(msg, code=2):
    sys.stderr.write(msg + '\n')
    sys.exit(code)


def status_json(d, seats):
    """同一份状态给命令和脚本，步键用短名。"""
    def step(row):
        efforts = []
        for record in row['effort']:
            info = dict(record)
            info['hit_ids'] = F.hit_ids(info.pop('hits'))
            efforts.append(info)
        return {'step': row['step'], 'name': row['name'], 'state': row['state'], 'mark': row['mark'],
                'branches': [{'repo': rp, 'branch': b} for rp, b in row['branches']],
                'difficulty': row['difficulty'], 'types': row['types'], 'hits': row['hits'],
                'no_deploy': row['no_deploy'], 'no_release': row['no_release'], 'awaiting': row['awaiting'],
                'releases': row['releases'], 'efforts': efforts}

    groups = d['groups'] + d['done_groups']
    requirements = [{'req': r['id'], 'name': r['name'], 'state': r['state'],
                     'steps': [step(s) for g in groups if g['kind'] == 'req' and g['block'] == r['id'] for s in g['rows']]}
                    for r in d['blocks']]
    for req in requirements:
        req.update(delivery.summary(req['steps'], d['repos']))
    loose = [dict(step(s), kind=g['kind']) for g in groups if g['kind'] != 'req' for s in g['rows']]
    return {'project': C.CFG['name'], **ST.status_json(seats), 'requirements': requirements, 'standalone_steps': loose,
            'no_deploy': d['no_deploy'], 'no_release': d['no_release'], 'inbox': d['inbox']}


def timezone(args):
    if args == ['show', '--json']:
        query.emit(clock.info())
    elif args == ['show']:
        print(clock.info()['effective'])
    elif len(args) == 2 and args[0] == 'set':
        clock.set_timezone(args[1])
    else:
        die(clock.USAGE)
    return 0


def groups(args):
    from . import agents, models

    layers = '--layers' in args
    if layers:
        args.remove('--layers')
    if args and (len(args) != 2 or args[0] not in ('--config', '--project') or not args[1] or args[1].startswith('-')):
        die(t(GROUPS_USAGE))
    cfg = find_config(args) if args else os.environ.get('PG_CONFIG')
    if cfg:
        projects = [{'config': cfg}]
    else:
        projects = C.portfolio(include_plan_config=True)

    result, overview, details, waiting = [], [], [], []
    now = time.time()
    dates = query.overview_dates(clock.local_date(now)) if layers else []
    paseo = agents.paseo_snapshot() if projects else None
    for p in projects:
        try:
            if 'error' in p:
                raise ValueError(p['error'])
            C.load_config(p['config'], plan_config=p.get('plan_config'))
            project = {'id': C.SLUG, 'name': C.CFG['name']}
            if layers:
                project.update(root=C.ROOT, key=C.MANAGED.key, plan_sync=MP.status(C.MANAGED),
                               zero_commit=GR.zero_commit(C.MANAGED.root),
                               language=PS.project_language(C.CFG.get('language')))
            data = C.collect(use_mirror=False, plan_only=True, now=now, paseo=paseo, include_session_links=layers)
            suggestions = models.load(C.SLUG)
            if layers:
                with using('zh'):
                    groups, summary, detail, items = query.board_project(data, project, suggestions, dates)
                result.append(groups)
                overview.append(summary)
                details.append(detail)
                waiting.extend(items)
            else:
                with using('zh'):
                    _, _, evaluated = S.evaluate(data, suggestions)
                    result.append(query.group_project(data, project, data['deployment'], evaluated))
        except (OSError, ValueError, subprocess.TimeoutExpired) as e:
            if cfg:
                die(t('Could not read project groups ({error})', error=e))
            error = {'id': p['slug'] or p['name'], 'name': p['name'], 'error': str(e)}
            result.append((dict(error, nonurgent=None), []))
            overview.append(error)
    payload = query.group_payload(result)
    if layers:
        payload.update(overview=query.overview_payload(dates, overview, waiting), project_details=details, timezone=clock.info())
    query.emit(payload)


def graph_command(args):
    parser = plancommand.parser('graph')
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--req')
    opts = parser.parse_args(args)
    lay = C.layouts()
    req = None
    if opts.req is not None:
        req, candidates = C.lookup_req(lay, opts.req)
        if req is None:
            suggestion = t(', possible slugs: ') + t(', ').join(row['name'] for row in candidates) if candidates else ''
            die(t('No requirement matches "{ref}"{suggestion}', ref=opts.req, suggestion=suggestion))
    data = C.collect(lay=lay, use_mirror=False, plan_only=True)
    scheduling = S.evaluate(data)
    result = graph.build(data, req['name'] if req else None, scheduling=scheduling)
    if opts.json:
        query.emit(result)
    else:
        print(graph.render(result, scheduling[1], req_title=(req['title'] or req['name']) if req else None))


def step_data(args):
    cfg = find_config(args)
    if len(args) != 1 or args[0].startswith('-'):
        die(t(STEP_DATA_USAGE))
    if not cfg:
        die(t('Project configuration not found. Use --config <path>'))
    try:
        C.load_config(cfg)
        lay = C.layouts()
        step, candidates = C.lookup_step(lay, args[0])
        if step is None:
            hint = t(', possible slugs: ') + '、'.join(s['name'] for s in candidates) if candidates else ''
            die(t('No step matches "{step}"{hint}', step=args[0], hint=hint))
        project = {'id': C.SLUG, 'name': C.CFG['name']}
        data = C.collect(lay=lay, use_mirror=False, plan_only=True, include_session_links=True)
        with using('zh'):
            query.emit(query.step_data(data, project, step))
    except (OSError, ValueError, subprocess.TimeoutExpired) as e:
        die(t('Could not read step details ({error})', error=e))


def project_data(args):
    from . import review

    cfg = find_config(args)
    if args:
        die(t(PROJECT_DATA_USAGE))
    if not cfg:
        die(t('Project configuration not found. Use --config <path>'))
    try:
        C.load_config(cfg)
        project = {'id': C.SLUG, 'name': C.CFG['name']}
        data = C.collect(light=True, read_only=True, local_only=True)
        data['last_review_at'] = review.last_review_at(C.MANAGED)
        data['loc'] = C.loc_series(data['repos'], data['now'])
        data['days'] = G.merge_days(data['merges'], data['now'], clock.local_date)
        groups = C.health_groups()
        checked_repos = {group['repo'] for group in groups}
        data['health_heads'] = {name: G.branch_head(repo['dir'], repo['main'])
                                for name, repo in data['repos'].items() if name in checked_repos}
        test_health = ('off', {}, []) if GR.zero_commit(C.MANAGED.root) else project_test_health()
        data['test_health'], data['health_machines'], data['test_suites'] = test_health
        if data['test_health'] == 'on':
            data['test_points'] = testduration.read(C.MANAGED.state)
        with using('zh'):
            query.emit(projectdata.project_data_payload(project, data, groups))
    except (OSError, ValueError, subprocess.TimeoutExpired) as e:
        die(t('Could not read project data ({error})', error=e))


def refresh(args):
    if args not in ([], ['--json']):
        die(t(REFRESH_USAGE))
    try:
        if PS.read_local(C.MANAGED).get('mode') != 'local':
            try:
                with planwrite.Lock(planwrite.Repo()):
                    MP.outcome(MP.sync_committed(C.MANAGED, push=True))
            except ValueError as e:
                print(t('Plan sync pending: {error}', error=e), file=sys.stderr)
        eligible = set()
        errors = C.refresh_once(eligible)
        if errors is not None:
            try:
                if health_command.remove_warning_candidates():
                    errors.append(t('Removal of automatic health candidates is awaiting sync'))
            except (OSError, ValueError) as e:
                errors.append(t('Could not remove automatic health candidates: {error}', error=e))
        if eligible:
            try:
                schedule_health_ratio(eligible)
            except (HealthUsage, OSError, RuntimeError, ValueError, subprocess.SubprocessError) as e:
                errors.append(t('Could not start background ratio measurement: {error}', error=e))
    except (OSError, ValueError) as e:
        die(t('Project refresh failed: {error}', error=e), 1)
    if errors:
        die('\n'.join(errors), 1)
    if args:
        query.emit({'skipped': errors is None})
    else:
        print(t('A refresh is already running. Skipping.') if errors is None else t('Project refresh complete.'))
    return 0


def _unique_json_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(t('Duplicate JSON key {key!r}', key=key))
        obj[key] = value
    return obj


def model_parser():
    parser = argparse.ArgumentParser(prog='pg models', description=t('Read the model table and cached list, or write model table entries from the interface.'))
    actions = parser.add_subparsers(dest='action', required=True)
    show = actions.add_parser('show', help=t('Output the model table as JSON'), allow_abbrev=False)
    setter = actions.add_parser('set', help=t('Update model table entries'), allow_abbrev=False)
    list_set = actions.add_parser('list-set', help=t('Sync the model list from standard input as JSON'), allow_abbrev=False)
    list_set.add_argument('--snapshot', action='store_true', help=t('Treat input as a complete provider snapshot'))
    for action in (show, setter):
        action.add_argument('--project', metavar=t('project'), help=t('Use a project override. Omit to use the local default table'))
    setter.add_argument('changes', metavar='JSON', help=t('JSON object mapping entry keys to values. Use null to remove a project override'))
    return parser, actions.choices


def model_table(argv):
    from . import models

    parser, _ = model_parser()
    args = parser.parse_args(argv)
    if args.action == 'list-set':
        try:
            models.set_list(json.load(sys.stdin, object_pairs_hook=_unique_json_keys), snapshot=args.snapshot)
        except (OSError, ValueError) as e:
            die(t('Could not read or write the model list ({error})', error=e))
        print('{"ok":true}')
        return
    try:
        if args.project is not None:
            projects = C.portfolio()
            if not any(p['slug'] == args.project and 'error' not in p for p in projects):
                die(t('No such project {project!r}', project=args.project))
        if args.action == 'show':
            print(json.dumps(models.read(args.project), ensure_ascii=False, indent=2))
            return
        try:
            changes = json.loads(args.changes, object_pairs_hook=_unique_json_keys)
        except ValueError as e:
            die(t('Could not parse the model table changes ({error})', error=e))
        if not isinstance(changes, dict) or not changes:
            die(t('Provide a nonempty JSON object of model table changes'))
        problem = models.put_many(changes, args.project)
    except (OSError, ValueError) as e:
        die(t('Could not read or write the model table ({error})', error=e))
    if problem:
        key, why = problem
        die(why if key is None else t('Could not update model table entry {key!r}: {reason}', key=key, reason=why))
    print('{"ok":true}')


def status(args):
    data = C.collect(light=True, use_mirror=False)
    if '--json' in args:
        with using('zh'):
            print(json.dumps(status_json(data, ST.of(data)), ensure_ascii=False, indent=2))
        return
    seats = ST.of(data)
    summary = status_json(data, seats)

    def effort_note(row):
        flags = dict.fromkeys(f for rec in row['effort'] for f in rec['flags'])
        return ' · ' + '、'.join(F.flag_text(f) for f in flags) if flags else ''

    notes = {r['step']: effort_note(r) for g in data['groups'] + data['done_groups'] for r in g['rows']}

    def step_line(row):
        state, mark = WD.word('step', row['state'], row['no_deploy'], row['no_release']), row['mark']
        if row['awaiting'] == 'release':
            state += ' · ' + t('Awaiting release')
        elif row['state'] == 'live' and any(v['tag'] for v in row['releases']):
            state += ' · ' + ', '.join(v['tag'] for v in row['releases'] if v['tag'])
        return '- %s：%s%s%s' % (row['name'], state, '（%s）' % WD.word('mark', mark) if mark else '', notes[row['step']])

    print('\n'.join(ST.text(seats, data['now'], notes)))
    for r in summary['requirements']:
        print('\n## %s（%s）' % (r['name'], WD.requirement(r['state'], r['steps'], data)))
        for row in r['steps']:
            print(step_line(row))
    for kind, label in (('fix', t('Small fixes')), ('candidate', t('Candidates'))):
        rows = [step_line(r) for r in summary['standalone_steps'] if r['kind'] == kind]
        if rows:
            print('\n## %s\n%s' % (label, '\n'.join(rows)))
    if lines := inbox.resolved_lines(data['inbox']['resolved']):
        print('\n'.join(lines))


def real_info_scan(args):
    """pg real-info <清单>：扫当前仓库已跟踪的文件（git ls-files），一处一行。带 NUL 的（二进制）不扫，同 grep -I；
    不是 UTF-8 的字节换成替代符照扫。清单读不到、一个词也没有，退 2。"""
    if len(args) != 1:
        die(t('Usage: pg real-info <sensitive-information-list>'), 2)
    try:
        with open(os.path.expanduser(args[0]), encoding='utf-8') as f:
            res = P.real_info_compile(P.real_info_words(f.read()))
    except (OSError, ValueError) as e:
        die(t('pg: Cannot read sensitive-information list {path} ({error})', path=args[0], error=type(e).__name__), 2)
    if not res:
        die(t('pg: Sensitive-information list {path} is empty (only blank lines or comments)', path=args[0]), 2)
    p = subprocess.run(['git', '-c', 'core.quotepath=off', 'ls-files', '-z'], capture_output=True)
    if p.returncode:
        die(t('Run pg real-info inside a Git repository'), 2)
    bad = 0
    for rel in filter(None, p.stdout.decode('utf-8', 'replace').split('\0')):
        try:
            with open(rel, 'rb') as f:
                raw = f.read()
        except OSError:
            continue
        if b'\0' in raw:
            continue
        text = raw.decode('utf-8', 'replace')
        for n, line in enumerate(text.splitlines(), 1):
            for w in P.real_info_hits(line, res):
                print('%s:%d：「%s」' % (rel, n, w))
                bad = 1
    return bad


def pre_push_hook(args):
    """git pre-push：先拦大文件（hooks.big_pushed，不要项目配置：hook_repos 的钩子不带 --config），载入了项目配置的再走 pre_push。
    带了 --config 的（项目的仓库）配置读不了就拒，同以前；不带的往上找不到、读不了都只拦大文件。"""
    strict, broken = '--config' in args or '--managed' in args, None
    try:
        cfg = hook_config(args)
        if cfg:
            C.load_config(cfg)
    except (OSError, ValueError) as e:
        cfg, broken = None, '%s: %s' % (type(e).__name__, e)
    lines = sys.stdin.read().splitlines()
    if strict and broken:
        protected = {GR.LOCAL_HEADS + branch for branch in C.MAINS | {GR.origin_default_branch(os.getcwd())} if branch}
        targets = {parts[2] for line in lines if len(parts := line.split()) == 4}
        if blocked := sorted(protected & targets):
            die(t('pg: Cannot read project configuration ({error}). Push to {branches} rejected because check requirements could not be determined. Fix the configuration and retry.',
                  error=broken, branches=', '.join(map(GR.short_ref, blocked))), 1)
    msg = H.big_pushed(lines, bool(cfg), bool(broken))
    if msg:
        die(msg, 1)
    if cfg:
        X.pre_push(args, lines)
    return 0


def pre_commit(args):
    """git pre-commit、pre-merge-commit：先拦大文件（hooks.big_staged），再查域文档格式。
    钩子自己出错（读不了配置也算）放行、说一句：仓库常是几个会话共用的，别因为钩子坏了挡住所有提交。"""
    try:
        cfg = hook_config(args)
        if cfg:
            C.load_config(cfg)
    except Exception as e:       # noqa: BLE001
        sys.stderr.write(t('pg: Cannot read project configuration. Allowing this commit without domain document validation ({kind}: {error})\n', kind=type(e).__name__, error=e))
        cfg = False
    if H.big_staged('--merge' in args, bool(cfg), cfg is False):
        return 1
    try:
        return H.domain_commit('--merge' in args) if cfg else 0
    except Exception as e:       # noqa: BLE001（什么错都放行）
        sys.stderr.write(t('pg: Domain document validation failed ({kind}: {error}). Allowing this commit.\n', kind=type(e).__name__, error=e))
        return 0


def hook_config(args):
    if '--managed' in args:
        args.remove('--managed')
        project = PS.find_project()
        if not project:
            raise ValueError(t('Cannot read the managed project index for this repository'))
        return str(project.config)
    return find_config(args)


def version(_args):
    print('pg (pgtool) %s' % __version__)


def detach_command(command, args):
    cfg = find_config(args, read_only=True)
    return plancommand.detach_main(args, cfg, command=command)


def review_command(args):
    from . import review
    if '--config' not in args:
        cfg = find_config(args)
        if cfg:
            args += ['--config', cfg]
    if '--json' in args and '--mark' not in args:
        with using('zh'):
            return review.main(args)
    return review.main(args)


def layout_command(group, args):
    if group == 'plan' and args[:1] == ['tidy']:
        return planwrite.tidy_main(args[1:])
    if group == 'plan' and args and 'plan ' + args[0] in plancommand.USAGES:
        return plancommand.main(args)
    if args[:1] == ['show'] and (group == 'req' or group == 'step' and '--body' in args):
        return plancommand.show_document(group, args[1:])
    if group != 'plan' and args and args[0] not in ('list', 'show'):
        return planwrite.main(group, args)
    return query.main(group, args)


def brief(args):
    step = opt(args, '--step')
    line = opt(args, '--line')
    session = opt(args, '--session') or next((os.environ[key] for key in
        ('PASEO_AGENT_ID', 'CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID') if os.environ.get(key)), None)
    step = step or line
    print(ST.brief(C.collect(), C.line_key(step) if step else None, session, cwd=os.getcwd()))


def event(args):
    kind = args.pop(0) if args else ''
    A.write_event(C.EVENTS, opt(args, '--agent', 'unknown'), opt(args, '--session', ''), kind,
                  opt(args, '--text', ''), opt(args, '--cwd', os.getcwd()))


def hooks(args):
    if '--check' in args:
        bad = H.problems(H.project_wants())
        if '--json' in args:
            print(json.dumps([H.as_dict(p) for p in bad], ensure_ascii=False, indent=2))
            return 1 if bad else 0
        for p in bad:
            print(H.describe(p))
        for n in H.notes(H.project_wants()):
            print(n)
        moved = sum(1 for p in bad if p[2] == 'bypassed')
        print(t('Hooks are up to date') if not bad else t('Found {count} hook issues. {fix}', count=len(bad), fix=t(', ').join(
            ([] if len(bad) == moved else [t('Run pg hooks to install')]) + ([t('Follow the instructions above for core.hooksPath')] if moved else []))))
        return 1 if bad else 0
    for m in H.fix(H.project_wants()) or [t('Hooks are up to date. No changes made')]:
        print(m)


def codex_hook(args):
    try:
        h = json.loads(args[0]) if args else {}
    except ValueError:
        sys.exit(0)
    if h.get('type') == 'agent-turn-complete':
        A.write_event(C.EVENTS, 'codex', h.get('thread-id') or h.get('turn-id', ''), 'stop',
                      h.get('last-assistant-message', ''), os.getcwd())


# 每个入口和它的用法一起登记；已有详细帮助沿用原文。
DIRECT_COMMANDS = {
    ('version',): (version, 'Usage: pg version or pg --version'),
    ('init',): (init, 'Usage: pg init [--name <project-name>] [--hooks] [--language en|zh] [--init-git]'),
    ('detach',): (partial(detach_command, 'detach'), 'Usage: pg detach [--dry-run] [--purge-data] [--json] [--project <key>]'),
    ('plan', 'detach'): (partial(detach_command, 'plan detach'),
                         'Usage: pg plan detach [--dry-run] [--purge-data] [--json] [--project <key>]'),
    **plancommand.SETTINGS_COMMANDS,
    ('groups',): (groups, GROUPS_USAGE),
    ('step-data',): (step_data, STEP_DATA_USAGE),
    ('project-data',): (project_data, PROJECT_DATA_USAGE),
    ('models',): (model_table, None),
    ('limit',): (plancommand.limit_main, None),
    ('review',): (review_command, None),
    ('words',): (lambda _args: print(WD.text()), 'Usage: pg words'),
    ('real-info',): (real_info_scan, 'Usage: pg real-info <sensitive-information-list>'),
    ('health',): (partial(health.main, context=health_context, date_of=clock.local_date), health.HELP),
    **{('health', name): (partial(health_subcommand, name), usage)
       for name, usage in health_command.USAGES.items()},
    ('quota',): (quota.main, None),
    ('toolchain',): (toolchain.main, 'Usage: pg toolchain <status|install|refresh|dir>'),
    ('uninstall',): (uninstall.main, 'Usage: pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]'),
    ('timezone',): (timezone, clock.USAGE),
    ('hook', 'commit-msg'): (commitmsg.main, 'Usage: pg hook commit-msg <message-file> [--warn]'),
    ('hook', 'pre-commit'): (pre_commit, 'Usage: pg hook pre-commit [--merge] [--config <path>]'),
    ('hook', 'git-pre-push'): (pre_push_hook, 'Usage: pg hook git-pre-push [--config <path>] < <push-refs>'),
}
PROJECT_COMMANDS = {
    ('refresh',): (refresh, REFRESH_USAGE),
    ('graph',): (graph_command, GRAPH_USAGE),
    ('next',): (take.show_next, 'Usage: pg next [--json]'),
    ('take',): (take.take, None),
    ('start',): (take.start, None),
    ('pause',): (take.pause, 'Usage: pg pause <slug-or-alias> --why "<reason>"'),
    ('land',): (land.main, land.HELP),
    ('deploy',): (deploy.main, deploy.HELP),
    ('check',): (checks.main, checks.HELP),
    ('reviewed',): (R.reviewed_main, 'Usage: pg reviewed [--by "<reviewer>"] [--note "<summary>"]'),
    ('brief',): (brief, 'Usage: pg brief [--step <slug> | --session <id>]'),
    ('status',): (status, 'Usage: pg status [--json]'),
    ('plan',): (partial(layout_command, 'plan'), None),
    ('attach',): (attachcommand.main, None),
    ('req',): (partial(layout_command, 'req'), None),
    ('step',): (partial(layout_command, 'step'), None),
    ('inbox',): (partial(layout_command, 'inbox'), None),
    ('idea',): (partial(layout_command, 'idea'), None),
    ('event',): (event, None),
    ('hooks',): (hooks, 'Usage: pg hooks [--all | --extras] [--check [--json] | --remove [--json]]'),
    ('hook', 'codex'): (codex_hook, 'Usage: pg hook codex <event-json> [--config <path>]'),
}


def command_help():
    """从入口表和各子命令的解析表收集用法，不运行命令。"""
    from . import review

    usages = {' '.join(name): t(usage) if usage else None
              for name, (_, usage) in {**DIRECT_COMMANDS, **PROJECT_COMMANDS}.items()}
    usages.update(('health ' + name, t('Usage: {arguments}', arguments=health_command.usage(name)))
                  for name in health_command.USAGES)
    usages.update(quota=quota.help_text(), land=land.help_text(), deploy=deploy.help_text(), health=health.help_text())
    usages['review'] = review.help_text()
    usages.update(check=checks.help_text(), take=take.take_usage(),
                  start=t('Usage: pg start <session> <branch> [--repo <repository>] [--over-limit <reason>] {options}',
                          options=take.actual_args()))
    usages.update((name, t('Usage: pg {command} {arguments}', command=name, arguments=query.usage(name))) for name in query.FLAGS)
    usages.update((name, planedit.usage(name)) for name in planedit.USAGES)
    usages.update((name, t('Usage: pg {command} {arguments}', command=name, arguments=plancommand.usage(name))) for name in plancommand.USAGES)
    usages.update(attachcommand.help_entries())
    usages['step show'] = t('Usage: pg step show <slug|alias> [--json|--body]')
    usages.update(('toolchain ' + name, t('Usage: pg toolchain {command} {arguments}', command=name, arguments=flags))
                  for name, flags in toolchain.OPTIONS.items())
    for group, (parser, children) in (('models', model_parser()), ('limit', plancommand.limit_parser()),
                                      ('deploy mode', deploymode.mode_parser()),
                                      ('release mode', release.parser('mode')), ('release target', release.parser('target'))):
        usages[group] = parser.format_help().rstrip()
        usages.update((group + ' ' + name, child.format_help().rstrip()) for name, child in children.items())
    usages['release status'] = releaserun.status_parser().format_help().rstrip()
    event_args = t('--agent <name> --session <id> [--text <message>] [--cwd <directory>]')
    usages.update(('event ' + kind, t('Usage: pg event ') + kind + ' ' + event_args) for kind in A.KINDS)
    for group in ('req', 'step', 'inbox', 'idea', 'plan', 'hook', 'release', 'event'):
        children = dict.fromkeys(name.split()[1] for name in usages if name.startswith(group + ' '))
        tail = ' ' + event_args if group == 'event' else t(' …\nRun pg {group} <command> --help for arguments.', group=group)
        usages[group] = t('Usage: pg {group} <{commands}>{tail}', group=group, commands='|'.join(children), tail=tail)
    usages['release'] += '\n\n' + releaserun.run_parser().format_help().rstrip()
    if language() == 'en':
        usages.update(LEGACY_ENGLISH_HELP)
    return usages


def print_help(args):
    if args[:2] == ['quota', 'run'] and '--' in args:
        args = args[:args.index('--')]
    flags = {'--help', '-h'}
    if flags.isdisjoint(args):
        return False
    words = [arg for arg in args if arg not in flags]
    opt(words, '--config')
    if words[:1] not in (['models'], ['limit']):
        opt(words, '--project')
    if not words:
        print(t(GENERAL))
        return True
    usages = command_help()
    name = 'version' if words[0] == '--version' else words[0]
    size = 1
    while size < len(words) and name + ' ' + words[size] in usages:
        name += ' ' + words[size]
        size += 1
    if name not in usages:
        return False
    if name in ('req', 'step', 'inbox', 'idea', 'plan', 'attach', 'attach draft', 'hook', 'models', 'limit', 'deploy mode', 'release', 'release mode', 'release target', 'toolchain'):
        # 由命令自己的解析器报不认识的子命令。
        if size < len(words) and not words[size].startswith('-'):
            return False
    print(usages[name])
    return True


def dispatch(args):
    if args[:1] == ['--version']:
        args[0] = 'version'
    if print_help(args):
        return
    if args[:3] == ['plan', 'sync', 'default']:
        return plancommand.sync_default(args[3:])
    if args[:2] == ['plan', 'init']:
        opts = plancommand.init_args(args[2:])
        print(plancommand.bootstrap(opts.root, opts.name, opts.language, init_git=opts.init_git))
        return
    name = tuple(args[:2])
    if name in DIRECT_COMMANDS:
        if name[0] == 'hook' and toolchain.skip_git_hook():
            return
        sys.exit(DIRECT_COMMANDS[name][0](args[2:]))
    if tuple(args[:1]) in DIRECT_COMMANDS:
        sys.exit(DIRECT_COMMANDS[tuple(args[:1])][0](args[1:]))
    if args[:1] == ['hooks']:
        if '--remove' in args:
            config = None if {'--all', '--extras'} & set(args) else find_config(args)
            sys.exit(uninstall.hooks_main(args[1:], config))
        if {'--all', '--extras'} & set(args):
            sys.exit(H.hooks_all(args))

    if name == ('hook', 'claude'):
        die(t('Claude Code session hooks have been removed. Run pg hooks to clean up old entries'))
    if len(name) == 2 and name[0] == 'hook' and name not in PROJECT_COMMANDS:
        die(t('Unknown hook: {name!r}', name=name[1]))
    config_options = {'read_only': True} if plancommand.removal_read_only(args) or plancommand.attach_read_only(args) else {}
    cfg = find_config(args, **config_options)
    if args[:1] == ['release']:
        sys.exit(release.main(args[1:], cfg))
    if args[:2] == ['deploy', 'mode']:
        sys.exit(deploymode.mode(args[2:], cfg))
    if not cfg and args[:2] == ['req', 'add']:
        plancommand.preflight_req_add(args)
        cfg = plancommand.bootstrap()
    if not cfg and args and PS.git_identity():
        die(t('This repository has not been added to Project Garden. Run pg plan init or pg req add to add it'))
    if not args or not cfg:
        print(t(GENERAL))
        sys.exit(2)
    try:
        C.load_config(cfg, **config_options)
    except (OSError, ValueError) as e:
        if isinstance(e, OSError) and e.errno in PF.SANDBOX_ERRNOS:
            raise
        die(t('Could not read project configuration ({error})', error=e))
    name = tuple(args[:2])
    if name in PROJECT_COMMANDS:
        sys.exit(PROJECT_COMMANDS[name][0](args[2:]))
    if tuple(args[:1]) in PROJECT_COMMANDS:
        sys.exit(PROJECT_COMMANDS[tuple(args[:1])][0](args[1:]))
    print(t(GENERAL))
    sys.exit(2)


def terminal_language(args):
    """Read the project language without registering repositories or modifying the index."""
    if known_language(os.environ.get('PG_LANG')):
        return resolve()
    options = args[:args.index('--')] if '--' in args else args
    try:
        if '--config' in options:
            project = PS.project_for_config(opt(list(options), '--config'))
        elif '--project' in options and args[:1] not in (['models'], ['limit']):
            key = opt(list(options), '--project')
            project = PS.find_project(key=key) if key else None
        else:
            project = PS.find_project(read_only=True) or PS.project_for_config(os.environ.get('PG_CONFIG'))
        configured = None
        if project:
            config, _ = PS.read_managed_config(project)
            configured = config.get('language')
    except (OSError, ValueError, subprocess.SubprocessError):
        configured = None
    return resolve(configured)


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    if args[:1] == ['--project'] and len(args) >= 3:
        args = args[2:] + args[:2]
    with using(terminal_language(args)):
        return run(args)


def run(args):
    try:
        return dispatch(args)
    except OSError as e:
        if e.errno in PF.SANDBOX_ERRNOS and e.filename:
            store = PS.base_path()
            if Path(os.path.abspath(os.fsdecode(e.filename))).is_relative_to(store):
                read_only = plancommand.is_read_only(args) or args[:1] in (['next'], ['brief'], ['status'], ['graph'])
                die(PF.sandbox_message(store, read_only=read_only))
        die(str(e))
    except ValueError as e:
        die(str(e))


if __name__ == '__main__':
    main()
