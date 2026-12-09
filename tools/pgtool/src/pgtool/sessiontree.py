"""Fold subagent activity into the root session before project matching."""
from collections import defaultdict


def _roots(parents):
    """Resolve each child to its root, or None for a chain that reaches a cycle."""
    roots = {}
    for child in parents:
        current, seen = child, set()
        while current in parents and current not in roots and current not in seen:
            seen.add(current)
            current = parents[current]
        roots.update(dict.fromkeys(seen, None if current in seen else roots.get(current, current)))
    return roots


def _paseo_activity(session, descendants):
    updated_at = max((row['updated_at'] for row in (session, *descendants) if row['updated_at'] is not None), default=None)
    result = dict(session, updated_at=updated_at)
    if 'waiting' in session:
        return result
    pending = max((row for row in descendants if 'waiting' in row),
                  key=lambda row: (row['updated_at'] or 0, row['id']), default=None)
    if pending is not None:
        result.update(busy=False, waiting=pending['waiting'], reply_id=pending['id'], reply_name=pending['name'] or session['name'])
    else:
        result['busy'] = session['busy'] or any(row['busy'] for row in descendants)
    return result


def aggregate_paseo(sessions):
    parents = {}
    for sid, session in sessions.items():
        labels = session['labels']
        if session['archived'] or labels.get('pg.plugin') == 'projectgarden':
            continue
        parent = labels.get('paseo.parent-agent-id')
        if isinstance(parent, str) and parent in sessions and not sessions[parent]['archived']:
            parents[sid] = parent

    roots = _roots(parents)
    descendants = defaultdict(list)
    for sid, root in roots.items():
        if root is not None and sessions[sid]['state'] != 'closed':
            descendants[root].append(sessions[sid])
    return {sid: _paseo_activity(session, descendants[sid]) if sid in descendants else session
            for sid, session in sessions.items() if roots.get(sid) is None}


def aggregate_codex(threads, parents):
    main_threads = {sid: dict(row) for sid, row in threads.items() if sid not in parents}
    for sid, root_id in _roots(parents).items():
        root = main_threads.get(root_id)
        if root is not None:
            child = threads[sid]
            root['busy'] = root['busy'] or child['busy']
            root['last_at'] = max(root['last_at'], child['last_at'])
    return list(main_threads.values())
