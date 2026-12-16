"""Project unmerged steps into the dependency graph shared by the CLI and board."""
from collections import defaultdict, deque
from itertools import combinations

from . import core as C
from . import layout as L
from . import parse as P
from . import stepstate as S
from . import take as T
from . import words as W
from .i18n import translator

t = translator(__name__)
OPEN_STATES = ('needs-details', 'ready', 'in-progress')


def _prerequisites(lay, states, confirmed):
    detailers = L.detailed_by(lay, states)
    pending = [name for name, step in lay.steps.items()
               if not step['in_done'] and states['steps'][name][0] in OPEN_STATES
               and step['kind'] != 'candidate' and confirmed.get(step['req'], False)]
    parents = {}
    while pending:
        name = pending.pop()
        if name in parents:
            continue
        hard = dict.fromkeys(L.waiting_after(lay.steps[name], states), 'after')
        hard.update((step['step'], 'detailed-by') for step in detailers.get(name, ()))
        parents[name] = hard
        pending.extend(hard.keys() - parents.keys())
    return parents


def _remaining_ancestors(name, parents, assigned):
    """Walk the upstream graph of a step left over from the topological sort."""
    seen = {name}
    todo = list(parents[name])
    while todo:
        ref = todo.pop()
        if ref in seen:
            continue
        seen.add(ref)
        if ref in assigned:
            seen.update(assigned[ref])
        else:
            todo.extend(parents[ref])
    seen.remove(name)
    return seen


def _topology(parents):
    remaining = {step: len(refs) for step, refs in parents.items()}
    dependents = defaultdict(list)
    for step, refs in parents.items():
        for ref in refs:
            dependents[ref].append(step)
    ready = deque(step for step, count in remaining.items() if count == 0)
    waves, ancestors = {}, {}
    while ready:
        step = ready.popleft()
        refs = parents[step]
        waves[step] = 1 + max((waves[ref] for ref in refs), default=0)
        ancestors[step] = set(refs).union(*(ancestors[ref] for ref in refs))
        for dependent in dependents[step]:
            remaining[dependent] -= 1
            if remaining[dependent] == 0:
                ready.append(dependent)
    for step in parents.keys() - waves.keys():
        ancestors[step] = _remaining_ancestors(step, parents, ancestors)
    return waves, ancestors


def _scopes(steps, lay):
    scopes = {}
    for step in steps:
        try:
            scope = C.layout_scope(lay.steps[step])
        except ValueError:
            continue
        if scope:
            scopes[step] = scope
    return scopes


def _live_pairs(queue, blockers):
    holders = {row['step'] for row in queue['taking']}
    return {frozenset((step, reason['step']))
            for step, reasons in blockers.items() if all(reason['code'] not in ('clarify', 'after') for reason in reasons)
            for reason in reasons if reason['code'] == 'overlap' and reason['step'] in holders}


def _overlaps(scopes, waves, ancestors, live):
    for a, b in combinations(sorted(scopes), 2):
        if a in ancestors[b] or b in ancestors[a]:
            continue
        pairs = P.scope_overlaps(scopes[a], scopes[b])
        items = list(dict.fromkeys(max(pair, key=lambda item: len(item[1])) for pair in pairs))
        if items:
            yield {'steps': [a, b], 'same_wave': a in waves and waves[a] == waves.get(b),
                   'live_blocking': frozenset((a, b)) in live,
                   'items': S.blocker_data({'code': 'overlap', 'items': items})['scope_items']}


def _adjacent(steps, peers, priority):
    """Prefer a same-wave overlap partner for the next row within its priority."""
    for i in range(len(steps) - 1):
        neighbors = peers.get(steps[i], ())
        if not neighbors:
            continue
        next_priority = priority[steps[i + 1]]
        for j in range(i + 1, len(steps)):
            if priority[steps[j]] != next_priority:
                break
            if steps[j] in neighbors:
                steps.insert(i + 1, steps.pop(j))
                break


def _groups(ordered, parents, waves, overlaps, priority):
    linked = {step for step, refs in parents.items() if refs}
    linked.update(ref for refs in parents.values() for ref in refs)
    peers = defaultdict(set)
    for overlap in overlaps:
        a, b = overlap['steps']
        if overlap['same_wave'] or overlap['live_blocking']:
            linked.update((a, b))
        if overlap['same_wave']:
            peers[a].add(b)
            peers[b].add(a)

    independent, by_wave, cycle = [], defaultdict(list), []
    for step in ordered:
        if step not in waves:
            cycle.append(step)
        elif step in linked:
            by_wave[waves[step]].append(step)
        else:
            independent.append(step)
    for steps in by_wave.values():
        _adjacent(steps, peers, priority)
    return independent, sorted(by_wave.items()), cycle


def _edges(steps, parents, waves, ancestors):
    order = {step: i for i, step in enumerate(steps)}
    for step in steps:
        refs = parents[step]
        # Preserve the original constraints where no topological wave is assignable.
        redundant = set().union(*(ancestors[ref] for ref in refs)) if step in waves else set()
        for ref in sorted(refs.keys() - redundant, key=order.__getitem__):
            yield {'from': ref, 'to': step, 'kind': refs[ref]}


