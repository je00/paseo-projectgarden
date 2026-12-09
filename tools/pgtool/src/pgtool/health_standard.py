# -*- coding: utf-8 -*-
"""自带的测试健康指标及界限。复用代码健康的文件计数、比较和基线格式。"""
from datetime import date
from functools import cached_property
import hashlib
import json
import math
import os
from pathlib import Path
import re
import tempfile
import uuid

from . import data_paths as D, health_runner as R, health_times as T
from . import oscompat as OS
from . import quota as Q
from .health_compare import SHOWN, beyond, compare
from .health_config import STANDARD_METRICS, Usage, check_baseline_metric, cpu_by_suite, positive
from .health_count import any_match, measure, measure_fork_tests, result
from .i18n import translator


t = translator(__name__)

CLASS_SECONDS = 10
CLASS_GROWTH = 0.2
FILE_LINES = 800
FILE_GROWTH = RATIO_GROWTH = 0.1
WARNING_SHARE = 0.8
TIMING_MARGIN = {'total-time': 0.1, 'class-time': 0.5}
RECORD_DAYS = 30

DESCRIPTIONS = {
    'total-time': ('Full-suite test time', 'Trim slow or duplicate tests, or raise the time limit'),
    'class-time': ('Per-class test time', 'Speed up slow tests by waiting for conditions or using test doubles'),
    'ratio': ('Test-to-code ratio', 'Combine similar cases into table-driven tests and remove duplicates'),
    'file-lines': ('Test file length', 'Split test files by behavior. Keep new files within 800 lines'),
    'slow-count': ('Slow test count', 'Replace subprocesses with test doubles, or explain why the baseline needs to rise'),
    'sleep': ('Unexplained fixed waits', 'Wait for a condition or explain the fixed wait on the same line with wait: <reason>'),
    'twice': ('Duplicate test runs', 'Share setup through a base class without tests. Remove inherited or imported test cases'),
    'alone': ('Non-isolated tests', 'Set up each test file so it can run on its own'),
    'flaky': ('Flaky tests', 'Rerun with the reported seed and remove shared state between tests'),
}
SLEEP = {
    'py': r'\b(?:time|asyncio)\.sleep\(',
    'go': r'\btime\.Sleep\(',
    'js': r'\bsetTimeout\(|\bawait\s+(?:sleep|delay)\(',
}
RUNTIME = {'total-time', 'class-time', 'slow-count', 'twice', 'alone', 'flaky'}
BY_SUITE = {'total-time', 'class-time', 'ratio'}
LISTS = {'slow-count', 'sleep', 'twice', 'alone', 'flaky'}
UNITS = {'total-time': 'CPU seconds', 'class-time': 'CPU seconds', 'ratio': 'ratio', 'file-lines': 'lines'}
STATUS = ('off', 'unsupported', 'ok', 'unmeasured', 'warn', 'red')
MISSING_RATIOS = {'missing', 'machine-changed', 'fingerprint-changed'}


def local_machine():
    path = D.store_path('machine', D.HEALTH_MACHINE)
    directory = path.parent
    directory.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        with tempfile.TemporaryDirectory(prefix='.machine-', dir=directory) as temp:
            candidate = Path(temp) / 'id'
            candidate.write_text(uuid.uuid4().hex + '\n', encoding='utf-8')
            try:
                os.link(candidate, path)
            except FileExistsError:
                pass
    value = path.read_text(encoding='utf-8').strip()
    if not value:
        raise Usage(t('Cannot read the local machine ID for test timing'))
    return value


def ratio_directory():
    return D.store_path('machine', D.HEALTH_RATIO)


