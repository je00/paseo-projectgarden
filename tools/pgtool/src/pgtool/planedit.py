# -*- coding: utf-8 -*-
"""改新布局的文字。输入、输出都是相对计划仓 的文件；git 事实和提交由 planwrite.py 提供。"""
from dataclasses import dataclass, field
from datetime import datetime, timezone
import re

from . import core as C
from . import inbox, inboxcard
from . import layout as L
from . import parse as P
from .i18n import translator


t = translator(__name__)
legacy = translator(__name__, fixed='zh')


DEFAULT_SKILL = 'grill-with-docs'

USAGES = {
    'req add': '<slug> "<title>" (--original "<original text>" | --from-idea <id> [--from-idea <id> ...]) [--from owner|session] [--who "<session>"]',
    'req confirm': '<requirement> [--skill <skill>] [--on YYYY-MM-DD]',
    'req order': '<requirement> [--before <requirement>|--after <requirement>]',
    'req rename': '<requirement> "<new title>"',
    'req who': '<requirement> [--who "<session>"]',
    'req body': '<requirement> [--file <path>]',
    'req rm': '<requirement> --why "<reason>" [--cascade] [--rev <revision>]',
    'step add': '<slug> "<title>" (--req <requirement>|--fix|--candidate) --difficulty <difficulty> --type <type> --hit <number> [--scope <scope>] [--repo <label>] [--after <dependency[,dependency]> …] [--text "<intent>"] [--evidence "<verbatim text>"]',
    'step detail': '<step> --difficulty <difficulty> --type <type> --hit <number>',
    'step after': '<step> (<dependency> … | --clear)',
    'step scope': '<step> <scope> …',
    'step repos': '<step> <repository label> …',
    'step unbranch': '<step> <branch> [--repo <label>] --why "<reason>"',
    'step triage': '<candidate> --suggest <promote|fix> --why "<reason>"',
    'step move': '<step> (--req <requirement>|--fix|--candidate)',
    'step rename': '<step> "<new title>"',
    'step body': '<step> [--file <path>]',
    'step rm': '<step> --why "<reason>"',
    'inbox add': '<slug> --kind <ask|todo> [--blocks <slug,slug>] [--text "<line>" | --file <path> | --questions <path|->]',
    'inbox respond': '<slug> [--rev <revision>] [--text "<line>" | --file <path> | --answers <path|->]',
    'inbox done': '<slug> [--rev <revision>] [--text "<line>" | --file <path>]',
    'inbox edit': '<slug> [--rev <revision>] [--text "<line>" | --file <path> | --answers <path|->]',
    'inbox reopen': '<slug> [--rev <revision>]',
    'inbox rm': '<slug> (--rev <revision> | --why "<reason>")',
    'idea add': '["<text>"]',
    'idea edit': '<id> ["<text>"]',
    'idea order': '',
    'idea rm': '<id>',
    'plan tidy': '',
}
IDEA_TEXT_POSITIONS = {'idea add': 0, 'idea edit': 1}
POSITIONS = {'req add': 2, 'req rename': 2, 'step add': 2, 'step rename': 2, 'step unbranch': 2,
             'idea order': 0, 'plan tidy': 0}
OPTIONS = {
    'req add': ('original', 'from-idea', 'from', 'who'),
    'req confirm': ('on', 'skill'),
    'req order': ('before', 'after'),
    'req who': ('who',),
    'req body': ('file',),
    'req rm': ('cascade', 'rev', 'preview', 'json'),
    'step add': ('req', 'fix', 'candidate', 'text', 'repo', 'scope', 'after', 'difficulty', 'type', 'hit',
                 'evidence'),
    'step detail': ('difficulty', 'type', 'hit'),
    'step after': ('clear',),
    'step unbranch': ('repo',),
    'step triage': ('suggest',),
    'step move': ('req', 'fix', 'candidate'),
    'step body': ('file',),
    'inbox add': ('kind', 'blocks', 'text', 'file', 'questions'),
    'inbox done': ('rev', 'text', 'file'),
    **{op: ('rev', 'text', 'file', 'answers') for op in ('inbox respond', 'inbox edit')},
    'inbox reopen': ('rev',),
    'inbox rm': ('rev',),
}
FLAGS = {'fix', 'candidate', 'dry-run', 'clear', 'cascade', 'preview', 'json'}
MULTI = {'repo', 'scope', 'type', 'blocks', 'from-idea'}


