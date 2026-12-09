"""Retain clean test timings for main and project them onto local calendar days."""
import datetime
import json
import os
from collections import defaultdict

from . import oscompat as OS
from . import data_paths as D
from . import githistory as G
from . import health as H, health_runner as R, health_times as T


VERSION = 1


def read(state):
    """Read the last atomically replaced duration history."""
    return (_read_cache(D.checked_path(state, D.TEST_DURATION)) or {}).get('points', {})


def _read_cache(path):
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (FileNotFoundError, ValueError):
        return {}
    if isinstance(data, dict) and data.get('version') == VERSION:
        return {key: data[key] for key in ('points', 'suite_trees') if isinstance(data.get(key), dict)}
    return None


def merge_points(previous, repo, first_parent, runs, ratios):
    """Import each clean run at the closest matching first-parent commit."""
    trees = defaultdict(list)
    for sha, fingerprints, stamp in first_parent:
        for name, tree in fingerprints.items():
            trees[name, tree].append((sha, stamp))

    overlaps = {run['id'] for run in runs if run.get('version') == 2 and run.get('overlap') and 'id' in run}
    updated, seen = dict(previous), {}
    for key, points in previous.items():
        if key.rpartition('/')[0] != repo:
            continue
        kept = {sha: point for sha, point in points.items() if point['run'] not in overlaps}
        if kept:
            updated[key] = kept
            seen[key] = {point['run'] for point in kept.values()}
        else:
            del updated[key]

    for run in runs:
        if run.get('version') != 2 or run.get('dirty') or run.get('overlap') or T.busy(run):
            continue
        measured, ident = run['at'], run['id']
        for name, cpu in run.get('cpu_totals', {}).items():
            matches = trees.get((name, run.get('suite_tree', {}).get(name)))
            ratio = ratios.get(name)
            if not matches or not T.number(ratio) or ratio <= 0 or not T.number(cpu) or cpu < 0:
                continue
            sha, stamp = min(matches, key=lambda entry: abs(entry[1] - measured))
            key = f'{repo}/{name}'
            if ident in seen.get(key, ()):
                continue
            points = updated.setdefault(key, {})
            old = points.get(sha)
            if old is None or (measured, ident) > (old['measured'], old['run']):
                points[sha] = {'at': stamp, 'cpu': cpu, 'ratio': ratio, 'run': ident, 'measured': measured}
    return updated


def matching_window(commits, oldest):
    preceding = max((row for row in commits if row[1] < oldest), key=lambda row: row[1], default=None)
    return [row for row in commits if row[1] >= oldest or row == preceding]


def refresh(state, repo, directory, head, runs, machine, *, head_trees=None):
    """Merge the current timing window into the local history under its own lock."""
    if not runs:
        return
    log = G.git(directory, 'log', '--first-parent', '--no-show-signature', '--no-notes', '--format=%H %ct', head)
    commits = [(sha, int(at)) for sha, at in (line.split() for line in log.splitlines())]
    window = matching_window(commits, min(run['at'] for run in runs))
    ratios = {name: suite['ratio'] for name, suite in machine['suites'].items()}
    os.makedirs(state, exist_ok=True)
    path = D.checked_path(state, D.TEST_DURATION)
    with OS.open_lock(D.checked_path(state, D.TEST_DURATION + '.lock')) as lock:
        OS.lock_file(lock)
        cached = _read_cache(path)
        if cached is None:
            return
        trees = dict(cached.get('suite_trees', {}))
        if head_trees is not None:
            trees.setdefault(head, head_trees)
        for sha, _ in window:
            if sha not in trees:
                try:
                    group = H.standard_at(directory, sha)
                except (H.Usage, ValueError):
                    group = None
                trees[sha] = R.trees_at(directory, sha, group['suites'] if group else [])
        first_parent = [(sha, trees[sha], at) for sha, at in window]
        updated = {'points': merge_points(cached.get('points', {}), repo, first_parent, runs, ratios), 'suite_trees': trees}
        if cached != updated:
            T.write_json(str(path), {'version': VERSION, **updated})


def daily_series(points, suites, now, date_of):
    """Take the last main commit per suite and day, carrying each value through gaps."""
    today = date_of(now)
    columns = []
    for suite in suites:
        daily = {}
        runs = points.get(suite['key'], {}).values()
        for point in sorted(runs, key=lambda p: (p['at'], p['measured'], p['run'])):
            if point['at'] <= now:
                daily[date_of(point['at'])] = round(point['cpu'] / point['ratio'], 1)
        columns.append(daily)

    day = min((day for column in columns for day in column), default=None)
    out = {'suites': [{'repo': s['repo'], 'name': s['name']} for s in suites], 'days': []}
    if day is None:
        return dict(out, status='uncalibrated' if any(s['ratio'] is None for s in suites) else 'empty')
    values = [None] * len(suites)
    while day <= today:
        values = [column.get(day, previous) for column, previous in zip(columns, values)]
        out['days'].append({'date': day.isoformat(), 'seconds': values})
        day += datetime.timedelta(days=1)
    return dict(out, status='ok')
