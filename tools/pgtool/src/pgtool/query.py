# -*- coding: utf-8 -*-
"""Read steps, requirements, and action items."""
import json
import math
import re
import sys
import unicodedata
from collections import defaultdict

from . import agents as A
from . import attachments as AT
from . import graph, inbox
from . import clock
from . import core as C
from . import deploylist
from . import effort as F
from . import githistory as G
from . import layout as L
from . import layoutgit as LG
from . import models as M
from . import delivery as D
from .groups import (BOARD_STAGES, _completion_day, _deploy_action, _deploy_sessions, _group_project,
                     _layer_waiting, group_payload, group_project, overview_dates, overview_payload, overview_row)
from . import planfiles as PF
from . import planstore as PS
from . import stepstate as S
from . import words as W
from .i18n import translator


t = translator(__name__)

STATES = {word: key for key, word in W.of('step').items()} | {key: key for key in W.of('step')}
STATES.update({W.legacy(W.COMPLETED_STEP): 'live', W.COMPLETED_STEP: 'live'})
STATES.update({label: state for (group, state), label in W.WORD.items() if group == 'step'})


def die(msg, code=2):
    sys.stderr.write(msg + '\n')
    sys.exit(code)


def width(s):
    return sum(0 if unicodedata.combining(c) else 2 if unicodedata.east_asian_width(c) in 'WF' else 1 for c in s)


def cut(s, n):
    if width(s) <= n:
        return s
    out = ''
    for c in s:
        if width(out + c) > n - 1:
            break
        out += c
    return out + '…'


def table(head, rows, caps):
    rows = [[cut(x, n) for x, n in zip(r, caps)] for r in rows]
    ws = [max(width(r[i]) for r in [head] + rows) for i in range(len(head))]
    return '\n'.join('  '.join(x + ' ' * (ws[i] - width(x)) if i < len(r) - 1 else x for i, x in enumerate(r)).rstrip()
                     for r in [head] + rows)


def emit(value):
    print(json.dumps(value, ensure_ascii=False, indent=2))


def _step_rows(data):
    return sorted((r for g in data['groups'] + data['done_groups'] for r in g['rows']), key=lambda r: r['step'])


def _layer_step(row, facts, completed, evaluated):
    why = evaluated['why']
    overlapping_steps = [{k: w[k] for k in ('step', 'name', 'req')} for w in why if w['code'] == 'overlap']
    blocker_codes = [] if row['state'] == 'needs-details' else list(dict.fromkeys(w['code'] for w in why))
    blocked = S.blocker_data(why[0]) if why else None
    keys = ('step', 'name', 'req', 'state', 'mark', 'no_deploy', 'difficulty', 'types', 'hits')
    pause = L.latest_pause(facts)
    delivery = {key: row[key] for key in ('no_release', 'releases', 'awaiting') if key in row}
    return {**delivery, **{k: row[k] for k in keys}, **{k: evaluated[k] for k in ('running', 'claimed', 'action')},
            'sessions': facts.get('session_links', []),
            'paused_reason': pause.get('why'), 'paused_at': pause.get('at'),
            'completed_on': completed.isoformat() if completed else None, 'blocked': blocked, 'blocker_codes': blocker_codes,
            'waiting_after': row['waiting_after'], 'detailed_by': row['detailed_by'], 'overlapping_steps': overlapping_steps}


def _progress(steps):
    return {'total': len(steps), 'done': sum(s['state'] == 'live' for s in steps)}


def _deploying(rows):
    return any(r['status_code'] == 'deploying' for r in rows)


REQ_SESSION_STATES = ('to-clarify', 'clarified')


