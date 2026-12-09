# -*- coding: utf-8 -*-
"""供命令行和项目数据读取代码健康定义和最近结果。"""
import json
import re
from pathlib import Path

from . import core as C
from . import health as H
from . import health_calibration as Q
from . import health_standard as S
from .health_times import fmt
from .health_config import Usage, check_config, load_json
from .i18n import translator


t = translator(__name__)


def project_test_health(*, include_machines=True):
    """Project test status, machine ratings, and enabled suites from the current main definitions."""
    status, machines, suites = 'unset', {}, []
    for repo, shared in C.REPOS:
        directory, _, main = C.source(repo, shared)
        try:
            group, setting = Q.ratio_group(repo, Q.Repository(shared, directory, main))
        except (Usage, OSError, ValueError, RuntimeError):
            continue
        if not group:
            continue
        if status == 'unset':
            status = 'off'
        ratings = {}
        if setting and include_machines:
            try:
                machine = S.Machine(shared, setting.get('budget', {}))
                measured = machine.status(group['suites'])
                machines[repo + '/' + group['name']] = measured
                ratings = measured['suites']
            except (Usage, OSError, ValueError, RuntimeError):
                pass
        if setting.get('enabled') is True:
            status = 'on'
            label = C.LABELS.get(repo, repo)
            suites.extend({'repo': repo, 'name': name, 'key': f'{label}/{name}', 'ratio': ratings.get(name, {}).get('ratio')}
                          for name in (suite['name'] for suite in group['suites']))
    return status, machines, suites


def budget_lines(budget, machine):
    def display(label, value, local):
        ratio = local['ratio']
        converted = t(' (about {formatted} local CPU seconds)', formatted=S.seconds(value * ratio)) if ratio is not None else ''
        return t(
            '  {label} time limit is {formatted} reference CPU seconds{converted}',
            label=label, formatted=S.seconds(value), converted=converted,
        )

    for name, local in machine['suites'].items():
        value = budget.get('total', {}).get(name)
        if value is not None:
            yield display(name + t(' full suite'), value, local)
        yield display(name + t(' per class'), S.class_limit(budget, name), local)


def machine_line(machine):
    parts = []
    for name, local in machine['suites'].items():
        text = name
        if local['ratio'] is not None:
            text += t(' ratio {ratio:.6g}', ratio=local['ratio'])
        if local['at']:
            text += t(' (%s)') % local['at']
        if local['reason']:
            text += ' ' + local['reason']
        parts.append(text)
    return t(
        '  {value}: {value2}',
        value=t('Reference machine') if machine['reference'] else t('This machine needs timing conversion'), value2=t('; ').join(parts),
    )


