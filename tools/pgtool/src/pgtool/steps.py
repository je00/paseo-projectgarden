# -*- coding: utf-8 -*-
"""复盘的「按步耗时和返工」：近 7 天合并或上线了的分支，一个分支一行（照技能 dev-workflow「探路」调门槛用）。

四段时间（秒；查不到的是 None，原因记在 gaps，不猜）：
- start  开工 → 首个提交：开工时刻取领活记录（effort.jsonl 的 ts），补记的、晚于首个提交的不算；
- write  首个提交 → 最后提交：写和返工；
- wait   最后提交 → 合并：等合，含检查、审查、排队；
- deploy 合并 → 上线：合并点头一回进 deploy/* 标记的时刻（标记名里的北京时间）。
首个提交取分支上最早的作者时间（rebase 不改它），最后提交取提交者时间（改写过的按改写的时刻）。

检查：从本地测试健康跑次（health-times）统计提交在这个分支上（合并基点到分支头，含并主干的合并提交）的趟数、
合计分钟（没记 wall 的只数趟）。pg check 本身不记时长，凭证只说过没过，不算在这里。

返工迹象：
- 修补：首个功能提交（类型不是 test、docs、chore、build、ci 的头一个；都不是就取头一个）以后，类型 fix、test 或说明里写了照审查改的提交；
  占比按分支上全部提交（不含合并）算；一个提交的类型都认不出的分支占比留空；
- 审查轮数：说明里写的「第 N 轮」取最大的，没写的数照审查改的提交；
- 改档：旧历史中的改档次数。

探路：按探路前缀识别；前缀之后是开写步的名字或别名，也可按探路产出的工作文档配对。
- 漏判：没探路直接写的步里，审查轮数 ≥ ROUNDS 或修补占比超过 FIX_SHARE 的；
- 白探：探路步正文或它引用的工作文档包含中英文的固定结论句。
"""
import json
import os
import posixpath
import re
import subprocess

from . import commitmsg as C, core as B, docrefs as D, parse as P, words as W
from . import data_paths as DP
from .i18n import translator


t = translator(__name__)

SCOUT = ('探路：', '探路:', 'Scout:')
NO_CHANGE = '前提全对、做法没变'
CONCLUSION = re.compile(r'^(?:(?:\*\*)?(?:探路结论|结论|总结)(?:\*\*)?[：:](?:\*\*)?)?'
                        + NO_CHANGE + r'(?:$|[。.!！：:])')
EN_CONCLUSION = re.compile(r'^\s*(?:(?:\*\*)?(?:Scouting conclusion|Conclusion|Summary)(?:\*\*)?'
                           r':(?:\*\*)?\s*)?Premises hold; approach unchanged(?:$|[.!:]|\s*$)')
HEADING = re.compile(r'^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$')
ACCEPTANCE = {'验收标准', 'acceptance criteria'}
ROUNDS = 2                           # 漏判门槛：审查轮数到这么多
FIX_SHARE = 0.5                      # 漏判门槛：修补提交超过这么多
WEEK = 7 * 86400
LOOK = 40 * 86400                    # 合并点往回最多看多久（近 7 天上线的可能是更早合的）

TYPE = re.compile(r'^(%s)(\([^)]*\))?!?:' % '|'.join(C.TYPES))      # 照技能 commit-style 认的类型
NOT_FEATURE = {'test', 'docs', 'chore', 'build', 'ci'}
FIX_TYPES = {'fix', 'test'}
REVIEW = re.compile(r'(照|按|根据)[^。；\n]{0,10}审查|审查[^。；\n]{0,6}(补|改|点名|查出)|\b(first|second|third|fourth|fifth)\s+review\b', re.I)
ROUND = re.compile(r'第\s*([0-9]+|[一二三四五六七八九十]+)\s*轮')
EN_ROUND = re.compile(r'\b(first|second|third|fourth|fifth)\s+review', re.I)
CN = {c: i + 1 for i, c in enumerate('一二三四五六七八九十')}

