# -*- coding: utf-8 -*-
"""统一评估步骤占位、阻塞和可派动作，并从步骤汇总需求行状态。"""

from . import core as C
from . import layout as L
from . import models as M
from . import parse as P


def clarification(req, slug):
    if req and not req['confirmed']:
        return {'code': 'clarify', 'req': slug, 'name': req['title'] or slug}
    return None


def step_info(lay, step, states):
    try:
        scope = C.layout_scope(step)
    except ValueError:
        scope = []
    name = step['name']
    req = lay.reqs.get(step['req'])
    return {**L.step_ref(step), 'requirement': req['title'] if req else None,
            'clarification': clarification(req, step['req']),
            'branches': C.layout_branches(step), 'scope': scope, 'mark': states['steps'][name][1],
            'waiting_after': L.waiting_after_refs(lay, step, states),
            **{k: step[k] for k in ('difficulty', 'types', 'hits')}}


def guard(x, taking, limit, *, claimed=False):
    """占位步续做只查需求和前置步。首次认领外开的副本仍查范围和其他步占位。"""
    why = [x['clarification']] if x.get('clarification') else []
    why.extend(dict(ref, code='after') for ref in x['waiting_after'])
    if claimed:
        return why
    others = [t for t in taking if t['step'] != x['step']]
    if not x['scope']:
        why.append({'code': 'bad-scope'})
    for t in others:
        ref = {k: t[k] for k in ('step', 'name', 'req')}
        if not t['scope']:
            why.append(dict(ref, code='unscoped'))
            continue
        pairs = P.scope_overlaps(x['scope'], t['scope'])
        items = list(dict.fromkeys(max(pair, key=lambda item: len(item[1])) for pair in pairs))
        if items:
            why.append(dict(ref, code='overlap', items=items))
    if len(others) >= limit:
        why.append({'code': 'full', 'used': len(others), 'limit': limit})
    return why


def queue(lay, facts, states, limit):
    """按需求顺序列待接手和待开工步骤，再列零碎修补。"""
    held = {n: dict(step_info(lay, s, states), session=facts[n].get('session'), stopped=facts[n].get('stopped'))
            for n, s in lay.steps.items()
            if states['steps'][n][0] == 'in-progress' and facts.get(n, {}).get('claimed')}
    taking = list(held.values())
    order = {n: i for i, n in enumerate(C.req_order(lay))}
    ready, paused = [], []
    for step in sorted(lay.steps.values(), key=lambda s: (order.get(s['req'], len(order)), s['name'])):
        n = step['name']
        state, mark = states['steps'][n]
        if state == 'ready':
            row = step_info(lay, step, states)
            ready.append(dict(row, why=guard(row, taking, limit)))
        elif state == 'in-progress' and (mark == 'paused' or
                                         (mark == 'stopped-unmerged' and facts[n].get('session') is None)):
            row = held.get(n) or step_info(lay, step, states)
            fact = facts.get(n, {})
            branches = L.open_step_branches(row['branches'], fact)
            if not branches:
                continue
            pause = L.latest_pause(fact)
            claimed = n in held
            paused.append(dict(row, branches=branches, claimed=claimed, why=guard(row, taking, limit, claimed=claimed),
                               resume_kind='paused' if pause else 'orphan', paused_reason=pause.get('why'),
                               paused_at=pause.get('at')))
    return {'taking': taking, 'paused': paused, 'queue': ready, 'limit': limit, 'used': len(taking)}


def pre_start_blocker(lay, step, state, *, detailed_by=(), waiting_after=()):
    """待细化步的首条阻塞原因。"""
    if state != 'needs-details':
        return None
    waiting = clarification(lay.reqs.get(step['req']), step['req'])
    if waiting:
        return waiting
    refs = detailed_by or waiting_after
    if refs:
        return dict(refs[0], code='detailed-by' if detailed_by else 'after')
    return {'code': 'details', 'missing': [key for key in ('scope', 'difficulty', 'types') if not step[key]]}


