# -*- coding: utf-8 -*-
"""布局（见仓库 spec/README.md）：计划索引、需求、步、收件箱和想法的只读读法、查法和推状态。

只看文字和调用方给的事实，不碰 git、不读配置、不写文件；路径都相对计划仓。
"""
import datetime
import os
import re
import unicodedata

from . import inbox
from . import parse as P
from .i18n import translator


t = translator(__name__)

SHORT = re.compile(r'^[a-z][a-z0-9]*(-[a-z0-9]+)*$')
SHORT_MAX = 40
REQ_IDS = ('original', 'goal', 'non_goals', 'acceptance', 'approach')
REQ_HEADINGS = {
    'zh': ('原始需求', '需求目标', '不做范围', '验收标准', '技术路线'),
    'en': ('Original', 'Goal', 'Non-Goals', 'Acceptance Criteria', 'Approach'),
}
STEP_HEADINGS = {
    'zh': ('验收标准', '参考资料', '边界'),
    'en': ('Acceptance Criteria', 'References', 'Boundaries'),
}
SECTION_IDS = {
    kind: {title.casefold(): key for titles in languages.values() for title, key in zip(titles, ids)}
    for kind, languages, ids in (
        ('req', REQ_HEADINGS, REQ_IDS), ('step', STEP_HEADINGS, ('acceptance', 'references', 'boundaries')),
    )
}
TITLE_MAX = 60
TYPES = ('frontend', 'backend', 'architecture', 'docs', 'ops')
LEVELS = ('easy', 'medium', 'hard')
HITS = ('1', '2', '3', '4')          # 1 方案未定、2 高风险变更、3 跨仓库或协议变更、4 并发与时序
FROM = ('owner', 'session')
KINDS = ('fix', 'candidate')
TRIAGE_KEYS = ('triaged_on', 'triage_suggestion', 'triage_reason')
TRIAGE_WRITE_SUGGESTIONS = ('promote', 'fix')
TRIAGE_SUGGESTIONS = (*TRIAGE_WRITE_SUGGESTIONS, 'delete')  # 旧计划里的删除建议仍可读。
INTENT_MAX = 360
WAITING_HOURS = 24                   # 会话停在提问上多久以内算待回复
STOPPED_UNMERGED_SECONDS = 10 * 60

REQ_KEYS = ('name', 'title', 'from', 'from_idea', 'who', 'confirmed', 'confirmed_with', 'aliases')
AUTO_CONFIRMED_WITH = 'auto'          # 自动立项、自动澄清敲定时写的 confirmed_with（pg req confirm --skill auto）
STEP_KEYS = ('name', 'title', 'req', 'kind', 'repos', 'branches', 'scope', 'after', 'difficulty', 'types', 'hits', 'aliases', 'done', *TRIAGE_KEYS)
LISTS = {'aliases', 'repos', 'branches', 'scope', 'after', 'types', 'hits', 'blocks'}

KEY_LINE = re.compile(r'^([a-z_]+):(?: (.*))?$')
PLAN_ITEM = re.compile(r'^\d+\. `([^`]*)`(?: .*)?$')
INBOX_KEYS = ('name', 'kind', 'blocks', 'created', 'resolved_at', 'prompt_sha')
IDEA_KEYS = ('name', 'created_at')
IDEA_ID = re.compile(r'(i[0-9]{8}-[0-9]{6})(?:-([0-9]+))?')
IDEA_TEXT_MAX = 500
IDEA_ORDER_PATH = 'ideas/order.txt'


def short_ok(name):
    return isinstance(name, str) and len(name) <= SHORT_MAX and bool(SHORT.fullmatch(name))


def kind_of(path):
    """相对计划仓的路径是哪种文件；不读的是 None。"""
    if path == 'PLAN.md':
        return 'plan'
    if path == IDEA_ORDER_PATH:
        return 'idea-order'
    parts = path.split('/')
    if not path.endswith('.md'):
        return None
    if parts[0] == 'inbox' and (len(parts) == 2 or (len(parts) == 3 and parts[1] == 'resolved')):
        return 'inbox'
    if parts[0] == 'ideas' and len(parts) == 2:
        return 'idea'
    if parts[0] in ('requirements', 'steps') and (len(parts) == 2 or (len(parts) == 3 and parts[1] == 'done')):
        return 'req' if parts[0] == 'requirements' else 'step'
    return None


