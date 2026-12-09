# -*- coding: utf-8 -*-
"""读取代码健康的指标定义、档位和基线。结构约定见 spec/health.schema.json。"""
from datetime import date
import json
import math
import os
import re

from . import health_own as O
from .health_times import number
from .i18n import translator


t = translator(__name__)

DIRECTIONS = ('bigger', 'smaller', 'changed', 'longer')
NAME = re.compile(r'^[a-z][a-z0-9-]*$')
RESERVED = {'set', 'show', 'init', 'run', 'ratio', 'base'}
LEVELS = ('off', 'warn', 'block')
RUNNERS = ('unittest', 'pytest', 'go', 'node', 'times', 'plain')
STANDARD_METRICS = (
    'total-time', 'class-time', 'ratio', 'file-lines', 'slow-count', 'sleep', 'twice', 'alone', 'flaky',
)

SCHEMA_KEYS = {'top': {'$schema', 'upstream', 'groups'}, 'upstream': {'tags', 'subtrees'},
               'group': {'name', 'title', 'baseline', 'metrics', 'standard', 'suites'},
               'suite': {'name', 'runner', 'run', 'dir', 'tests', 'code', 'one'},
               'metric': {'id', 'title', 'count', 'worse', 'new_max', 'new_min', 'grow', 'register', 'only_changed', 'hint'},
               'lines': {'files', 'exclude'}, 'ratio': {'packages', 'files', 'tests', 'exclude'},
               'regex': {'pattern', 'unless', 'files', 'exclude'}}
COUNTS = ('lines', 'ratio', 'regex', 'cmd')


class Usage(Exception):
    """参数或配置错。"""


def strict(d, keys, where):
    if not isinstance(d, dict):
        raise Usage(t('{where} must be a JSON object', where=where))
    extra = sorted(d.keys() - keys)
    if extra:
        raise Usage(t('{where} contains unknown keys: {items}', where=where, items=t(', ').join(extra)))


def need(d, keys, where):
    miss = [k for k in keys if k not in d]
    if miss:
        raise Usage(t('{where} is missing {items}', where=where, items=t(', ').join(miss)))


def globs(v, where):
    if not (isinstance(v, list) and v and all(isinstance(x, str) for x in v)):
        raise Usage(t('{where} must be a nonempty list of path patterns', where=where))


def text(v):
    return isinstance(v, str) and bool(v.strip())


def relative(v):
    return text(v) and not os.path.isabs(v) and '..' not in v.split('/')


def positive(v):
    return number(v) and v > 0 and math.isfinite(v)


def cpu_by_suite(values, at):
    if not (isinstance(values, dict) and all(NAME.fullmatch(s) and positive(n) for s, n in values.items())):
        raise Usage(t('{at} must give positive CPU seconds by suite', at=at))


def check_budget(budget, at):
    strict(budget, {'class', 'class_suites', 'class_units', 'total', 'machine', 'base'}, at)
    if 'class' in budget and not positive(budget['class']):
        raise Usage(t('{at}.class must be positive CPU seconds', at=at))
    if 'machine' in budget and not text(budget['machine']):
        raise Usage(t('{at}.machine must be a machine ID', at=at))
    cpu_by_suite(budget.get('total', {}), at + '.total')
    cpu_by_suite(budget.get('class_suites', {}), at + '.class_suites')
    cpu_by_suite(budget.get('class_units', {}), at + '.class_units')
    if 'base' not in budget:
        return
    base, at = budget['base'], at + '.base'
    if 'machine' not in budget:
        raise Usage(t('{at} requires budget.machine', at=at))
    strict(base, {'commit', 'total', 'at'}, at)
    need(base, ('commit', 'total', 'at'), at)
    if not isinstance(base['commit'], str) or not re.fullmatch(r'[0-9a-f]{40}(?:[0-9a-f]{24})?', base['commit']):
        raise Usage(t('{at}.commit must be a full Git commit hash', at=at))
    cpu_by_suite(base['total'], at + '.total')
    if not base['total']:
        raise Usage(t('{at}.total requires at least one measured suite', at=at))
    try:
        valid_date = date.fromisoformat(base['at']).isoformat() == base['at']
    except (TypeError, ValueError):
        valid_date = False
    if not valid_date:
        raise Usage(t('{at}.at must be YYYY-MM-DD', at=at))