def _requirement_sessions(paseo, req_states):
    """没开工的需求记下的 Paseo 会话。读不到快照时照给记录里的编号（状态 unknown），由看板拿自己的实时快照对。"""
    if C.MANAGED is None:
        return {}
    try:
        records = PS.read_req_sessions(C.MANAGED)
    except (OSError, ValueError):
        return {}

    def link(sid, record):
        session = (dict(id=sid, source=A.PASEO, provider=None, name=None, status='unknown', match='record')
                   if paseo is None else A.session_link('record', paseo[sid]))
        session['at'] = record['at']
        if record.get('created') or record.get('created_only'):
            session['created'] = True
        if record.get('created_only'):
            session['created_only'] = True
        return session
    return {req: [link(sid, record) for sid, record in sorted(sessions.items(), key=lambda item: (-item[1]['at'], item[0]))
                  if paseo is None or (sid in paseo and not paseo[sid].get('archived'))]
            for req, sessions in records.items() if req_states.get(req) in REQ_SESSION_STATES}


def board_project(data, project, models, dates):
    rows = _step_rows(data)
    lay = data['layout']
    attachments = AT.Catalog(PF.attachment_index(C.MANAGED) if C.MANAGED else {})
    completed = {r['step']: _completion_day(r, data['repos']) for r in rows if r['state'] == 'live'}
    scheduling = S.evaluate(data, models)
    queue, _, evaluated = scheduling
    info, groups, blocked, nonurgent = _group_project(dict(data, completed_dates=completed), project, data['deployment'], evaluated)
    resolved = data['inbox']['resolved']
    by_req, running, fixes, candidates = defaultdict(list), [], [], []
    candidate_triage = {'needs_triage': [], 'needs_decision': []}
    for row in rows:
        n, req, cell = row['step'], row['req'], row['state']
        entry = lay.steps[n]
        day = completed.get(n)
        step = dict(_layer_step(row, data['facts'][n], day, evaluated[n]),
                    **attachments.fields(entry, 'step'),
                    resolved=[item['id'] for item in inbox.related(resolved, n, req)])
        if req is not None:
            by_req[req].append(step)
        elif row['kind'] == 'fix':
            fixes.append(step)
        elif cell == 'candidate':
            candidates.append(step)
            triage = entry['triage']
            candidate_triage['needs_decision' if triage else 'needs_triage'].append(dict(step, triage=triage))
        if step['running']:
            running.append({k: step[k] for k in ('step', 'name', 'req')})

    reqs = []
    req_sessions = _requirement_sessions(data.get('paseo_snapshot'), data['states']['reqs'])
    for req in data['blocks']:
        n = req['id']
        _, sections = L.sections(req['body'], kind='req')
        steps = by_req[n]
        reqs.append({'req': n, 'title': req['name'], 'state': req['state'], 'progress': _progress(steps),
                     **attachments.fields(lay.reqs[n], 'req'), **D.summary(steps, data['repos']),
                     'sections': sections, 'steps': steps, 'from_idea': lay.reqs[n]['from_idea'],
                     'auto': lay.reqs[n]['confirmed_with'] == L.AUTO_CONFIRMED_WITH,
                     'sessions': req_sessions.get(n, []),
                     'resolved': [item['id'] for item in inbox.related(resolved, n, *(step['step'] for step in steps))]})
    progress = {'total': sum(r['progress']['total'] for r in reqs),
                'done': sum(r['progress']['done'] for r in reqs),
                'open_requirements': sum(r['state'] != 'live' for r in reqs)}
    waiting = _layer_waiting(groups, blocked)
    overview = dict(overview_row(project, dates, completed.values(), running, len(waiting), deploying=_deploying(groups)),
                    requirements_count=len(reqs), progress=progress)
    deploy_sessions = _deploy_sessions(data['linkable_sessions'] or (), data['events'], project['name'])
    ideas = L.idea_rows(lay, unix_time=True)
    deploy_list = deploylist.build(reqs, fixes, groups, no_deploy=data['no_deploy'], stage_order=BOARD_STAGES)
    details = dict(id=project['id'], no_deploy=data['no_deploy'], deploy_auto=data['deployment']['auto'],
                   deploy_list=deploy_list, no_release=data.get('no_release', True), release_auto=data.get('release_auto', False),
                   release_list=deploylist.build(reqs, fixes, groups, no_deploy=data.get('no_release', True),
                                                 stage_order=BOARD_STAGES, stage_name='release'),
                   unavailable_agents=data['unavailable_agents'],
                   seats={'used': queue['used'], 'limit': queue['limit']},
                   graph=graph.build(data, scheduling=scheduling),
                   requirements=reqs, fixes={'count': len(fixes), 'steps': fixes},
                   candidates={'count': len(candidates), 'steps': candidates}, candidate_triage=candidate_triage,
                   ideas={'count': len(ideas), 'items': ideas},
                   nonurgent={'count': len(nonurgent), 'items': nonurgent},
                   resolved={'count': len(resolved), 'items': resolved},
                   deploy_sessions=A.session_links(('name', s) for s in deploy_sessions))
    return (info, groups), overview, details, waiting