def _date(v):
    try:
        return bool(re.match(r'^\d{4}-\d{2}-\d{2}$', v)) and bool(datetime.date.fromisoformat(v))
    except ValueError:
        return False


def _unquote(v):
    """一段字：一对引号括起来的去掉引号；没闭合的引号是 None。"""
    if v[:1] in '"\'':
        return v[1:-1] if len(v) >= 2 and v[-1] == v[0] else None
    return None if v[-1:] in '"\'' else v


def _items(v):
    """[a, "b, c"] 拆成项；写错的（没闭合、空项）是 None。"""
    inner, out, cur, quote = v[1:-1].strip(), [], '', None
    if not inner:
        return []
    for ch in inner + ',':
        if quote:
            cur += ch
            quote = None if ch == quote else quote
        elif ch in '"\'':
            cur, quote = cur + ch, ch
        elif ch == ',':
            item = _unquote(cur.strip())
            if not item:
                return None
            out.append(item)
            cur = ''
        else:
            cur += ch
    return None if quote else out


def read_props(text, *, step=False):
    """开头两行 --- 之间的属性 -> (属性, 正文的行, 问题代号)。值是一段字或列表；认不出的行不进属性。"""
    lines = text.split('\n')
    if lines[0].rstrip() != '---':
        return {}, lines, ['no-props']
    end = next((i for i in range(1, len(lines)) if lines[i].rstrip() == '---'), None)
    if end is None:
        return {}, lines, ['props-unclosed']
    props, probs = {}, []
    for line in lines[1:end]:
        m = KEY_LINE.match(line.rstrip())
        raw = (m.group(2) or '').strip() if m else ''
        if raw.startswith('['):
            val = _items(raw) if raw.endswith(']') else None
        else:
            val = _unquote(raw) if raw else None
        if not m or val is None:
            probs.append('bad-after' if step and m and m.group(1) == 'after' else 'props-line')
        elif m.group(1) in props:
            probs.append('dup-key')
        else:
            props[m.group(1)] = val
    return props, lines[end + 1:], probs


def _check_keys(props, keys, required, stem):
    """共有的：不认的键、必填的、name 和文件名、列表键的写法、title。"""
    probs = ['unknown-key' for k in props if k not in keys]
    probs += ['missing-' + k for k in required if k not in props]
    for k in LISTS & set(props):
        v = props[k]
        if not isinstance(v, list) or len(set(v)) != len(v):
            probs.append('bad-' + k)
    for k in set(props) - LISTS:
        if isinstance(props[k], list) and not (k == 'from_idea' and k in keys):
            probs.append('bad-' + k)
    name = props.get('name')
    if isinstance(name, str):
        probs.append('name-not-file' if name != stem else 'bad-name' if not short_ok(name) else None)
    return [p for p in probs if p]


def _scalar(props, k):
    v = props.get(k)
    return v if isinstance(v, str) else None


def _list(props, k):
    v = props.get(k)
    return list(v) if isinstance(v, list) else []


def _wide(ch):
    return unicodedata.east_asian_width(ch) in ('W', 'F')


def text_weight(text):
    return sum(3 if _wide(ch) else 1 for ch in text)


def title_ok(text):
    return sum(not ch.isspace() for ch in text) >= 2 and text_weight(text) <= TITLE_MAX


