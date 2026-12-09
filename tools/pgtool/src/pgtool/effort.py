# -*- coding: utf-8 -*-
"""开工时实际用的模型、档和当时的建议；只往本机的 effort.jsonl 追加记录。

复盘读取新旧开工记录，把旧开工档换算成难度。
"""
import json
import os
import re
import time
from . import data_paths as D
from .i18n import translator

t = translator(__name__)

LEGACY_DIFFICULTY = {'low': 'easy', 'medium': 'medium', 'high': 'hard', 'xhigh': 'hard', 'max': 'hard'}
UNKNOWN = 'unknown'
NAMES = ('方案未定', '高风险变更', '跨仓库或协议变更', '并发与时序', '规划或审查')
OLD_NAMES = dict(zip(('做法没定', '错了难收拾', '跨仓库或改约定', '有并发时序', '审查或负责人'), NAMES))
NONE = 'No planning questions triggered'
SEP = ' · '
FLAG_TEXT = {'unknown': 'Actual settings unknown', 'effort-unknown': 'Effort unknown', 'mismatch': 'Differs from recommendation'}


def flag_text(flag):
    return t(FLAG_TEXT[flag])


def hit_name(name):
    titles = dict(zip(NAMES, ('Approach undecided', 'High-risk change', 'Cross-repository or protocol change',
                              'Concurrency and timing', 'Planning or review')))
    return t(titles[name]) if name in titles else str(name)


def _top(s, seps):
    """按 seps 里的字切开 s，括号里的不切。"""
    out, cur, depth = [], '', 0
    for ch in s:
        if ch in '（(':
            depth += 1
        elif ch in '）)':
            depth = max(0, depth - 1)
        elif ch in seps and depth == 0:
            out.append(cur)
            cur = ''
            continue
        cur += ch
    return out + [cur]


def _split(s):
    """「A、B（半句）」「A：半句；B：半句」-> (名字那些词, 原因那些半句)。按括号外的「；」分段；每段括号外的头一个冒号前是名字，
    冒号后整段原样是原因（「碰真号（生产）」不拆）；名字那截里的括号摘出来当原因（里面有冒号、顿号也不切），剩下的按顿号、逗号、空格切。"""
    whys, words = [], []

    def take(m):
        whys.append(m.group(1).strip())
        return ' '
    for seg in _top(s, '；;'):
        parts = _top(seg, '：:')
        head = re.sub(r'[（(]([^（）()]*)[）)]', take, parts[0])
        tail = seg[len(parts[0]) + 1:].strip() if len(parts) > 1 else ''
        if tail:
            whys.append(tail)
        if len(parts) > 1 and not head.strip():
            words.append('')                     # 只有原因、没有名字
        words += [w for w in re.split(r'[、,，\s]+', head) if w]
    return words, [w for w in whys if w]


def _order(names):
    return [n for n in NAMES if n in names]


def legacy(hit):
    """旧自由文本的 hit 转成问题名和原因，供复盘读旧开工和改档记录。"""
    s = (hit or '').strip()

    def names(m):
        return '、'.join(NAMES[int(x) - 1] for x in re.findall(r'[1-5]', m.group(1)))

    s = re.sub(r'(?:命中)?第\s*([1-5](?:\s*[、,，和]\s*[1-5])*)\s*问', names, s)
    words, whys = _split(s)
    words = [OLD_NAMES.get(w, w) for w in words]
    found = _order(words)
    if any(w not in NAMES and w not in ('全否', '五问全否') for w in words):
        found = _order([n for n in NAMES if n in s] + [new for old, new in OLD_NAMES.items() if old in s])
    if found:
        return found, '；'.join(whys)
    return ([] if '全否' in s else None), '；'.join(whys)


def fields(r):
    """一笔记录的 (hits, why)。新记录照存的；旧的开工那笔从 hit 拆，补记时另写的理由接在后面。"""
    if 'hits' in r:
        return ([OLD_NAMES.get(h, h) for h in r['hits']] if isinstance(r['hits'], list) else None), r.get('why') or ''
    hits, why = legacy(r.get('hit'))
    return hits, '；'.join(x for x in (why, r.get('why') or '') if x)


