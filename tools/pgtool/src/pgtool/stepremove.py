"""Preview and prepare the removal of an unstarted step."""
import json

from . import attachments as A
from . import core as C
from . import planedit as E
from . import reqremove
from .commitmsg import MAX_SUBJECT
from .i18n import translator


t = translator(__name__)


def blockers(lay, step, started):
    if step['in_done']:
        return [{'code': 'archived', 'steps': []}]
    result = []
    if started(step):
        result.append({'code': 'started', 'steps': []})
    dependents = lay.dependents.get(step['name'])
    if dependents:
        result.append({'code': 'dependents', 'steps': [
            reqremove.step_row(lay.steps[name]) for name in sorted(dependents)
        ]})
    return result


def preview(lay, ref, started, *, index=None):
    step = E.found(C.lookup_step, lay, ref)
    blocked = blockers(lay, step, started)
    info = dict(reqremove.step_row(step), ok=not blocked, blockers=blocked, inbox_delete=[], inbox_unlink=[])
    if not blocked:
        # A requirement with the same slug keeps every inbox link valid.
        gone = {step['name']} - lay.reqs.keys()
        info['inbox_delete'], info['inbox_unlink'] = reqremove.inbox_impact(lay, gone)
        if index:
            impact = A.removal(lay, index, [step['path']])
            if any(impact.values()):
                info['attachments'] = impact
    return reqremove.sealed(lay, info)


def describe(info):
    lines = [t('Step "{name}" ({step})', name=info['name'], step=info['step'])]
    for blocker in info['blockers']:
        code = blocker['code']
        if code == 'archived':
            lines.append(t('This step has been archived.'))
        elif code == 'started':
            lines.append(t('This step has already started.'))
        elif code == 'dependents':
            lines.append(t('Steps that depend on this step:'))
            lines.extend(t('  {name} ({step})', **row) for row in blocker['steps'])
            lines.append(t('Use pg step after to change prerequisites before a step starts. You cannot change archived steps.'))
    lines.extend(reqremove.impact_lines(info))
    if info['ok'] and len(lines) == 1:
        lines.append(t('No linked inbox items or attachments to change.'))
    return '\n'.join(lines)


def show(lay, ref, started, *, index=None, as_json=False):
    info = preview(lay, ref, started, index=index)
    print(json.dumps(info, ensure_ascii=False, indent=2) if as_json else describe(info))


def remove(files, lay, ref, opts, started, *, index=None):
    info = preview(lay, ref, started, index=index)
    reqremove.check_confirmation(info, opts, describe, t('The removal preview changed. Refresh it before removing the step.'))
    name = info['step']
    changes = {lay.steps[name]['path']: None}
    changes.update(reqremove.inbox_changes(files, lay, info))
    impact = info.get('attachments', {})
    changes.update(reqremove.attachment_changes(files, impact))

    subject = t('Remove step "{title}"', title=info['name'])
    body = ''
    if len('docs(plan): ' + subject) > MAX_SUBJECT:
        subject = t('Remove step {slug}', slug=name)
        body = t('Step title "{title}"', title=info['name'])
    return E.Result(changes, subject, body=body, notice='\n'.join(reqremove.attachment_lines(impact)))