def _read_req(props, body, stem, in_done):
    probs = _check_keys(props, REQ_KEYS, ('name', 'title', 'from'), stem)
    title, frm = _scalar(props, 'title'), _scalar(props, 'from')
    conf, conf_with = _scalar(props, 'confirmed'), _scalar(props, 'confirmed_with')
    from_idea = props.get('from_idea', [])
    if isinstance(from_idea, str):
        from_idea = [from_idea]
    if title is not None and not title_ok(title):
        probs.append('bad-title')
    if frm is not None and frm not in FROM:
        probs.append('bad-from')
    if from_idea and (frm != 'owner' or len(set(from_idea)) != len(from_idea) or not all(map(short_ok, from_idea))):
        probs.append('bad-from_idea')
    if conf is not None and not _date(conf):
        probs.append('bad-confirmed')
    if conf is not None and 'confirmed_with' not in props:
        probs.append('missing-confirmed_with')
    if conf is None and conf_with is not None:
        probs.append('bad-confirmed_with')
    probs += _sections(body)
    return {'name': _scalar(props, 'name'), 'title': title, 'from': frm, 'from_idea': from_idea,
            'who': _scalar(props, 'who'), 'confirmed': conf,
            'confirmed_with': conf_with, 'aliases': _list(props, 'aliases'), 'in_done': in_done}, probs


def _sections(body):
    intro, parts = sections('\n'.join(body), kind='req')
    if intro.strip() or tuple(part['section_id'] for part in parts) != REQ_IDS:
        return ['bad-sections']
    heads = tuple(part['title'].casefold() for part in parts)
    if not any(heads == tuple(title.casefold() for title in titles) for titles in REQ_HEADINGS.values()):
        return ['mixed-sections']
    return ['empty-section' for part in parts if not part['text'].strip()]


ASK_TITLE = re.compile(r'(?:待确认事项|Questions for Owner)[：:]?', re.IGNORECASE)
ASK_LINE = re.compile(r'^(?:\*\*)?(?:待确认事项|Questions for Owner)(?:\*\*)?[：:](?:\*\*)?[ \t]*(.*)$',
                      re.IGNORECASE)


def sections(body, level=2, *, kind=None):
    """正文开头及同一级的各节，保留原 Markdown 和节的顺序。"""
    prefix = '#' * level + ' '
    intro, out = [], []
    lines = intro
    for line, in_code, _ in P.markdown_lines(body):
        if not in_code and line.startswith(prefix):
            lines = []
            out.append((line[len(prefix):].strip(), lines))
        else:
            lines.append(line)
    parts = [{'title': title, 'text': _join_lines(lines)} for title, lines in out]
    if kind is not None:
        for part in parts:
            part['section_id'] = SECTION_IDS[kind].get(part['title'].casefold())
    return _join_lines(intro), parts


def _join_lines(lines):
    return '\n'.join(lines).strip('\n')


def clarification_text(parts):
    """只取需求页显式列出待处理事项的段落。"""
    for part in parts:
        _, subparts = sections(part['text'], level=3)
        for subpart in subparts:
            if ASK_TITLE.fullmatch(subpart['title']):
                return subpart['text']
        if part.get('section_id') == 'goal':
            lines = iter(P.markdown_lines(part['text']))
            for line, in_code, _ in lines:
                match = None if in_code else ASK_LINE.fullmatch(line)
                if match:
                    return _join_lines([match[1], *(line for line, _, _ in lines)])
    return ''


