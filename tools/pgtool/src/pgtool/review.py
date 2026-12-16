# -*- coding: utf-8 -*-
"""Render the review report and record completed project reviews."""
import json
import sys

from . import attachments as AT
from . import inbox
from . import clock
from . import core as B
from . import cost as K
from . import githistory as G
from . import managedplan as MP
from . import parse as P
from . import planfiles as PF
from . import planwrite as PW
from . import steps as S
from . import words as WD
from .health_reporting import health_summary
from .i18n import translator


t = translator(__name__)

MARK_SUBJECT = 'chore(plan): record project review'

HELP = (
    'Review report in Markdown, with comparisons by difficulty and model used.\n'
    '\n'
    'Usage:\n'
    '  pg review [--config <path>] [--steps] [--json] [--out <file>] [--no-fetch]\n'
    '  pg review --mark [--config <path>]\n'
    '\n'
    '--steps reports only step timing and rework without measuring code health. --json includes step, cost, and merge data. '
    'Omit --config to discover the project from the repository or PG_CONFIG.\n'
    '\n'
    'The report reads the same data as the board and refreshes code health when needed. It lists findings and '
    'candidates without making changes.\n'
    '\n'
    'Use --mark after completing the review checklist. It records the review in the managed plan history.\n'
)


def help_text():
    return t(HELP).rstrip()


def mark():
    repo = PW.Repo()
    project = repo.managed
    with PW.Lock(repo, progress_file=sys.stderr):
        PF.recover(project)
        PF.require_idle(project)
        base = PF.verify_head(project)
        issue = MP.commit(project, base, {}, {}, MARK_SUBJECT, allow_empty=True)
    print(t('Project review recorded'))
    return MP.outcome(issue)


def last_review_at(project):
    log = PF.git(project, 'log', '--no-merges', '--fixed-strings', '--grep=' + MARK_SUBJECT,
                 '--format=%ct%x09%s', 'HEAD')
    entries = (line.partition('\t') for line in log.splitlines())
    return max((int(ts) for ts, _, subject in entries if subject == MARK_SUBJECT), default=None)


def stamp(ts):
    return clock.local_time(ts).strftime('%m-%d %H:%M')


def section(title, rows):
    return ['## %s' % title, ''] + (rows or [t('None.')]) + ['']


def tidy_part(d):
    """复盘用同一份状态列已完成、还在 steps/ 的步。"""
    live = [r['name'] for g in d['groups'] for r in g['rows'] if r['state'] == 'live']
    if not live:
        return [t('- Archival: no completed steps awaiting archival')]
    rows = [t('- **Completed steps awaiting archival: {count:d}**. Run `pg plan tidy`:', count=len(live))]
    return rows + ['  - %s' % name for name in live]


def stale_part(d):
    return tidy_part(d) + ['- %s' % x for x in d['stale']]


def health_part(d, now):
    """列出拦截结果、没量到的指标和新增提醒。"""
    rows = []
    for group in health_summary(B.health_groups(), d['health'], now):
        label = '%s/%s' % (group['repo'], group['title'])
        cur, compared = group['latest'], group['compared_at']
        if not group['enabled']:
            continue
        if not cur:
            rows.append(t('- No records for {label}', label=label))
            continue
        since = t(', compared with {date}', date=clock.local_time(compared).strftime('%m-%d')) if compared else ''
        rows += [t(
            '### {label} (main {cur}, {stamp}{since})',
            label=label, cur=cur['commit'][:8], stamp=stamp(cur['ts']), since=since,
        ), '']
        start = len(rows)
        rows += [t('- **Blocking**: {item}', item=item) for item in cur['red']]
        rows += [t('- **Unmeasured**: {item}', item=item) for item in cur['unmeasured']]
        for warning in group['warn']:
            if not warning['count']:
                continue
            items = warning['items']
            head = t('- **{label}**: {count:d} entries', label=warning['label'], count=warning['count'])
            if compared:
                items = [item for item in items if item['new']]
                head += t(' ({warning:d} before, {count:d} new)', warning=warning['count'] - warning['delta'], count=len(items))
            rows.append(head)
            rows += ['  - %s' % item['text'] for item in items[:12]]
            if len(items) > 12:
                rows.append(t('  - …and {count:d} more', count=len(items) - 12))
        if len(rows) == start:
            rows.append(t('- No blocking issues or warnings'))
        rows.append('')
    return rows