def load(directory):
    """全部记录，照记的先后。坏行跳过。"""
    out = []
    try:
        with D.checked_path(directory, D.EFFORT).open(encoding='utf-8') as f:
            for line in f:
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if isinstance(r, dict) and r.get('branch') and r.get('effort'):
                    out.append(r)
    except OSError:
        pass
    return out


def add(directory, rec):
    """记一笔（O_APPEND 一次写一行，几个会话同时记也不串行）。"""
    os.makedirs(directory, exist_ok=True)
    rec = dict(rec, ts=rec.get('ts') or time.time())
    with D.checked_path(directory, D.EFFORT).open('a', encoding='utf-8') as f:
        f.write(json.dumps(rec, ensure_ascii=False) + '\n')
    return rec


def since(directory):
    """头一回问的时刻记下来，以后都给它：从这时起开工的分支才查有没有记档。"""
    p = D.checked_path(directory, D.EFFORT_SINCE)
    try:
        with open(p, encoding='utf-8') as f:
            return float(f.read().strip())
    except (OSError, ValueError):
        os.makedirs(directory, exist_ok=True)
        now = time.time()
        with open(p, 'w', encoding='utf-8') as f:
            f.write('%d\n' % now)
        return now


def by_branch(recs):
    """每个分支的最后一次开工。原始开工时间另保留给开工到首提交的统计。"""
    out = {}
    for r in recs:
        if r.get('kind') == 'plan':
            continue
        k = (r.get('repo') or '', r['branch'])
        cur = out.get(k)
        current = r.get('kind') == 'start' and 'suggested' in r
        if cur is None or current:
            hits, why = fields(r)
            ts, late = r.get('ts') or 0, bool(r.get('late'))
            out[k] = {'effort': r['effort'], 'start': r['effort'], 'hits': hits, 'why': why, 'changes': [],
                      'provider': r.get('provider') or UNKNOWN, 'model': r.get('model') or UNKNOWN,
                      'suggested': r.get('suggested'), 'difficulty': r.get('difficulty'), 'current': current,
                      'ts': cur['ts'] if cur else ts, 'late': cur['late'] if cur else late, 'run_ts': ts, 'run_late': late}
            continue
        cur['changes'].append((r.get('ts') or 0, r['effort'], r.get('why') or ''))
        cur['effort'] = r['effort']
        if isinstance(r.get('hits'), list):
            cur['hits'], _ = fields(r)
        elif r.get('hit'):
            hits, _ = legacy(r['hit'])
            if hits is not None:
                cur['hits'] = hits
    return out


def full_model(names, provider, model):
    if not isinstance(provider, str) or not isinstance(model, str):
        return model
    known = names.get((provider, model))
    if known is not None:
        return known
    base = re.sub(r'\[[^\[\]]+\]$', '', model)
    return base if names.get((provider, base)) == base else model


def flags(actual, *, model_names=None):
    fields = ('provider', 'model', 'effort')
    suggested = actual.get('suggested') or {}
    values = {k: actual.get(k) or UNKNOWN for k in fields}
    out = []
    if UNKNOWN in (values['provider'], values['model']):
        out.append('unknown')
    elif values['effort'] == UNKNOWN:
        out.append('effort-unknown')
    for k in fields:
        if k not in suggested or values[k] == UNKNOWN:
            continue
        used, expected = values[k], suggested[k]
        if k == 'model' and model_names:
            used = full_model(model_names, values['provider'], used)
            expected = full_model(model_names, suggested.get('provider'), expected)
        if used != expected:
            out.append('mismatch')
            break
    return out


def setting_text(row):
    fields = [row[k] if row[k] != UNKNOWN else t('unknown') for k in ('provider', 'model')]
    if row.get('effort'):
        fields.append(t('effort ') + (row['effort'] if row['effort'] != UNKNOWN else t('unknown')))
    return SEP.join(fields)


def info(eff, branches, day=None, tag=None, *, model_names=None):
    """开工记录，同名分支带仓库标签。"""
    out = []
    for rp, b in branches:
        e = eff.get((rp, b))
        if not e:
            continue
        row = {k: e[k] for k in ('provider', 'model', 'effort', 'suggested', 'current', 'start', 'hits', 'why')}
        out.append(dict(row, repo=rp, branch=b, name=(tag(rp) if tag else '') + b,
                        flags=flags(e, model_names=model_names) if e['current'] else [],
                        changes=[{'date': day(ts) if day else '', 'effort': lv, 'why': why} for ts, lv, why in e['changes']]))
    return out