def _session_detail(row, fact, worktrees, start_records):
    status = W.session_key(fact.get('session'))
    event = fact.get('event') or {}
    sessions = fact.get('sessions', ())
    active = [s for s in sessions if s['busy']] if status == 'busy' else [s for s in sessions if s['id'] == event.get('session')]
    session = max(active or sessions, key=lambda s: s.get('last_at') or 0, default={})
    provider = session.get('agent') or event.get('agent')
    sid = session.get('id') or event.get('session') or ''
    activity = A.session_activity(provider, session.get('native_id', sid), session.get('last_at'))
    event_at = event.get('ts') if event.get('session') in A.session_ids(session or {'id': sid}) else None
    last = max(activity or 0, event_at or 0)

    key = A.BRANCH_SESSION_KEYS.get(A.session_source(session) or provider)
    bound = {(w['repo'], w['branch']) for w in worktrees if sid and key and w.get(key) == sid}
    branches = bound.intersection(row['branches']) or row['branches']
    efforts = F.by_branch(start_records)
    records = [efforts[b] for b in branches if b in efforts]
    actual = max((r for r in records if not provider or r['provider'] == provider),
                 key=lambda r: r['run_ts'], default={})
    provider = provider or actual.get('provider')
    model = session.get('model') or actual.get('model')
    effort = session.get('effort') or actual.get('effort')
    if model and model != F.UNKNOWN:
        model = F.full_model(M.full_model_names(M.read_list()), provider, model)
    name = session.get('name') or None
    if A.session_source(session) != A.PASEO:
        name = A.session_name(provider, sid, name)
    return {'status': status, 'name': name,
            'last_at': int(last) if last else None, 'provider': None if provider == F.UNKNOWN else provider,
            'model': None if model == F.UNKNOWN else model, 'effort': None if effort == F.UNKNOWN else effort}


def _step_dependencies(lay, step, rows):
    def refs(names):
        return [dict({k: rows[name][k] for k in ('step', 'name', 'req', 'state', 'no_deploy')},
                     **({} if rows[name]['no_release'] else {'no_release': False})) for name in names]

    name = step['name']
    return {'after': refs(step['after']), 'dependents': refs(lay.dependents.get(name, [])),
            'detailers': refs(L.detailers(lay, name))}


def _step_track(row, step, history, start_records):
    state = row['state']
    if state == 'candidate':
        return []
    registered, ready = LG.plan_step_times(C.PLAN_DIR, step)
    branches = set(row['branches'])
    started = min((record['ts'] for record in start_records
                   if (record.get('repo') or '', record['branch']) in branches and record.get('kind') != 'plan'
                   and type(record.get('ts')) in (int, float) and math.isfinite(record['ts'])), default=None)
    no_deploy = row['no_deploy']
    deployment = G.deployment_cell(history.deployment, history.merged_at)
    times = {'needs-details': registered, 'ready': ready, 'in-progress': int(started) if started is not None else None,
             'merged': history.merged_at, 'live': history.merged_at if no_deploy else deployment['at']}
    no_release = row.get('no_release', True)
    times['deployed'] = deployment['at']
    if not no_release:
        times['live'] = max((item['at'] for item in row['releases'] if item['tag']), default=None)
    order = W.STEP_CELLS
    current = order.index(state)
    track = []
    for cell in W.step_cells(no_deploy, no_release):
        reached = order.index(cell) <= current
        item = {'state': cell, 'at': times[cell] if reached else None}
        if cell == 'deployed' or (cell == 'live' and no_release and not no_deploy):
            item['tag'] = deployment['tag'] if reached else None
        track.append(item)
    return track