def tighten_part(d):
    rows = []
    for group in health_summary(B.health_groups(), d['health'], d['now']):
        for item in (group['latest'] or {}).get('tighten', []):
            rows.append(t('- %s/%s: %s') % (group['repo'], group['title'], item))
    return rows


def cleanup_part(d, now):
    """没有未合分支或需求指派的闲置会话中，找出可归档的会话。"""
    rows = []
    named = {B.line_key(w) for b in d['blocks'] if not b['in_done'] for w in b['who']}
    fixed = B.fixed_roles()
    standing_planning = any(key.casefold() in P.PLANNING_SESSION_NAMES for key in fixed)
    project = B.CFG.get('name', '')
    for l in d['lines']:
        key = l['key']
        if key in named or any(not b['merged'] for b in l['branches']):
            continue
        planning = (key or '').casefold() in P.PLANNING_SESSION_NAMES
        if not planning and (l['busy'] or key in fixed):
            continue
        for s in l['sessions']:
            if planning and (s['busy'] or 'waiting' in s or (standing_planning and P.resident_planning(s['name'], project))):
                continue
            rows.append(t(
                '- Session "{name}" ({agent} {id}): candidate for archival. Idle, with no branch or assigned requirement',
                name=s['name'], agent=s['agent'], id=s['id'],
            ))
    if rows:
        rows.append('')
        rows.append(t(
            'Check for uncommitted or unmerged work before archiving finished sessions. List uncertain sessions for '
            'confirmation. See projectgarden-rules for session naming. Work files and branches are listed under discrepancies.',
        ))
    if d.get('attachment_bytes', 0) >= AT.REVIEW_SIZE:
        rows.append(t('- Plan attachments use {size} MiB. Review them with pg attach list and estimate history savings with pg attach compact --dry-run.',
                      size=f"{d['attachment_bytes'] / (1024 * 1024):.1f}"))
    return rows


def requirements_part(d):
    by_req = {}
    for g in d['groups'] + d.get('done_groups', []):
        if g['kind'] == 'req':
            by_req.setdefault(g['block'], []).extend(g['rows'])
    n = sum(b['state'] != 'live' for b in d['blocks'])
    rows = [t(
        "Open requirements: {n:d}. Active steps: {count:d} (parallel step limit {line_limit:d}): {value2}. "
        "Use the past 7 days' merge wait and rework to tune the limit.",
        n=n, count=len(d['coding']), line_limit=d['line_limit'], value2=t(', ').join(d['coding']) or '—',
    ), '',
            t('| Requirement | Status | Assignee | Completed steps |'), '|---|---|---|---|']
    for b in d['blocks']:
        steps = by_req.get(b['id'], [])
        live = sum(r['state'] == 'live' for r in steps)
        rows.append('| %s | %s | %s | %d/%d |' % (
            b['name'].replace('|', '/'), WD.word('req', b['state'], d.get('no_deploy', False), d.get('no_release', True)),
            t(', ').join(b['who']).replace('|', '/'),
            live, len(steps)))
    if len(d['coding']) > d['line_limit']:
        rows += ['', t('Active steps continue. New claims are blocked until usage falls below the parallel step limit.')]
    return rows


