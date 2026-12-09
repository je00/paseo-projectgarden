# -*- coding: utf-8 -*-
"""复盘的「花费」（试行）：近 7 天和再前 7 天各四个数。认法和样例在仓库的 spec/README.md「花费」、spec/fixtures/costs.json。

- 每合并步骤花费：本项目所有会话的花费 ÷ 同期步骤合并数；
- 协调占比：不是做一步的会话花的占几成（session_kind）；
- 流程活占比：做一步的会话里，流程活的调用花的占几成（call_kind）；
- 修补提交占比：落地主干的提交里，修近 7 天早些时候合进去的步的 fix 占几成（count_fixes）。

钱只读 Claude Code 的会话记录（$CLAUDE_CONFIG_DIR/projects，没设是 ~/.claude/projects），只读这两周改过的文件、按行读；
价目表是包里的 prices.json，配置 prices 一个模型一条盖写。别的代理的记录还没接：配置 agents 里有的写一句「没算进去」。
读不到的那一周前三个数是 None，原因写进 gaps；修补只看 git，照出。
"""
import datetime
import json
import os
import re

from . import commitmsg as CM
from . import core as B
from . import githistory as G
from . import parse as P
from .i18n import translator

t = translator(__name__)

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'prices.json'), encoding='utf-8') as _f:
    PRICES = json.load(_f)            # 每百万 token 的美元，官方价目（2026-11）


# ---------- 钱怎么算 ----------

def merge_prices(base, override):
    """配置 prices 盖写：写了的模型整条换掉，没有的加上。"""
    out = dict(base)
    out.update(override or {})
    return out


def find_price(model, table):
    """模型名等于条目名，或者条目名后面只多了 -<八位日期>、[…] 的，用那条；对不上 None。"""
    m = re.sub(r'\[[^\]]*\]$', '', model)
    return table.get(m) or table.get(re.sub(r'-\d{8}$', '', m))


def price(model, usage, table):
    """一次调用 -> (美元, token 数)；没价的美元是 None；代理自己造的（<synthetic>）、没写模型的不算，返回 None。"""
    if not model or model == '<synthetic>':
        return None
    u = usage or {}
    n = lambda k, d=u: int(d.get(k) or 0)        # noqa: E731
    inp, out, cr, cw = n('input_tokens'), n('output_tokens'), n('cache_read_input_tokens'), n('cache_creation_input_tokens')
    tokens = inp + out + cr + cw
    p = find_price(model, table)
    if p is None:
        return None, tokens
    if p.get('long') and inp + cr + cw > p['long']['above']:
        p = p['long']
    cc = u.get('cache_creation') if isinstance(u.get('cache_creation'), dict) else {}
    w5, w1 = n('ephemeral_5m_input_tokens', cc), n('ephemeral_1h_input_tokens', cc)
    w5 += max(0, cw - w5 - w1)                   # 没分时长的按 5 分钟
    usd = inp * p['input'] + out * p['output'] + cr * p['cache_read'] + w5 * p['cache_write_5m'] + w1 * p['cache_write_1h']
    return usd / 1e6, tokens


# ---------- 会话归哪类、调用归哪类 ----------

SEG = r'(?:^|[;&|(`\n])\s*(?:\w+=\S*\s+)*(?:\S*/)?'        # 一段命令的开头：前面可带环境变量，命令可带路径
PG_TAKE = re.compile(SEG + r'pg\s+take\b')
PG_ANY = re.compile(SEG + r'pg\s+[a-z]')
GIT_FLOW = re.compile(SEG + r'git(?:\s+(?:-C\s+\S+|-c\s+\S+|--[\w-]+(?:=\S+)?))*\s+(?:merge|push|pull|fetch|rebase)(?=\s|$|[;&|)])')
REVIEW = re.compile(r'审查|\breview', re.I)


def under(path, d):
    return path == d or path.startswith(d.rstrip('/') + '/')


def session_kind(cwd, commands, project, worktrees):
    """会话开在哪、跑过什么 -> 'step'（做一步的）、'coord'（协调）、None（不是本项目的）。"""
    c = os.path.normpath(cwd)
    if any(under(c, d) for d in worktrees):
        return 'step'
    hit = [d for d in project if under(c, d)]
    if not hit:
        return None
    if any('/.claude/worktrees/' in c[len(d.rstrip('/')):] + '/' for d in hit):
        return 'step'
    return 'step' if any(PG_TAKE.search(x or '') for x in commands) else 'coord'


def process_tool(t):
    name, inp = t.get('name') or '', t.get('input') if isinstance(t.get('input'), dict) else {}
    if name == 'Bash':
        cmd = str(inp.get('command') or '')
        return bool(PG_ANY.search(cmd) or GIT_FLOW.search(cmd))
    if name in ('Agent', 'Task'):
        return bool(REVIEW.search('%s\n%s' % (inp.get('description') or '', inp.get('prompt') or '')))
    return name == 'SendMessage' or (name.startswith('mcp__') and 'send' in name.lower())