def step_data(data, project, step):
    lay, n = data['layout'], step['name']
    rows = {r['step']: r for r in _step_rows(data)}
    row = rows[n]
    fact = data['facts'][n]
    _, _, evaluated = S.evaluate(data, M.load(C.SLUG))
    blockers = [S.blocker_data(reason) for reason in evaluated[n]['why']]
    completed = _completion_day(row, data['repos']) if row['state'] == 'live' else None
    _, groups, blocked_items, _ = _group_project(data, project, data['deployment'], evaluated)
    pending_deploy = any(b['state'] == 'merged' and b.get('awaiting') != 'release' for b in fact['branches'].values())
    waiting = [w for w in _layer_waiting(groups, blocked_items)
               if w['step'] == n or any(s['step'] == n for s in w['blocking_steps'])
               or (w['action']['id'] == 'clarify' and row['req'] == w['req'])
               or (pending_deploy and w['action']['id'] in ('deploy', 'configure'))]
    prerequisites = []
    if row['state'] not in L.MERGED:
        listed = {w['action'].get('inbox') for w in waiting}
        prerequisites = [item for item in inbox.related(data['inbox']['pending'], n, row['req']) if item['id'] not in listed]

    history = C.step_history(data['repos'], row['branches'], data['worktrees'])
    merged_on, deployed_on = (clock.local_date(at).isoformat() if at is not None else None
                              for at in (history.merged_at, history.deployment.at))
    commits = {}
    C.step_commits(data['repos'], days=None, detail=commits, step_names=C.step_refs(step))
    items = [{'sha': h, 'ts': ts, 'subject': title, 'repo': repo}
             for h, (ts, title, repo) in sorted(commits.items(), key=lambda pair: (pair[1][0], pair[0]), reverse=True)]
    start_records = F.load(C.MANAGED.state)
    track = _step_track(row, step, history, start_records)
    intro, sections = L.sections(step['body'], kind='step')
    attachments = AT.Catalog(PF.attachment_index(C.MANAGED) if C.MANAGED else {})
    return dict(_layer_step(row, fact, completed, evaluated[n]),
                project=project, kind='req' if row['req'] else row['kind'],
                **D.summary([row], data['repos']), track=track, session=_session_detail(row, fact, data['worktrees'], start_records),
                unavailable_agents=data['unavailable_agents'], merged_on=merged_on, deployed_on=deployed_on,
                branch_commits=history.branch_commits,
                scope=row['scope'], intro=intro, sections=sections, blockers=blockers, commits=items,
                deploying=_deploying(groups), waiting=waiting, inbox_prerequisites=prerequisites,
                resolved=inbox.related(data['inbox']['resolved'], n, row['req']),
                **attachments.fields(step, 'step', parent=lay.reqs.get(step['req'])),
                **_step_dependencies(lay, step, rows))


def records(d):
    """投影带每步的状态、存放位置和当前会话。"""
    who = {}
    for line in d['lines']:
        for b in line['branches']:
            if b['row'] and not b['merged']:
                who.setdefault(b['row'][1]['step'], set()).add(C.line_name(line['key']))
    rows = []
    for group in d['groups'] + d['done_groups']:
        for r in group['rows']:
            session = d['facts'][r['step']]
            names = who.get(r['step'], set()) | {s['name'] for s in session.get('sessions', ()) if s.get('name')}
            branch = [{'repo': rp, 'branch': b, 'state': C.branch_state(d['repos'][rp], b) if rp in d['repos'] else 'unknown'}
                      for rp, b in r['branches']]
            count = r['commits']
            rows.append({'step': r['step'], 'name': r['name'], 'aliases': r['aliases'], 'req': r['req'], 'kind': group['kind'],
                         'requirement': group['name'] if group['kind'] == 'req' else None,
                         'path': C.layout_path(r['path']), 'state': r['state'], 'mark': r['mark'],
                         'no_release': r['no_release'], 'awaiting': r['awaiting'], 'releases': r['releases'],
                         'branches': branch, 'who': sorted(names), 'busy': session.get('session') == 'busy',
                         'in_done': r['in_done'], 'done': r['done'], 'no_deploy': r['no_deploy'], 'commits': {'n': count[0], 'last': count[1]} if count else None,
                         'difficulty': r['difficulty'], 'types': r['types'], 'hits': r['hits'], 'scope': r['scope'], 'what': r['what'],
                         'efforts': r['effort']})
    return rows


