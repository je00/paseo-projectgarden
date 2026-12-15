"""Requirement removal and the inbox, attachment and confirmation rules shared with steps."""
from collections import defaultdict
import json

from . import attachments as A
from . import core as C
from . import inbox
from . import planedit as E
from .commitmsg import MAX_SUBJECT
from .i18n import translator


t = translator(__name__)


def step_row(step):
    return {'step': step['name'], 'name': step['title']}


def blockers(lay, req, steps, started):
    if req['in_done']:
        return [{'code': 'archived', 'steps': []}]
    result = []
    begun = [step_row(lay.steps[name]) for name in sorted(steps)
             if lay.steps[name]['in_done'] or started(lay.steps[name])]
    if begun:
        result.append({'code': 'started-steps', 'steps': begun})
    external = defaultdict(list)
    for name in sorted(steps):
        for dependent in lay.dependents.get(name, ()):
            if dependent not in steps:
                external[dependent].append(name)
    if external:
        result.append({'code': 'external-dependents', 'steps': [
            dict(step_row(lay.steps[name]), after=external[name]) for name in sorted(external)
        ]})
    return result


def inbox_impact(lay, gone):
    delete, unlink = [], []
    for id_, item in sorted(lay.inbox.items()):
        remaining = [target for target in item['blocks'] if target not in gone]
        if len(remaining) == len(item['blocks']):
            continue
        row = {'id': id_, 'kind': item['kind'], 'resolved': item['resolved_at'] is not None, 'prompt': item['prompt']}
        if remaining:
            unlink.append(dict(row, blocks=remaining))
        else:
            delete.append(row)
    return delete, unlink


def preview(lay, ref, started, *, index=None):
    """Return the same language-neutral decision for preview and removal."""
    req = E.found(C.lookup_req, lay, ref)
    name = req['name']
    steps = {step['name'] for step in lay.steps.values() if step['req'] == name}
    blocked = blockers(lay, req, steps, started)
    info = {'req': name, 'name': req['title'], 'ok': not blocked, 'blockers': blocked,
            'steps': [], 'inbox_delete': [], 'inbox_unlink': []}
    if not blocked:
        # Inbox references share a namespace across requirements and steps.
        alive = (lay.reqs.keys() - {name}) | (lay.steps.keys() - steps)
        gone = ({name} | steps) - alive
        info['steps'] = [step_row(lay.steps[step]) for step in sorted(steps)]
        info['inbox_delete'], info['inbox_unlink'] = inbox_impact(lay, gone)
        if index:
            impact = A.removal(lay, index, [req['path'], *(lay.steps[step]['path'] for step in steps)])
            if any(impact.values()):
                info['attachments'] = impact
    return sealed(lay, info)