def _read_step(props, body, stem, in_done):
    probs = _check_keys(props, STEP_KEYS, ('name', 'title'), stem)
    get = lambda k: _scalar(props, k)  # noqa: E731
    title, req, kind, level, done = get('title'), get('req'), get('kind'), get('difficulty'), get('done')
    if title is not None and not title_ok(title):
        probs.append('bad-title')
    if ('req' in props) == ('kind' in props):
        probs.append('req-or-kind')
    if req is not None and not short_ok(req):
        probs.append('bad-req')
    if kind is not None and kind not in KINDS:
        probs.append('bad-kind')
    if level is not None and level not in LEVELS:
        probs.append('bad-difficulty')
    if any(t not in TYPES for t in _list(props, 'types')):
        probs.append('bad-types')
    branches = [tuple(b.split(':', 1)) for b in _list(props, 'branches')]
    if any(len(b) != 2 or not all(b) for b in branches):
        probs.append('bad-branches')
    hits = _list(props, 'hits')
    if any(h not in HITS for h in hits):
        probs.append('bad-hits')
    if 'difficulty' in props and 'hits' not in props:
        probs.append('missing-hits')
    elif 'hits' in props and 'difficulty' not in props:
        probs.append('missing-difficulty')
    elif level in LEVELS and isinstance(props.get('hits'), list) and (level == 'hard') != bool(hits):
        probs.append('hits-difficulty')
    triage = None
    if props.keys() & set(TRIAGE_KEYS):
        day, suggestion, reason = map(get, TRIAGE_KEYS)
        if kind != 'candidate':
            probs.append('bad-triage-kind')
        elif not (day and _date(day) and suggestion in TRIAGE_SUGGESTIONS and reason and reason.strip()):
            probs.append('bad-triage')
        else:
            triage = {'on': day, 'suggestion': suggestion, 'reason': reason}
    if in_done and 'done' not in props:
        probs.append('missing-done')
    elif 'done' in props and (not in_done or done is None or not _date(done)):
        probs.append('bad-done')
    intent = _intent(body)
    if not intent:
        probs.append('missing-intent')
    elif text_weight(intent) > INTENT_MAX:
        probs.append('long-intent')
    return {'name': get('name'), 'title': title, 'req': req, 'kind': kind, 'repos': _list(props, 'repos'),
            'branches': [b for b in branches if len(b) == 2], 'scope': _list(props, 'scope'),
            'after': _list(props, 'after'), 'difficulty': level,
            'types': _list(props, 'types'), 'hits': [int(h) for h in hits if h in HITS] if 'hits' in props else None,
            'aliases': _list(props, 'aliases'), 'done': done, 'intent': intent, 'in_done': in_done, 'triage': triage}, probs


def _intent(body):
    """正文第一段：到空行或标题为止，几行拼成一段；一上来就是标题的没有。"""
    out = []
    for line in body:
        if line.startswith('#') or (not line.strip() and out):
            break
        if line.strip():
            part = line.strip()
            if out and not (_wide(out[-1][-1]) and _wide(part[0])):
                out.append(' ')
            out.append(part)
    return ''.join(out)


def read_plan(text):
    """Read the single requirement order and report invalid plan lines."""
    order, probs, seen_open, in_open, top = [], [], False, None, True
    for line in text.split('\n'):
        line = line.rstrip()
        if not line or (top and line == '# PLAN'):
            continue
        top = False
        if line.startswith('## '):
            in_open = line == '## Open' and not seen_open
            if not in_open:
                probs.append('plan-section')
            seen_open |= in_open
            continue
        m = PLAN_ITEM.match(line)
        if in_open is False:
            continue
        if not in_open or not m or not short_ok(m.group(1)):
            probs.append('plan-line')
        elif m.group(1) in order:
            probs.append('plan-dup')
        else:
            order.append(m.group(1))
    return {'open': order}, probs


def _read_inbox(path, text, props, body, stem):
    resolved = path.startswith('inbox/resolved/')
    required = ['name', 'kind', 'created']
    if resolved:
        required.extend(('resolved_at', 'prompt_sha'))
    codes = _check_keys(props, INBOX_KEYS, required, stem)
    kind, created = _scalar(props, 'kind'), _scalar(props, 'created')
    blocks = _list(props, 'blocks')
    stamp = inbox.timestamp(_scalar(props, 'resolved_at'))
    digest = _scalar(props, 'prompt_sha')
    if kind is not None and kind not in inbox.KINDS:
        codes.append('bad-kind')
    if created is not None and not _date(created):
        codes.append('bad-created')
    if any(not short_ok(ref) for ref in blocks):
        codes.append('bad-blocks')
    if 'resolved_at' in props and (not resolved or stamp is None):
        codes.append('bad-resolved_at')
    if 'prompt_sha' in props and (not resolved or digest is None or not inbox.DIGEST.fullmatch(digest)):
        codes.append('bad-prompt_sha')
    fields, body_codes = inbox.read_body('\n'.join(body), resolved, kind)
    if resolved and fields.get('prompt') and digest and inbox.DIGEST.fullmatch(digest):
        if digest != inbox.revision(fields['prompt']):
            codes.append('stale-response')
    return {**fields, 'id': _scalar(props, 'name'), 'kind': kind, 'created': created, 'blocks': blocks,
            'resolved_at': stamp, 'rev': inbox.revision(text), 'path': path}, [*codes, *body_codes]


