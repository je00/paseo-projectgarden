# -*- coding: utf-8 -*-
"""比较指标实测和基线，以及比较一个提交的基线和各父版本。"""
from .health_config import Usage
from .health_times import fmt, number
from .i18n import translator


t = translator(__name__)

EPS = 1e-9
SHOWN = 5             # 红行里名单最多列几条、一个提交放宽了最多列几项


# ---------- 怎么比 ----------

def new_limit(met, counted):
    """基线里没有的项（或名单还没登记）允许到哪：大了坏看 new_max，小了坏看 new_min，没写是不管（None）；名单变长坏默认 0 条。"""
    worse = met['worse']
    if worse == 'smaller':
        return met.get('new_min')
    if worse == 'changed':
        return None
    lim = met.get('new_max')
    return 0 if lim is None and counted and worse == 'longer' else lim


def beyond(worse, n, limit):
    return n < limit - EPS if worse == 'smaller' else n > limit + EPS


def compare(met, base, now, changed, *, fork_tests=None):
    """一个指标跟基线比 -> {'red': [(项, 说明)], 'tighten': [(项, 说明)], 'unmeasured': [(项, 说明)],
    'not_compared': 「只看改到的项」这次不比}。base 是整组的基线；now 是 measure() 的结果；changed 是分叉点以来改到的文件，
    None 是没分叉。fork_tests 是分叉点各项测试行数，None 时不豁免超限的比值。
    名单（或方向 longer）按条数比，项就是指标名，说明以数量或数值开头；别的说明以项开头。"""
    mid, worse = met['id'], met['worse']
    grow = float(met.get('grow') or 0)
    values = now['values']
    scalar = number(values)
    counted = isinstance(values, list) or worse == 'longer' or scalar
    only = bool(met.get('only_changed')) and not counted
    out = {'red': [], 'tighten': [], 'unmeasured': [],
           'not_compared': only and changed is None}
    had = base.get(mid)
    if counted:
        if had is not None and not number(had):
            raise Usage(t('Baseline {mid} must be a number (lists store counts), got {type}', mid=mid, type=type(had).__name__))
        items, registered, tests = {mid: values if scalar else len(values)}, ({mid: had} if had is not None else {}), None
    else:
        if had is not None and not isinstance(had, dict):
            raise Usage(t('Baseline {mid} must be {{item: number}}, got {type}', mid=mid, type=type(had).__name__))
        items, registered, tests = values, had or {}, now.get('tests')

    def touched(item):
        path = item.split('::', 1)[0]          # <文件>::<名>：按文件算
        return not only or (changed is not None and any(f == path or f.startswith(path.rstrip('/') + '/') for f in changed))

    def red(item, text):
        if touched(item):
            out['red'].append((item, text))

    head = (lambda item: '') if counted else (lambda item: item + ' ')
    subject = t('Count') if isinstance(values, list) or worse == 'longer' else t('Value')
    lim = new_limit(met, counted)
    for item in sorted(items):
        n = items[item]
        if n is None:
            out['unmeasured'].append((item, item))
            continue
        b = registered.get(item)
        label = subject if counted else item
        if b is None:
            if worse == 'changed':
                red(item, t('{label} is new ({n}). Adding entries is prohibited', label=label, n=fmt(n)))
            elif lim is not None and beyond(worse, n, lim):
                message = (t('{label} is {n}, below the new-entry minimum of {limit}', label=label, n=fmt(n), limit=fmt(lim))
                           if worse == 'smaller' else
                           t('{label} is {n}, above the new-entry limit of {limit}', label=label, n=fmt(n), limit=fmt(lim)))
                red(item, message + listed(values))
            continue
        if worse == 'changed':
            if abs(n - b) > EPS:
                red(item, t('{label} changed from {before} to {after}. Changes are prohibited',
                            label=label, before=fmt(b), after=fmt(n)))
            continue
        limit = b * (1 - grow) if worse == 'smaller' else b * (1 + grow)
        if beyond(worse, n, limit):
            before_tests = fork_tests.get(item, 0) if tests is not None and fork_tests is not None else None
            if before_tests is not None and tests.get(item, 0) <= before_tests:
                continue
            if worse == 'longer' and not grow:
                message = t('{label} rose from {before} to {after} (only decreases are allowed)',
                            label=label, before=fmt(b), after=fmt(n))
            else:
                if tests is not None:
                    label = t('{item} test-to-code ratio', item=item)
                movement = t('{label} fell from {before} to {after}', label=label, before=fmt(b), after=fmt(n)) if worse == 'smaller' else t(
                    '{label} rose from {before} to {after}', label=label, before=fmt(b), after=fmt(n))
                reasons = []
                if tests is not None:
                    after = fmt(tests.get(item, 0))
                    reasons.append(t('test lines {after}', after=after) if before_tests is None else
                                   t('test lines {before} → {after}', before=fmt(before_tests), after=after))
                if b:
                    reasons.append('%+.0f%%' % ((n - b) * 100.0 / abs(b)))
                reasons.append(t('exceeds the allowed {grow:g}% change', grow=grow * 100) if grow else
                               (t('decreases are prohibited') if worse == 'smaller' else t('increases are prohibited')))
                message = t('{movement} ({reasons})', movement=movement, reasons=t(', ').join(reasons))
            red(item, message + listed(values))
        elif (n > b + EPS) if worse == 'smaller' else (n < b - EPS):
            out['tighten'].append((item, '%s%s → %s' % (head(item), fmt(b), fmt(n))))
    for item in sorted(set(registered) - set(items)):
        b = registered[item]
        if worse == 'changed':
            red(item, t('{label} was removed (previous value {n}). Removing entries is prohibited',
                        label=subject if counted else item, n=fmt(b)))
        else:
            out['tighten'].append((item, t('{head}{formatted} → removed', head=head(item), formatted=fmt(b))))
    for k in ('red', 'tighten', 'unmeasured'):
        out[k].sort(key=lambda x: x[0])
    return out