def check_policy(policy):
    """核对托管配置的形状。只有 enabled 为 true 才使用该组的档位。"""
    if not isinstance(policy, dict):
        raise Usage(t('repos[].health must be a JSON object keyed by group'))
    for name, group in policy.items():
        if not NAME.fullmatch(name) or name in RESERVED:
            raise Usage(t('repos[].health contains unknown group {name}', name=name))
        at = 'repos[].health.%s' % name
        strict(group, {'enabled', 'levels', 'budget'}, at)
        check_budget(group.get('budget', {}), at + '.budget')
        if group.get('enabled') is not True:
            continue
        levels = group.get('levels', {})
        if not isinstance(levels, dict):
            raise Usage(t('{at}.levels must be a JSON object keyed by metric', at=at))
        for mid, level in levels.items():
            if not NAME.fullmatch(mid) or level not in LEVELS:
                raise Usage(t('{at}.levels.{mid} has an invalid metric or level. Use off, warn, or block', at=at, mid=mid))
    return policy


def check_suites(group, where):
    suites = group.get('suites')
    if group.get('standard') != 'test' or not isinstance(suites, list) or not suites:
        raise Usage(t('{where} must use test for standard and configure at least one suite', where=where))
    names = set()
    for i, suite in enumerate(suites):
        at = '%s.suites[%d]' % (where, i)
        strict(suite, SCHEMA_KEYS['suite'], at)
        need(suite, ('name', 'runner', 'run', 'tests', 'code'), at)
        name = suite['name']
        if not (text(name) and NAME.fullmatch(name) and name not in names):
            raise Usage(t('{at}.name must be a unique lowercase English suite name', at=at))
        names.add(name)
        if suite['runner'] not in RUNNERS:
            raise Usage(t('{at}.runner must be one of {items}', at=at, items=t(', ').join(RUNNERS)))
        if not text(suite['run']) or ('one' in suite and not text(suite['one'])):
            raise Usage(t('{at}.run and one must be commands', at=at))
        if not relative(suite.get('dir', '.')):
            raise Usage(t('{at}.dir must be a relative path inside the repository', at=at))
        for key in ('tests', 'code'):
            globs(suite[key], at + '.' + key)


def check_config(top):
    """先核对组和指标的标识，数法随后按各指标自己的档位校验。"""
    strict(top, SCHEMA_KEYS['top'], t('Code health configuration'))
    need(top, ['groups'], t('Code health configuration'))
    if '$schema' in top and not isinstance(top['$schema'], str):
        raise Usage(t('$schema must be a string'))
    if 'upstream' in top:
        strict(top['upstream'], SCHEMA_KEYS['upstream'], 'upstream')
        bad = O.bad_config(top['upstream'])
        if bad:
            raise Usage(bad)
    if not isinstance(top['groups'], list):
        raise Usage(t('groups must be a list of groups'))
    names = set()
    standards = 0
    for i, group in enumerate(top['groups']):
        where = 'groups[%d]' % i
        strict(group, SCHEMA_KEYS['group'], where)
        need(group, ['name', 'baseline', 'metrics'], where)
        name = group['name']
        if not (isinstance(name, str) and NAME.fullmatch(name) and name not in RESERVED):
            raise Usage(t(
                '{where}.name must be a lowercase English group name and cannot use {items}: {name!r}',
                where=where, items=t(', ').join(sorted(RESERVED)), name=name,
            ))
        if name in names:
            raise Usage(t('Group name {name} is duplicated', name=name))
        names.add(name)
        baseline = group['baseline']
        if not relative(baseline):
            raise Usage(t('{where}.baseline must be a relative path inside the repository', where=where))
        if 'title' in group and not isinstance(group['title'], str):
            raise Usage(t('{where}.title must be a string', where=where))
        if not isinstance(group['metrics'], list):
            raise Usage(t('{where}.metrics must be a list of metrics', where=where))
        ids = set()
        if 'standard' in group or 'suites' in group:
            standards += 1
            if standards > 1:
                raise Usage(t('Only one group in .health.json may use the built-in test health standard'))
            check_suites(group, where)
            ids.update(STANDARD_METRICS)
        for j, met in enumerate(group['metrics']):
            mid = met.get('id') if isinstance(met, dict) else None
            if not isinstance(mid, str) or not NAME.fullmatch(mid):
                at = t('{where}.metrics[{j:d}]', where=where, j=j)
                strict(met, SCHEMA_KEYS['metric'], at)
                raise Usage(t('{at}.id must be lowercase English: {mid!r}', at=at, mid=mid))
            if mid in ids:
                raise Usage(t('{where} contains duplicate metric {mid}', where=where, mid=mid))
            ids.add(mid)