class Machine:
    """同一测试套在本机是否有可用的换算比例，以及下一次测量所需的信息。"""

    def __init__(self, root, budget, *, history=None):
        self.root, self.budget, self.history = root, budget, history
        self.base = budget.get('base', {})
        self.ratings = {}

    @cached_property
    def reference(self):
        return not self.budget.get('machine') or self.budget['machine'] == local_machine()

    @cached_property
    def path(self):
        key = self.history.key if self.history else T.history_key(self.root, 'HEAD')
        return D.checked_path(ratio_directory(), key + '.json')

    @cached_property
    def saved(self):
        try:
            data = json.loads(self.path.read_text(encoding='utf-8'))
            if isinstance(data, dict) and all(isinstance(data.get(key, {}), dict) for key in ('suites', 'failures')):
                return data
        except (OSError, ValueError):
            pass
        return {}

    def measurement(self, name):
        data = self.saved.get('suites', {}).get(name)
        if (isinstance(data, dict) and positive(data.get('ratio')) and positive(data.get('cpu'))
                and isinstance(data.get('fingerprint'), dict) and isinstance(data.get('at'), str)):
            return data
        return {}

    def rating(self, suite):
        name = suite['name']
        if name not in self.ratings:
            self.ratings[name] = self._rating(suite)
        return self.ratings[name]

    def _rating(self, suite):
        name = suite['name']
        measured = name in self.base.get('total', {})
        if self.reference:
            return rating('reference', 1, self.base.get('at') if measured else None,
                          None if measured else t('No reference timing recorded. Run pg health ratio'))
        if not self.base:
            return rating('no-base', reason=t('No reference timing recorded. Run pg health ratio on the reference machine'))
        record = self.measurement(name)
        retry = t('run pg health ratio')
        if not record:
            if not measured:
                return rating('no-base', reason=t(
                    'No reference timing for this suite. Run pg health ratio {name} on the reference machine',
                    name=name,
                ))
            failure = self.saved.get('failures', {}).get(name)
            why = t('This machine has no calibrated speed ratio')
            if (isinstance(failure, dict) and failure.get('reason') and failure.get('machine') == self.budget['machine']
                    and failure.get('commit') == self.base['commit']):
                why += t(' (%s)') % failure['reason']
            return rating('missing', reason=t('{why} (calibration runs in the background, or {retry} now)', why=why, retry=retry))
        if record.get('machine') != self.budget['machine']:
            return rating('machine-changed', reason=t('The reference machine changed. To recalibrate, {retry}', retry=retry))
        fingerprint = R.fingerprint(self.root, suite)
        saved = record['fingerprint']
        if fingerprint.get('runtime') is None:
            saved = {key: value for key, value in saved.items() if key != 'runtime'}
            fingerprint = {key: value for key, value in fingerprint.items() if key != 'runtime'}
        if saved != fingerprint:
            return rating('fingerprint-changed', reason=t('Local hardware or software changed. To recalibrate, {retry}', retry=retry))
        if record.get('commit') != self.base['commit'] or not measured:
            why = (t('The reference commit changed. The previous ratio still applies until you {retry}', retry=retry) if measured else
                   t(
                       'This suite has no timing for the new reference commit. Using the previous ratio. Run pg health ratio {name} on the reference machine',
                       name=name,
                   ))
            return rating('stale', record['ratio'], record.get('at'), why)
        ratio = record['cpu'] / self.base['total'][name]
        return rating('ready', ratio, record.get('at'))

    def status(self, suites):
        return {'reference': self.reference, 'base_commit': self.base.get('commit'),
                'suites': {s['name']: self.rating(s) for s in suites}}

    def due(self, suites, *, today=None):
        if not self.budget.get('machine'):
            return []
        totals = self.base.get('total', {})
        if self.reference:
            at = self.base.get('at')
            if not at or ((today or date.today()) - date.fromisoformat(at)).days >= RECORD_DAYS:
                return [s['name'] for s in suites]
            return [s['name'] for s in suites if s['name'] not in totals]
        return [s['name'] for s in suites if s['name'] in totals and self.rating(s)['status'] != 'ready']


def because(text, **values):
    """不支持的原因存英文原句和参数，不存译文：缓存和历史是后台按项目语言评估的，显示时再按看的人的语言说（say）。"""
    return {'text': text, 'values': values}


def say(reason):
    """按当前语言说出 because 存的原因；改成存原句之前缓存里的是评估时就译好的一句，原样给。"""
    return t(reason['text'], **reason['values']) if isinstance(reason, dict) else reason


def unsupported_line(item):
    """历史里不支持的一处（{where, text, values}）说成「<组>/<指标> <原因>」。"""
    return '%s %s' % (item['where'], say(item)) if isinstance(item, dict) else item