def show_group(repo, group, setting, cache, steps, root, *, pending=False):
    suites = group.get('suites', [])
    budget = setting.get('budget', {})
    name, enabled = group['name'], setting.get('enabled') is True
    definitions = {**S.metric_definitions(group, budget), **{m['id']: m for m in group.get('metrics', [])}}
    for mid in setting.get('levels', {}):
        definitions.setdefault(mid, {'id': mid, 'title': mid})
    records = {m['id']: m for m in cache.get('metrics', [])}
    runners = {suite['name']: suite['runner'] for suite in suites}
    machine = S.Machine(root, budget).status(suites) if group.get('standard') == 'test' else None
    metrics = []
    for mid, definition in definitions.items():
        level = setting.get('levels', {}).get(mid, 'off')
        record = records.get(mid, {})
        details = record.get('details', []) if record.get('level') == level else []
        standard = definition.get('standard')
        by_suite = standard and (mid in S.BY_SUITE or mid == 'slow-count' and isinstance(record.get('baseline'), dict))
        applicable = [s['name'] for s in suites if S.supported(mid, s['runner'])] if standard else []
        for suite in (applicable if by_suite else []) or [None]:
            rows = [v for v in details if v['suite'] == suite]
            worst = max(rows, key=lambda row: S.STATUS.index(row['status']), default={})
            measured = next((v for v in rows if v.get('now') is not None), worst)
            status = worst.get('status', record.get('status', 'unmeasured')) if record.get('level') == level else 'unmeasured'
            reason = S.say(worst.get('reason')) if status == 'unsupported' else None
            limit = (budget.get('total', {}).get(suite) if mid == 'total-time' and definition.get('standard') else
                     definition.get('new_max'))
            if definition.get('standard') and mid == 'class-time':
                limit = S.class_limit(budget, suite)
                if unavailable := S.class_time_reason(runners.get(suite)):
                    status, measured, reason = 'unsupported', {}, S.say(unavailable)
            if status != 'unsupported' and machine and mid in S.TIMING_MARGIN and suite in machine['suites'] and machine['suites'][suite]['ratio'] is None:
                status, measured = 'unmeasured', {}
            if record.get('level') == level and not standard:
                measured = {'now': record.get('now')}
            if standard and not applicable:
                status, measured, reason = 'unsupported', {}, S.t('No test suites support this metric')
            if not enabled or level == 'off':
                status, measured, reason = 'off', {}, None
            metrics.append({'id': mid, 'title': definition.get('title', mid), 'level': level, 'stable': definition.get('stable'),
                            'status': status, 'now': measured.get('now'), 'limit': measured.get('limit', limit), 'used': measured.get('used'),
                            'unit': definition.get('unit'), 'suite': suite, 'reason': reason,
                            'step': S.candidate_step(steps, repo, name, mid)})
    row = {'name': name, 'title': H.group_title(name, group.get('title')), 'standard': group.get('standard'), 'enabled': enabled,
           'budget': budget, 'suites': [{'name': suite['name'], 'runner': suite['runner']} for suite in suites],
           'metrics': metrics, 'pending': pending, 'missing': cache.get('missing', [])}
    if machine is not None:
        row['machine'] = machine
    return row


def metric_line(metric):
    parts = [metric['id'], metric['suite'], metric['level'], metric['status']]
    text = '  ' + ' '.join(part for part in parts if part)
    if metric['status'] == 'unsupported':
        return text + (' ' + metric['reason'] if metric.get('reason') else '')
    unit = ' ' + metric['unit'] if metric['unit'] else ''
    now, limit, used = metric['now'], metric['limit'], metric['used']
    timing = metric['id'] in S.TIMING_MARGIN
    display = S.seconds if timing else fmt
    current = display(now) if now is not None else None
    maximum = display(limit) if limit is not None else None
    if timing and current is not None and maximum is not None:
        current, maximum = S.timing_seconds(now, limit)
    text += t(', current:') + (t(' unmeasured') if current is None else ' ' + current + unit)
    text += (t(', time limit:') if timing else t(', limit:')) + (t(' unset') if maximum is None else ' ' + maximum + unit)
    if used is not None:
        text += t(', at {formatted}% of the limit', formatted=S.seconds(used * 100, 1))
    return text


def show(root, only_repo, args):
    state = C.health_state() if only_repo else {}
    cache = state.get('groups', {})
    steps = C.layouts().steps if only_repo else {}
    repos = C.REPOS if only_repo else [(Path(root).name, root)]
    rows = []
    for repo, shared in repos:
        top = root if repo == only_repo else shared
        path = Path(top, H.CONFIG)
        definition = load_json(path, t('Code health configuration')) if path.exists() else {'groups': []}
        check_config(definition)
        definitions = {g['name']: g for g in definition['groups']}
        policy = C.repo_cfg(repo).get('health', {}) if only_repo else {}
        last_policy = state.get('repos', {}).get(repo, {}).get('policy', {})
        for name in policy:
            definitions.setdefault(name, {'name': name})
        groups = []
        for name, group in definitions.items():
            history = cache.get(repo + '/' + name, [])
            groups.append(show_group(repo, group, policy.get(name, {}), history[-1] if history else {}, steps, top,
                                     pending=last_policy.get(name) != policy.get(name)))
        rows.append({'repo': repo, 'configured': path.exists(), 'groups': groups})
    if args.json:
        print(json.dumps({'project': C.MANAGED.key if only_repo else None, 'repos': rows}, ensure_ascii=False, indent=2))
    else:
        for row in rows:
            for group in row['groups']:
                print(t('%s/%s: %s') % (row['repo'], group['title'], t('enabled') if group['enabled'] else t('disabled')))
                for metric in group['metrics']:
                    print(metric_line(metric))
                if group['budget']:
                    print(t('  Time limits ') + json.dumps(group['budget'], ensure_ascii=False))
                if group.get('machine'):
                    print(machine_line(group['machine']))
                    if group['budget']:
                        for line in budget_lines(group['budget'], group['machine']):
                            print(line)
    return 0


