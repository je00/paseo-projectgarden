"""Summarize the steps awaiting deployment in each project."""
from collections import Counter


def build(requirements, fixes, rows, *, no_deploy, stage_order):
    """Keep requirement and step order from the project details and stages from the timeline."""
    groups = []
    counts = Counter()
    if not no_deploy:
        stages = {row.get('req'): row['stage'] for row in rows if row['kind'] in ('requirement', 'fix')}
        sources = [(req['req'], req['title'], req['steps']) for req in requirements]
        sources.append((None, None, fixes))
        for req, title, steps in sources:
            pending = [{key: step[key] for key in ('step', 'name', 'req')}
                       for step in steps if step['state'] == 'merged' and not step['no_deploy']]
            if pending:
                stage = stages.get(req, 'deliver')
                groups.append({'req': req, 'title': title, 'stage': stage, 'steps': pending})
                counts[stage] += len(pending)
    total = sum(counts.values())
    outside_stages = [stage for stage in stage_order if stage != 'deploy' and counts[stage]]
    return {'total': total, 'outside': total - counts['deploy'], 'outside_stages': outside_stages, 'groups': groups}