def pick(rows, opts, d):
    want = set()
    for state in re.split(r'[,，、]', opts.get('state', '')):
        v = state.strip()
        if v and v not in STATES:
            no_deploy = d['no_deploy']
            flags = no_deploy, d.get('no_release', True)
            names = t(', ').join(W.word('step', k, *flags) for k in (*W.step_cells(*flags), 'candidate'))
            die(t('Unknown state "{state}". Choose one of {states}', state=v, states=names))
        if v:
            want.add(STATES[v] if v in W.STEP_CELLS else v)
    req = None
    if opts.get('req'):
        r, candidates = C.lookup_req(d['layout'], opts['req'])
        if r is None:
            names = t(', ').join(x['name'] for x in candidates)
            die(t('No requirement matches "{ref}"{suggestion}', ref=opts['req'],
                  suggestion=t('. Candidates: ') + names if names else ''))
        req = r['name']
    line = C.line_key(opts['line']) if opts.get('line') else None
    grep = opts.get('grep', '').casefold()
    for r in rows:
        if opts.get('done') and not r['in_done']:
            continue
        if want and r['state'] not in want:
            key = W.WORD['step', r['state']]
            if r['state'] == 'live' and r.get('no_release', True):
                key = W.COMPLETED_STEP if r.get('no_deploy', d['no_deploy']) else 'Deployed'
            if not want.intersection((key, W.legacy(key))):
                continue
        if not want and r['state'] == 'live' and not (opts.get('all') or opts.get('done')):
            continue
        if req and r['req'] != req:
            continue
        assignee = d['layout'].reqs.get(r['req'], {}).get('who') or ''
        if line and line not in {C.line_key(w) for w in [assignee] + r['who']}:
            continue
        if any(opts.get(k) and r['kind'] != k for k in ('fix', 'candidate')):
            continue
        if grep and not any(grep in v.casefold() for v in [r['step'], r['name'], r['what'], *r['aliases']]):
            continue
        yield r


def state_text(r):
    return W.word('step', r['state'], r['no_deploy'], r['no_release']) + (' · ' + W.word('mark', r['mark']) if r['mark'] else '')


def step_list(d, opts):
    rows = list(pick(records(d), opts, d))
    if opts.get('json'):
        emit(rows)
        return 0
    if rows:
        print(table([t('Name'), t('State'), t('Requirement'), t('Slug'), t('Working on it'), t('Difficulty and types')],
                    [[r['name'], state_text(r), r['requirement'] or (t('Miscellaneous fixes') if r['kind'] == 'fix' else t('Candidate')),
                      r['step'], t(', ').join(r['who']), M.classification_summary(r)] for r in rows], [32, 24, 24, 46, 24, 36]))
    else:
        print(t('No matching steps.'))
    print(t('\n{count} step(s)', count=len(rows)))
    return 0