def health_status(cur):
    if cur.get('red'):
        return 'red'
    return 'unmeasured' if cur.get('unmeasured') else 'ok'


def warning_ident(item):
    """Find the subject of a warning in current and previously cached wording."""
    item = item.strip()
    commit = re.match(
        r'(baseline (?:was relaxed without a reason:|loosened in)|metric definition changed (?:without a reason:|in)'
        r'|基线放宽没写理由：|指标定义改了没写理由：|在提交)\s*([0-9a-f]{10})', item)
    if commit:
        changed_definition = ('definition' in commit[1] or '指标定义' in commit[1]
                              or '」改了指标定义。' in item)
        return ('definition ' if changed_definition else 'baseline ') + commit[2]
    old_suite = re.match(r'No (?:.*? measurement|budget) for (\S+?)(?= on this tree|\. Run pg health)', item)
    if old_suite:
        return old_suite[1]

    # The old messages put a number and comparison immediately after the subject.
    number = r'[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?'
    legacy = rf'(?:^|\s){number}(?= → |[（(]新项|[（(]新出现| \(new entry)'
    wording = (
        r' used | 超了预算| 换算后超了预算| exceeded budget| 用了 | reached | 耗时已达| exceeded its time limit'
        r'| 超过时长上限| 尚无当前版本| 没有这棵树| 没量到| has no .*? record for this version'
        r'| 尚未设置时长上限| has no time limit| 没定预算| did not record per-class CPU time| 适配器没量到单类 CPU 时长'
        r'| (?:test-to-code ratio |Count |Value )?(?:is |changed from |rose from |fell from |was removed)'
        r'| (?:测试代码行数比\s*|数量|数值)?(?:为 |从 |已移除)'
    )
    split = re.split(legacy + '|' + wording, ' ' + item, maxsplit=1)
    # Older cache entries can contain only a subject and value, with no comparison phrase.
    subject = split[0].strip() if len(split) > 1 else re.split(r'\s+(?=[-+]?\d|[（(])', item, maxsplit=1)[0]
    subject = re.sub(r'^(?:Count|Value|数量|数值)$', '', subject)
    return subject.removesuffix(' in isolation').removesuffix(' 单跑')


def warning_summary(labels, current, previous):
    """按指标汇总条数和新出现的提醒。"""
    old = previous or {}
    rows = []
    for mid in sorted(current.keys() | old.keys(), key=lambda mid: (mid not in labels, mid)):
        items, older = current.get(mid, []), old.get(mid, [])
        was = {warning_ident(x) for x in older}
        rows.append({'metric': mid, 'label': labels.get(mid, mid), 'count': len(items),
                     'delta': len(items) - len(older) if previous is not None else 0,
                     'items': [{'text': x, 'new': previous is not None and warning_ident(x) not in was} for x in items]})
    return rows


def health_summary(groups, history, now):
    """按仓库和组汇总代码健康。"""
    out = []
    for group in groups:
        name = group['name']
        hist = history.get(group['repo'] + '/' + name) or []
        title = H.group_title(name, hist[-1].get('title')) if hist else group.get('title') or name
        row = {**group, 'title': title, 'latest': None, 'compared_at': None, 'warn': []}
        if hist and group['enabled']:
            cur, previous = hist[-1], C.week_ago(hist, now)
            old = None if previous is cur else previous
            row['latest'] = {'ts': cur['ts'], 'commit': cur['commit'], 'status': health_status(cur),
                             **{key: cur.get(key) or [] for key in ('red', 'unmeasured', 'tighten', 'missing')},
                             'unsupported': [S.unsupported_line(item) for item in cur.get('unsupported') or []]}
            row['compared_at'] = old['ts'] if old else None
            labels = {}
            for sample in hist:
                labels.update(sample.get('labels', {}))
            row['warn'] = warning_summary(labels, cur.get('warn', {}), old.get('warn', {}) if old else None)
            for warning in row['warn']:
                warning['step'] = None
        out.append(row)
    return out