class Refuse(Exception):
    pass


@dataclass
class Result:
    changes: dict
    subject: str
    moved: list = field(default_factory=list)
    closed: list = field(default_factory=list)
    branches: list = field(default_factory=list)
    left_docs: list = field(default_factory=list)
    output: str = ''
    notice: str = ''
    body: str = ''


def usage(op):
    if op == 'req rm':
        return (t('Usage: pg {command} {arguments} [--dry-run]', command=op, arguments=t(USAGES[op]))
                + '\n' + t('       pg req rm <requirement> --preview [--json]')
                + '\n' + t('Use --preview to list the impact and --cascade to confirm linked changes.'))
    if op == 'inbox add':
        return (t('Usage: pg {command} {arguments} [--dry-run]', command=op, arguments=t(USAGES[op]))
                + '\n' + t('Use ask for a question or decision, and todo for something the Owner must do in person.'))
    if op in IDEA_TEXT_POSITIONS:
        return (t('Usage: pg {command} {arguments} [--dry-run]', command=op, arguments=t(USAGES[op]))
                + '\n' + t('Omit the text to read the full body from standard input.'))
    if op == 'idea order':
        return t('Usage: pg idea order [--dry-run]\nRead idea IDs from standard input, one per line.')
    if op.startswith(('inbox ', 'idea ')) or '--why' in USAGES[op]:
        return t('Usage: pg {command} {arguments} [--dry-run]', command=op, arguments=t(USAGES[op]))
    help_text = t('Usage: pg {command} {arguments} [--dry-run] [--why "<reason>"]', command=op, arguments=t(USAGES[op]))
    if op == 'step add':
        help_text += '\n' + t('--evidence appends verbatim text to the body.')
    if op == 'step move':
        help_text += '\n' + t('Moving a candidate to a fix or requirement requires --why.')
    return help_text


def parse_args(argv):
    """只收这条命令认识的选项。"""
    op = ' '.join(argv[:2])
    if op not in USAGES:
        raise Refuse(t('Unknown command "pg {command}"', command=op))
    pos, opts = [], {}
    args = iter(argv[2:])
    common = ('dry-run',) if op.startswith('idea ') else ('dry-run', 'why')
    for token in args:
        if not token.startswith('--'):
            pos.append(token)
            continue
        key, equals, inline = token[2:].partition('=')
        accepted = OPTIONS.get(op, ()) + common
        if key not in accepted or (equals and key != 'evidence'):
            raise Refuse(t('{command} does not accept {option}. {usage}', command=op, option=token, usage=usage(op)))
        val = inline
        if not equals:
            val = True if key in FLAGS else next(args, None)
            if val is None or isinstance(val, str) and val.startswith('--'):
                raise Refuse(t('{option} requires a value. {usage}', option=token, usage=usage(op)))
        if key in MULTI or (op == 'step add' and key == 'after'):
            opts.setdefault(key, []).append(val)
        elif key in opts:
            raise Refuse(t('Specify {option} only once. {usage}', option=token, usage=usage(op)))
        else:
            opts[key] = val
    if op == 'step after':
        valid = len(pos) == 1 if opts.get('clear') else len(pos) >= 2
    elif op in ('step scope', 'step repos'):
        valid = len(pos) >= 2
    elif op in IDEA_TEXT_POSITIONS:
        start = IDEA_TEXT_POSITIONS[op]
        valid = start <= len(pos) <= start + 1
    else:
        valid = len(pos) == POSITIONS.get(op, 1)
    if not valid or (op == 'inbox rm' and {'rev', 'why'} <= opts.keys()):
        raise Refuse(usage(op))
    if op == 'req rm':
        if 'preview' in opts:
            if opts.keys() & {'why', 'dry-run', 'cascade', 'rev'}:
                raise Refuse(usage(op))
        elif 'json' in opts:
            raise Refuse(usage(op))
        else:
            reason(opts)
            opts['why'] = plain(opts['why'], t('Removal reason'))
    return op, pos, opts


def plain(text, what):
    if '\n' in text or '\r' in text:
        raise Refuse(t('{field} must be on one line', field=what))
    return text.strip()