def blocker_data(reason):
    value = dict(reason)
    if reason['code'] == 'overlap':
        value['scope_items'] = [{'machine': path} if repo == P.MACHINE else {'repo': repo, 'path': path}
                                for repo, path in value.pop('items')]
    return value


def blocker_scopes(why):
    return (item for w in why if w['code'] == 'overlap' for item in w['items'])


def reassign_reasons(mark, fact):
    if fact.get('session') in ('busy', 'waiting'):
        return []
    event = fact.get('event') or {}
    error = event.get('kind') == 'error'
    if error and isinstance(event.get('ts'), (int, float)):
        paused_at = L.latest_pause(fact).get('at')
        if paused_at is not None and paused_at >= event['ts']:
            error = False
    failed = mark == 'merge-failed' or any(L.merge_failed(b) for b in fact.get('branches', {}).values())
    return [code for hit, code in ((failed, 'merge-failed'), (error, 'session-error')) if hit]


def step_action(name, state, queued, why, fact, models):
    if state == 'needs-details':
        return {'id': 'detail', 'step': name} if why and why[0]['code'] == 'details' else None
    if queued is None or why:
        return None
    if state == 'ready':
        return {'id': 'start', 'step': name, 'mode': 'take', 'model': M.recommend(models, queued).get('main')}
    if reassign_reasons(queued['mark'], fact):
        return None
    return {'id': 'resume', 'step': name, 'model': M.recommend(models, queued).get('main'),
            'resume_kind': queued['resume_kind'],
            'branches': [{'repo': repo, 'branch': branch} for repo, branch in queued['branches']]}


def evaluate(data, models=None):
    """从同一份事实返回队列、队列阻塞索引和各步骤的评估。"""
    lay, facts, states = (data[key] for key in ('layout', 'facts', 'states'))
    q = queue(lay, facts, states, data['line_limit'])
    queued = {row['step']: row for row in q['queue'] + q['paused']}
    why = {name: row['why'] for name, row in queued.items()}
    claimed = {row['step'] for row in q['taking']}
    detailed_by = L.detailed_by(lay, states)
    models = models or {}
    steps = {}
    for name, (state, _) in states['steps'].items():
        fact = facts.get(name, {})
        reasons = why.get(name, [])
        if state == 'needs-details':
            step = lay.steps[name]
            reasons = [pre_start_blocker(lay, step, state, detailed_by=detailed_by.get(name, ()),
                                         waiting_after=L.waiting_after_refs(lay, step, states))]
        row = queued.get(name)
        action = step_action(name, state, row, reasons, fact, models)
        if row is not None:
            row['ok'] = action is not None
        steps[name] = {'claimed': name in claimed, 'why': reasons, 'action': action,
                       'running': state == 'in-progress' and fact.get('session') == 'busy'}
    return q, why, steps


def work_status(req, rows):
    """由同组步骤的可派动作、会话与阶段选需求行状态。"""
    actions = {}
    for row in rows:
        if action := row['action']:
            actions.setdefault(action['id'], action)
    resume, start = actions.get('resume'), actions.get('start')
    running = next((row for row in rows if row['running']), None)
    marks, states = {row.get('mark') for row in rows}, {row['state'] for row in rows}
    for matched, code, action in (
        (resume, 'ready-to-resume', resume),
        (start, 'ready', start),
        (running, 'running', None),
        ('session-idle' in marks, 'session-idle', None),
        ('paused' in marks, 'paused', None),
        ('ready' in states, 'ready', None),
        ('needs-details' in states, 'needs-details', actions.get('detail')),
        ('merged' in states, 'merged', None),
        (True, 'needs-details', {'id': 'detail', 'req': req} if req else None),
    ):
        if matched:
            return {'status_code': code, 'action': action,
                    'running_step': {key: running[key] for key in ('step', 'name')} if running else None}
