"""Group requirements and pending actions by timeline stage."""
import datetime
from collections import Counter, defaultdict

from . import agents as A
from . import clock
from . import core as C
from . import delivery as D
from . import inbox
from . import layout as L
from . import parse as P
from . import stepstate as S

# ---------- pg groups ----------
BOARD_STAGES = (None, 'promote', 'develop', 'deploy', 'release', 'deliver')
OWNER_ACTIONS = ('clarify', 'reply', *inbox.ACTIONS.values(), 'reassign', 'stopped-unmerged', 'deploy', 'configure')


def _board_status(code, action=None):
    return {'status_code': code, 'action': action}


def _waiting(code, *, detail, **params):
    return {'code': code, 'action': {'id': code, **params}, 'detail': detail}


def _remaining_branches(row, fact):
    states = fact.get('branches', {})
    return [{'repo': repo, 'branch': branch} for repo, branch in row.get('branches', ())
            if states.get('%s:%s' % (repo, branch), {}).get('state') not in L.MERGED]


def _group_waiting(req, underway, facts, items):
    if req and req['state'] == 'to-clarify':
        _, parts = L.sections(req.get('body', ''), kind='req')
        yield _waiting('clarify', req=req['id'], detail=L.clarification_text(parts))
    for row in underway:
        step = row['step']
        fact = facts.get(step, {})
        event = fact.get('event') or {}
        sid = event.get('session')
        if fact.get('session') == 'waiting' and sid:
            name = event.get('reply_name') or next((s['name'] or None for s in fact.get('sessions', ()) if s['id'] == sid), None)
            detail = event.get('text') or ''
            yield _waiting('reply', step=step, session=name, session_id=event.get('reply_id', sid), detail=detail)
    for kind, code in inbox.ACTIONS.items():
        for item in items:
            if item['kind'] == kind:
                entry = _waiting(code, inbox=item['id'], rev=item['rev'], detail=item['prompt'])
                yield dict(entry, questions=item['questions']) if item.get('questions') else entry
    for row in underway:
        step = row['step']
        fact = facts.get(step, {})
        event = fact.get('event') or {}
        if reasons := S.reassign_reasons(row.get('mark'), fact):
            detail = (event.get('text') or '') if 'session-error' in reasons else ''
            item = _waiting('reassign', step=step, branches=_remaining_branches(row, fact), detail=detail)
            yield dict(item, reasons=reasons)
    for row in underway:
        if stopped := facts.get(row['step'], {}).get('stopped'):
            link = {'session_id': stopped['session_id']} if stopped['session_id'] else {}
            item = _waiting('stopped-unmerged', step=row['step'], session=stopped['session'], detail='', **link)
            yield dict(item, stopped=stopped)


def _completion_day(row, repos):
    if row.get('done'):
        try:
            return datetime.date.fromisoformat(row['done'])
        except ValueError:
            return None
    times = []
    for name, branch in row.get('branches', ()):
        repo = repos.get(name)
        ts = C.completion_time(repo, branch) if repo else None
        if ts is not None:
            times.append(ts)
    return clock.local_date(max(times)) if times else None