def title(text):
    text = plain(text, t('Title'))
    if not L.title_ok(text):
        raise Refuse(t('The title needs at least two nonblank characters and a weight of at most {limit} (current weight: {weight})', limit=L.TITLE_MAX, weight=L.text_weight(text)))
    return text


def short_name(name):
    if not L.short_ok(name):
        raise Refuse(t('Invalid slug "{slug}": use lowercase letters, digits, and hyphens, start with a letter, and use at most {limit} characters', slug=name, limit=L.SHORT_MAX))
    return name


def quote(text, key, in_list=False):
    text = str(text)
    need = text != text.strip() or text[:1] in ('"', "'", '[') or text[-1:] in ('"', "'")
    need |= in_list and (',' in text or '"' in text or "'" in text or (key == 'aliases' and text.isdigit()))
    if not need:
        return text
    for q in ('"', "'"):
        if q not in text:
            return q + text + q
    raise Refuse(t('Property {key} cannot store "{value}" because it contains both single and double quotes', key=key, value=text))


def document(props, body):
    """写属性和正文。值为 None 的键略过；空列表照写。"""
    head = ['---']
    for key, val in props.items():
        if val is None:
            continue
        text = '[' + ', '.join(quote(x, key, True) for x in val) + ']' if isinstance(val, list) else quote(val, key)
        head.append('%s: %s' % (key, text))
    return '\n'.join(head + ['---']) + '\n' + body


def with_props(text, **updates):
    props, body, _ = L.read_props(text)
    props.update(updates)
    return document(props, '\n'.join(body))


def plan_text(order, reqs):
    rows = ['%d. `%s` %s\n' % (i, n, reqs.get(n, {}).get('title') or n) for i, n in enumerate(order, 1)]
    return '# PLAN\n\n## Open\n' + ''.join(rows)


def found(lookup, lay, ref):
    item, candidates = lookup(lay, ref)
    if item:
        return item
    names = t(', ').join(t('{title} ({slug})', title=x['title'], slug=x['name']) for x in candidates)
    suggestion = t('. Possible matches: ') + names if names else ''
    raise Refuse(t('No match for "{ref}"{suggestion}', ref=ref, suggestion=suggestion))


def reason(opts):
    why = opts.get('why', '').strip()
    if not why:
        raise Refuse(t('Specify --why "<reason>" to record the reason in the commit message'))
    return why


def active(item):
    if item['in_done']:
        raise Refuse(t('"{title}" has been archived', title=item['title']))
    return item


def fresh(step, ctx):
    if ctx.started(step):
        raise Refuse(t('"{title}" has already started', title=step['title']))
    return step


def found_idea(lay, ref):
    if item := lay.ideas.get(ref):
        return item
    raise Refuse(t('There is no idea "{id}"', id=ref))


def quote_original(lines):
    return '\n'.join('> ' + line for line in lines)


def req_add(files, lay, pos, o, ctx):
    name, label = short_name(pos[0]), title(pos[1])
    path = 'requirements/' + name + '.md'
    if name in lay.reqs or path in files:
        raise Refuse(t('Requirement slug "{slug}" is already registered', slug=name))
    src = o.get('from', 'owner')
    if src not in L.FROM:
        raise Refuse(t('Use owner or session for --from'))
    ideas = []
    if refs := o.get('from-idea'):
        if 'original' in o or src != 'owner':
            raise Refuse(t('--from-idea requires an Owner requirement and cannot be used with --original'))
        ideas = sorted((found_idea(lay, ref) for ref in dict.fromkeys(refs)), key=L.idea_registration)
    original = ideas[0]['text'] if ideas else o.get('original', '').strip()
    if not original:
        raise Refuse(t('Specify --original "<original text>"'))
    lines = original.split('\n') if ideas else original.splitlines()
    if len(ideas) > 1:
        original = '\n\n'.join(quote_original(idea['text'].split('\n')) for idea in ideas)
    elif any(line.startswith('## ') or P.MARKDOWN_FENCE.match(line) for line in lines):
        original = quote_original(lines)
    sources = [idea['id'] for idea in ideas]
    props = {'name': name, 'title': label, 'from': src,
             'from_idea': sources[0] if len(sources) == 1 else sources or None,
             'who': plain(o.get('who', ''), t('Session name')) or None}
    if src == 'session':
        props.update(confirmed=ctx.today, confirmed_with='session')
    placeholder = legacy('None') if ctx.language == 'zh' else 'None'
    sections = zip(L.REQ_HEADINGS[ctx.language], [original] + [placeholder] * 4)
    body = ''.join('\n## %s\n%s\n' % (heading, text) for heading, text in sections)
    order = lay.plan['open'] + [name]
    titles = {**lay.reqs, name: {'title': label}}
    changes = {path: document(props, body), 'PLAN.md': plan_text(order, titles)}
    changes.update({idea['path']: None for idea in ideas})
    return Result(changes, t('Register requirement "{title}"', title=label))