def health_record(commit, group, now):
    """一组 pg health 结果记成历史里的一笔。不支持的各处存英文原句和参数（{where, text, values}），显示时按当时的语言说。"""
    warnings, actionable = {}, {}
    for warning in group['warn']:
        where, _, detail = warning.partition(' ')
        mid = where.split('/', 1)[-1] if '/' in where else ''
        warnings.setdefault(mid, []).append(detail)
        if mid and warning not in group['unmeasured']:
            actionable.setdefault(mid, []).append(detail)
    unsupported = [{'where': '%s/%s' % (group['name'], metric['id']), **row['reason']}
                   for metric in group['metrics'] for row in metric.get('details', [])
                   if row['status'] == 'unsupported' and isinstance(row.get('reason'), dict)]
    return {'commit': commit, 'ts': now, 'title': group['title'], 'warn': warnings,
            'actionable': actionable, 'metrics': group['metrics'],
            'labels': {metric['id']: metric['title'] for metric in group['metrics']},
            **{key: group[key] for key in ('red', 'tighten', 'unmeasured', 'missing')}, 'unsupported': unsupported}


def rating(status, ratio=None, at=None, reason=None):
    return {'status': status, 'ratio': ratio, 'at': at, 'reason': reason}


def seconds(value, digits=None):
    """Round displayed seconds, keeping precision for subsecond values."""
    if digits is None:
        digits = 0 if value >= 100 else 1
        while value and not round(value, digits):
            digits += 1
    return format(value, f'.{digits}f').rstrip('0').rstrip('.') if digits else format(value, '.0f')


def timing_seconds(spent, limit):
    shown = seconds(spent), seconds(limit)
    digits = 1
    while beyond('bigger', spent, limit) and float(shown[0]) <= float(shown[1]):
        shown = seconds(spent, digits), seconds(limit, digits)
        digits += 1
    return shown


def class_limit(budget, name):
    return budget.get('class_suites', {}).get(name, budget.get('class', CLASS_SECONDS))


def class_factors(baseline, budget, suites):
    was = baseline.get('class-time:units', {})
    cpu_by_suite(was, t('Baseline class-time:units'))
    units = budget.get('class_units', {})
    return {name: units.get(name, 1) / was.get(name, 1) for name in suites}


def scale_classes(classes, factors):
    scaled, legacy = {}, {}
    for key, seconds in classes.items():
        suite, _, _ = key.partition('/')
        if suite in factors:
            scaled[key] = seconds * factors[suite]
        elif len(factors) == 1:
            scaled[key] = seconds * next(iter(factors.values()))
        else:
            for name, factor in factors.items():
                legacy[budget_item(name, key)] = seconds * factor
    return {**legacy, **scaled}


def supported(mid, runner):
    if mid in {'total-time', 'ratio', 'file-lines'}:
        return True
    if runner == 'plain':
        return False
    if mid in {'class-time', 'sleep'}:
        return True
    if mid == 'slow-count':
        return runner != 'times'
    if mid == 'alone':
        return runner in R.PYTHON_RUNNERS | {'node'}
    if mid == 'flaky':
        return runner in R.SHUFFLE
    return runner in R.PYTHON_RUNNERS


def class_time_reason(runner):
    if OS.WINDOWS and runner in R.PYTHON_RUNNERS | {'node', 'go'}:
        return because('Windows cannot attribute whole-suite CPU time to individual test classes')
    return None


def stable(mid, suites):
    return mid != 'flaky' and (mid != 'sleep' or not any(s['runner'] == 'node' for s in suites))


def metric_definitions(group, budget):
    if group.get('standard') != 'test':
        return {}
    definitions = {}
    for mid in STANDARD_METRICS:
        title, hint = map(t, DESCRIPTIONS[mid])
        definitions[mid] = {'id': mid, 'title': title, 'hint': hint, 'standard': True,
                            'worse': 'longer' if mid in LISTS else 'bigger',
                            'stable': stable(mid, group['suites']), 'unit': t(UNITS.get(mid, 'items'))}
    definitions['class-time'].update(new_max=budget.get('class', CLASS_SECONDS), grow=CLASS_GROWTH)
    definitions['file-lines'].update(new_max=FILE_LINES, grow=FILE_GROWTH)
    definitions['ratio']['grow'] = RATIO_GROWTH
    definitions['slow-count']['new_max'] = 0
    return definitions