def idea_text(text):
    body = text.replace('\r\n', '\n').replace('\r', '\n').strip()
    return body if 0 < len(body) <= IDEA_TEXT_MAX else None


def idea_id_order(name):
    """编号主体和同秒序号。按数值排，-10 在 -9 之后登记。"""
    match = IDEA_ID.fullmatch(name)
    return (match[1], int(match[2] or 1)) if match else (name, 0)


def idea_registration(item):
    return inbox.timestamp(item['created_at']), idea_id_order(item['id'])


def _read_idea(path, props, body, stem):
    codes = _check_keys(props, IDEA_KEYS, IDEA_KEYS, stem)
    created = _scalar(props, 'created_at')
    if created is not None and inbox.timestamp(created) is None:
        codes.append('bad-created_at')
    text = idea_text('\n'.join(body))
    if text is None:
        codes.append('idea-text')
    return {'id': _scalar(props, 'name'), 'text': text, 'created_at': created, 'path': path}, codes


def read_file(path, text):
    """一个文件 -> (读出来的, [{'code', 'path'}])。"""
    kind = kind_of(path)
    if kind == 'plan':
        got, codes = read_plan(text)
    elif kind == 'idea-order':
        lines = text.splitlines()
        got = [name for name in dict.fromkeys(lines) if short_ok(name)]
        codes = ['idea-order-line' for name in lines if not short_ok(name)]
    else:
        source = text.replace('\r\n', '\n').replace('\r', '\n') if kind in ('inbox', 'idea') else text
        props, body, codes = read_props(source, step=kind == 'step')
        stem, in_done = os.path.basename(path)[:-3], '/done/' in path
        if codes and codes[0] in ('no-props', 'props-unclosed'):
            got = {}
        elif kind == 'inbox':
            got, more = _read_inbox(path, text, props, body, stem)
            codes = list(dict.fromkeys(codes + more))
        elif kind == 'idea':
            got, more = _read_idea(path, props, body, stem)
            codes += more
        else:
            got, more = (_read_req if kind == 'req' else _read_step)(props, body, stem, in_done)
            got['body'] = '\n'.join(body).strip()
            codes = codes + more
    return got, [{'code': c, 'path': path} for c in codes]


class Layout:
    """一个项目的新布局：reqs、steps 按短名索引（重名留先读到的），dependents 索引直接后续步。"""

    def __init__(self):
        self.reqs, self.steps, self.inbox = {}, {}, {}
        self.ideas = {}
        self.idea_order = []
        self.plan, self.problems = {'open': []}, []
        self.resolved_files = {}
        self.dependents = {}
        self.titles = {}
        self.paths = {}                       # (种类, 短名) -> [路径]

    def display_name(self, path):
        if path == 'PLAN.md':
            return t('Requirement index')
        return self.titles.get(path) or os.path.basename(path)[:-3]


def read_dir(root):
    """读计划仓中的新布局的文件 -> {相对路径: 正文}；不读的不进来。"""
    out = {}
    for rel in ('PLAN.md', 'requirements', 'requirements/done', 'steps', 'steps/done', 'inbox', 'inbox/resolved', 'ideas'):
        full = os.path.join(root, rel)
        names = [rel] if rel.endswith('.md') else [rel + '/' + n for n in sorted(os.listdir(full))] if os.path.isdir(full) else []
        for path in names:
            if kind_of(path) and os.path.isfile(os.path.join(root, path)):
                with open(os.path.join(root, path), encoding='utf-8', newline='' if kind_of(path) == 'inbox' else None) as f:
                    out[path] = f.read()
    return out


def load(root):
    return from_files(read_dir(root))