def build(data, req=None, *, scheduling=None):
    """Build the project graph, optionally retaining one requirement and its ancestors."""
    queue, blockers, _ = S.evaluate(data) if scheduling is None else scheduling
    lay, states = data['layout'], data['states']
    cells = states['steps']
    confirmed = {None: True, **{key: bool(row['confirmed']) for key, row in lay.reqs.items()}}
    parents = _prerequisites(lay, states, confirmed)
    waves, ancestors = _topology(parents)
    overlaps = list(_overlaps(_scopes(parents, lay), waves, ancestors, _live_pairs(queue, blockers)))
    startable = {row['step'] for row in queue['queue'] if row['ok']}
    priority = {step: 0 if cells[step][0] == 'in-progress' else 1 if step in startable else 2 for step in parents}
    req_order = {key: i for i, key in enumerate(C.req_order(lay))}
    ordered = sorted(parents, key=lambda step: (priority[step], req_order.get(lay.steps[step]['req'], len(req_order)), step))
    independent, by_wave, cycle = _groups(ordered, parents, waves, overlaps, priority)

    if req is not None:
        own = {step for step in parents if lay.steps[step]['req'] == req}
        keep = own.union(*(ancestors[step] for step in own))
        independent = [step for step in independent if step in keep]
        by_wave = [(wave, [step for step in steps if step in keep]) for wave, steps in by_wave]
        cycle = [step for step in cycle if step in keep]
        overlaps = [row for row in overlaps if keep.issuperset(row['steps'])]

    nodes = []
    order = independent + [step for _, steps in by_wave for step in steps] + cycle
    for step in order:
        row = L.step_ref(lay.steps[step])
        state, mark = cells[step]
        codes = list(dict.fromkeys(reason['code'] for reason in blockers.get(step, ())))
        nodes.append(dict(row, req_confirmed=confirmed.get(row['req'], False), state=state, mark=mark,
                          startable=step in startable, blocker_codes=codes, wave=waves.get(step)))
    represented = {row['req'] for row in nodes}
    requirements = [{'req': key, 'title': lay.reqs[key]['title'] or key, 'confirmed': confirmed[key]}
                    for key in req_order if key in represented]
    return {'seats': {key: queue[key] for key in ('used', 'limit')}, 'requirements': requirements,
            'independent': independent, 'waves': [{'wave': wave, 'steps': steps} for wave, steps in by_wave if steps],
            'cycle': cycle, 'nodes': nodes, 'edges': list(_edges(order, parents, waves, ancestors)), 'overlaps': overlaps}


def render(graph, blockers, *, req_title=None):
    """Render the graph in the terminal language using the same blocker text as pg next."""
    nodes = {row['step']: row for row in graph['nodes']}
    requirements = {row['req']: row['title'] for row in graph['requirements']}
    incoming = defaultdict(list)
    for edge in graph['edges']:
        incoming[edge['to']].append((edge['from'], edge['kind']))
    paths = [[(item.get('repo'), item.get('path', item.get('machine'))) for item in row['items'][:3]]
             for row in graph['overlaps']]
    scopes = [item for items in paths for item in items]
    scopes.extend(item for step in nodes for item in S.blocker_scopes(blockers.get(step, ())))
    scope_names = T.scope_names(scopes)
    label = {step: t('"{name}" [{step}]', **row) for step, row in nodes.items()}

    def rows(steps):
        for step in steps:
            node = nodes[step]
            title = requirements.get(node['req'], node['req'])
            name = t('{step} ({requirement})', step=label[step], requirement=title) if title else label[step]
            state = [W.word('step', node['state'])]
            if node['mark']:
                state.append(W.word('mark', node['mark']))
            if node['startable']:
                state.append(T.t('Ready to start'))
            reasons = blockers.get(step, ())
            if not node['req_confirmed'] and not any(reason['code'] == 'clarify' for reason in reasons):
                state.append(T.why_text({'code': 'clarify', 'name': title}, scope_names))
            state.extend(T.why_text(reason, scope_names) for reason in reasons)
            yield '  - ' + name + ' · ' + ' · '.join(state)
            for ref, kind in incoming[step]:
                template = '      Prerequisite {step} (defines details)' if kind == 'detailed-by' else '      Prerequisite {step}'
                yield t(template, step=label[ref])

    lines = [t('Dependency graph'),
             t('Parallel steps {used}/{limit} · Ready to start {ready} · Action needed {waiting}', **graph['seats'],
               ready=sum(row['startable'] for row in nodes.values()),
               waiting=sum(row['mark'] == 'action-needed' for row in nodes.values()))]
    if req_title is not None:
        lines.append(t('Showing "{requirement}" and its upstream prerequisites', requirement=req_title))
    if not nodes:
        lines.append(t('No steps to show.'))
    if graph['independent']:
        lines.append(t('Independent steps ({count}) · No prerequisites, dependents, or same-wave or live overlaps',
                       count=len(graph['independent'])))
        lines.extend(rows(graph['independent']))
    for wave in graph['waves']:
        lines.append(t('Wave {wave} ({count})', wave=wave['wave'], count=len(wave['steps'])))
        lines.extend(rows(wave['steps']))
    if graph['cycle']:
        lines.append(t('A dependency cycle blocks these steps. Run pg plan check.'))
        lines.extend(rows(graph['cycle']))
    if graph['overlaps']:
        lines.append(t('Scope overlaps ({count})', count=len(graph['overlaps'])))
    for row, items in zip(graph['overlaps'], paths):
        a, b = row['steps']
        if row['live_blocking']:
            kind = t('Active overlap')
        elif row['same_wave']:
            kind = t('Same-wave overlap')
        else:
            kind = t('Potential overlap') if None in (nodes[a]['wave'], nodes[b]['wave']) else t('Potential cross-wave overlap')
        scope = t(', ').join(scope_names[item] for item in items)
        if len(row['items']) > len(items):
            scope += t(' ({count} scope items in total)', count=len(row['items']))
        lines.append('  - ' + ' · '.join((label[a] + ' × ' + label[b], kind, scope)))
    return '\n'.join(lines)