def budget_item(suite, item):
    return suite + '/' + item


def touches(suite, paths):
    return any(R.suite_path(suite, path) for path in paths or ())


def standard_group(groups):
    return next((group for group in groups if group.get('standard') == 'test'), None)


def candidate_name(repo, group, mid):
    raw = 'health-%s-%s-%s' % (repo, group, mid)
    name = re.sub(r'[^a-z0-9-]+', '-', raw.lower()).strip('-')
    if len(name) > 40 or raw != name:
        return name[:35].rstrip('-') + '-' + hashlib.sha256(raw.encode()).hexdigest()[:4]
    return name


def candidate_step(steps, repo, group, mid):
    name = candidate_name(repo, group, mid)
    step = steps.get(name)
    if not step or step.get('in_done'):
        return None
    return {'name': name, 'title': step['title'], 'state': step.get('state', 'candidate')}


def recorded(records, suite, tree):
    if tree is None:
        return []
    matches = [run for run in records if not run.get('dirty') and suite in run.get('cpu_totals', {})
               and run.get('suite_tree', {}).get(suite) == tree]
    return sorted(matches, key=lambda run: not run.get('ancestor'))


def occurrence_rows(runs, name):
    """每项出现次数和最新的可用于重现的种子。"""
    by_item = {}
    for run in runs:
        for item in set(run.get('flaky', {}).get(name, [])):
            row = by_item.setdefault(item, {'item': item, 'count': 0, 'seed': run.get('seed'), 'commit': run.get('commit')})
            row['count'] += 1
    return list(by_item.values())


