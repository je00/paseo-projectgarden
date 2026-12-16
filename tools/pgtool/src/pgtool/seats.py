# -*- coding: utf-8 -*-
"""从看板同一份布局和事实列位子、待接手和待开工的步，以及会话开工提示。"""
import os

from . import agents as A
from . import attachments as AT
from . import core as C
from . import deprepos as D
from . import effort as F
from . import inbox
from . import layoutgit as LG
from . import parse as P
from . import planfiles as PF
from . import stepstate as S
from . import take as T
from . import words as W
from .i18n import tn, translator

t = translator(__name__)
legacy = translator(__name__, fixed='zh')

TOP = 5          # 队列列前几步


def held_for(ts, now):
    """占了多久：「40 分钟」「3 小时」「2 天」。"""
    s = max(0, int(now - ts))
    if s < 3600:
        return tn(t, '{n} minute', '{n} minutes', max(1, s // 60))
    if s < 86400 * 2:
        return tn(t, '{n} hour', '{n} hours', s // 3600)
    return tn(t, '{n} day', '{n} days', s // 86400)


def old_line(name):
    """老做法的线会话：会话名去掉项目名后是「主线」或「…线」。"""
    s = (name or '').split('｜')[0].split('|')[0].strip()
    head, _, rest = s.partition(' ')
    proj = C.CFG.get('name', '')
    if proj and rest.strip() and proj.lower().startswith(head.lower()):
        s = rest.strip()
    return s.endswith('线') and len(s) >= 2


def deps_of(branches):
    """一步各分支的依赖检出（配了 depends_on、那份检出在的）：[{repo, branch, dep, path, env}]。会话自己手跑命令时照它找路径。"""
    out = []
    for rp, b in branches:
        try:
            d = D.dep_of(rp)
        except ValueError:
            continue
        if d and os.path.isdir(D.path_of(rp, b, d[0])):
            out.append({'repo': rp, 'branch': b, 'dep': d[0], 'path': D.path_of(rp, b, d[0]), 'env': D.env_name(d[0])})
    return out


def of(d, top=TOP):
    """占着的步，以及队列前 top 步。"""
    now = d['now']
    q, _, _ = S.evaluate(d)
    wt = {(w['repo'], w['branch']): w['path'] for w in d['worktrees']}
    recs = F.by_branch(F.load(C.MANAGED.state))
    taken = []
    for x in q['taking']:
        paths = [wt[b] for b in x['branches'] if b in wt]
        since = [t for t in (LG.worktree_created_at(p) for p in paths) if t] or [recs[b]['ts'] for b in x['branches'] if b in recs and recs[b].get('ts')]
        fact = d['facts'][x['step']]
        ss, ev = fact.get('sessions', []), fact.get('event') or {}
        taken.append({'step': x['step'], 'name': x['name'], 'block': x['requirement'] or legacy('Small fixes'),
                      'branches': [[C.tag(rp).strip(), b] for rp, b in x['branches']], 'paths': paths,
                      'deps': deps_of(x['branches']), 'mark': x['mark'], 'branch_paths': [wt.get(b) for b in x['branches']],
                      'worktree': len(paths) == len(x['branches']), 'since': min(since) if since else None,
                      'sessions': [{'name': s['name'], 'agent': s.get('agent', ''), 'busy': s['busy']} for s in ss],
                      'session': W.session_key(fact.get('session')),
                      'say': ev.get('text') or '', **({'stopped': x['stopped']} if x['stopped'] else {})})
    names = T.scope_names(item for x in q['paused'] + q['queue'] for item in S.blocker_scopes(x['why']))

    def candidate(x):
        return {'step': x['step'], 'name': x['name'], 'block': x['requirement'] or legacy('Small fixes'),
                'ok': x['ok'], 'why': [T.why_text(w, names) for w in x['why']],
                'blockers': [S.blocker_data(w) for w in x['why']]}

    paused = [dict(candidate(x), paused_reason=x['paused_reason'], paused_at=x['paused_at'],
                   claimed=x['claimed'], resume_kind=x['resume_kind'],
                   paths=[wt[b] for b in x['branches'] if b in wt]) for x in q['paused']]
    nxt = [candidate(x) for x in q['queue']]
    return {'limit': q['limit'], 'used': q['used'], 'taken': taken, 'paused': paused, 'next': nxt[:top], 'queued': len(nxt),
            'ready': sum(1 for x in nxt if x['ok'])}


EMPTY = 'No steps to claim. Start a planning session'


def block_label(row):
    return t('Small fixes') if row['block'] == legacy('Small fixes') else row['block']


def step_line(row, now):
    """一步占着的一行字（pg status、brief）。"""
    return t('"{name}" ({group}): held for {duration}; worktree {worktree}; {session}{details}', name=row['name'], group=block_label(row), duration=held_for(row['since'], now) if row['since'] else t('an unknown duration'), worktree=t('present') if row['worktree'] else t('absent'), session=W.session_word(row['session']), details=('（%s）' % '、'.join(s['name'] for s in row['sessions'])) if row['sessions'] else '')


def next_line(i, x):
    return '%d. 「%s」（%s）%s' % (i, x['name'], block_label(x), t(' ready to claim') if x['ok'] else t(' blocked: ') + '；'.join(x['why']))


def text(st, now, notes=None):
    """列占位、待接手和待开工的步。"""
    notes = notes or {}
    out = [t('## Claimed steps ({used} active, parallel step limit {limit})', used=st['used'], limit=st['limit'])]
    out += ['- ' + step_line(row, now) + notes.get(row['step'], '') for row in st['taken']] or [t('- None')]
    stopped = [row for row in st['taken'] if row.get('stopped')]
    if stopped:
        out += ['', t('## Waiting for you')]
        out += [t('- "{name}" · Stopped without merging for {duration}', name=row['name'],
                  duration=held_for(row['stopped']['at'], now)) for row in stopped]
    if st['paused']:
        out += ['', t('## Ready to resume (use pg start)')]
        out += ['- 「%s」（%s） · %s' % (x['name'], block_label(x), T.resume_text(x, x['why'], x['paths'])) for x in st['paused']]
    out.append('')
    out.append(t('## Next steps (showing {shown} of {total}, {ready} ready to claim)', shown=len(st['next']), total=st['queued'], ready=st['ready']) if st['next'] else t('## Next steps'))
    if st['next']:
        out += [next_line(i, x) for i, x in enumerate(st['next'], 1)]
    elif st['paused']:
        out.append(t('- No steps ready to claim'))
    else:
        out.append(t('- The queue is empty. Start a planning session to prepare more steps') if st['taken'] else '- ' + t(EMPTY))
    return out


def status_json(st):
    """pg status --json 的占位、待接手和待开工列表。"""
    def without_text(rows):
        return [{k: v for k, v in row.items() if k not in ('why', 'paths')} for row in rows]

    return {'steps_taken': [{k: v for k, v in t.items() if k not in ('say', 'branch_paths')} for t in st['taken']],
            'steps_paused': without_text(st['paused']),
            'steps_next': without_text(st['next'])}


def shown_lines(d):
    """pg status --json 的 lines：老做法留下的线会话、手上没有没合分支的不列（归复盘的归档候选）。"""
    return [l for l in d['lines'] if any(not b['merged'] for b in l['branches'])
            or not (l['sessions'] and all(old_line(s['name']) for s in l['sessions']))]


def brief(d, key=None, session=None, *, cwd=None):
    """开工提示（pg brief）：你是做哪一步的会话、它占着的分支和工作副本；不是做一步的会话列占着的步和接下来的几步。
    配置 read_first 写了这种会话（规划、做一步、部署、发布）要先读的，第二行列出来。"""
    now = d['now']
    if session and not key:
        key = next((C.line_key(s['name']) for s in d['sessions'] if session in A.session_ids(s)), None)
    st = of(d)
    named, _ = C.lookup_step(d['layout'], key or '')
    mine = next((row for row in st['taken'] if (named and named['name'] == row['step']) or
                 (key and C.line_key(row['name']) == C.line_key(key)) or
                 (session and any(session in A.session_ids(s) for s in d['facts'][row['step']].get('sessions', [])))), None)
    kind = P.session_kind(key, C.CFG.get('name', ''))
    fixed = key in C.fixed_roles() or kind in ('plan', 'deploy', 'release')
    if not mine and not fixed and cwd and not key:
        mine = next((row for row in st['taken'] if A.in_dirs(cwd, [os.path.realpath(p) for p in row['paths']])), None)
    who = (t('This session is working on "{step}"', step=mine['name']) if mine else
           t('This is the "{session}" session', session=key) if fixed else
           t('This session is not linked to a step. Name it "<project> <step>"'))
    out = [t('Project: {project}. {session}. Plan: {plan}. See the Projects page in Paseo for progress.', session=who, project=C.CFG.get('name', ''), plan=os.path.relpath(C.PLAN, C.ROOT))]
    first = (C.CFG.get('read_first') or {}).get(kind)     # 开工先读：按会话种类（spec「开工先读」）
    if first:
        out.append(t('Read before starting:') + '、'.join(path.replace('{plan_dir}', C.PLAN_DIR) for path in first))
    if mine:
        out.append('- ' + step_line(mine, now))
        for (lab, b), p in zip(mine['branches'], mine['branch_paths']):
            out.append(t('- Branch `{branch}`{repo}: worktree {path}', branch=b, repo='（%s）' % lab if lab else '', path=p or t('absent (use pg start to restore the existing branch)')))
        for x in mine['deps']:
            out.append(t('- Latest main checkout of dependency {repo}: {path} ({variable}; pg land refreshes it before merging)', repo=x['dep'], path=x['path'], variable=x['env']))
    else:
        out += text(st, now)
        out.append(t('Claim a step: use `pg next` to see what is available and `pg take <step>` to claim it. Status comes from Git and session activity.'))
    step = d['layout'].steps[mine['step']] if mine else named
    if step:
        out += inbox.resolved_lines(inbox.related(d['inbox']['resolved'], step['name'], step['req']), step=True)
        if C.MANAGED:
            attachments = AT.Catalog(PF.attachment_index(C.MANAGED))
            out += AT.summary(attachments.fields(step, 'step', parent=d['layout'].reqs.get(step['req'])))
    elif fixed:
        out += inbox.resolved_lines(d['inbox']['resolved'])
    return '\n'.join(out)