def sealed(lay, info):
    # Keep the stored request in the revision even when an edit leaves its display text unchanged.
    normalized = json.dumps(info, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    for row in (*info['inbox_delete'], *info['inbox_unlink']):
        row['prompt'] = inbox.prompt_text(lay.inbox[row['id']])
    return dict(info, rev=inbox.revision(normalized))


def inbox_lines(items):
    for item in items:
        state = t('Resolved') if item['resolved'] else t('Pending')
        yield t('  {id} ({state})', id=item['id'], state=state)
        yield from ('    ' + line for line in item['prompt'].split('\n'))
        if 'blocks' in item:
            yield t('    Still linked to {targets}', targets=t(', ').join(item['blocks']))


def describe(info):
    lines = [t('Requirement "{name}" ({req})', name=info['name'], req=info['req'])]
    for blocker in info['blockers']:
        code = blocker['code']
        if code == 'archived':
            lines.append(t('This requirement has been archived.'))
        elif code == 'started-steps':
            lines.append(t('Steps already started or archived:'))
            lines.extend(t('  {name} ({step})', **row) for row in blocker['steps'])
        elif code == 'external-dependents':
            lines.append(t('Steps outside this requirement that depend on its steps:'))
            lines.extend(t('  {name} ({step}) depends on {targets}', name=row['name'], step=row['step'],
                           targets=t(', ').join(row['after'])) for row in blocker['steps'])
    if info['steps']:
        lines.append(t('Steps to delete:'))
        lines.extend(t('  {name} ({step})', **row) for row in info['steps'])
    lines.extend(impact_lines(info))
    if info['ok'] and len(lines) == 1:
        lines.append(t('No linked steps or inbox items to change.'))
    return '\n'.join(lines)


def impact_lines(info):
    if info['inbox_delete']:
        yield t('Inbox items to delete:')
        yield from inbox_lines(info['inbox_delete'])
    if info['inbox_unlink']:
        yield t('Shared inbox items to unlink:')
        yield from inbox_lines(info['inbox_unlink'])
    yield from attachment_lines(info.get('attachments', {}))


def attachment_lines(impact):
    if impact.get('removed'):
        yield t('Attachments to delete:')
        yield from ('  ' + path for path in impact['removed'])
    if impact.get('kept'):
        yield t('Attachments kept because other active pages refer to them:')
        for row in impact['kept']:
            yield t('  {path} ({pages})', path=row['path'], pages=t(', ').join(row['referenced_by']))
    if impact.get('placeholders'):
        yield t('Archived pages to update with removal placeholders:')
        yield from ('  ' + path for path in impact['placeholders'])


def attachment_changes(files, impact):
    removed = set(impact.get('removed', ()))
    return {**dict.fromkeys(removed),
            **{path: A.clean_document(files[path], removed) for path in impact.get('placeholders', ())}}


def show(lay, ref, started, *, index=None, as_json=False):
    info = preview(lay, ref, started, index=index)
    print(json.dumps(info, ensure_ascii=False, indent=2) if as_json else describe(info))


def unlink_blocks(text, blocks):
    """Replace the validated blocks line while keeping the rest of the file byte-for-byte."""
    lines = text.splitlines(keepends=True)
    index = next(i for i, line in enumerate(lines) if line.startswith('blocks: '))
    old = lines[index].rstrip('\r\n')
    lines[index] = 'blocks: [' + ', '.join(blocks) + ']' + lines[index][len(old):]
    return ''.join(lines)


def inbox_changes(files, lay, info):
    changes = {lay.inbox[row['id']]['path']: None for row in info['inbox_delete']}
    for row in info['inbox_unlink']:
        path = lay.inbox[row['id']]['path']
        changes[path] = unlink_blocks(files[path], row['blocks'])
    return changes


def check_confirmation(info, opts, describe, stale_message):
    if not info['ok']:
        raise E.Refuse(describe(info))
    if 'rev' in opts and opts['rev'] != info['rev']:
        raise E.Refuse(stale_message)
    if not opts.get('cascade') and (info.get('steps') or info['inbox_delete'] or info['inbox_unlink']):
        raise E.Refuse(describe(info) + '\n' + t('Repeat with --cascade to confirm these changes.'))


def remove(files, lay, ref, opts, started, *, index=None):
    info = preview(lay, ref, started, index=index)
    check_confirmation(info, opts, describe, t('The removal preview changed. Refresh it before removing the requirement.'))
    name = info['req']
    changes = {lay.reqs[name]['path']: None}
    if name in lay.plan['open']:
        order = [slug for slug in lay.plan['open'] if slug != name]
        changes['PLAN.md'] = E.plan_text(order, lay.reqs)
    changes.update({lay.steps[row['step']]['path']: None for row in info['steps']})
    changes.update(inbox_changes(files, lay, info))

    subject = t('Remove requirement "{title}"', title=info['name'])
    body = ''
    if len('docs(plan): ' + subject) > MAX_SUBJECT:
        subject = t('Remove requirement {slug}', slug=name)
        body = t('Requirement title "{title}"', title=info['name'])
    impact = info.get('attachments', {})
    changes.update(attachment_changes(files, impact))
    return E.Result(changes, subject, body=body, notice='\n'.join(attachment_lines(impact)))