def req_confirm(files, lay, pos, o, ctx):
    req = found(C.lookup_req, lay, pos[0])
    key = plain(o.get('skill', ctx.grill_skill), t('Skill name'))
    if not key:
        raise Refuse(t('Specify a skill name after --skill'))
    day = plain(o.get('on', ctx.today), t('Confirmation date'))
    return Result({req['path']: with_props(files[req['path']], confirmed=day, confirmed_with=key)}, t('Confirm "{title}"', title=req['title']))


def req_order(files, lay, pos, o, ctx):
    req = active(found(C.lookup_req, lay, pos[0]))
    n = req['name']
    order = [x for x in C.req_order(lay) if x != n and not lay.reqs[x]['in_done']]
    before, after = o.get('before'), o.get('after')
    if before and after:
        raise Refuse(t('Use only one of --before and --after'))
    if before or after:
        ref = found(C.lookup_req, lay, before or after)['name']
        if ref not in order:
            raise Refuse(t('The reference must be another active requirement'))
        order.insert(order.index(ref) + bool(after), n)
    else:
        order.append(n)
    return Result({'PLAN.md': plan_text(order, lay.reqs)}, t('Reorder requirement "{title}"', title=req['title']))


def rename(files, lay, pos, *, is_req):
    item = active(found(C.lookup_req if is_req else C.lookup_step, lay, pos[0]))
    new = title(pos[1])
    old = item['title']
    if new == old:
        raise Refuse(t('The title is unchanged'))
    aliases = list(dict.fromkeys(a for a in [*item['aliases'], old] if a not in (new, item['name'])))
    path = item['path']
    changes = {path: with_props(files[path], title=new, aliases=aliases or None)}
    if is_req and any(item['name'] in rows for rows in lay.plan.values()):
        changed_reqs = dict(lay.reqs)
        changed_reqs[item['name']] = dict(item, title=new)
        changes['PLAN.md'] = plan_text(lay.plan['open'], changed_reqs)
    return Result(changes, t('Rename "{old}" to "{new}"', old=old, new=new))


def req_who(files, lay, pos, o, ctx):
    req = active(found(C.lookup_req, lay, pos[0]))
    who = plain(o.get('who', ''), t('Session name')) or None
    path = req['path']
    return Result({path: with_props(files[path], who=who)}, t('Update the session assignment for "{title}"', title=req['title']))


def classify(o):
    diff, kinds, hit = (o.get(k) for k in ('difficulty', 'type', 'hit'))
    if not diff or not kinds or hit is None:
        raise Refuse(t('Specify --difficulty, --type, and --hit together'))
    if diff not in L.LEVELS:
        raise Refuse(t('For --difficulty, use ') + t(', ').join(L.LEVELS))
    chosen = [x.strip() for k in kinds for x in k.split(',')]
    if any(k not in L.TYPES for k in chosen) or len(set(chosen)) != len(chosen):
        raise Refuse(t('For --type, use ') + t(', ').join(L.TYPES) + t('. You may specify each type once, with the primary type first'))
    hits = [] if hit == '0' else hit.split(',')
    if any(h not in L.HITS for h in hits) or len(set(hits)) != len(hits):
        raise Refuse(t('Use comma-separated numbers from 1 to 4 with no duplicates for --hit. Use 0 if none apply'))
    if (diff == 'hard') != bool(hits):
        raise Refuse(t('Use hard if any criterion applies, or easy or medium if none apply'))
    return {'difficulty': diff, 'types': chosen, 'hits': sorted(hits)}


def placement(lay, o):
    req = o.get('req')
    kind = next((k for k in L.KINDS if o.get(k)), None)
    if sum(bool(o.get(k)) for k in ('req', *L.KINDS)) != 1:
        raise Refuse(t('Use only one of --req, --fix, and --candidate'))
    if req:
        item = found(C.lookup_req, lay, req)
        if not item['confirmed']:
            raise Refuse(t('"{title}" is unconfirmed. Run pg req confirm {slug} first', title=item['title'], slug=item['name']))
        return item, None
    return None, kind


