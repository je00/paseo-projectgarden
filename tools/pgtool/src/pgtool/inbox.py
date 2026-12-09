"""Inbox Markdown, item identity, and the language-neutral item protocol."""
from collections import defaultdict
import datetime
import hashlib
import re

from . import inboxcard, parse
from .i18n import translator, using


t = translator(__name__)


HEADINGS = {'en': ('Request', 'Response'), 'zh': ('事项', '答复')}
KINDS = ('ask', 'todo')
REQUIRED_KEYS = ('name', 'kind', 'created')
RESOLUTION_KEYS = ('resolved_at', 'prompt_sha')
KEYS = (*REQUIRED_KEYS, 'blocks', 'created_at', *RESOLUTION_KEYS)
ACTIONS = {'ask': 'inbox-respond', 'todo': 'inbox-done'}
LEVEL_TWO = re.compile(r'^ {0,3}##(?:[ \t]+(.*)|$)')
STAMP = re.compile(r'\d{4}-\d{2}-\d{2}T\d{2}:[0-5]\d:[0-5]\d(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)')
DIGEST = re.compile(r'[0-9a-f]{12}')


def path(name, resolved=False):
    return ('inbox/resolved/' if resolved else 'inbox/') + name + '.md'


def revision(text):
    return hashlib.sha1(text.encode('utf-8')).hexdigest()[:12]


def timestamp(value):
    if value is not None and STAMP.fullmatch(value):
        try:
            return int(datetime.datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp())
        except ValueError:
            pass
    return None


def normalized(text):
    """Keep all text on and between the first and last nonblank lines."""
    lines = text.replace('\r\n', '\n').replace('\r', '\n').split('\n')
    start, end = 0, len(lines)
    while start < end and not lines[start].strip():
        start += 1
    while end > start and not lines[end - 1].strip():
        end -= 1
    return '\n'.join(lines[start:end])


def _part(line, in_code):
    if not in_code and (heading := LEVEL_TWO.fullmatch(line)):
        return (heading[1] or '').strip().casefold()
    return None


def prompt_problem(prompt):
    fence = ''
    for line, in_code, fence in parse.markdown_lines(prompt):
        if _part(line, in_code) is not None:
            return 'heading'
    return 'fence' if fence else None


def read_body(body, resolved, kind):
    """Read the request, then keep everything after the response heading."""
    prompt, language, fence = [], None, ''
    response, response_language, extra_heading = None, None, False
    lines = parse.markdown_lines(body)
    for line, in_code, fence in lines:
        if (heading := _part(line, in_code)) is None:
            if language is not None:
                prompt.append(line)
            elif line.strip():
                return {}, ['bad-sections']
            continue
        if language is None:
            language = next((lang for lang, titles in HEADINGS.items() if titles[0].casefold() == heading), None)
            if language is None:
                return {}, ['bad-sections']
            continue
        response_language = next((lang for lang, titles in HEADINGS.items() if titles[1].casefold() == heading), None)
        if not resolved or response_language is None:
            extra_heading = True
            prompt.append(line)
            continue
        response = normalized('\n'.join(line for line, _, _ in lines))
        break
    if language is None:
        return {}, ['bad-sections']
    prompt = normalized('\n'.join(prompt))
    fields = {'prompt': prompt, 'response': response, 'language': language, 'questions': None, 'answers': None}
    mixed = ['mixed-sections'] if response is not None and language != response_language else []
    if inboxcard.has_questions(prompt):
        return _read_card(fields, mixed, resolved, kind)
    if fence or extra_heading:
        return {}, ['bad-sections']
    problems = ['empty-section' for part in (prompt, response) if part == '']
    if resolved and kind == 'ask' and response is None:
        problems.append('missing-response')
    return fields, problems + mixed


def _read_card(fields, problems, resolved, kind):
    if kind != 'ask':
        return fields, [*problems, 'bad-questions']
    try:
        fields['questions'] = inboxcard.read_questions(fields['prompt'])
    except inboxcard.InvalidCard:
        return fields, [*problems, 'bad-questions']
    if resolved:
        try:
            fields['answers'] = inboxcard.read_answers(fields['response'], fields['questions'])
        except inboxcard.InvalidCard:
            problems.append('bad-answers')
    return fields, problems


def read_item(path, text, props, body, *, resolved, date_ok, short_ok):
    """Read inbox fields after generic frontmatter validation."""
    kind, created, created_at = (props.get(key) for key in ('kind', 'created', 'created_at'))
    blocks = props['blocks']
    stamp = timestamp(props.get('resolved_at'))
    digest = props.get('prompt_sha')
    codes = []
    if kind is not None and kind not in KINDS:
        codes.append('bad-kind')
    if created is not None and not date_ok(created):
        codes.append('bad-created')
    if 'created_at' in props and timestamp(created_at) is None:
        codes.append('bad-created_at')
    if any(not short_ok(ref) for ref in blocks):
        codes.append('bad-blocks')
    if 'resolved_at' in props and (not resolved or stamp is None):
        codes.append('bad-resolved_at')
    if 'prompt_sha' in props and (not resolved or digest is None or not DIGEST.fullmatch(digest)):
        codes.append('bad-prompt_sha')
    fields, body_codes = read_body(body, resolved, kind)
    if resolved and fields.get('prompt') and digest and DIGEST.fullmatch(digest):
        if digest != revision(fields['prompt']):
            codes.append('stale-response')
    item = {**fields, 'id': props.get('name'), 'kind': kind, 'created': created, 'blocks': blocks,
            'resolved_at': stamp, 'rev': revision(text), 'path': path}
    if created_at is not None:
        item['created_at'] = created_at
    return item, [*codes, *body_codes]