def from_files(files):
    """{相对路径: 正文} -> Layout，带整个项目的查法。"""
    lay = Layout()
    for path in sorted(files, key=lambda p: ('/done/' in p, p)):   # 重名的留没收走的那份
        kind = kind_of(path)
        if not kind:
            continue
        got, probs = read_file(path, files[path])
        lay.problems += probs
        if kind == 'plan':
            lay.plan = got
        elif kind == 'idea-order':
            lay.idea_order = got
        elif kind in ('inbox', 'idea'):
            stem = os.path.basename(path)[:-3]
            lay.paths.setdefault((kind, stem), []).append(path)
            if path.startswith('inbox/resolved/'):
                lay.resolved_files[path] = files[path]
            if not probs:
                (lay.inbox if kind == 'inbox' else lay.ideas).setdefault(stem, got)
        elif got:
            lay.titles[path] = got['title']
            if got.get('name'):
                got['path'] = path
                lay.paths.setdefault((kind, got['name']), []).append(path)
                (lay.reqs if kind == 'req' else lay.steps).setdefault(got['name'], got)
    lay.problems += _cross(lay)
    lay.problems.sort(key=lambda p: (p['code'], p['path']))
    return lay


def idea_rows(lay, *, unix_time=False, order=None):
    listed = {name: i for i, name in enumerate(lay.idea_order if order is None else order)}
    rows = sorted(lay.ideas.values(), key=idea_registration, reverse=True)
    rows.sort(key=lambda item: listed.get(item['id'], -1))
    return [{'id': item['id'], 'text': item['text'],
             'created_at': inbox.timestamp(item['created_at']) if unix_time else item['created_at']} for item in rows]


def _cross(lay):
    """整个项目查：重名、撞名、撞中文名、点的需求或步在不在。"""
    out = []
    add = lambda code, *paths: out.extend({'code': code, 'path': p} for p in paths)  # noqa: E731
    for (kind, name), paths in lay.paths.items():
        if len(paths) > 1:
            add('dup-name', *paths)
    steps = list(lay.steps.values())
    keys = {s['path']: {x.casefold() for x in [s['name'], *s['aliases'], *(b for _, b in s['branches'])]} for s in steps}
    titles = {s['path']: {x.casefold() for x in [s['title'] or '', *s['aliases']]} for s in steps}
    for i, a in enumerate(steps):
        for b in steps[i + 1:]:
            if keys[a['path']] & keys[b['path']]:
                add('name-clash', a['path'], b['path'])
            if (a['title'] and a['title'].casefold() in titles[b['path']]) or (b['title'] and b['title'].casefold() in titles[a['path']]):
                add('title-clash', a['path'], b['path'])
        if a['req'] and a['req'] not in lay.reqs:
            add('no-req', a['path'])
    reqs = list(lay.reqs.values())
    for i, a in enumerate(reqs):
        for b in reqs[i + 1:]:
            if a['title'] and a['title'] == b['title']:
                add('title-clash', a['path'], b['path'])
    live = {n for n, r in lay.reqs.items() if not r['in_done']}
    out += [{'code': 'plan-no-req', 'path': 'PLAN.md'} for n in lay.plan['open'] if n not in live]
    known = set(lay.reqs) | set(lay.steps)
    for item in lay.inbox.values():
        if set(item['blocks']) - known:
            add('inbox-blocks', item['path'])
    out.extend(_cross_after(lay))
    return out


def _cross_after(lay):
    """把前置步规范为短名，查悬空、重项、自依赖和环，同时反推后续步。"""
    steps = {name: step for name, step in lay.steps.items() if short_ok(name)}
    aliases = {}
    for name, step in steps.items():
        for alias in {ref.casefold() for ref in step['aliases']}:
            aliases[alias] = None if alias in aliases else name

    problems = []
    for name, step in sorted(lay.steps.items()):
        refs, step['after'] = step['after'], []
        if name not in steps:
            continue
        seen = set()
        bad = False
        path = step['path']
        # 字面重项已逐文件检查，这里查解析后指向同一步的重项。
        for ref in dict.fromkeys(refs):
            key = ref.strip().casefold()
            target = key if key in steps else aliases.get(key)
            if target is None:
                if key not in aliases and (short_ok(key) or (key.isascii() and key.isdecimal())):
                    problems.append({'code': 'after-missing', 'path': path})
                else:
                    bad = True
                continue
            if target in seen:
                bad = True
                continue
            seen.add(target)
            if target == name:
                problems.append({'code': 'after-self', 'path': path})
                continue
            step['after'].append(target)
            lay.dependents.setdefault(target, []).append(name)
        if bad:
            problems.append({'code': 'bad-after', 'path': path})
    problems.extend({'code': 'after-cycle', 'path': steps[name]['path']}
                    for name in _cycle_steps(steps, lay.dependents))
    return problems