def step_show(d, ref, as_json, detail):
    lay = d['layout']
    s, candidates = C.lookup_step(lay, ref)
    rows = {r['step']: r for r in records(d)}
    if s is None:
        if as_json:
            emit({'found': None, 'candidates': [rows[x['name']] for x in candidates]})
        else:
            suggestion = t('. Candidate slugs: ') + t(', ').join(x['name'] for x in candidates) if candidates else ''
            print(t('No step matches "{ref}"{suggestion}.', ref=ref, suggestion=suggestion))
        return 2
    r = rows[s['name']]
    if s['in_done'] and not (s['repos'] or s['branches']):
        r['branches'] = G.archived_branches(d['repos'], r['branches'])
    commits = d['commits_by_step']
    hits = {h for ref in C.step_refs(s) for h in commits.get(ref, {})}
    items = [{'sha': h, 'ts': detail[h][0], 'subject': detail[h][1], 'repo': detail[h][2]}
             for h in sorted(hits, key=lambda h: detail[h][0], reverse=True)]
    deps = _step_dependencies(lay, s, rows)
    attachments = AT.Catalog(PF.attachment_index(C.MANAGED) if C.MANAGED else {}).fields(
        s, 'step', parent=lay.reqs.get(s['req']))
    if as_json:
        actual = r['efforts'][0] if r['efforts'] else {}
        emit(dict(r, body=s.get('body', ''), recent_commits=items, effort=actual.get('effort'),
                  effort_start=actual.get('start'), effort_hits=actual.get('hits'), why=actual.get('why'), changes=actual.get('changes'),
                  **deps, **attachments))
        return 0
    print(t('{title} [{slug}]\n  State  {state}\n  Summary  {summary}\n  Plan  {path}', title=r['name'], slug=r['step'], state=state_text(r), summary=r['what'], path=r['path']))
    if r['requirement']:
        print(t('  Requirement  ') + r['requirement'])
    classification = M.classification(r)
    if classification:
        print('  ' + classification)
    if r['scope']:
        print(t('  Scope  ') + t(', ').join(r['scope']))
    for line in AT.summary(attachments):
        print('  ' + line)
    for key, label in (('after', t('Dependencies')), ('dependents', t('Dependents'))):
        if deps[key]:
            print('  ' + label)
        for dep in deps[key]:
            print('    %s [%s] · %s' % (dep['name'], dep['step'], W.word('step', dep['state'], dep['no_deploy'], dep.get('no_release', True))))
    for b in r['branches']:
        no_deploy = G.branch_no_deploy(d['repos'].get(b['repo'], {}), b['branch'])
        print(t('  Branch  {repo}{branch} · {state}', repo=C.tag(b['repo']), branch=b['branch'], state=W.word('branch', b['state'], no_deploy, not G.branch_releases(d['repos'][b['repo']], b['branch']))))
    for line in F.detail(r['efforts']):
        print(t('  Effort  ') + line)
    for item in items[:10]:
        print('  %s  %s  %s%s' % (clock.local_time(item['ts']).strftime('%m-%d %H:%M'), item['sha'][:8], C.tag(item['repo']), item['subject']))
    return 0


def req_list(d, as_json):
    lay = d['layout']
    rows = []
    for b in d['blocks']:
        states = {}
        for n, s in lay.steps.items():
            if s['req'] == b['id']:
                cell, _ = d['states']['steps'][n]
                states[cell] = states.get(cell, 0) + 1
        rows.append(dict(req=b['id'], name=b['name'], state=b['state'],
                         who=b['who'], path=C.layout_path(b['path']), states=states,
                         from_idea=lay.reqs[b['id']]['from_idea']))
    if as_json:
        emit(rows)
        return 0
    steps = defaultdict(list)
    for row in _step_rows(d):
        steps[row['req']].append(row)
    print(table([t('Requirement'), t('State'), t('Slug'), t('Assignee'), t('Steps')],
                [[r['name'], W.requirement(r['state'], steps[r['req']], d),
                  r['req'], t(', ').join(r['who']), str(sum(r['states'].values()))] for r in rows],
                [32, 12, 46, 24, 6]))
    return 0