def call_kind(tools, prev=None, review=False):
    """一次调用 -> 'process'（流程活）或 'build'（写和测）。prev 是同一份记录里上一次调用归的类，review 是在审查子代理里。"""
    if review:
        return 'process'
    if not tools:
        return prev or 'build'
    return 'process' if any(process_tool(t) for t in tools) else 'build'


# ---------- 修补怎么认 ----------

TYPE = re.compile(r'^(%s)(\([^)]*\))?!?:' % '|'.join(CM.TYPES))


def count_fixes(landed, steps):
    """按先后落地的 [{branch, commits: [{subject, step}]}]，steps {短名: {refs, branches}} -> {commits, fixes, no_step}。"""
    of_branch = {b: k for k, s in steps.items() for b in s['branches']}
    of_ref = {r: k for k, s in steps.items() for r in s['refs']}
    merged, n, fixes, no_step = set(), 0, 0, 0
    for land in landed:
        for c in land['commits']:
            n += 1
            m = TYPE.match(c['subject'])
            if not m or m.group(1) != 'fix':
                continue
            refs = [x.strip() for x in c['step'] if x.strip()]
            if not refs:
                no_step += 1
            elif {of_ref.get(x) for x in refs} & merged:
                fixes += 1
        if land.get('branch') in of_branch:
            merged.add(of_branch[land['branch']])
    return {'commits': n, 'fixes': fixes, 'no_step': no_step}


def landings(d, since):
    """各仓库主干 first-parent 上 since 以后的落地，按时刻排：[(时刻, {branch: '<仓库>:<分支>' 或 None, commits})]。"""
    out = []
    mains = B.main_branch_names()
    for name, rp in d['repos'].items():
        log = B.git(rp['dir'], 'log', rp['main'], '--first-parent', '--since=@%d' % since, '--format=%H%x1f%ct%x1f%P%x1f%s')
        for line in reversed(log.splitlines()):
            h, ct, parents, subj = (line.split('\x1f', 3) + ['', '', ''])[:4]
            ps = parents.split()
            br = P.merged_branch(subj, mains=mains) if len(ps) > 1 else None
            rng = ['%s..%s' % (ps[0], h)] if len(ps) > 1 else ['-1', h]
            raw = B.git(rp['dir'], 'log', '--no-merges', '--reverse', '--format=%s%x1f%(trailers:key=Step,valueonly,separator=%x2C)%x1e', *rng)
            commits = [{'subject': s, 'step': t.split(',')} for s, t in (x.strip('\n').split('\x1f', 1) for x in raw.split('\x1e') if '\x1f' in x)]
            out.append((int(ct or 0), {'branch': '%s:%s' % (name, br) if br else None, 'commits': commits}))
    out.sort(key=lambda x: x[0])
    return out


def plan_steps(d):
    """布局中登记的步（含已收口的） -> {短名: {refs, branches: ['<仓库>:<分支>']}}。"""
    out = {}
    for g in d['groups'] + (d.get('done_groups') or []):
        for r in g['rows']:
            s = out.setdefault(r['step'], {'refs': [], 'branches': []})
            s['refs'] += B.step_refs(r)
            s['branches'] += ['%s:%s' % k for k in B.declared_branches(r)]
    return out


# ---------- 读会话记录 ----------

def logs_dir():
    return os.path.join(os.environ.get('CLAUDE_CONFIG_DIR') or os.path.expanduser('~/.claude'), 'projects')


def enc(path):
    """Claude Code 放一个工作目录的会话记录的目录名。"""
    return re.sub(r'[^A-Za-z0-9]', '-', path)


def stamp(s):
    try:
        return datetime.datetime.fromisoformat(str(s).replace('Z', '+00:00')).timestamp()
    except ValueError:
        return None


def text_of(r):
    c = (r.get('message') or {}).get('content') if isinstance(r.get('message'), dict) else None
    if isinstance(c, list):
        return '\n'.join(b.get('text') or '' for b in c if isinstance(b, dict) and b.get('type') == 'text')
    return c if isinstance(c, str) else ''


def keep_max(into, usage):
    for k, v in usage.items():
        if isinstance(v, dict):
            keep_max(into.setdefault(k, {}), v)
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            into[k] = max(into.get(k) or 0, v)