def model_part(d):
    """用合并时最后一次开工的实用模型和档分组，开工当时的模型表不是同一版的分开；旧档按约定换算难度。"""
    from . import effort as F
    from . import models as M
    empty = [t('- Not enough data: no branches with start records have merged into main')]
    if not any(repo['merge_of'] for repo in d['repos'].values()):
        return empty
    eff = F.by_branch(F.load(B.MANAGED.state))
    if not eff:
        return empty
    log = M.history()
    rows = {}
    for g in d['groups'] + (d.get('done_groups') or []):
        for r in g['rows']:
            for k in B.declared_branches(r):
                rows.setdefault(k, r)
    got = {}
    for name, rp in d['repos'].items():
        for b, m in rp['merge_of'].items():
            e = eff.get((name, b))
            if not e:
                continue
            ts = int(B.git(rp['dir'], 'show', '-s', '--format=%ct', m).strip() or 0)
            p1, p2 = (B.git(rp['dir'], 'rev-parse', m + '^1', m + '^2').split() + ['', ''])[:2]
            refs = set(B.step_refs(rows[(name, b)])) if (name, b) in rows else set()
            later = [x for line in B.git(rp['dir'], 'log', '--no-merges', '--format=%(trailers:key=Step,valueonly,separator=%x2C)',
                                         '%s..%s' % (m, rp['main'])).splitlines() for x in line.split(',') if x.strip()]
            difficulty = e['difficulty'] if e['current'] else F.LEGACY_DIFFICULTY.get(e['effort'])
            key = (M.version_at(B.SLUG, e['run_ts'], log=log), difficulty or F.UNKNOWN, e['provider'], e['model'], e['effort'])
            got.setdefault(key, []).append({
                'hours': None if e['run_late'] else max(0.0, (ts - e['run_ts']) / 3600.0), 'fix': bool(refs & {x.strip() for x in later}),
                'synced': bool(B.git(rp['dir'], 'rev-list', '--merges', '-1', '%s..%s' % (p1, p2)).strip()) if p2 else False,
                'commits': int(B.git(rp['dir'], 'rev-list', '--count', '--no-merges', '%s..%s' % (p1, p2)).strip() or 0) if p2 else 0})
    if not got:
        return empty
    med = lambda xs: sorted(xs)[len(xs) // 2] if xs else 0
    shown = lambda value: t('unknown') if value == F.UNKNOWN else value.replace('|', '/')
    table = lambda v: t('Version {v:d} (since {date})', v=v[0], date=clock.local_time(v[1]).strftime('%m-%d %H:%M')) if v[0] else t(
        'Before recorded model-table changes',
    )
    out = [t(
        '| Model table version | Difficulty | Provider / model used | Effort used | Branches merged | Median time to merge | '
        'Merged main first | Median branch commits | Follow-up fixes |',
    ),
           '|---|---|---|---|---|---|---|---|---|']
    few = []
    for (version, difficulty, provider, model, effort), xs in sorted(got.items()):
        who = shown(model) if provider == F.UNKNOWN else '%s / %s' % (shown(provider), shown(model))
        hs = [x['hours'] for x in xs if x['hours'] is not None]
        n = len(xs)
        out.append('| %s | %s | %s | %s | %d | %s | %d/%d | %d | %d/%d |' % (
            table(version), shown(difficulty), who, shown(effort), n, t('{med:.1f} hours', med=med(hs)) if hs else t('insufficient data'),
            sum(x['synced'] for x in xs), n, med([x['commits'] for x in xs]), sum(x['fix'] for x in xs), n))
        if n < 3:
            few.append(t('{shown} · {who} · {shown2} ({n:d} branches)', shown=shown(difficulty), who=who, shown2=shown(effort), n=n))
    out += ['', t(
        "Grouped by the last start record before merge. Model table versions follow the board's edit history. Follow-up fixes "
        'are commits on main after the merge with the same Step trailer. Branches registered after work began are excluded from'
        ' time-to-merge figures.',
    )]
    if few or len(got) < 2:
        out.append(t('Insufficient data: ') + (t(', ').join(few) + t('fewer than 3 branches') if few else t('only one group has data')))
    return out


def week_numbers(d):
    week = d['merges']['week']
    t0 = week['since']
    deploys = [x for x in d['deploys'] if x[0] >= t0]
    no_deploy = d.get('no_deploy', False)
    flags = no_deploy, d.get('no_release', True)
    rows = [t('- Step merges: {count:d}', count=week['step_merges'])]
    if not no_deploy:
        rows[0] += t(', deployments: {count:d} (deployed: {d})', count=len(deploys), d=d['deploy']['commit'] if d['deploy'] else '—')
    loc = d['loc']
    if loc:
        cur = loc[-1]
        old = next((p for p in reversed(loc) if p['ts'] <= t0), loc[0])
        rows.append(t(
            '- Code: {formatted} lines ({formatted2} in the past 7 days), tests: {formatted3} ({formatted4}), docs: {formatted5} '
            '({formatted6})',
            formatted=format(cur['code'], ','), formatted2=format(cur['code'] - old['code'], '+,'),
            formatted3=format(cur['test'], ','), formatted4=format(cur['test'] - old['test'], '+,'),
            formatted5=format(cur['doc'], ','), formatted6=format(cur['doc'] - old['doc'], '+,'),
        ))
    w, p_ = d['flow']['week'], d['flow']['prev']
    if w.get('n'):
        cmp_ = lambda k, f: (t(' (prior 7 days ') + f % p_[k] + t(')')) if p_.get('n') else ''
        rows.append(t(
            '- Merge wait: median {wait_med:.1f} hours{cmp_}, 75th percentile {wait_p75:.1f} hours. {resync:.0f}%{cmp_2} merged'
            ' main into the branch first',
            wait_med=w['wait_med'], cmp_=cmp_('wait_med', '%.1f'), wait_p75=w['wait_p75'], resync=w['resync'],
            cmp_2=cmp_('resync', '%.0f%%'),
        ))
    totals = d['tot']
    rows.append(t(
        '- Plan: {sum:d} steps: {items}',
        sum=sum(totals.values()), items=t(', ').join('%s %d' % (WD.word('step', k, *flags), totals[k]) for k in WD.step_cells(*flags)),
    ))
    return rows


def report(d):
    now = d['now']
    out = [t('# Review for {B} on {date}', B=B.CFG.get('name', ''), date=clock.local_time(now).strftime('%Y-%m-%d')), '',
           t('This report follows the review in projectgarden-rules. Project management handles follow-up.'), '']
    out += section(t('Past 7 days'), week_numbers(d))
    out += section(t('1. Discrepancies'), stale_part(d)) + inbox.resolved_lines(d['inbox']['resolved'])
    out += section(t('2. Code health blockers and warnings'), health_part(d, now))
    out += section(t('3. Baselines that can be tightened'), tighten_part(d))
    out += section(t('4. Cleanup'), cleanup_part(d, now))
    out += section(t('5. Requirements and priorities'), requirements_part(d))
    out += section(t('6. Comparison by difficulty and model used'), model_part(d))
    out += section(t('7. Step timing and rework'), S.part(d['steps_data']))
    out += section(t('8. Costs (trial)'), K.part(d['cost_data']))
    return '\n'.join(out)


def main(args=None):
    args = list(sys.argv[1:] if args is None else args)
    if '--config' not in args or args.index('--config') + 1 >= len(args):
        print(help_text())
        sys.exit(2)
    cfg_index = args.index('--config')
    config = args[cfg_index + 1]
    del args[cfg_index:cfg_index + 2]
    if '--mark' in args and args != ['--mark']:
        raise ValueError(t('Use --mark without report options'))
    B.load_config(config)
    if args == ['--mark']:
        return mark()
    out = args[args.index('--out') + 1] if '--out' in args and args.index('--out') + 1 < len(args) else None
    fetch = '--no-fetch' not in args
    only = '--steps' in args or '--json' in args
    if fetch or not only:
        with B.refresh_lock() as acquired:
            if acquired and fetch:
                B.fetch_once()
            if acquired and not only:
                B.health_once()
    d = B.collect()
    d['steps_data'] = S.collect(d, d['now'])
    if '--json' in args or not only:
        windows = G.merge_weeks(d['merges'], d['now'])
        d['merges'] = {name: G.merge_counts(window) for name, window in windows.items()}
        d['flow'] = {name: G.flow(d['repos'], window.steps) for name, window in windows.items()}
        d['cost_data'] = K.collect(d, d['now'], merges=d['merges'])
    if '--json' in args:
        text = json.dumps({'steps': d['steps_data'], 'cost': d['cost_data'], 'merges': d['merges'], 'flow': d['flow']},
                          ensure_ascii=False, indent=1)
    elif '--steps' in args:
        text = '\n'.join([t(
            '# Step timing and rework for {B} on {date}',
            B=B.CFG.get('name', ''), date=clock.local_time(d['now']).strftime('%Y-%m-%d'),
        ), '']
                         + section(t('Step timing and rework'), S.part(d['steps_data'])))
    else:
        d['attachment_bytes'] = sum(blob.size for blob in PF.attachment_index(B.MANAGED).values())
        text = report(d)
    if out:
        with open(out, 'w', encoding='utf-8') as f:
            f.write(text + '\n')
    else:
        sys.stdout.write(text + '\n')


if __name__ == '__main__':
    sys.exit(main())