def hit_ids(hits):
    if hits is None:
        return None
    numbers = {hit for hit in hits if type(hit) is int}
    return [i for i, name in enumerate(NAMES[:4], 1) if i in numbers or name in hits]


def hits_text(hits):
    return t(NONE) if hits == [] else t(', ').join(hit_name(name) for name in hits or ())


def line(x, level=None):
    """一行写档和命中的问题，四问全否也注明；没记命中哪问的只写档。默认给现在的档。"""
    h = hits_text(x.get('hits'))
    return (level or x['effort']) + (SEP + h if h else '')


def _body(x):
    """详情：开工那档一行，有原因加「为什么」，改过档的每次一行。"""
    out = [t('Actual settings: ') + setting_text(x)] if x.get('current') else [line(x, x['start'])]
    if x.get('why'):
        out.append(t('Reason: ') + x['why'])
    out += [t('{date}Changed to {effort}{reason}', date=c['date'] + ' ' if c.get('date') else '', effort=c['effort'], reason='：' + c['why'] if c.get('why') else '') for c in x.get('changes') or ()]
    if x.get('suggested'):
        out.append(t('Recommended: ') + setting_text(x['suggested']))
    out.extend(flag_text(f) for f in x.get('flags', ()))
    return out


def detail(xs):
    """pg step show 的开工记录：几个分支记得一样的只写一次；不一样的每个分支一段，
    头一行前面带分支名（非主仓库的带仓库标签，info 的 name；旧快照没有 name 的用 branch），下面几行缩进两格。"""
    if not xs:
        return []
    bodies = [_body(x) for x in xs]
    if all(b == bodies[0] for b in bodies):
        return bodies[0]
    out = []
    for x, b in zip(xs, bodies):
        out.append('%s：%s' % (x.get('name') or x['branch'], b[0]))
        out += ['  ' + y for y in b[1:]]
    return out


def word(xs):
    """块的步列表里那个词：现在的档；几个分支不一样的用「/」连。旧快照里的字串取开头的档。"""
    if isinstance(xs, str):
        w = re.split(r'[（，(,\s·]', xs, 1)[0]
        return w if w in LEGACY_DIFFICULTY else ''
    seen = []
    for x in xs or ():
        if x['effort'] not in seen:
            seen.append(x['effort'])
    return '/'.join(seen)


def unrecorded_branches(eff, worktrees, repos, git, since):
    """从 since 起开工、没记档的分支（绕过 pg start 开的）。worktrees 是 core.worktrees()，repos 是 collect 的
    （要 dir、main、prefix、open、merge_of）；本机的工作副本按它建的时刻算开工，其他按分支上第一个提交。合了的不报。"""
    out, seen = [], set()
    for w in worktrees:
        k = (w['repo'], w['branch'])
        seen.add(k)
        if k in eff or w['branch'] in repos.get(w['repo'], {}).get('merge_of', {}):
            continue
        try:
            st = os.stat(w['path'])
        except OSError:
            continue
        if getattr(st, 'st_birthtime', st.st_ctime) >= since:
            out.append((w['repo'], w['branch'], w.get('line') or ''))
    for name, rp in repos.items():
        for b in rp.get('open', []):
            if (name, b['name']) in seen or (name, b['name']) in eff:
                continue
            ref = rp['prefix'] + b['name']
            first = git(rp['dir'], 'log', '--reverse', '--format=%ct', '%s..%s' % (rp['main'], ref)).split()
            if first and int(first[0]) >= since:
                out.append((name, b['name'], ''))
    return out


def unrecorded_text(repo, branch, line, primary):
    label = '，'.join(x for x in (repo if repo != primary else '', line.rstrip('线') + '线' if line else '') if x)
    return t('No starting effort was recorded for branch `{branch}` ({repo}). Use pg take or pg start to begin work', branch=branch, repo=label or t('this repository'))