def _cycle_steps(steps, dependents):
    """先沿前置步记录遍历完成顺序，再沿后续步找强连通分量。"""
    seen, finished = set(), []
    for start in steps:
        if start in seen:
            continue
        seen.add(start)
        stack = [(start, iter(steps[start]['after']))]
        while stack:
            name, edges = stack[-1]
            target = next(edges, None)
            if target is None:
                finished.append(name)
                stack.pop()
            elif target not in seen:
                seen.add(target)
                stack.append((target, iter(steps[target]['after'])))

    seen.clear()
    for start in reversed(finished):
        if start in seen:
            continue
        component = []
        pending = [start]
        seen.add(start)
        while pending:
            name = pending.pop()
            component.append(name)
            for dependent in dependents.get(name, ()):
                if dependent not in seen:
                    seen.add(dependent)
                    pending.append(dependent)
        if len(component) > 1:
            yield from component


def project_problems(lay, labels, primary):
    """加上依赖项目配置的检查。labels 是 {仓库名: 标签}。"""
    out = list(lay.problems)
    known = set(labels) | set(labels.values())
    for step in lay.steps.values():
        path = step['path']
        for repo in set(step['repos']) | {repo for repo, _ in step['branches']}:
            if repo not in known:
                out.append({'path': path, 'code': 'unknown-repo'})
        try:
            scope_items(step['scope'], labels, primary)
        except ValueError:
            out.append({'path': path, 'code': 'bad-scope'})
    return out


def branches(step, main_repo, labels=None):
    """登记的分支。迁移记了某个仓库的旧分支时，取代该仓库的默认同名分支。"""
    def canonical(label):
        return repo_name(label, labels or {}) or label

    overrides = [(canonical(repo), b) for repo, b in step['branches']]
    own = {repo for repo, _ in overrides}
    repos = [canonical(repo) for repo in step['repos'] or [main_repo]]
    default = [(repo, step['name']) for repo in repos if repo not in own]
    return list(dict.fromkeys(default + overrides))


def _cell(step, facts, main_repo, labels):
    if step['in_done']:
        return 'live'
    states = [facts.get('branches', {}).get('%s:%s' % b, {}).get('state') for b in branches(step, main_repo, labels)]
    if all(s == 'live' for s in states):
        return 'live'
    if all(s in ('merged', 'live') for s in states):
        return 'merged'
    if facts.get('claimed') or any(states):
        return 'in-progress'
    return unstarted_cell(step)


def unstarted_cell(step):
    """没有开工事实时的格子，检查现成工作副本能不能领也用它。"""
    if step['kind'] == 'candidate':
        return 'candidate'
    return 'ready' if has_details(step) else 'needs-details'


def has_details(step):
    return bool(step['scope'] and step['difficulty'] and step['types'])


def merge_failed(branch):
    """只算仍在当前分支头的合并失败。"""
    failed = branch.get('land_failed')
    return branch.get('state') == 'open' and bool(failed) and failed == branch.get('head')


def latest_pause(fact):
    records = (b['paused'] for b in fact.get('branches', {}).values() if b.get('state') == 'open' and b.get('paused'))
    return max(records, key=lambda record: record['at'], default={})


def open_step_branches(branches, fact):
    states = fact.get('branches', {})
    return [b for b in branches if states.get('%s:%s' % tuple(b), {}).get('state') == 'open']