def read_log(path):
    """一份会话记录 -> {cwd, ask（头一条用户提示）, commands, calls: [(调用号, {ts, model, usage, tools})], known}。
    同一次调用分几行写（一块内容一行）的合成一次；known 是有没有认得的记录（user、assistant 带 message）。"""
    cwd, ask, known, calls, order, commands = None, None, False, {}, [], []
    with open(path, 'rb') as f:
        for line in f:
            if cwd is not None and ask is not None and b'"assistant"' not in line:
                continue
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if not isinstance(r, dict):
                continue
            if cwd is None and isinstance(r.get('cwd'), str):
                cwd = r['cwd']
            t, m = r.get('type'), r.get('message')
            if t in ('user', 'assistant') and isinstance(m, dict):
                known = True
            if ask is None and t == 'user':
                ask = text_of(r)
            if t != 'assistant' or not isinstance(m, dict) or not m.get('id') or not isinstance(m.get('usage'), dict):
                continue
            c = calls.get(m['id'])
            if c is None:
                c = calls[m['id']] = {'ts': stamp(r.get('timestamp')), 'model': m.get('model'), 'usage': {}, 'tools': []}
                order.append(m['id'])
            keep_max(c['usage'], m['usage'])
            for b in m.get('content') if isinstance(m.get('content'), list) else []:
                if isinstance(b, dict) and b.get('type') == 'tool_use':
                    c['tools'].append({'name': b.get('name'), 'input': b.get('input')})
                    if b.get('name') == 'Bash' and isinstance(b.get('input'), dict):
                        commands.append(str(b['input'].get('command') or ''))
    return {'cwd': cwd, 'ask': ask or '', 'commands': commands, 'calls': [(i, calls[i]) for i in order], 'known': known}


def project_dirs():
    """(项目根和各仓库, 本项目的工作副本目录)，原样和解开链接的两种写法都算。"""
    both = lambda xs: sorted({os.path.normpath(os.path.abspath(x)) for x in xs} | {os.path.realpath(x) for x in xs})   # noqa: E731
    worktrees = [w['path'] for w in B.worktrees()]
    return both([B.ROOT] + [p for _, p in B.REPOS]), both([B.WTROOT] + worktrees)


def read_claude(since, table):
    """读 since 以后改过的本项目会话记录 -> ([{ts, kind, cls, model, usd, tokens}], 读不到的原因或 None)。"""
    root = logs_dir()
    if not os.path.isdir(root):
        return None, t('Unavailable: Claude Code session log directory does not exist ({path})', path=root)
    project, worktrees = project_dirs()
    heads = tuple(enc(x) for x in project + worktrees)
    files = []
    for name in os.listdir(root):
        if not name.startswith(heads):
            continue
        for at, _, fs in os.walk(os.path.join(root, name)):
            for f in fs:
                p = os.path.join(at, f)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                if f.endswith('.jsonl') and st.st_mtime >= since:
                    files.append((os.path.basename(at) == 'subagents', getattr(st, 'st_birthtime', st.st_mtime), p))
    files.sort()                                        # 会话在前、子代理在后，各按建的先后：分叉复制的调用算头一份
    kinds, seen, out, known = {}, set(), [], False

    def kind_of(info):
        return session_kind(info['cwd'], info['commands'], project, worktrees) if info['cwd'] else None

    for sub, _, p in files:
        info = read_log(p)
        known = known or info['known']
        if sub:                                         # <会话>/subagents/agent-*.jsonl 跟派它的会话归一类
            parent = os.path.dirname(os.path.dirname(p)) + '.jsonl'
            if parent not in kinds and os.path.exists(parent):
                kinds[parent] = kind_of(read_log(parent))
            kind, review = kinds.get(parent) or kind_of(info), bool(REVIEW.search(info['ask']))
        else:
            kind = kinds[p] = kind_of(info)
            review = False
        if kind is None:
            continue
        prev = None
        for i, c in info['calls']:
            prev = call_kind(c['tools'], prev, review)
            if i in seen or c['ts'] is None:
                continue
            seen.add(i)
            got = price(c['model'], c['usage'], table)
            if got is not None:
                out.append({'ts': c['ts'], 'kind': kind, 'cls': prev, 'model': c['model'], 'usd': got[0], 'tokens': got[1]})
    if files and not known:
        return None, t('Unavailable: none of the {count} changed session logs could be read. The format may have changed', count=len(files))
    return out, None


# ---------- 一周的四个数 ----------