def check_metric(met, where):
    strict(met, SCHEMA_KEYS['metric'], where)
    need(met, ['id', 'count', 'worse'], where)
    if met['worse'] not in DIRECTIONS:
        raise Usage(t('{where}.worse must be one of {items}', where=where, items=t(', ').join(DIRECTIONS)))
    for k in ('new_max', 'new_min', 'grow'):
        if k in met and not number(met[k]):
            raise Usage(t('{where}.{k} must be numeric', where=where, k=k))
    if met.get('grow', 0) < 0:
        raise Usage(t('{where}.grow cannot be negative', where=where))
    if met.get('register', 'over') not in ('over', 'all'):
        raise Usage(t('{where}.register must be over or all', where=where))
    if 'only_changed' in met and not isinstance(met['only_changed'], bool):
        raise Usage(t('{where}.only_changed must be true or false', where=where))
    for key in ('title', 'hint'):
        if key in met and not isinstance(met[key], str):
            raise Usage(t('{where}.{key} must be a string', where=where, key=key))
    cnt = met['count']
    if not isinstance(cnt, dict) or len(cnt) != 1 or next(iter(cnt)) not in COUNTS:
        raise Usage(t('{where}.count must choose one of {items}', where=where, items=t(', ').join(COUNTS)))
    if 'cmd' in cnt:
        if not (isinstance(cnt['cmd'], str) and cnt['cmd'].strip()):
            raise Usage(t('{where}.cmd must be a command', where=where))
        return
    kind = next(iter(cnt))
    how = cnt[kind]
    strict(how, SCHEMA_KEYS[kind], t('{where}.count.{kind}', where=where, kind=kind))
    need(how, {'lines': ['files'], 'ratio': ['packages', 'files', 'tests'], 'regex': ['pattern', 'files']}[kind], t(
        '{where}.count.{kind}',
        where=where, kind=kind,
    ))
    for k in ('files', 'exclude', 'packages', 'tests'):
        if k in how:
            globs(how[k], t('{where}.count.{kind}.{k}', where=where, kind=kind, k=k))
    for k in ('pattern', 'unless'):
        if k in how:
            try:
                re.compile(how[k])
            except (re.error, TypeError) as e:
                raise Usage(t('{where}.count.regex.{k} is not a regular expression ({e})', where=where, k=k, e=e))


def load_json(path, what):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except ValueError as e:
        raise Usage(t('{what} {path} contains invalid JSON ({e})', what=what, path=path, e=e))


def load_baseline(root, group):
    path = os.path.join(root, group['baseline'])
    try:
        with open(path, 'rb') as f:
            if not f.read().strip():
                return None     # 空文件当没有：`pg health <组> --draft > <基线>` 时 shell 先把它清空了
    except FileNotFoundError:
        return None
    base = load_json(path, t('Baseline'))
    if not isinstance(base, dict):
        raise Usage(t('Baseline {baseline} must be {{metric: {{item: number}}}} or {{metric: number}}', baseline=group['baseline']))
    return base


def check_baseline_metric(base, mid):
    value = base.get(mid, {})
    if not (number(value) or isinstance(value, dict) and all(number(n) for n in value.values())):
        raise Usage(t('Baseline {mid} must be a number or {{item: number}}', mid=mid))