def _mark(lay, step, facts, main_repo, labels):
    if any(item['resolved_at'] is None and ({step['name'], step['req']} & set(item['blocks']))
           for item in lay.inbox.values()):
        return 'action-needed'
    if facts.get('session') == 'waiting' and facts.get('waiting_hours', 0) < WAITING_HOURS:
        return 'action-needed'
    if facts.get('stopped'):
        return 'stopped-unmerged'
    bs = [b for b in (facts.get('branches', {}).get('%s:%s' % x) for x in branches(step, main_repo, labels)) if b and b.get('state') == 'open']
    if any(merge_failed(b) for b in bs):
        return 'merge-failed'
    if facts.get('session') != 'busy':
        return 'paused' if facts.get('session') is None else 'session-idle'
    if any(b.get('merging') for b in bs):
        return 'merging'
    if any(b.get('checked') and b.get('touches_review') and not b.get('reviewed') for b in bs):
        return 'in-review'
    return 'developing'


def requirement_state(req, cells=()):
    if req['in_done']:
        return 'live'
    if not req['confirmed']:
        return 'to-clarify'
    if cells and all(c == 'live' for c in cells):
        return 'live'
    return 'in-development' if any(c in ('in-progress', 'merged', 'live') for c in cells) else 'clarified'


def states(lay, facts, main_repo, labels=None):
    """推状态 -> {'steps': {步: (格, 记号或 None)}, 'reqs': {需求: 状态}}。

    facts 是 {步: 事实}（键见 spec/README.md「新布局」）。"""
    out = {}
    for name, step in lay.steps.items():
        f = facts.get(name, {})
        cell = _cell(step, f, main_repo, labels)
        out[name] = (cell, _mark(lay, step, f, main_repo, labels) if cell == 'in-progress' else None)
    reqs = {n: requirement_state(r, [out[s][0] for s, st in lay.steps.items() if st['req'] == n]) for n, r in lay.reqs.items()}
    return {'steps': out, 'reqs': reqs}


def waiting_after(step, states):
    """按声明顺序给仍未合进主干的前置步短名。"""
    return [name for name in step['after'] if states['steps'][name][0] not in ('merged', 'live')]


def step_ref(step):
    return {'step': step['name'], 'name': step['title'] or step['name'], 'req': step['req']}


def waiting_after_refs(lay, step, states):
    return [step_ref(lay.steps[name]) for name in waiting_after(step, states)]


def _detailing_links(steps, targets):
    if not targets:
        return
    for step in sorted(steps, key=lambda s: s['name']):
        for path in dict.fromkeys(step['scope']):
            target = targets.get(path)
            if target is not None and target != step['name']:
                yield target, step


def detailers(lay, name):
    """按短名列出范围点名这一步的步骤，包括已收口的。"""
    return [step['name'] for _, step in _detailing_links(lay.steps.values(), {f'steps/{name}.md': name})]


def detailed_by(lay, states):
    """按待细化步的短名索引仍负责细化它的步。"""
    cells = states['steps']
    targets = {step['path']: name for name, step in lay.steps.items() if cells[name][0] == 'needs-details'}
    owners = {}
    active = (step for step in lay.steps.values()
              if not step['in_done'] and cells[step['name']][0] not in ('merged', 'live'))
    for target, step in _detailing_links(active, targets):
        owners.setdefault(target, []).append(step_ref(step))
    return owners


def repo_name(label, labels):
    """配置的标签 -> 仓库名；命令也可给仓库名。"""
    return next((repo for repo, value in labels.items() if value == label), label if label in labels else None)


def scope_items(items, labels, primary):
    """范围项按仓库、路径或机器归一化；不认的项报出原字。"""
    out = []
    for raw in items:
        text = re.sub(r'^(机器|machine)[:：]', r'\1:', raw)
        label, sep, path = text.partition(':')
        repo = repo_name(label, labels) if sep else primary
        path = path if sep else label
        machine = bool(sep and label in ('机器', 'machine'))
        if machine:
            repo = P.MACHINE
        if not (repo or machine) or not path or re.search(r'[`|\s]', path):
            raise ValueError(t('Invalid scope "{scope}". Use a path, <repository label>:<path>, or machine:<name>', scope=raw))
        if not machine:
            if path.startswith('/') or '..' in path.split('/'):
                raise ValueError(t('Invalid scope "{scope}". Use a relative path without ..', scope=raw))
            path = P.scope_path(path)
        item = (repo, path)
        if item not in out:
            out.append(item)
    return out