def repos_of(items, ctx):
    labels = []
    for x in items:
        key = L.repo_name(x, ctx.labels)
        if key is None:
            raise Refuse(t('No repository named "{repo}". Use a label from the configuration', repo=x))
        lab = ctx.labels[key]
        if lab not in labels:
            labels.append(lab)
    return labels


def scope_of(items):
    scope = list(dict.fromkeys(x.strip() for x in items))
    try:
        C.layout_scope({'scope': scope})
    except ValueError as e:
        raise Refuse(str(e)) from e
    return scope


def after_of(lay, values, *, split=False):
    """写短名。未识别的引用留给布局校验统一报错。"""
    refs = []
    for value in values:
        ref = plain(value, t('Dependency'))
        if not ref:
            raise Refuse(t('A dependency cannot be empty (bad-after)'))
        step, _ = C.lookup_step(lay, ref)
        if step:
            refs.append(step['name'])
        elif split and (',' in ref or '，' in ref):
            refs.extend(after_of(lay, re.split('[,，]', ref)))
        else:
            refs.append(ref)
    return refs


def restore_req(files, lay, req):
    """补登记步时，跟着把需求从 done/ 挪回活跃目录。"""
    if req and req['in_done']:
        path = req['path']
        name = req['name']
        plan = plan_text(lay.plan['open'] + [name], lay.reqs)
        return {path: None, 'requirements/' + name + '.md': files[path], 'PLAN.md': plan}
    return {}


def step_add(files, lay, pos, o, ctx):
    name, label = short_name(pos[0]), title(pos[1])
    path = 'steps/' + name + '.md'
    if path in files or C.lookup_step(lay, name)[0] is not None:
        raise Refuse(t('Step slug "{slug}" is already registered or is a former alias', slug=name))
    if ctx.was_merged(name):
        raise Refuse(t('Slug "{slug}" is a main branch name or already appears in its merge history', slug=name))
    req, kind = placement(lay, o)
    scope = scope_of(o.get('scope', []))
    repos = repos_of(o.get('repo', []), ctx)
    after = after_of(lay, o.get('after', []), split=True)
    props = {'name': name, 'title': label, 'req': req['name'] if req else None, 'kind': kind,
             'repos': repos or None, 'scope': scope or None, 'after': after or None, **classify(o)}
    intent = plain(o.get('text', label), t('Intent'))
    body = '\n' + intent + '\n'
    evidence = o.get('evidence', '')
    if evidence.strip():
        body_text = translator(__name__, fixed=ctx.language)
        body += '\n## ' + body_text('Verbatim evidence') + '\n\n'
        lines = evidence.replace('\r\n', '\n').removesuffix('\n').split('\n')
        body += ''.join('    ' + line + '\n' for line in lines)
    changes = restore_req(files, lay, req)
    changes[path] = document(props, body)
    return Result(changes, t('Register step "{title}"', title=label))


def step_detail(files, lay, pos, o, ctx):
    step = fresh(active(found(C.lookup_step, lay, pos[0])), ctx)
    path = step['path']
    return Result({path: with_props(files[path], **classify(o))}, t('Update difficulty and types for "{title}"', title=step['title']))


def step_after(files, lay, pos, o, ctx):
    step = fresh(active(found(C.lookup_step, lay, pos[0])), ctx)
    path = step['path']
    after = after_of(lay, pos[1:])
    return Result({path: with_props(files[path], after=after or None)}, t('Update dependencies for "{title}"', title=step['title']))


def step_scope(files, lay, pos, o, ctx):
    step = active(found(C.lookup_step, lay, pos[0]))
    path = step['path']
    return Result({path: with_props(files[path], scope=scope_of(pos[1:]))}, t('Update scope for "{title}"', title=step['title']))


def branch_props(step, branches, ctx):
    """收录各仓库，迁移来的不同名分支继续保留。"""
    groups = {}
    for repo, b in branches:
        label = ctx.labels.get(repo, repo)
        groups.setdefault(label, []).append(b)
    repos = list(groups)
    explicit = ['%s:%s' % (label, b) for label, bs in groups.items() if bs != [step['name']] for b in bs]
    return {'repos': repos if repos != [C.layout_primary()] else None, 'branches': explicit or None}