GAP = {
    'start': {'no-effort': 'No start record', 'late': 'Start record was added after work began', 'after-first': 'Start record is later than the first commit'},
    'deploy': {'no-tags': 'No deployment tags in this repository', 'not-yet': 'Not deployed yet', 'before-tags': 'Deployed before the first tag'},
    'checks': {'none': 'No code health timings for commits on the branch'},
    'fix_share': {'no-type': 'Unrecognized commit type'},
    'doc': {'none': 'Scouting step lacks a plan body', 'gone': 'Referenced work document is unavailable'},
}


def norm(s):
    return re.sub(r'\s+', '', s).replace('，', '、').replace(',', '、')


def unchanged_conclusion(body):
    acceptance_level = 0
    for line, in_code, _ in P.markdown_lines(body):
        if in_code:
            continue
        heading = HEADING.match(line)
        if heading:
            level = len(heading[1])
            if not acceptance_level or level <= acceptance_level:
                acceptance_level = level if heading[2].casefold() in ACCEPTANCE else 0
        elif not acceptance_level and (CONCLUSION.match(norm(line)) or EN_CONCLUSION.match(line)):
            return True
    return False


def is_scout(name):
    return name.startswith(SCOUT)


def ordinal(s):
    en = ('first', 'second', 'third', 'fourth', 'fifth')
    if s.lower() in en:
        return en.index(s.lower()) + 1
    if s.isdigit():
        return int(s)
    if s in CN:
        return CN[s]
    if s.startswith('十'):
        return 10 + CN.get(s[1:], 0)
    if '十' in s:
        a, _, b = s.partition('十')
        return CN.get(a, 1) * 10 + CN.get(b, 0)
    return 0


def rework(msgs):
    """[(标题, 全文)]（旧的在前）-> (修补数, 审查轮数)。认得出类型的不到一半，修补数是 None（认不出）。"""
    types = [(TYPE.match(s).group(1) if TYPE.match(s) else None) for s, _ in msgs]
    review = [bool(REVIEW.search(b)) for _, b in msgs]
    said = [ordinal(m) for _, b in msgs for m in ROUND.findall(b) + EN_ROUND.findall(b) if ('审查' in b or 'review' in b.lower())]
    rounds = max(said) if said else sum(1 for i, r in enumerate(review) if r and not (i and review[i - 1]))
    if sum(1 for t in types if t) * 2 < len(types):
        return None, rounds
    first = next((i for i, t in enumerate(types) if t and t not in NOT_FEATURE), 0)
    fixes = sum(1 for i in range(first + 1, len(msgs)) if types[i] in FIX_TYPES or review[i])
    return fixes, rounds


def first_deploy(rp, tags, m, mts):
    """合并提交 m 头一回进的上线标记时刻（不早于合并）；tags [(时刻, 提交)] 旧的在前。
    -> (时刻, None) 或 (None, 原因)：头一回就进了这个仓库最早的标记的，可能打标记以前就上了，时刻不知道。"""
    for i, (ts, sha) in enumerate(tags):
        if ts < mts - 60:
            continue
        if subprocess.run(['git', '-C', rp['dir'], 'merge-base', '--is-ancestor', m, sha], capture_output=True).returncode == 0:
            if i == 0:
                return None, 'before-tags'
            return max(ts, mts), None
    return None, 'not-yet'


def health_runs(d):
    """这个仓库交过的代码健康的时长：{提交: [wall 或 None]}。"""
    roots = sorted((int(ct), h) for ct, h in (l.split() for l in B.git(d, 'log', '--max-parents=0', '--format=%ct %H', 'HEAD').splitlines()
                                               if len(l.split()) == 2))
    if not roots:
        return {}
    top = DP.store_path('machine', DP.HEALTH_TIMES, roots[0][1][:12])
    out = {}
    try:
        names = sorted(n for n in os.listdir(top) if n.endswith('.json'))
    except OSError:
        return {}
    for n in names:
        try:
            with open(os.path.join(top, n), encoding='utf-8') as f:
                r = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(r, dict) and r.get('commit'):
            w = r.get('wall')
            out.setdefault(r['commit'], []).append(float(w) if isinstance(w, (int, float)) else None)
    return out