def week_part(calls, gap, merges, landed, steps):
    fix = count_fixes(landed, steps)
    fix['share'] = fix['fixes'] / fix['commits'] if fix['commits'] else None
    count = merges['step_merges']
    w = {**merges, 'usd': None, 'unpriced': {}, 'per_step_merge': None, 'coord': None, 'process': None,
         'fix': fix, 'gaps': []}
    if not count:
        w['gaps'].append(t('Cost per step merge is unavailable because no steps merged'))
    xs = [c for c in calls or [] if merges['since'] <= c['ts'] < merges['until']]
    if calls is None or not xs:
        w['gaps'].append(gap or t('Unavailable: no sessions found for this project in the past 7 days'))
        return w
    usd = sum(c['usd'] for c in xs if c['usd'] is not None)
    for c in xs:
        if c['usd'] is None:
            w['unpriced'][c['model']] = w['unpriced'].get(c['model'], 0) + c['tokens']
    step = sum(c['usd'] for c in xs if c['usd'] is not None and c['kind'] == 'step')
    proc = sum(c['usd'] for c in xs if c['usd'] is not None and c['kind'] == 'step' and c['cls'] == 'process')
    coord = usd - step
    w['usd'] = usd
    w['per_step_merge'] = usd / count if count else None
    w['coord'] = {'usd': coord, 'share': coord / usd} if usd else None
    w['process'] = {'usd': proc, 'share': proc / step, 'step_usd': step} if step else None
    if not step:
        w['gaps'].append(t('Workflow share is unavailable because no step sessions were recorded'))
    return w


def collect(d, now, *, merges=None):
    """-> {week, prev, notes}。week（到现在往回 7 天）、prev（再往回 7 天）各是：
    since、until 这 7 天的起止（秒）；usd 花了多少美元（读不到是 None）；unpriced {没价的模型: token 数}；
    step_merges、per_step_merge；coord {usd, share} 协调；process {usd, share, step_usd} 做一步的会话里的流程活；
    fix {commits, fixes, no_step, share} 修补提交；gaps 读不到的原因。notes 是没接的代理这类说明。"""
    agents = list(B.CFG.get('agents') or [])
    notes = [t('Session logs for {agent} are unsupported and excluded from cost totals', agent=a) for a in agents if a != 'claude']
    table = merge_prices(PRICES, B.CFG.get('prices'))
    if merges is None:
        merges = {name: G.merge_counts(window) for name, window in G.merge_weeks(d['merges'], now).items()}
    since = merges['prev']['since']
    if 'claude' in agents:
        calls, gap = read_claude(since, table)
    else:
        calls, gap = None, t('Unavailable: claude is absent from agents. Cost reporting reads Claude Code session logs')
    land, steps = landings(d, since), plan_steps(d)
    out = {'notes': notes}
    for key, window in merges.items():
        landed = [x for stamp, x in land if window['since'] <= stamp < window['until']]
        out[key] = week_part(calls, gap, window, landed, steps)
    return out


# ---------- 报告 ----------

def part(c):
    """报告「花费」一节。"""
    w, v = c['week'], c['prev']
    usd = lambda x: t('unavailable') if x is None else '%.2f' % x                       # noqa: E731
    pct = lambda x: t('unavailable') if x is None else '%.0f%%' % (x * 100)             # noqa: E731
    share = lambda x: None if x is None else x['share']                          # noqa: E731
    rows = [t('- Cost per step merge: {cost}{unit} (prior 7 days {previous}). Past 7 days: USD {total} across {count} step merges',
              cost=usd(w['per_step_merge']), unit='' if w['per_step_merge'] is None else t(' USD'),
              previous=usd(v['per_step_merge']), total=usd(w['usd']), count=w['step_merges']),
            t('- Coordination share: {share} (prior 7 days {previous}){detail}', share=pct(share(w['coord'])), previous=pct(share(v['coord'])), detail='' if w['coord'] is None else t('. Sessions outside step work cost USD {total:.2f}', total=w['coord']['usd'])),
            t('- Workflow share: {share} (prior 7 days {previous}){detail}', share=pct(share(w['process'])), previous=pct(share(v['process'])), detail='' if w['process'] is None else
                                        t('. Step sessions cost USD {total:.2f}, including USD {workflow:.2f} for pg commands, merges, pushes, reviews and messages', total=w['process']['step_usd'], workflow=w['process']['usd'])),
            t('- Fix commit share: {share} (prior 7 days {previous}). Past 7 days: {commits} commits landed on main, including {fixes} fixes{detail}', share=pct(w['fix']['share']), previous=pct(v['fix']['share']), commits=w['fix']['commits'], fixes=w['fix']['fixes'], detail=t('. Excluded {count} fix commits without a Step trailer', count=w['fix']['no_step']) if w['fix']['no_step'] else '')]
    for name, x in ((t('Past 7 days: '), w), (t('Prior 7 days: '), v)):
        if x['unpriced']:
            rows.append(t('- {period}models without prices, excluded from totals: {models}', period=name, models='、'.join('%s %s token' % (m, format(n, ',')) for m, n in sorted(x['unpriced'].items()))))
        if x['gaps']:
            rows.append('- %s：%s' % (name, '；'.join(x['gaps'])))
    rows += ['- %s' % n for n in c['notes']]
    rows += ['', t('Costs use Claude Code session logs and the packaged price list, with optional prices overrides. The spec describes how sessions and calls are classified. Coordination covers planning, deployment, and project management. Other step work outside workflow calls includes coding and testing.')]
    return rows