def step_repos(files, lay, pos, o, ctx):
    step = fresh(active(found(C.lookup_step, lay, pos[0])), ctx)
    known = {}
    for repo, b in C.layout_branches(step):
        known.setdefault(repo, []).append(b)
    selected = [L.repo_name(lab, ctx.labels) for lab in repos_of(pos[1:], ctx)]
    brs = [(r, b) for r in selected for b in known.get(r, [step['name']])]
    path = step['path']
    return Result({path: with_props(files[path], **branch_props(step, brs, ctx))}, t('Update repositories for "{title}"', title=step['title']))


def step_unbranch(files, lay, pos, o, ctx):
    reason(o)
    step = active(found(C.lookup_step, lay, pos[0]))
    if len(o.get('repo', [])) > 1:
        raise Refuse(t('Use --repo with one repository only'))
    repos = repos_of(o.get('repo', []), ctx)
    repo = L.repo_name(repos[0], ctx.labels) if repos else C.primary()
    target = (repo, pos[1])
    brs = C.layout_branches(step)
    if target not in brs:
        raise Refuse(t('"{title}" has no registered branch {branch} in this repository', title=step['title'], branch=pos[1]))
    if ctx.branch_seen(*target):
        raise Refuse(t('Branch {branch} has already started and cannot be removed from "{title}"', branch=pos[1], title=step['title']))
    brs.remove(target)
    if not brs:
        raise Refuse(t('Keep at least one branch. Use pg step rm to remove a step that has not started'))
    path = step['path']
    return Result({path: with_props(files[path], **branch_props(step, brs, ctx))}, t('Correct branch registration for "{title}"', title=step['title']))


def step_triage(files, lay, pos, o, ctx):
    step = fresh(active(found(C.lookup_step, lay, pos[0])), ctx)
    if step['kind'] != 'candidate':
        raise Refuse(t('"{title}" is not a candidate', title=step['title']))
    suggestion = o.get('suggest')
    if suggestion not in L.TRIAGE_WRITE_SUGGESTIONS:
        raise Refuse(t('Use --suggest promote or fix'))
    why = plain(reason(o), t('Triage reason'))
    path = step['path']
    updated = with_props(files[path], triaged_on=ctx.today, triage_suggestion=suggestion, triage_reason=why)
    return Result({path: updated}, t('Record triage for "{title}"', title=step['title']))


def step_move(files, lay, pos, o, ctx):
    step = fresh(active(found(C.lookup_step, lay, pos[0])), ctx)
    req, kind = placement(lay, o)
    path = step['path']
    updates = {'req': req['name'] if req else None, 'kind': kind}
    if step['kind'] == 'candidate' and kind != 'candidate':
        reason(o)
        updates.update(dict.fromkeys(L.TRIAGE_KEYS))
    changes = restore_req(files, lay, req)
    changes[path] = with_props(files[path], **updates)
    return Result(changes, t('Update the requirement or category for "{title}"', title=step['title']))


def step_rm(files, lay, pos, o, ctx):
    reason(o)
    step = active(found(C.lookup_step, lay, pos[0]))
    dependents = [lay.steps[n] for n in lay.dependents.get(step['name'], []) if not lay.steps[n]['in_done']]
    if dependents:
        names = t(', ').join('「%s」（%s）' % (s['title'], s['name']) for s in dependents)
        raise Refuse(t('"{title}" is still a dependency of {steps}. Remove the dependency with pg step after first', title=step['title'], steps=names))
    fresh(step, ctx)
    return Result({step['path']: None}, t('Remove step "{title}"', title=step['title']))


def idea_document(name, created_at, raw):
    text = L.idea_text(raw)
    if text is None:
        raise Refuse(t('An idea cannot be empty or exceed {limit} characters', limit=L.IDEA_TEXT_MAX))
    return document({'name': name, 'created_at': created_at}, '\n' + text + '\n')


def idea_add(lay, opts, stamp):
    base = datetime.fromisoformat(stamp).astimezone(timezone.utc).strftime('i%Y%m%d-%H%M%S')
    ids = [name for kind, name in lay.paths if kind == 'idea']
    ids.extend(ref for req in lay.reqs.values() for ref in req['from_idea'])
    ids.extend(lay.idea_order)
    last = max((seq for prefix, seq in map(L.idea_id_order, ids) if prefix == base), default=0)
    name = f'{base}-{last + 1}' if last else base
    path = f'ideas/{name}.md'
    return Result({path: idea_document(name, stamp, opts['replacement'])},
                  t('Add idea {id}', id=name), output=name)