def listed(values):
    """名单红了，后面列出前几条（看了就知道是哪几处）。"""
    if not (isinstance(values, list) and values):
        return ''
    return t(': ') + t(', ').join(str(x) for x in values[:SHOWN]) + (t('…{count:d} entries total', count=len(values)) if len(values) > SHOWN else '')


def entries(mid, value):
    if isinstance(value, dict):
        return value
    return {mid: value} if number(value) else {}


def removed_entries(mid, current, parents):
    """合并的一边已经没有这项时，合并提交没有再放宽。"""
    if not parents:
        return []
    gone = set.intersection(*(set(p) for p in parents)) - current.keys()
    return [(mid, item, t('{item} removed from the baseline', item=item)) for item in sorted(gone) if all(number(p[item]) for p in parents)]


def loosened(metrics, parents, new):
    """一个提交的基线放宽了什么 -> [(指标, 项, 说明)]，按指标、项排。比每个父版本都松才算（合并提交一边已经有的不算）；
    新登记的项照它的数加上能涨的比例（grow）超出新项界限才算。没设新项上限的指标删除登记也算。"""
    out = []
    keys = new.keys() | {key for parent in parents for key in parent}
    for mid in sorted(keys):
        if mid.endswith(':tests'):
            continue
        cur = entries(mid, new.get(mid))
        olds = [entries(mid, parent.get(mid)) for parent in parents]
        if mid in metrics and 'new_max' not in metrics[mid]:
            out += removed_entries(mid, cur, olds)
        if mid not in new:
            continue
        met = dict(metrics.get(mid) or {}, id=mid)
        met.setdefault('worse', 'bigger')
        worse, nv = met['worse'], new[mid]
        counted = not isinstance(nv, dict)
        lim = new_limit(met, counted)
        grow = float(met.get('grow') or 0)
        name = (lambda item: '') if counted else (lambda item: item + ' ')
        for item in sorted(cur):
            n = cur[item]
            if not number(n):
                continue
            had = [o[item] for o in olds if number(o.get(item))]
            if not had:
                reach = n * (1 - grow) if worse == 'smaller' else n * (1 + grow)     # 登记了以后能走到哪
                if worse == 'changed' or (lim is not None and beyond(worse, reach, lim)):
                    out.append((mid, item, t(
                        '{name} new entry {formatted}{value}',
                        name=name(item), formatted=fmt(n),
                        value='' if reach == n else t(
                        ' (allowed {formatted}, new entry limit {formatted2})',
                        formatted=fmt(reach), formatted2=fmt(lim),
                    ),
                    )))
                continue
            if worse == 'smaller':
                was, loose = min(had), n < min(had) - EPS
            elif worse == 'changed':
                was, loose = had[0], all(abs(n - h) > EPS for h in had)
            else:
                was, loose = max(had), n > max(had) + EPS
            if loose:
                out.append((mid, item, '%s%s → %s' % (name(item), fmt(was), fmt(n))))
    return sorted(out)
