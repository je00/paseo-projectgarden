"""Assemble the project data protocol from Git and local health history."""
from . import clock, delivery
from . import testduration
from . import words
from .health_reporting import health_summary


def project_data_payload(project, data, groups):
    """Take the last code size sample per local day and include the current health data."""
    by_day = {}
    for point in data['loc']:
        day = clock.local_date(point['ts']).isoformat()
        by_day[day] = {'date': day, **{k: point[k] for k in ('code', 'test', 'doc')}}
    health = health_summary(groups, data['health'] or {}, data['now'])
    for row in health:
        main = data['health_heads'].get(row['repo'], {})
        row.update(head=main.get('head'), head_at=main.get('head_at'))
        machine = data.get('health_machines', {}).get(row['repo'] + '/' + row['name'])
        if machine is not None:
            row['machine'] = machine
    active = [row['latest'] for row in health if row['enabled']]
    health_at = min((run['ts'] for run in active), default=None) if all(active) else None
    test_health = data.get('test_health', 'unset')
    duration = (testduration.daily_series(data['test_points'], data['test_suites'], data['now'], clock.local_date)
                if test_health == 'on' else None)
    last_review_at = data.get('last_review_at')
    return {
        'project': project,
        'no_deploy': data['no_deploy'], 'no_release': data.get('no_release', True),
        'releases': delivery.release_history(data),
        'fetched_at': data['fetched_at'],
        'last_review_date': clock.local_date(last_review_at).isoformat() if last_review_at is not None else None,
        'health_at': health_at,
        'loc': list(by_day.values()),
        'days': [{'date': day, 'step_merges': steps} for day, steps in data['days']],
        'deploys': [{'ts': t, 'commit': sha, 'note': note} for t, sha, note in data['deploys'][-8:][::-1]],
        'health': health,
        'test_health': test_health,
        'test_duration': duration,
        'reminder_details': words.reminder_details(data['reminder_facts']),
    }