def _group_row(data, req, steps, items, evaluated):
    if (req and req['state'] == 'live') or (not req and all(s['state'] == 'live' for s in steps)):
        today = clock.local_date(data['now'])
        known = data.get('completed_dates')
        dates = (known.get(step['step']) if known is not None else _completion_day(step, data.get('repos', {}))
                 for step in steps if step['state'] == 'live')
        completed = max(filter(None, dates), default=None)
        if completed and 0 <= (today - completed).days < 7:
            versions = D.summary(steps, data['repos']) if 'no_release' in data else {}
            return dict(_board_status('completed'), stage='deliver', completed=completed.isoformat(), waiting=[], **versions)
        return None

    stage = 'develop'
    if req and (req['state'] == 'to-clarify' or not steps):
        stage = 'promote'
    elif steps and all(r['state'] in L.MERGED for r in steps):
        if all(r['state'] == 'live' or r.get('awaiting') == 'release' for r in steps):
            status = 'deployed' if any(r['state'] == 'deployed' for r in steps) else 'merged'
            return dict(_board_status(status), stage='release', waiting=[], running_step=None)
        stage = 'deploy'
    facts = data.get('facts', {})
    underway = [r for r in steps if r['state'] == 'in-progress']
    waiting = list(_group_waiting(req, underway, facts, items))
    if waiting:
        return dict(_board_status('waiting', waiting[0]['action']), stage=stage, waiting=waiting)
    work = [dict(row, action=evaluated[row['step']]['action'], running=evaluated[row['step']]['running']) for row in steps]
    return dict(S.work_status(req['id'] if req else None, work), stage=stage, waiting=waiting)


def _deploy_sessions(sessions, events, project):
    sessions = [s for s in sessions if P.line_key(s['name'], project).casefold() in P.DEPLOY_SESSION_NAMES]
    paseo_ids = {s['id'] for s in sessions if A.session_source(s) == A.PASEO}
    paired = {sid for sid, ev in events.items() if ev.get('paseo_session_id') in paseo_ids}
    return [s for s in sessions if A.session_source(s) == A.PASEO or s['id'] not in paired]


def _deploy_action(data, project, deployment, steps):
    roles = deployment['roles']
    if deployment['no_deploy']:
        return None
    if deployment['bad'] or not roles or 'unset' in roles.values():
        return dict(_board_status('waiting', {'id': 'configure'}), kind='configure')
    events = data.get('events', {})
    sessions = sorted(_deploy_sessions(data.get('sessions', ()), events, project['name']), key=lambda s: A.session_source(s) != A.PASEO)
    for session in sessions:
        text = A.waiting_text(session, events, data['now'])
        if text is not None:
            reply = _waiting('reply', detail=text, session=session.get('reply_name', session['name']),
                             session_id=session.get('reply_id', session['id']))
            return dict(_board_status('waiting', reply['action']), kind='deploy', waiting=[reply])
    running = next((s for s in sessions if s['busy']), {})
    if running or data.get('deploy_locked'):
        row = dict(_board_status('deploying'), kind='deploy')
        if A.session_source(running) == A.PASEO:
            row['session_id'] = running['id']
        return row
    facts = data.get('facts', {})
    if any(b['state'] == 'merged' and b.get('awaiting') != 'release' and roles.get(key.split(':', 1)[0], 'unset') not in ('none', 'unset')
           for rows in steps.values() for row in rows
           for key, b in facts.get(row['step'], {}).get('branches', {}).items()):
        return dict(_board_status('waiting', {'id': 'deploy'}), kind='deploy')
    return None


def group_project(data, project, deployment, evaluated):
    info, rows, _, _ = _group_project(data, project, deployment, evaluated)
    return info, rows


def _group_project(data, project, deployment, evaluated):
    """把 collect 的状态和事实投影成一个项目的行，不改变网页快照。"""
    steps = defaultdict(list)
    for group in data['groups'] + data.get('done_groups', []):
        if group['kind'] in ('req', 'fix'):
            key = group['block'] if group['kind'] == 'req' else None
            steps[key].extend(group['rows'])
    for rows in steps.values():
        rows.sort(key=lambda r: r['step'])

    reqs = data['blocks']
    urgent, nonurgent, project_nonurgent, blocked_items = inbox.board_pending(data['inbox']['pending'], reqs, steps)
    rows = []
    for req in reqs:
        key = req['id']
        row = _group_row(data, req, steps.get(key, ()), urgent[key], evaluated)
        if row:
            items = nonurgent[key]
            rows.append(dict(row, project=project['id'], kind='requirement', req=key, title=req['name'],
                             nonurgent=len(items), nonurgent_items=items))
    if steps.get(None):
        row = _group_row(data, None, steps[None], urgent[None], evaluated)
        if row:
            rows.append(dict(row, project=project['id'], kind='fix', nonurgent_items=nonurgent[None]))
    row = _deploy_action(data, project, deployment, steps)
    if row:
        stage = 'deploy' if row['kind'] == 'deploy' else None
        rows.insert(0, dict(row, stage=stage, project=project['id'], title=project['name']))
    return dict(project, nonurgent=len(project_nonurgent)), rows, blocked_items, project_nonurgent