def collect(d, now):
    from . import effort as F
    eff = F.by_branch(F.load(B.MANAGED.state))
    step_of, plan = {}, {}
    for g in d['groups'] + (d.get('done_groups') or []):
        for r in g['rows']:
            brs = B.declared_branches(r)
            for k in brs:
                step_of.setdefault(k, r)
            plan.setdefault(r['step'], {'name': r['name'], 'aliases': r.get('aliases', []), 'scout': is_scout(r['name']),
                                        'docs': r.get('docs', []), 'body': r.get('body') or ''})
    rows = []
    for name, rp in d['repos'].items():
        tags = rp['deploy_tags']
        gates = None
        for b, m in rp['merge_of'].items():
            mts = int(B.git(rp['dir'], 'show', '-s', '--format=%ct', m).strip() or 0)
            if mts < now - LOOK:
                continue
            dts, dwhy = first_deploy(rp, tags, m, mts) if tags else (None, 'no-tags')
            if mts < now - WEEK and not (dts and dts >= now - WEEK):
                continue
            p1, p2 = (B.git(rp['dir'], 'rev-parse', m + '^1', m + '^2').split() + ['', ''])[:2]
            if not p2:
                continue
            log = B.git(rp['dir'], 'log', '--reverse', '--no-merges', '--format=%H%x1f%at %ct%x1f%s%x1f%B%x1e', '%s..%s' % (p1, p2))
            cs = [x.strip('\n').split('\x1f', 3) for x in log.split('\x1e') if x.strip()]
            if not cs:
                continue
            first, last = min(int(c[1].split()[0]) for c in cs), int(cs[-1][1].split()[1])
            gaps = {}
            e = eff.get((name, b))
            start = None
            if not e:
                gaps['start'] = 'no-effort'
            elif e['late']:
                gaps['start'] = 'late'
            elif e['ts'] > first:
                gaps['start'] = 'after-first'
            else:
                start = first - int(e['ts'])
            if dts is None:
                gaps['deploy'] = dwhy
            if gates is None:
                gates = health_runs(rp['dir'])
            on = B.git(rp['dir'], 'rev-list', '%s..%s' % (p1, p2)).split()
            walls = [w for c in on for w in gates.get(c, [])]
            if not walls:
                gaps['checks'] = 'none'
            fixes, rounds = rework([(c[2], c[3]) for c in cs])
            if fixes is None:
                gaps['fix_share'] = 'no-type'
            r = step_of.get((name, b))
            rows.append({
                'step': r['step'] if r else '', 'name': r['name'] if r else '', 'id': r['id'] if r else '',
                'scout': bool(r and is_scout(r['name'])),
                'repo': name, 'branch': b, 'merge': m[:10], 'merged_at': mts, 'deployed_at': dts,
                'effort': e['effort'] if e else None, 'effort_changes': len(e['changes']) if e else 0,
                'seg': {'start': start, 'write': last - first, 'wait': mts - last, 'deploy': (int(dts) - mts) if dts else None},
                'checks': {'runs': len(walls), 'minutes': round(sum(w for w in walls if w) / 60.0, 1)},
                'commits': len(cs), 'fixes': fixes, 'rounds': rounds, 'gaps': gaps})
    rows.sort(key=lambda x: x['merged_at'])
    docs = d.get('docs', {})
    pairing_documents(d['layout'], d['repos'], plan, docs)
    return {'since': now - WEEK, 'rows': rows, 'scouts': scouts(rows, plan, docs),
            'thresholds': {'rounds': ROUNDS, 'fix_share': FIX_SHARE, 'no_change': NO_CHANGE},
            'gaps': gap_counts(rows)}


def heavy(x):
    share = (x['fixes'] / float(x['commits'])) if x['fixes'] is not None and x['commits'] else 0
    return x['rounds'] >= ROUNDS or share > FIX_SHARE