def idea_change(lay, op, ref, opts):
    item = found_idea(lay, ref)
    if op == 'idea rm':
        return Result({item['path']: None}, t('Remove idea {id}', id=ref))
    text = idea_document(ref, item['created_at'], opts['replacement'])
    return Result({item['path']: text}, t('Edit idea {id}', id=ref))


def idea_order(files, lay, raw):
    order = list(dict.fromkeys(raw.splitlines()))
    missing = [ref for ref in order if ref not in lay.ideas]
    text = ''.join(row['id'] + '\n' for row in L.idea_rows(lay, order=order))
    changes = {L.IDEA_ORDER_PATH: text} if text or L.IDEA_ORDER_PATH in files else {}
    notice = t('Skipped missing idea IDs: {ids}', ids=t(', ').join(missing)) if missing else ''
    return Result(changes, t('Save idea order'), notice=notice)


INBOX_TEXT_OPS = {'inbox add', 'inbox respond', 'inbox done', 'inbox edit'}


def _inbox_document(item, language, date=None):
    path = inbox.path(item['id'], date is not None)
    text = inbox.document(item, language, date)
    parsed, problems = L.read_file(path, text)
    if (problems or parsed['prompt'] != item['prompt']
            or parsed['response'] != (item.get('response') if date is not None else None)):
        raise Refuse(t('The request and response could not be read back unchanged. Check the inbox Markdown.'))
    return path, text


def inbox_add(lay, name, opts, ctx):
    if ('inbox', name) in lay.paths:
        raise Refuse(t('The inbox already contains "{name}"', name=name))
    if opts.get('kind') not in inbox.KINDS:
        raise Refuse(t('Choose --kind ask or --kind todo.'))
    blocks = list(dict.fromkeys(n for x in opts.get('blocks', []) for n in re.split(r'[,、，\s]+', x.strip()) if n))
    missing = [n for n in blocks if n not in lay.reqs and n not in lay.steps]
    if missing:
        raise Refuse(t('Use requirement or step slugs for --blocks. No match for ') + t(', ').join(missing))
    if 'questions' in opts:
        if opts['kind'] != 'ask':
            raise Refuse(t('--questions requires --kind ask'))
        prompt = inboxcard.question_block(opts['replacement'])
    else:
        prompt = inbox.normalized(opts['replacement'])
    if not prompt:
        raise Refuse(t('Request cannot be empty'))
    problem = inbox.prompt_problem(prompt)
    if problem == 'heading':
        raise Refuse(t('The request cannot contain level-two headings. Use level-three headings instead.'))
    if problem == 'fence':
        raise Refuse(t('A code fence in the request is unclosed'))
    path, text = _inbox_document({'id': name, 'kind': opts['kind'], 'blocks': blocks, 'created': ctx.today,
                                  'created_at': ctx.timestamp, 'prompt': prompt}, ctx.language)
    return Result({path: text}, t('Add inbox item "{name}"', name=name))