def inbox_query(command, args, opts):
    files = L.read_dir(C.PLAN_DIR)
    lay = L.from_files(files)
    if command == 'inbox show':
        item = lay.inbox.get(args[0])
        if item is None:
            die(t('There is no inbox item "{name}"', name=args[0]))
        items = [item]
    else:
        items = ([] if opts.get('resolved') else inbox.entries(lay))
        if not opts.get('pending'):
            items += inbox.entries(lay, resolved=True)
    rows = [dict(inbox.protocol(lay, item), state='resolved' if item['resolved_at'] is not None else 'pending')
            for item in items]
    if opts.get('json'):
        emit(rows[0] if command == 'inbox show' else rows)
    elif command == 'inbox show' and rows[0].get('questions'):
        print('\n'.join(inbox.card_lines(rows[0], items[0]['language'])))
    elif command == 'inbox show':
        print(t('Revision: {rev}', rev=rows[0]['rev']))
        print(files[items[0]['path']], end='')
    elif rows:
        print(table([t('Slug'), t('Kind'), t('State'), t('Blocked requirement or step'), t('Revision'), t('Request')],
                    [[row['id'], t('Ask') if row['kind'] == 'ask' else t('To-do'),
                      t('Pending') if row['state'] == 'pending' else t('Resolved'),
                      t(', ').join(dict.fromkeys(ref['name'] for ref in row['refs'])), row['rev'],
                      inbox.title(row)] for row in rows], [40, 12, 12, 40, 12, 72]))
    else:
        print(t('No inbox items.'))
    return 0


def idea_list(as_json):
    items = L.idea_rows(L.load(C.PLAN_DIR))
    if as_json:
        emit(items)
    elif items:
        for item in items:
            prefix = '{id}  {created_at}  '.format(**item)
            print(prefix + item['text'].replace('\n', '\n' + ' ' * len(prefix)))
    else:
        print(t('No ideas.'))
    return 0


USAGES = {
    'step list': '[--req <requirement>] [--state <state>[,<state>…]] [--line <session>] [--fix | --candidate] [--grep <term>] [--done | --all] [--json]',
    'step show': '<slug|alias> [--json]',
    'req list': '[--json]',
    'inbox list': '[--pending | --resolved] [--json]',
    'inbox show': '<slug> [--json]',
    'idea list': '[--json]',
}

def usage(command):
    return t(USAGES[command])


FLAGS = {'step list': ({'--req', '--state', '--line', '--grep'}, {'--fix', '--candidate', '--done', '--all', '--json'}),
         'step show': (set(), {'--json'}), 'req list': (set(), {'--json'}),
         'inbox list': (set(), {'--pending', '--resolved', '--json'}), 'inbox show': (set(), {'--json'}),
         'idea list': (set(), {'--json'})}


def main(cmd, args):
    sub = args.pop(0) if args else ''
    key = '%s %s' % (cmd, sub)
    if key not in FLAGS:
        die(t('Read steps, requirements, and action items. Status and the board use the same facts.\n\npg step list [--req <requirement>] [--state <state>[,<state>…]] [--line <session>] [--fix | --candidate] [--grep <term>] [--done] [--all] [--json]\npg step show <slug|alias> [--json]\npg req list [--json]; pg inbox list [--json]; pg plan check [--json]\n'))
    vals, bools = FLAGS[key]
    opts, rest = {}, []
    while args:
        a = args.pop(0)
        if a in vals:
            if not args or args[0].startswith('--'):
                die(t('{option} requires a value', option=a))
            opts[a[2:]] = args.pop(0)
        elif a in bools:
            opts[a[2:]] = True
        elif a.startswith('--'):
            die(t('{command} does not accept {option}', command=key, option=a))
        else:
            rest.append(a)
    if opts.get('fix') and opts.get('candidate'):
        die(t('Use only one of --fix and --candidate'))
    if opts.get('pending') and opts.get('resolved'):
        die(t('Use only one of --pending and --resolved'))
    if len(rest) != (1 if key in ('step show', 'inbox show') else 0):
        die(t('Usage: pg {command} {arguments}', command=key, arguments=usage(key)))
    as_json = opts.get('json')
    if cmd == 'inbox':
        return inbox_query(key, rest, opts)
    if key == 'idea list':
        return idea_list(as_json)
    detail = {} if key == 'step show' else None
    d = C.collect(light=True, use_mirror=False, commit_detail=detail)
    if key == 'step list':
        return step_list(d, opts)
    if key == 'step show':
        return step_show(d, rest[0], as_json, detail)
    return req_list(d, as_json)