def pairing_documents(layout, repos, plan, docs):
    """从计划范围和 Git 合并事实认探路产出，保留原引用清单给白探统计。"""
    pages = {}
    for folder, entries in (('steps', layout.steps), ('requirements', layout.reqs)):
        for name in entries:
            key = f'{folder}/{name}.md'
            pages[key] = pages[f'{folder}/done/{name}.md'] = key
    referenced = set()
    for name, step in plan.items():
        if step['scout']:
            continue
        refs = {pages[m[1]] for m in D.TOKEN.finditer(step['body']) if m[1] in pages}
        step['plan_refs'] = refs | {f'steps/{name}.md'}
        referenced.update(step['docs'])
    workdirs = {posixpath.normpath(path) for path in B.CFG.get('workdocs') or []}
    root = os.path.realpath(B.ROOT)
    repo_dirs = {repo: os.path.relpath(os.path.realpath(path), root) for repo, path in B.REPOS if path}
    for name, step in plan.items():
        if not step['scout']:
            continue
        source = layout.steps[name]
        try:
            scope = set(B.layout_scope(source))
        except ValueError:
            scope = set()
        step['plan_outputs'] = {pages[path] for repo, path in scope if repo == B.primary() and path in pages}
        step['work_outputs'] = written_workdocs(step, referenced, docs, repos, repo_dirs, B.layout_branches(source), scope, workdirs)


def written_workdocs(step, referenced, docs, repos, repo_dirs, branches, scope, workdirs):
    """共享的工作文件须由探路分支写入。拿合并时的改动认，工作文件后来删了也能对上。"""
    shared = set(step['docs']) & referenced
    written = set()
    for repo, branch in branches:
        rp = repos.get(repo, {})
        merge = rp.get('merge_of', {}).get(branch)
        if not merge:
            continue
        paths = {docs[key]['path']: key for key in shared if docs[key]['repo'] == repo_dirs.get(repo)
                 and ((repo, docs[key]['path']) in scope or posixpath.dirname(key) in workdirs)}
        if paths:
            code, changed = D.git(rp['dir'], 'diff', '--name-only', '-z', '--no-renames', '--diff-filter=AM',
                                  merge + '^1', merge, '--', *(':(literal)' + path for path in sorted(paths)))
            if code == 0:
                written.update(paths[path] for path in changed.decode('utf-8', 'replace').split('\0') if path in paths)
    return written


def scouts(rows, plan, docs):
    """探路步配开写步，算漏判、白探；plan 包括已收口的步（探路步可能早几周就合了）。
    按步算（一步几个分支的，有一个分支过门槛就算）。"""
    week = {}
    for x in rows:
        if x['step']:
            week.setdefault(x['step'], []).append(x)
    pairs, scouted = [], set()
    for s, sp in plan.items():
        if not sp['scout']:
            continue
        prefix = next(p for p in SCOUT if sp['name'].startswith(p))
        topic = sp['name'][len(prefix):].strip()
        for w, wp in plan.items():
            if wp['scout']:
                continue
            if (topic and (topic == wp['name'] or topic in wp['aliases'])
                    or sp['plan_outputs'] & wp['plan_refs'] or sp['work_outputs'].intersection(wp['docs'])):
                scouted.add(w)
                if s in week or w in week:
                    pairs.append([s, w])
    wasted, unknown = [], []
    for s in week:
        sp = plan.get(s)
        if not sp or not sp['scout']:
            continue
        found = unchanged_conclusion(sp['body'])
        if not found and sp['docs']:
            texts = [D.read(B.CFG, B.ROOT, p, docs.get(p)) for p in sp['docs']]
            found = any(t and unchanged_conclusion(t['text']) for t in texts)
            if not any(texts) and not sp['body']:
                unknown.append([s, 'gone'])
        elif not sp['body']:
            unknown.append([s, 'none'])
        if found:
            wasted.append(s)
    missed = [s for s, xs in week.items() if not xs[0]['scout'] and s not in scouted and any(heavy(x) for x in xs)]
    return {'pairs': pairs, 'missed': missed, 'wasted': wasted, 'unknown_docs': unknown,
            'scout_steps': sum(1 for s in week if plan.get(s, {}).get('scout'))}


