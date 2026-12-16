"""Summarize the steps awaiting deployment in each project."""
from collections import Counter


def build(requirements, fixes, rows, *, no_deploy, stage_order, stage_name='deploy'):
    """Keep requirement and step order from the project details and stages from the timeline."""
    groups = []
    counts = Counter()
    if not no_deploy:
        stages = {row.get('req'): row['stage'] for row in rows if row['kind'] in ('requirement', 'fix')}
        sources = [(req['req'], req['title'], req['steps']) for req in requirements]
        sources.append((None, None, fixes))
        for req, title, steps in sources:
            pending = [{key: step[key] for key in ('step', 'name', 'req')}
                       for step in steps if step['awaiting'] == stage_name and
                       (stage_name == 'release' or not step['no_deploy'])]
            if stage_name == 'release':
                targets = {s['step']: s['releases'] for s in steps}
                for step in pending:
                    step['targets'] = targets[step['step']]
            if pending:
                stage = stages.get(req, 'deliver')
                groups.append({'req': req, 'title': title, 'stage': stage, 'steps': pending})
                counts[stage] += len(pending)
    total = sum(counts.values())
    outside_stages = [stage for stage in stage_order if stage != stage_name and counts[stage]]
    return {'total': total, 'outside': total - counts[stage_name], 'outside_stages': outside_stages, 'groups': groups}