def group_payload(projects_and_rows):
    """按时间轴段排序，同段内稳定保留计划先后。"""
    stage_order = {key: i for i, key in enumerate(BOARD_STAGES)}
    action_order = {key: i for i, key in enumerate(OWNER_ACTIONS)}

    def order(row):
        if row['stage'] == 'deliver':
            rank = -datetime.date.fromisoformat(row['completed']).toordinal()
        elif row['status_code'] == 'waiting':
            rank = action_order[row['action']['id']]
        else:
            rank = len(action_order)
        return stage_order[row['stage']], row['kind'] != 'deploy', rank

    projects, rows = [], []
    for project, group_rows in projects_and_rows:
        projects.append(project)
        rows.extend(group_rows)
    rows.sort(key=order)
    return {'projects': projects, 'rows': rows}


# ---------- 项目页四层 ----------
def overview_dates(today):
    return [today - datetime.timedelta(days=i) for i in range(13, -1, -1)]


def overview_row(project, dates, completed, running_steps, waiting_count, *, deploying=False):
    counts = Counter(day for day in completed if day and day <= dates[-1])
    last = max(counts, default=None)
    idle_days = (dates[-1] - last).days if last else None
    return dict(project, daily_completed=[counts[day] for day in dates], last_completed=last.isoformat() if last else None,
                idle_days=idle_days, running_steps=running_steps, running_count=len(running_steps),
                waiting_count=waiting_count, deploying=deploying)


def overview_payload(dates, rows, waiting):
    errors = [r for r in rows if 'error' in r]
    order = sorted((r for r in rows if 'error' not in r),
                   key=lambda r: (r['waiting_count'], bool(r['running_count']), r['last_completed'] or ''), reverse=True)
    visible, folded = [], []
    for row in order:
        if row['waiting_count'] or row['running_count'] or row['deploying']:
            visible.append(row)
        else:
            folded.append(row)
    by_id = {r['id']: i for i, r in enumerate(order)}
    items = sorted(waiting, key=lambda item: by_id[item['project']])
    return {'dates': [d.isoformat() for d in dates], 'projects': visible + errors, 'other_projects': folded,
            'waiting_count': len(items), 'waiting': items}


def _layer_waiting(rows, blocked_items):
    """项目待办逐件列，同一待办跨行时只在此处合成一件。"""
    order = ('deploy', 'configure', *OWNER_ACTIONS[:-2])
    items = []
    for row in rows:
        if row['status_code'] != 'waiting':
            continue
        if 'waiting' not in row:
            waiting = [{'action': row['action'], 'code': row['action']['id']}]
        else:
            waiting = row['waiting']
        for w in waiting:
            action = w['action']
            req, step = row.get('req'), action.get('step')
            blocking = blocked_items.get(action.get('inbox'), [])
            if blocking:
                reqs = {s['req'] for s in blocking}
                req = next(iter(reqs)) if len(reqs) == 1 else None
                step = blocking[0]['step'] if len(blocking) == 1 else None
            items.append(dict(w, project=row['project'], req=req, step=step, blocking_steps=blocking))
    seen, out = set(), []
    for item in sorted(items, key=lambda w: order.index(w['action']['id'])):
        if key := item['action'].get('inbox'):
            if key in seen:
                continue
            seen.add(key)
        out.append(item)
    return out