def gap_counts(rows):
    out = {}
    for x in rows:
        for k, why in x['gaps'].items():
            out.setdefault(k, {}).setdefault(why, 0)
            out[k][why] += 1
    return out


def dur(s):
    if s is None:
        return '—'
    if s < 3600:
        return t('{minutes} min', minutes=round(s / 60.0))
    if s < 48 * 3600:
        return t('{hours:.1f} h', hours=s / 3600.0)
    return t('{days:.1f} d', days=s / 86400.0)


SEG = {'start': 'Start to first commit', 'write': 'Implementation and rework', 'deploy': 'Merge to deployment', 'checks': 'Checks', 'fix_share': 'Rework share'}


def part(data):
    rows = data['rows']
    if not rows:
        return [t('- No branches merged or deployed in the past 7 days')]
    out = [t('One row per branch merged or deployed in the past 7 days. Durations use commits, merges, deployment tags, and start records. Missing data appears as “—”.'),
           t('Rework counts fix and test commits and review follow-ups after the first feature commit. Review rounds come from explicit round numbers or the number of review follow-up groups.'), '',
           t('| Step | Branch | Start to first commit | Implementation and rework | {wait} | Merge to deployment | Checks | Rework/commits | Review rounds | Legacy effort changes |', wait=W.word('line', 'merge')),
           '|---|---|---|---|---|---|---|---|---|---|']
    for x in rows:
        s = x['seg']
        c = x['checks']
        ck = (t('{runs} runs, {minutes} min', runs=c['runs'], minutes=('%.1f' % c['minutes']).rstrip('0').rstrip('.')) if c['minutes'] else t('{runs} run(s)', runs=c['runs'])) if c['runs'] else '—'
        fx = '%d/%d' % (x['fixes'], x['commits']) if x['fixes'] is not None else '?/%d' % x['commits']
        out.append('| %s | %s | %s | %s | %s | %s | %s | %s | %d | %d |' % (
            (x['name'] or t('(unregistered)')).replace('|', '/'), x['branch'] if x['repo'] == B.primary() else '%s:%s' % (x['repo'], x['branch']),
            dur(s['start']), dur(s['write']), dur(s['wait']), dur(s['deploy']), ck, fx, x['rounds'], x['effort_changes']))
    sc = data['scouts']
    titles = {x['step']: x['name'] for x in rows if x['name']}
    title = lambda key: titles.get(key, key)
    out += ['', t('Scouting thresholds: at least {rounds} review rounds or more than {percent:d}% rework:', rounds=ROUNDS, percent=int(FIX_SHARE * 100))]
    out.append(t('- Scouted {count} step(s){details}', count=sc['scout_steps'], details=t(': ') + t('; ').join('%s → %s' % (title(a), title(b)) for a, b in sc['pairs']) if sc['pairs'] else ''))
    missed = (t(': ') + t(', ').join(title(x) for x in sc['missed']) if sc['missed']
              else t(' (implementation started without scouting and rework exceeded the threshold)'))
    out.append(t('- **Missed scouting** for {count} step(s){details}', count=len(sc['missed']), details=missed))
    wasted = (t(': ') + t(', ').join(title(x) for x in sc['wasted']) if sc['wasted']
              else t(' (plan says “{conclusion}”)', conclusion=t('All assumptions held and the approach stayed the same')))
    out.append(t('- **Unnecessary scouting** for {count} step(s){details}', count=len(sc['wasted']), details=wasted))
    for s, why in sc['unknown_docs']:
        out.append(t('- Could not assess scouting for {step}: {reason}', step=title(s), reason=t(GAP['doc'][why])))
    if data['gaps']:
        out += ['', t('Missing measurements:')]
        for k, ws in data['gaps'].items():
            label = W.word('line', 'merge') if k == 'wait' else t(SEG[k])
            details = t('; ').join(t('{reason}: {count} branch(es)', reason=t(GAP[k][w]), count=n) for w, n in ws.items())
            out.append(t('- {label}: {details}', label=label, details=details))
    return out