class Standard:
    def __init__(self, root, group, setting, base, context):
        self.root, self.group, self.base = root, group, base
        self.budget = setting.get('budget', {})
        self.suites = group['suites']
        self.context = context
        self.files, self.changed, self.own = context['files'], context.get('changed'), context.get('own')
        self.dirty, self.definition_path = context.get('dirty', ()), context.get('definition_path')
        self.missing_suites = context.get('missing_suites')
        self.history, self.strict = context.get('timing'), context.get('strict', False)
        self.confirm_timing = context.get('confirm_timing', True)
        self.test_env = context.get('test_env')
        self.machine = Machine(context.get('fingerprint_root') or root, self.budget, history=self.history)
        self.unrated = {}
        self.missing_runs, self.missing_ratios = set(), set()
        self.rec = self.res = self.met = None

    @cached_property
    def history_rows(self):
        return self.history.standard_runs() if self.history else []

    @cached_property
    def trees(self):
        return R.trees_at(self.root, self.history.head, self.suites) if self.history else {}

    @cached_property
    def sample_quota(self):
        return Q.limit()

    def sample_rejection(self, suite, run):
        if run.get('overlap'):
            return t('overlapped another test run')
        if T.busy(run):
            return t('machine busy')
        quota = self.sample_quota
        if run.get('jobs') != (R.suite_maximum(suite) or quota) or run.get('quota') != quota:
            return t('worker count or local capacity did not match')
        return ''

    def samples(self, suite):
        name = suite['name']
        fingerprint = R.snapshot(self.root, suite, self.files)
        clean = {run['id'] for run in self.records_for(suite)}
        return [run for run in self.history_rows if name in run['cpu_totals']
                and (run['id'] in clean or run.get('sample') == fingerprint) and not self.sample_rejection(suite, run)]

    def records_for(self, suite):
        if '.health.json' in self.dirty or self.definition_path in self.dirty or touches(suite, self.dirty):
            return []
        return recorded(self.history_rows, suite['name'], self.trees.get(suite['name']))

    def files_of(self, suite, side):
        return [path for path in self.files if any_match(suite[side], path)]

    def lines(self, files):
        return measure(self.root, {'lines': {'files': ['**']}}, files, own=self.own)['values']

    def ratio(self, suite):
        test_files = self.files_of(suite, 'tests')
        code_files = sorted(set(self.files_of(suite, 'code')) - set(test_files))
        tests = sum(self.lines(test_files).values())
        count = sum(self.lines(code_files).values())
        name = suite['name']
        return result({name: tests / max(1, count)}, {name: tests})

    def file_lines(self, suites):
        return result(self.lines(sorted({path for suite in suites for path in self.files_of(suite, 'tests')})))

    def sleeps(self, suites):
        found = set()
        for ext, pattern in SLEEP.items():
            suffixes = {'py': {'.py', '.pyw'}, 'go': {'.go'},
                        'js': {'.js', '.cjs', '.mjs', '.jsx', '.ts', '.cts', '.mts', '.tsx'}}[ext]
            files = {path for suite in suites for path in self.files_of(suite, 'tests') if Path(path).suffix in suffixes}
            how = {'files': ['**'], 'pattern': pattern, 'unless': r'(?://|#)\s*wait:\s*\S'}
            found.update(measure(self.root, {'regex': how}, sorted(files), own=self.own)['values'])
        return result(sorted(found))

    def update(self, status, now=None, limit=None, suite=None, reason=None):
        if status not in {'unmeasured', 'unsupported'}:
            self.rec['measured'] = True
        self.rec['details'].append({'status': status, 'now': now, 'limit': limit, 'suite': suite,
                                    'used': now / limit if now is not None and limit else None, 'reason': reason})

    def issue(self, message, *, override=None, unmeasured=False):
        status = override or ('red' if self.level == 'block' else 'warn')
        self.res[status].append('%s %s%s%s' % (self.where, message, t('. '), self.met['hint']))
        if unmeasured:
            self.res['unmeasured'].append(self.res[status][-1])
        return 'unmeasured' if unmeasured else status

    def note(self, message):
        self.res['unmeasured'].append('%s %s' % (self.where, message))
        return 'unmeasured'

    def unsupported(self, reason, *, suite=None, limit=None):
        self.res['unsupported'].append('%s %s' % (self.where, say(reason)))
        self.update('unsupported', suite=suite, limit=limit, reason=reason)

    def apply(self, met, res, rec, level):
        mid = met['id']
        self.met, self.res, self.rec, self.level = met, res, rec, level
        self.where = '%s/%s' % (self.group['name'], mid)
        rec.update(hint=met['hint'], stable=met['stable'], unit=met['unit'], details=[])
        suites = [suite for suite in self.suites if supported(mid, suite['runner'])]
        check_baseline_metric(self.base, mid)
        if not suites:
            self.unsupported(because('No test suites support this metric'))
        elif mid in {'total-time', 'class-time'}:
            self.time_metric(mid, suites)
        elif mid == 'ratio':
            for suite in suites:
                name = suite['name']
                fork_tests = measure_fork_tests(self.root, self.context, {'files': suite['tests']}, suite=name)
                self.compared(self.ratio(suite), name, fork_tests=fork_tests)
        elif mid == 'file-lines':
            self.compared(self.file_lines(suites))
        elif mid == 'sleep':
            self.compared(self.sleeps(suites))
        else:
            self.runtime_list(mid, suites)
        statuses = [x['status'] for x in self.rec['details']]
        rec['status'] = max(statuses, key=STATUS.index, default='unmeasured')

    def compared(self, now, suite=None, *, complete=True, fork_tests=None):
        mid = self.met['id']
        base = self.base
        prefix = ''
        if mid == 'ratio' and isinstance(base.get(mid), dict):
            base = dict(base, ratio={key: n for key, n in base[mid].items() if key == suite})
        elif mid == 'slow-count' and suite is not None:
            base = {mid: base[mid][suite]} if suite in base[mid] else {}
            prefix = suite + ' '
        elif mid in {'alone', 'flaky'}:
            base = {}
        compared = compare(self.met, base, now, self.changed, fork_tests=fork_tests)
        if complete:
            self.res['tighten'] += ['%s %s%s' % (self.where, prefix, text) for _, text in compared['tighten']]
        for _, detail in compared['red']:
            self.issue(prefix + detail)
        status = ('red' if self.level == 'block' else 'warn') if compared['red'] else 'ok'
        values = now['values']
        if isinstance(values, list):
            items = self.rec.setdefault('items', [])
            items.extend([prefix + item for item in values[:SHOWN - len(items)]])
            self.update(status, len(values), base.get(mid, 0), suite)
            if suite is None:
                self.rec['now'] = len(values)
            else:
                self.rec.setdefault('values', {})[suite] = len(values)
                self.rec['now'] = self.rec['values']
        else:
            self.rec.setdefault('values', {}).update(values)
            self.rec['now'] = self.rec['values']
            n, limit = self.worst(values)
            if self.met['id'] == 'ratio':
                self.rec.setdefault('tests', {}).update(now['tests'])
            self.update(status, n, limit, suite)

    def worst(self, values):
        known = self.base.get(self.met['id'], {})
        default = self.met.get('new_max')
        limits = {key: known[key] * (1 + self.met.get('grow', 0)) if key in known else default for key in values}
        key = max(values, key=lambda key: values[key] / (limits[key] or 1), default=None)
        return values.get(key), limits.get(key)

    def need_run(self, suite):
        name = suite['name']
        self.missing_runs.add(name)
        if self.missing_suites is not None and (self.strict or touches(suite, self.changed)):
            self.missing_suites.add(name)

    def missing(self, suite, what='', *, rerun=True):
        name = suite['name']
        if rerun:
            self.need_run(suite)
        message = (t('{name} has no {what} record for this version', name=name, what=what) if what else
                   t('{name} has no test record for this version', name=name))
        if self.strict or touches(suite, self.changed):
            return self.issue(message + t('. Run pg health run {name}', name=name), unmeasured=True)
        return self.note(message)

    def time_metric(self, mid, suites):
        totals = self.budget.get('total', {})
        if mid == 'total-time':
            for name in sorted(set(totals) - {s['name'] for s in suites}):
                self.res['notes'].append(t(
                    '{where} has a time limit for {name}, but the suite is not registered',
                    where=self.where, name=name,
                ))
        for suite in suites:
            name = suite['name']
            limit = totals.get(name) if mid == 'total-time' else class_limit(self.budget, name)
            if mid == 'class-time' and (reason := class_time_reason(suite['runner'])):
                self.unsupported(reason, suite=name, limit=limit)
                continue
            records = self.records_for(suite)
            if (mid == 'class-time' and suite['runner'] == 'node' and records
                    and not records[0].get('cpu', {}).get(name) and records[0].get('times', {}).get(name)):
                self.unsupported(because('{name} cannot measure per-class CPU time (Node needs separate processes and node:ffi)', name=name),
                                 suite=name, limit=limit)
                continue
            local = self.machine.rating(suite)
            ratio = local['ratio']
            if ratio is None:
                if local['status'] in MISSING_RATIOS:
                    self.missing_ratios.add(name)
                    if not records:
                        self.need_run(suite)
                self.unrated.setdefault(name, (self.where, local['reason']))
                self.update('unmeasured', limit=limit, suite=name)
                continue
            if mid == 'total-time' and limit is None:
                if not records:
                    self.need_run(suite)
                status = self.issue(t(
                    '{name} has no time limit. Run pg health set {self} --budget total.{name}=<seconds>',
                    name=name, self=self.group['name'],
                ))
                self.update(status, suite=name)
            elif not records:
                self.update(self.missing(suite), limit=limit, suite=name)
            elif mid == 'total-time':
                self.total(suite, records[0], limit, ratio)
            else:
                self.classes(suite, records[0], ratio)

    def finish_timing(self, res):
        res['missing'] = sorted(self.missing_runs | self.missing_ratios)
        if self.unrated:
            reasons = t('; ').join('%s %s %s' % (where, suite, reason) for suite, (where, reason) in self.unrated.items())
            res['unmeasured'].append(reasons + t('. Timing checks will not block yet'))

    def timed_status(self, label, local, limit, run, ratio, *, early=False, confirmation=None):
        spent = local / ratio
        exceeded = beyond('bigger', spent, limit)
        if not exceeded and (not early or spent < limit * WARNING_SHARE):
            return 'ok'
        used, maximum = timing_seconds(spent, limit)
        detail = (t('{used}/{limit} CPU s', used=used, limit=maximum) if self.machine.reference else
                  t('{used}/{limit} reference CPU s after conversion (local {local} CPU s ÷ {ratio:.6g})',
                    used=used, limit=maximum, local=seconds(local), ratio=ratio))
        if self.met['id'] == 'total-time' and run.get('wall') is not None:
            detail += t(', ~{wall:.1f} min elapsed', wall=run['wall'] / 60)
        if not exceeded:
            share = min(100, int(spent / limit * 100))
            return self.issue(t(
                '{label} reached {share:d}% of its time limit ({detail}, warning at {threshold:g}%)',
                label=label, share=share, detail=detail, threshold=WARNING_SHARE * 100,
            ), override='warn')
        message = t('{label} exceeded its time limit ({detail})', label=label, detail=detail)
        if T.busy(run):
            others = t(' ({others:.1f} cores used by other processes)', others=run['others']) if T.number(run.get('others')) else ''
            return self.issue(message + t(
                '. Machine load{others} may have inflated the timing, so this run does not block', others=others,
            ), override='warn')
        if not self.machine.reference and not beyond('bigger', spent, limit * (1 + TIMING_MARGIN[self.met['id']])):
            return self.issue(message + t(
                '. The result is within the conversion margin, so this is a warning. The same result on the reference machine would block',
            ), override='warn')
        if confirmation is not None:
            status = confirmation()
            if status is not None:
                return status
        return self.issue(message)

    def total(self, suite, run, limit, ratio):
        name = suite['name']
        spent = run['cpu_totals'][name]
        self.update(self.timed_status(name, spent, limit, run, ratio, early=True), spent / ratio, limit, name)

    def confirm(self, suite, item, limit, ratio):
        if suite['runner'] == 'node' and not R.can_isolate_node(suite):
            return self.note(t('{item} cannot be checked on its own. Configure one', item=item))
        with Q.reserve(1) as grant:
            one = R.run_once(self.root, suite, only=item, quiet=True, count_slow=False, variables=self.test_env, grant=grant)
        if one.interrupted:
            raise SystemExit(one.code)
        spent = one.record.get('cpu', {}).get(suite['name'], {}).get(item)
        if one.code or spent is None:
            return self.issue(t('{item} produced no timing when run alone{value}', item=item, value=t(': ') + one.error if one.error else ''), unmeasured=True)
        edge = limit if self.machine.reference else limit * (1 + TIMING_MARGIN['class-time'])
        if T.busy(one.record) or not beyond('bigger', spent / ratio, edge):
            return self.timed_status(t('{name} {item} in isolation', name=suite['name'], item=item), spent, limit, one.record, ratio)
        return None

    def classes(self, suite, run, ratio):
        name = suite['name']
        measured = run.get('cpu', {}).get(name, {})
        if not measured:
            status = self.issue(t('{name} did not record per-class CPU time', name=name), unmeasured=True)
            self.update(status, suite=name)
            return
        baseline = self.base.get('class-time', {})
        if not isinstance(baseline, dict):
            raise Usage(t('The class-time baseline must record CPU seconds by item'))
        statuses = []
        factor = class_factors(self.base, self.budget, [name])[name]
        for item, spent in measured.items():
            registered = baseline.get(budget_item(name, item), baseline.get(item))
            limit = class_limit(self.budget, name) if registered is None else registered * factor * (1 + CLASS_GROWTH)
            confirm = (lambda: self.confirm(suite, item, limit, ratio)) if self.confirm_timing else None
            status = self.timed_status('%s %s' % (name, item), spent, limit, run, ratio, confirmation=confirm)
            statuses.append((status, spent / ratio, limit))
        status, spent, limit = max(statuses, key=lambda v: (STATUS.index(v[0]), v[1] / v[2] if v[2] else math.inf))
        self.update(status, spent, limit, name)

    def runtime_list(self, mid, suites):
        key = {'slow-count': 'spawns'}.get(mid, mid)
        limits = self.base.get(mid)
        split = mid == 'slow-count' and isinstance(limits, dict)
        items, missing = [], []
        observed = False
        for suite in suites:
            name = suite['name']
            runs = self.records_for(suite)
            if not runs:
                missing.append((name, self.missing(suite)))
                continue
            if mid == 'flaky':
                if not any(name in run.get('flaky', {}) for run in runs):
                    missing.append((name, self.missing(suite, t('shuffled test runs'))))
                    continue
                rows = occurrence_rows(runs, name)
                items.extend(t(
                    '{name} {item} ({count:d} occurrences, latest seed {seed})',
                    name=name, item=row['item'], count=row['count'], seed=row['seed'],
                ) for row in rows)
                observed = True
                continue
            data = runs[0].get(key, {}).get(name)
            if data is None:
                what = t('isolated test runs') if mid == 'alone' else t('test results')
                rerun = mid == 'alone'
                if suite['runner'] == 'node':
                    times = runs[0].get('times', {}).get(name, {})
                    if mid == 'alone' and times and '(suite)' not in times:
                        observed = True
                        continue
                    if mid == 'alone' and '(suite)' in times and not R.can_isolate_node(suite):
                        self.unsupported(because('{name} cannot run test files on their own. Configure one', name=name))
                        continue
                    if mid == 'slow-count' and '(suite)' in times:
                        self.unsupported(because(
                            '{name} runs Node tests in a shared process, which prevents per-file subprocess counts', name=name,
                        ), suite=name if split else None, limit=limits.get(name, 0) if split else None)
                        continue
                    rerun = rerun and bool(times)
                missing.append((name, self.missing(suite, what, rerun=rerun)))
            elif mid == 'slow-count':
                spawned = sorted(item for item, count in data.items() if count)
                if split:
                    self.compared(result(spawned), name)
                else:
                    items.extend('%s %s' % (name, item) for item in spawned)
                    observed = True
            else:
                items.extend(data)
                observed = True
        if observed:
            self.compared(result(sorted(set(items))), complete=mid != 'slow-count' or not missing)
        for name, status in missing:
            if split:
                self.update(status, limit=limits.get(name, 0), suite=name)
            else:
                self.update(status)

    def draft(self, records):
        """迁移或更新基线时只登记达到新项界限的文件和类，其余比较项按现状登记。"""
        base = {'ratio': {}}
        for suite in self.suites:
            base['ratio'].update(self.ratio(suite)['values'])
        base['file-lines'] = {path: count for path, count in self.file_lines(self.suites)['values'].items()
                              if count > FILE_LINES or path in self.base.get('file-lines', {})}
        base['sleep'] = len(self.sleeps([s for s in self.suites if supported('sleep', s['runner'])])['values'])
        classes = dict(self.base.get('class-time', {}))
        units = self.budget.get('class_units', {})
        if units or self.base.get('class-time:units'):
            names = [suite['name'] for suite in self.suites]
            classes = scale_classes(classes, class_factors(self.base, self.budget, names))
            base['class-time:units'] = units
        slow, twice = {}, set()
        for name, runs in records.items():
            suite = next(s for s in self.suites if s['name'] == name)
            ratio = self.machine.rating(suite)['ratio']
            if ratio is not None:
                for item in set().union(*(run.get('cpu', {}).get(name, {}).keys() for run in runs)):
                    values = [run['cpu'][name][item] for run in runs if item in run.get('cpu', {}).get(name, {})]
                    elapsed = T.median(values) / ratio
                    key = budget_item(name, item)
                    if elapsed > class_limit(self.budget, name) or key in classes:
                        classes[key] = elapsed
            newest = runs[0]
            spawns = newest.get('spawns', {}).get(name)
            if spawns is not None:
                slow[name] = sum(n > 0 for n in spawns.values())
            twice.update(newest.get('twice', {}).get(name, []))
        prior = self.base.get('slow-count', {})
        applicable = {s['name'] for s in self.suites if supported('slow-count', s['runner'])}
        if isinstance(prior, dict):
            slow = {**{name: count for name, count in prior.items() if name in applicable}, **slow}
        elif not applicable.issubset(slow):
            slow = prior
        base.update({'class-time': classes, 'slow-count': slow, 'twice': len(twice)})
        return base