def inbox_change(lay, op, name, opts, resolved_at):
    item = lay.inbox.get(name)
    action = op.split()[1]
    if item and opts.get('rev') is not None and opts['rev'] != item['rev']:
        raise Refuse(t('This item changed after you viewed it. Refresh it before submitting.'))
    resolved = item is not None and item['resolved_at'] is not None
    if action in ('respond', 'done'):
        if resolved:
            raise Refuse(t('"{name}" has already been handled. Use pg inbox edit to change it.', name=name))
        if item is None:
            raise Refuse(t('There is no pending inbox item "{name}"', name=name))
        if action == 'done' and item['kind'] == 'ask':
            raise Refuse(t('"{name}" needs a response. Use pg inbox respond.', name=name))
        if action == 'respond' and item['kind'] == 'todo':
            raise Refuse(t('"{name}" needs an action. Use pg inbox done.', name=name))
    elif action in ('edit', 'reopen') and not resolved:
        raise Refuse(t('There is no resolved inbox item "{name}"', name=name))
    if action == 'rm':
        if item is None:
            raise Refuse(t('There is no inbox item "{name}"', name=name))
        if resolved and not opts.get('rev'):
            raise Refuse(t('Removing a resolved item requires --rev (the revision from pg inbox show)'))
        if not resolved and not opts.get('why', '').strip():
            raise Refuse(t('Removing a pending item requires --why'))
        return Result({item['path']: None}, t('Remove inbox item "{name}"', name=name))

    if action == 'reopen':
        path, text = _inbox_document(item, item['language'])
        return Result({item['path']: None, path: text}, t('Reopen inbox item "{name}"', name=name))
    if card := item['questions']:
        response = inboxcard.answer_block(opts['replacement'], card, structured='answers' in opts)
    else:
        if 'answers' in opts:
            raise Refuse(t('--answers requires a question card'))
        response = inbox.normalized(opts['replacement']) or None
    if item['kind'] == 'ask' and response is None:
        raise Refuse(t('Response cannot be empty'))
    path, text = _inbox_document(dict(item, response=response), item['language'], resolved_at)
    changes = {path: text}
    if not resolved:
        changes[item['path']] = None
    subject = {
        'respond': t('Respond to inbox item "{name}"', name=name),
        'done': t('Mark inbox item "{name}" done', name=name),
        'edit': t('Update the response to inbox item "{name}"', name=name),
    }
    return Result(changes, subject[action])


EDIT = {
    'req add': req_add, 'req confirm': req_confirm, 'req order': req_order, 'req who': req_who,
    'step add': step_add, 'step detail': step_detail, 'step scope': step_scope, 'step move': step_move, 'step rm': step_rm,
    'step after': step_after, 'step repos': step_repos, 'step unbranch': step_unbranch, 'step triage': step_triage,
}


def edit(files, lay, op, pos, opts, ctx):
    if op == 'idea add':
        return idea_add(lay, opts, ctx.timestamp)
    if op in ('idea edit', 'idea rm'):
        return idea_change(lay, op, pos[0], opts)
    if op == 'idea order':
        return idea_order(files, lay, opts['replacement'])
    if op.startswith('inbox '):
        name = short_name(pos[0])
        try:
            if op == 'inbox add':
                return inbox_add(lay, name, opts, ctx)
            return inbox_change(lay, op, name, opts, ctx.timestamp)
        except inboxcard.InvalidCard as error:
            raise Refuse(str(error)) from None
    if op in ('req rename', 'step rename'):
        return rename(files, lay, pos, is_req=op == 'req rename')
    if op in ('req body', 'step body'):
        lookup = C.lookup_req if op == 'req body' else C.lookup_step
        item = found(lookup, lay, pos[0])
        path = item['path']
        lines = files[path].splitlines(keepends=True)
        end = next((i for i in range(1, len(lines)) if lines[i].rstrip() == '---'), None)
        if end is None:
            raise Refuse(t('Fix the incomplete properties for "{title}" first', title=item['title']))
        header = ''.join(lines[:end + 1])
        if not header.endswith('\n'):
            header += '\n'
        return Result({path: header + opts['replacement']}, t('Update the body of "{title}"', title=item['title']))
    return EDIT[op](files, lay, pos, opts, ctx)


def tidy(files, lay, states, completion_day, docs):
    changes, moved, closed, branches = {}, [], [], []
    live = {name for name, (cell, _) in states['steps'].items() if cell == 'live'}
    by_req = {}
    for name, step in lay.steps.items():
        by_req.setdefault(step['req'], set()).add(name)
        if name not in live or step['in_done']:
            continue
        moved.append(name)
        path = step['path']
        changes[path] = None
        changes['steps/done/' + name + '.md'] = with_props(files[path], done=completion_day(step))
        branches += C.layout_branches(step)
    for name, req in lay.reqs.items():
        if req['in_done'] or not by_req.get(name) or not by_req[name] <= live:
            continue
        closed.append(name)
        path = req['path']
        changes[path] = None
        changes['requirements/done/' + name + '.md'] = files[path]
    if closed:
        order = [n for n in lay.plan['open'] if n not in closed]
        if order != lay.plan['open']:
            changes['PLAN.md'] = plan_text(order, lay.reqs)
    return Result(changes, t('Archive {steps} step(s) and {requirements} requirement(s)', steps=len(moved), requirements=len(closed)), moved, closed, branches, docs(branches))