def document(item, language, resolved_at=None):
    """Render a pending or resolved file from normalized content."""
    prompt_heading, response_heading = HEADINGS[language]
    props = [f"name: {item['id']}", f"kind: {item['kind']}"]
    if item['blocks']:
        props.append('blocks: [' + ', '.join(item['blocks']) + ']')
    props.append(f"created: {item['created']}")
    if 'created_at' in item:
        props.append(f"created_at: {item['created_at']}")
    if resolved_at is not None:
        props.extend([f'resolved_at: {resolved_at}', 'prompt_sha: ' + revision(item['prompt'])])
    lines = ['---', *props, '---', '', '## ' + prompt_heading, '', item['prompt']]
    if resolved_at is not None and item.get('response'):
        lines.extend(['', '## ' + response_heading, '', item['response']])
    return '\n'.join(lines) + '\n'


def related(items, *targets):
    return [item for item in items if any(target in item['blocks'] for target in targets)]


def entries(lay, *, resolved=False):
    items = (item for item in lay.inbox.values() if (item['resolved_at'] is not None) == resolved)
    if resolved:
        return sorted(items, key=lambda item: (-item['resolved_at'], item['id']))

    def pending_key(item):
        stamp = timestamp(item.get('created_at'))
        return item['created'], stamp is not None, stamp or 0, item['id']

    return sorted(items, key=pending_key)


def prompt_text(item):
    if card := item.get('questions'):
        return inboxcard.prompt_text(card, item['language'])
    return item['prompt']


def protocol(lay, item):
    refs = []
    for target in item['blocks']:
        if req := lay.reqs.get(target):
            refs.append({'req': target, 'step': None, 'name': req['title'] or target})
        if step := lay.steps.get(target):
            refs.append({'req': step['req'], 'step': target, 'name': step['title'] or target})
    row = {key: item[key] for key in ('id', 'kind', 'blocks', 'created', 'rev', 'prompt', 'response', 'resolved_at')}
    row['refs'] = refs
    if card := item['questions']:
        reply = item['answers']
        row.update(prompt=prompt_text(item), questions=card, answers=reply)
        if reply is not None:
            row['response'] = inboxcard.response_text(card, reply, item['language'])
    return row


def title(row):
    card = row.get('questions')
    return (card['title'].replace('\r', '\n') if card else row['prompt']).split('\n', 1)[0]


def card_lines(row, language):
    prompt_heading, response_heading = HEADINGS[language]
    with using(language):
        targets = t(', ').join(dict.fromkeys(ref['name'] for ref in row['refs']))
        status = t('Status: Pending')
        if row['resolved_at'] is not None:
            at = datetime.datetime.fromtimestamp(row['resolved_at'], datetime.timezone.utc)
            status = t('Status: Resolved ({at})', at=at.isoformat(timespec='seconds'))
        lines = [t('Revision: {rev}', rev=row['rev']), t('Kind: ask (Question Card) · Blocks: [{targets}]', targets=targets),
                 status, '', '## ' + prompt_heading, '', row['prompt']]
        if row['response'] is not None:
            lines.extend(['', '## ' + response_heading, '', row['response']])
    return lines


def board_pending(pending, reqs, steps):
    """Group pending items by the requirements and startable steps they affect."""
    linked = defaultdict(set)
    blocked = defaultdict(dict)
    for req in reqs:
        linked[req['id']].add(req['id'])
    for req_id, rows in steps.items():
        for step in rows:
            refs = [step['step']]
            linked[step['step']].add(req_id)
            if req_id is not None:
                refs.append(req_id)
            if step['state'] in ('in-progress', 'ready'):
                for ref in refs:
                    blocked[ref][step['step']] = {'step': step['step'], 'name': step['name'], 'req': req_id}

    urgent, nonurgent = defaultdict(list), defaultdict(list)
    blocked_items, project_nonurgent = {}, []
    for item in pending:
        refs = item['blocks']
        hits = {n: step for ref in refs for n, step in blocked.get(ref, {}).items()}
        if hits:
            blocked_items[item['id']] = [hits[n] for n in sorted(hits)]
            for req in {step['req'] for step in hits.values()}:
                urgent[req].append(item)
        else:
            project_nonurgent.append(item)
            for req in {req for ref in refs for req in linked.get(ref, ())}:
                nonurgent[req].append(item)
    return urgent, nonurgent, project_nonurgent, blocked_items


def resolved_lines(items, *, step=False):
    """Quote complete requests and outcomes for a step or the planning session."""
    if not items:
        return []
    if step:
        intro = t("Use these answers or completed actions as written. Follow the Owner's words if the step file differs. Leave the items for the planning session.")
    else:
        intro = t('After recording each outcome in the requirement page or step file, run pg inbox rm <slug> --rev <revision>.')
    lines = ['', t('## To digest'), '', intro]
    for item in items:
        heading = '- ' + item['id'] if step else t('- {slug} (revision {rev})', slug=item['id'], rev=item['rev'])
        lines.extend(['', heading, '', t('Request')])
        lines.extend('> ' + line for line in item['prompt'].split('\n'))
        lines.extend(['', t('Response') if item['response'] else t('Marked done')])
        if item['response']:
            lines.extend('> ' + line for line in item['response'].split('\n'))
    return lines
