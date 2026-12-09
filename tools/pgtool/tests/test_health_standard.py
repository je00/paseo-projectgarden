# -*- coding: utf-8 -*-
"""内置测试健康的验收，在临时项目里走命令、检查和计划同步。"""
from collections import defaultdict
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from harness import Project, SRC, step_file
from test_spec import load, pick

sys.path.insert(0, SRC)
from pgtool import health as H, health_reporting as reporting, health_standard as S, oscompat as OS  # noqa: E402

from pgtool.i18n import using  # noqa: E402

SUITE = {'name': 'unit', 'runner': 'unittest',
         'run': f'"{sys.executable}" -m unittest discover -s tests', 'tests': ['tests/**/*.py'], 'code': ['src/**/*.py']}
BASELINE = 'quality/test.json'
GROUP = {'name': 'test', 'title': '测试健康', 'standard': 'test', 'baseline': BASELINE,
         'suites': [SUITE], 'metrics': []}
IDLE = {'PG_HEALTH_OTHERS': '0'}


class MetricDisplay(unittest.TestCase):
    def test_整套累计时长在预算内和恰好到上限(self):
        standard = S.Standard('.', GROUP, {}, {}, {'files': []})
        standard.where, standard.level = 'test/total-time', 'block'
        standard.machine.reference = True
        standard.met = S.metric_definitions(GROUP, {})['total-time']
        for cpu, expected in ((30, 'ok'), (31, 'ok'), (100, 'warn')):
            with self.subTest(cpu=cpu):
                standard.res = defaultdict(list)
                self.assertEqual(standard.timed_status('unit', cpu, 100, {}, 1, early=True), expected)
                if expected == 'warn':
                    message, = standard.res['warn']
                    self.assertIn('100/100 CPU 秒', message)

    def test_windows_class_time_keeps_whole_suite_timing_and_reports_unsupported(self):
        case = load('health-outlet.json')['windows_class_time']
        group = dict(GROUP, suites=[dict(SUITE, runner=runner, name=runner) for runner in case['runners']])
        levels = dict.fromkeys(('class-time', 'total-time'), 'block')
        setting = dict(enabled=True, levels=levels, budget={'total': dict.fromkeys(case['runners'], 100)})

        def run(_standard, suite):
            name = suite['name']
            return [{'cpu_totals': {name: 1}, 'cpu': {name: {'item': 1}}, 'wall': 2, 'others': 0}]

        with patch.object(OS, 'WINDOWS', True), patch.object(S.Standard, 'records_for', run), \
                patch.object(S.Machine, 'rating', return_value={'ratio': 1}), \
                patch.object(S.Machine, 'status', return_value={'suites': {}}):
            result = H.run_group('.', 'test', setting, group, {'files': [], 'mb': None})
            self.assertEqual({row['id']: row['status'] for row in result['metrics']},
                             {'total-time': 'ok', 'class-time': 'unsupported'})
            self.assertFalse(result['red'] or result['missing'])
            for lang, cache in [('zh', result), ('en', {})]:
                with self.subTest(lang=lang), using(lang):
                    shown = reporting.show_group('proj', group, setting, cache, {}, '.')
                    self.assertEqual([(row['suite'], row['status'], row['reason'], row['now'])
                                      for row in shown['metrics'] if row['id'] == 'class-time'],
                                     [(runner, 'unsupported', case[lang], None) for runner in case['runners']])

    def test_现值和已用比例为零时照样显示(self):
        metric = dict(id='class-time', suite='unit', level='warn', status='ok',
                      now=0, limit=2.5, unit='CPU 秒', used=0)
        self.assertEqual(reporting.metric_line(metric),
                         '  class-time unit warn ok，现值 0 CPU 秒，时长上限 2.5 CPU 秒，已占上限 0%')

    def test_中英文显示时长上限与实跑耗时(self):
        for case in load('health-outlet.json')['timing_cases']:
            mid = case['metric']
            ratio = case.get('ratio', 1)
            standard = S.Standard('.', GROUP, {}, {}, {'files': []})
            standard.where, standard.level = 'test/' + mid, 'block'
            standard.machine.reference = ratio == 1
            for lang in ('zh', 'en'):
                with self.subTest(case=case, lang=lang), using(lang):
                    standard.met = S.metric_definitions(GROUP, {})[mid]
                    standard.res = defaultdict(list)
                    run = {'wall': 126, 'over': case.get('busy', False)}
                    label = 'unit' if mid == 'total-time' else 'unit Case'
                    status = standard.timed_status(label, case['seconds'], case['limit'], run, ratio, early=mid == 'total-time')
                    self.assertEqual(status, case['status'])
                    if status == 'ok':
                        self.assertEqual(dict(standard.res), {})
                        continue
                    message, = standard.res[status]
                    self.assertIn(case[lang], message)
                    self.assertEqual('2.1' in message, mid == 'total-time')
                    if lang == 'en':
                        self.assertNotRegex(message, '[。；，（）]')

    def test_默认组标题随语言切换(self):
        for lang, titles in [('zh', ('架构健康', '测试健康')), ('en', ('Architecture', 'Test health'))]:
            with self.subTest(lang=lang), using(lang):
                for name, title in zip(('arch', 'test'), titles):
                    for old in (None, 'Architecture' if name == 'arch' else 'Test health',
                                '架构健康' if name == 'arch' else '测试健康', 'Custom title'):
                        group = {'name': name, **({'title': old} if old is not None else {})}
                        self.assertEqual(reporting.show_group('proj', group, {}, {}, {}, '.')['title'],
                                         old if old == 'Custom title' else title)

    def test_已缓存提醒换措辞后按主体区分新旧(self):
        for old, new in [
            ('unit 用了 81%（累计）', 'unit reached 82% of its time limit (328/400 CPU s)'),
            ('unit Case 7 超了预算（累计）', 'unit Case 7 超过时长上限（累计）'),
            ('src/file 7.py 850（新项，上限 800）', 'src/file 7.py 为 850，超过新项上限 800'),
            ('unit 2 → 3（名单只许变短）', 'unit 数量从 3 项增至 4 项（只减不增）'),
            ('2 → 3（名单只许变短）', 'Count rose from 3 to 4 (only decreases are allowed)'),
            ('pkg 0.51 → 0.62（测试行）', 'pkg 测试代码行数比从 0.51 增至 0.62'),
        ]:
            with self.subTest(old=old, new=new):
                row, = reporting.warning_summary({}, {'mid': [new, 'another.py 为 999']}, {'mid': [old]})
                self.assertEqual([item['new'] for item in row['items']], [False, True])

    @patch.object(OS, 'WINDOWS', False)
    def test_不支持与缺测按实际观测汇总_并保留有效数值(self):
        for case in load('health-outlet.json')['runtime_cases']:
            mid = case['metric']
            with self.subTest(case=case):
                suites = [dict(SUITE, name=kind, runner=kind, run='npm test' if kind == 'node' else 'true')
                          for kind in case['suites']]
                group = dict(GROUP, suites=suites)
                setting = dict(enabled=True, levels={mid: 'warn'})
                runs = case['runs']
                ctx = {'files': [], 'mb': None}
                with patch.object(S.Standard, 'records_for', lambda _, suite: [runs[suite['name']]] if suite['name'] in runs else []):
                    result = H.run_group('.', 'test', setting, group, ctx)
                record, = result['metrics']
                self.assertEqual(record['status'], case['status'])
                self.assertEqual(result['unsupported'], [f'test/{mid} {reason}' for reason in case['reasons']])
                self.assertEqual([S.say(row['reason']) for row in record['details'] if row['reason']], case['reasons'])
                self.assertFalse(result['red'])
                self.assertEqual(result['missing'], case.get('missing', []))
                self.assertEqual(reporting.health_status(result), 'unmeasured' if case.get('missing') else 'ok')
                with patch.object(S.Machine, 'status', return_value={'suites': {}}):
                    shown = reporting.show_group('proj', group, setting, result, {}, '.')
                    row, = [metric for metric in shown['metrics'] if metric['id'] == mid]
                    self.assertEqual((row['status'], row['now']), (case['status'], case.get('now')))
                    if case['status'] == 'unsupported':
                        self.assertEqual(row['reason'], case['reasons'][0])
                    # 原因按显示时的语言说，不按评估时的（后台刷新和设置页语言可能不同）
                    with using('en'):
                        english = reporting.show_group('proj', group, setting, result, {}, '.')
                    row, = [metric for metric in english['metrics'] if metric['id'] == mid]
                    if case['status'] == 'unsupported':
                        self.assertTrue(row['reason'].isascii(), row['reason'])
                groups, history = [{'repo': 'proj', 'name': 'test', 'enabled': True}], {'proj/test': [S.health_record('c', result, 1)]}
                summary, = reporting.health_summary(groups, history, 2)
                self.assertEqual(summary['latest']['unsupported'], [f'test/{mid} {reason}' for reason in case['reasons']])
                with using('en'):
                    summary, = reporting.health_summary(groups, history, 2)
                self.assertTrue(all(text.isascii() for text in summary['latest']['unsupported']), summary['latest']['unsupported'])
                if case['suites'] == ['plain']:
                    self.assertIsNone(row['suite'])
                    off = reporting.show_group('proj', group, {'enabled': False}, {}, {}, '.')
                    self.assertEqual(next(m['status'] for m in off['metrics'] if m['id'] == mid), 'off')


class SlowCount(unittest.TestCase):
    group = dict(GROUP, suites=[SUITE, dict(SUITE, name='web', tests=['web/tests/**'], code=['web/src/**'])])

    def test_只量改到的一套也分别判断慢测试数量(self):
        group = self.group
        cases = [
            ({'unit': 1, 'web': 1}, 2, 'unit 数量从 1 项增至 2 项', []),
            ({'unit': 2, 'web': 1}, 2, None, []),
            ({'unit': 2, 'web': 1}, 1, None, ['test/slow-count unit 2 → 1']),
            ({'web': 1}, 1, 'unit 数量 为 1，超过新项上限 0', []),
            (2, 1, None, []),
            (2, 3, '数量从 2 项增至 3 项', []),
        ]
        for limit, count, red, tighten in cases:
            with self.subTest(limit=limit, count=count):
                base = {'slow-count': limit}
                standard = S.Standard('.', group, {}, base, {'files': [], 'changed': ['tests/test_a.py']})
                standard.trees = {'unit': 'unit-tree', 'web': 'web-tree'}
                standard.history_rows = [{
                    'suite_tree': {'unit': 'unit-tree'}, 'cpu_totals': {'unit': 1},
                    'spawns': {'unit': {f'Case{i}': 1 for i in range(count)}},
                }]
                res = H.group_result('test', {}, group)
                met = S.metric_definitions(group, {})['slow-count']
                rec = H.metric_result('slow-count', 'block', met, base)
                standard.apply(met, res, rec, 'block')
                if red:
                    self.assertEqual(len(res['red']), 1, res)
                    self.assertIn(red, res['red'][0])
                else:
                    self.assertEqual(res['red'], [])
                self.assertEqual(res['tighten'], tighten)
                self.assertEqual(res['unmeasured'], ['test/slow-count web 尚无当前版本的测试记录'])

    def test_基线草稿保留未量到的套_旧总数在量全后才拆分(self):
        unit = {'spawns': {'unit': {'CaseA': 2, 'CaseB': 0}}}
        web = {'spawns': {'web': {}}}
        cases = [
            ({'unit': 2, 'web': 3}, {'unit': [unit]}, {'unit': 1, 'web': 3}),
            (5, {'unit': [unit]}, 5),
            (5, {'unit': [unit], 'web': [web]}, {'unit': 1, 'web': 0}),
        ]
        for prior, records, expected in cases:
            with self.subTest(prior=prior, suites=list(records)):
                standard = S.Standard('.', self.group, {}, {'slow-count': prior}, {'files': []})
                self.assertEqual(standard.draft(records)['slow-count'], expected)


class StandardProject(unittest.TestCase):
    def setUp(self):
        self.p = Project(managed=True)
        self.addCleanup(self.p.close)

    def definition(self, **changes):
        self.p.write('.health.json', json.dumps({'groups': [dict(GROUP, **changes)]}))

    @staticmethod
    def health_repo(levels, *, check=None, enabled=True, budget=None):
        policy = {'test': {'enabled': enabled, 'levels': levels}}
        if budget is not None:
            policy['test']['budget'] = budget
        repo = {'name': 'proj', 'path': '.', 'health': policy}
        if check is not None:
            repo['check'] = check
        return repo

    def policy(self, levels, **options):
        self.p.config(repos=[self.health_repo(levels, **options)])

    def repo(self, levels=None, *, hooks=False, **options):
        config = {} if levels is None else {'repos': [self.health_repo(levels, **options)]}
        self.p.seed_layout({'steps/feature.md': step_file('feature', '功能', scope=['src/'])}, hooks=hooks, **config)

    def commit(self, message='feat: 变更样例'):
        self.p.git(self.p.root, 'add', '-A')
        self.p.git(self.p.root, 'commit', '-q', '--no-verify', '-m', message)

    def health(self, *args):
        return self.p.pg('health', *args, env=IDLE)

    def lines(self, result, prefix):
        return [line for line in result.stdout.splitlines() if line.startswith(prefix)]

    def assert_code(self, result, expected=0):
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)


class Standards(StandardProject):
    def test_内置比值只跟分叉点的普通文本测试文件比较(self):
        p = self.p
        self.definition()
        code, test = 'src/example.py', 'tests/test_example.py'
        p.write(code, 'VALUE = 1\n' * 20)
        p.write(test, '# sample\n' * 20)
        Path(p.path(test)).chmod(0o755)
        Path(p.path('tests/test_binary.py')).write_bytes(b'\0' + b'payload\n' * 30)
        os.symlink('test_example.py', p.path('tests/test_link.py'))
        p.write(BASELINE, json.dumps({'ratio': {'unit': 0.5}, 'ratio:tests': {'unit': 1}}))
        self.repo({'ratio': 'block'})

        clean = self.health()
        self.assert_code(clean, 1)
        self.assertIn('测试行 20，', clean.stdout)
        p.write(code, 'VALUE = 1\n' * 10)
        self.assert_code(self.health())
        p.git(p.root, 'checkout', '-qb', 'feature')
        self.commit('refactor: 缩短生产代码')
        self.assert_code(self.health())
        p.write(test, '# sample\n' * 21)
        self.commit('test: 增加一行测试')
        result = self.health()
        self.assert_code(result, 1)
        self.assertIn('测试行 20 → 21', result.stdout)
        draft = self.health('test', '--draft')
        self.assert_code(draft)
        baseline = json.loads(draft.stdout)
        self.assertEqual(baseline['ratio'], {'unit': 2.1})
        self.assertNotIn('ratio:tests', baseline)

    def test_主干不支持的指标拦截被拒_默认初始化降为提醒(self):
        self.definition(suites=[dict(SUITE, runner='plain', run='true')])
        self.repo({'class-time': 'warn'})
        self.p.pg('refresh', check=True)
        config = Path(self.p.plan_path('config.json'))
        previous = config.read_bytes()
        result = self.health('set', 'test/class-time', '--level', 'block')
        self.assert_code(result, 1)
        self.assertIn('没有支持此指标的测试套', result.stderr)
        self.assertEqual(config.read_bytes(), previous)
        self.policy({'class-time': 'block'}, enabled=False)
        previous = config.read_bytes()
        result = self.health('set', 'test', '--enabled', 'true')
        self.assert_code(result, 1)
        self.assertIn('没有支持此指标的测试套', result.stderr)
        self.assertEqual(config.read_bytes(), previous)
        for _ in range(3):
            self.assert_code(self.health('run', '--sample'))
        self.assert_code(self.health('init', '--finish', '--levels', 'default'))
        setting = json.loads(config.read_text())['repos'][0]['health']['test']
        self.assertEqual(setting['levels']['class-time'], 'warn')
        self.assertEqual(setting['levels']['total-time'], 'block')

    def test_六种退化按各自的档处理(self):
        p = self.p
        self.definition()
        p.write(BASELINE, json.dumps({'ratio': {'unit': 0.25}, 'ratio:tests': {'unit': 1}}))
        self.repo()
        p.write('src/example.py', 'VALUE = 1\n' * 4)
        p.write('tests/helper.py', 'READY = False\n')
        p.write('tests/test_a.py', '''import subprocess
import sys
import time
import unittest
import helper

class SetsUp(unittest.TestCase):
    def test_work(self):
        helper.READY = True
        end = time.process_time() + 0.04
        while time.process_time() < end:
            pass
        subprocess.run([sys.executable, "-c", "pass"], check=True)

class Repeats(SetsUp):
    pass
''')
        p.write('tests/test_b.py', load('test-health', 'test_b.py.txt') + '\n' * 801)
        self.commit()
        mids = {'total-time': '时长上限', 'class-time': '慢测试', 'ratio': '表驱动', 'file-lines': '800',
                'slow-count': '子进程', 'sleep': 'wait:', 'twice': '继承', 'alone': '单独跑'}
        for level, prefix, code in [('block', 'red:', 1), ('warn', 'warn:', 0), ('off', 'red:', 0)]:
            with self.subTest(level=level):
                self.policy(dict.fromkeys(mids, level), budget={'class': 0.015, 'total': {'unit': 0.015}})
                if level == 'block':
                    self.assert_code(self.health('run'))
                out = self.health()
                self.assert_code(out, code)
                if level == 'off':
                    self.assertEqual(out.stdout, '')
                    continue
                for mid, hint in mids.items():
                    matching = self.lines(out, f'{prefix} test/{mid} ')
                    self.assertTrue(any(hint in line for line in matching), (mid, out.stdout, out.stderr))
                self.assertNotIn('test_b.py:9', out.stdout)

    def test_没有启用时照常跑测试_合并和推送没有健康输出(self):
        p = self.p
        self.repo(hooks=True)
        self.definition(suites=[dict(SUITE, runner='plain', run='echo 样例测试')])
        self.commit()
        p.git(p.root, 'push', '-q', 'origin', 'main')
        self.policy({'total-time': 'block'}, enabled=False, check='true')
        run = self.health('run')
        self.assert_code(run)
        self.assertEqual(run.stdout, '样例测试\n')
        self.assertEqual(self.health().stdout, '')
        p.pg('take', 'feature', check=True)
        worktree = Path(p.home, '.cache/projectgarden/测试项目/proj-feature')
        p.commit(str(worktree), 'src/example.py', 'VALUE = 1\n', 'feat: 样例代码')
        for args in (('check',), ('land',)):
            out = p.pg(*args, cwd=str(worktree))
            self.assert_code(out)
            self.assertNotRegex(out.stdout + out.stderr, r'测试健康|test/total-time')
        self.assertIn('Merge branch', p.git(p.root, 'log', '-1', '--format=%s', 'origin/main').stdout)

    def test_空白项目从探测到采样和启用一直是提醒档(self):
        p = self.p
        p.env['PG_HEALTH_CPUS'] = '4'
        self.repo()
        p.write('src/example.py', 'VALUE = 1\n')
        p.write('tests/test_example.py', 'import unittest\n\nclass Example(unittest.TestCase):\n    def test_it(self):\n        pass\n')
        self.assert_code(self.health('init'))
        self.assert_code(self.health('init'))
        shown = self.health('show', '--json')
        self.assert_code(shown)
        before = json.loads(shown.stdout)
        self.assertFalse(before['repos'][0]['groups'][0]['enabled'])
        p.pg('quota', 'set', '1', check=True)
        sampled = self.health('run', '--sample')
        self.assert_code(sampled)
        self.assertIn('unit 采样：算数，已有 1 趟，还差 2 趟', sampled.stdout)
        p.pg('quota', 'set', 'default', check=True)
        for env, expected in (({'PG_HEALTH_OTHERS': '4'}, '不算数（机器忙），已有 0 趟，还差 3 趟'),
                              (IDLE, '算数，已有 1 趟，还差 2 趟'),
                              (IDLE, '算数，已有 2 趟，还差 1 趟')):
            sampled = p.pg('health', 'run', '--sample', env=env)
            self.assert_code(sampled)
            self.assertTrue(sampled.stdout.rstrip().endswith('unit 采样：' + expected), sampled.stdout)
        short = self.health('init', '--finish')
        self.assert_code(short, 1)
        self.assertIn('2/3', short.stderr)
        sampled = self.health('run', '--sample')
        self.assert_code(sampled)
        self.assertIn('unit 采样：算数，已有 3 趟，还差 0 趟', sampled.stdout)
        counts = []
        for path in p.data_path('machine', 'health-times').glob('*/*.json'):
            record = json.loads(path.read_text())
            counts.append((record['jobs'], record['quota'], record['over']))
        self.assertCountEqual(counts, [(1, 1, False)] + [(1, 4, False)] * 4)
        self.assert_code(self.health('init', '--finish'))
        out = self.health('show', '--json')
        self.assert_code(out)
        want = load('layout/health-show.json')
        got = json.loads(out.stdout)
        self.assertIsInstance(got['project'], str)
        self.assertEqual(pick(got, want), want)
        budget = got['repos'][0]['groups'][0]['budget']
        self.assertGreaterEqual(budget['total']['unit'], 1)
        self.assertTrue(budget['machine'])
        self.assertTrue(Path(p.path('scripts/test-baseline.json')).is_file())
        shown = self.health('show')
        self.assert_code(shown)
        self.assertIn(f'total-time unit warn unmeasured，现值未量到，时长上限 {budget["total"]["unit"]} CPU 秒', shown.stdout)

    def test_改拦截档的测试套定义要在该提交写理由(self):
        p = self.p
        self.repo()
        self.definition()
        self.commit()
        p.git(p.root, 'push', '-q', 'origin', 'main')
        self.policy({'file-lines': 'block'})
        for name, suites in [('removed', []), ('command', [dict(SUITE, run='true')]),
                             ('files', [dict(SUITE, tests=['tests/one.py'])])]:
            with self.subTest(name=name):
                p.git(p.root, 'switch', '-qc', name, 'origin/main')
                self.definition(suites=suites or [dict(SUITE, name='other')])
                self.commit()
                out = self.health()
                self.assert_code(out, 1)
                self.assertIn('test-baseline: <理由>', out.stdout)
                p.git(p.root, 'commit', '--amend', '-qm', 'feat: 调整样例\n\ntest-baseline: 新的测试布局')
                self.assert_code(self.health())


class CheckIntegration(StandardProject):
    def test_凭证不会跳过新版策略_降档要理由(self):
        p = self.p
        self.definition()
        self.repo({'sleep': 'warn'}, check='true')
        p.git(p.root, 'switch', '-qc', 'work')
        p.write('tests/test_bad.py', 'time.sleep(1)\n')
        self.commit()
        first = p.pg('check')
        self.assert_code(first)
        self.assertIn('warn: test/sleep', first.stdout)
        self.assert_code(self.health('set', 'test/sleep', '--level', 'block'))
        self.assert_code(self.health('set', 'test/sleep', '--level', 'warn'), 1)
        blocked = p.pg('check')
        self.assert_code(blocked, 1)
        self.assertIn('red: test/sleep', blocked.stdout + blocked.stderr)
        p.git(p.root, 'switch', '-q', 'main')
        p.write('tests/test_bad.py', 'time.sleep(1)\n')
        self.commit()
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'main')
        self.assert_code(self.health('set', 'test/sleep', '--level', 'warn', '--why', '先修坏样例'))
        denied = self.health('set', 'test/sleep', '--level', 'block')
        self.assert_code(denied, 1)
        self.assertIn('red: test/sleep', denied.stdout + denied.stderr)

    def test_没有检查命令也不能把标准删掉或写坏(self):
        p = self.p
        self.definition()
        self.repo({'sleep': 'block'}, hooks=True)
        for name, file in [('missing', None), ('invalid', '{')]:
            with self.subTest(name=name):
                p.git(p.root, 'switch', '-qc', name, 'origin/main')
                if file is None:
                    os.remove(p.path('.health.json'))
                else:
                    p.write('.health.json', file)
                self.commit()
                result = p.pg('check')
                self.assert_code(result, 1)
                sha = p.head()
                self.assertNotEqual(p.git(p.root, 'rev-parse', '--verify', f'refs/checks/{sha}', check=False).returncode, 0)
                push = p.git(p.root, 'push', 'origin', 'HEAD:main', check=False)
                self.assertNotEqual(push.returncode, 0, push.stdout + push.stderr)
        p.git(p.root, 'switch', '-q', 'main')
        p.pg('take', 'feature', check=True)
        wt = Path(p.home, '.cache/projectgarden/测试项目/proj-feature')
        p.commit(str(wt), 'src/example.py', 'VALUE = 1\n', 'feat: 样例代码')
        p.commit(str(wt), 'tests/test_bad.py', 'time.sleep(1)\n', 'test: 让指标红')
        out = p.pg('land', cwd=str(wt))
        self.assert_code(out, 1)
        self.assertIn('test/sleep', out.stdout + out.stderr)

    def test_刷新保留主干告警_恢复后归零_全程不登记候选(self):
        p = self.p
        self.definition()
        p.write('tests/test_bad.py', 'time.sleep(1)\n')
        self.repo({'sleep': 'warn'})
        p.pg('refresh', check=True)
        cache = p.state_path('health.json')
        state = json.loads(cache.read_text())
        run = state['repos']['proj']
        run.pop('wording', None)
        history = state['groups']['proj/test']
        history[-1]['warn']['sleep'] = ['1（新项，上限 0）：tests/test_bad.py:1']
        cache.write_text(json.dumps(state))
        for _ in range(2):
            p.pg('refresh', check=True)
        refreshed = json.loads(cache.read_text())
        self.assertEqual(refreshed['repos']['proj']['commit'], run['commit'])
        self.assertIn('wording', refreshed['repos']['proj'])
        self.assertEqual(len(refreshed['groups']['proj/test']), len(history) + 1)
        self.assertFalse(Path(p.plan_path('steps/health-proj-test-sleep.md')).exists())
        payload = json.loads(p.pg('project-data', check=True).stdout)
        self.assertEqual(payload['test_health'], 'on')
        notice, = payload['health'][0]['warn']
        self.assertIsNone(notice['step'])
        self.assertFalse(notice['items'][0]['new'])
        self.assertEqual(notice['label'], '无说明的固定等待')
        self.assertIn('tests/test_bad.py:1', notice['items'][0]['text'])

        p.write('tests/test_bad.py', '# 已移除固定睡眠\n')
        self.commit()
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        mirror = p.cache_path('proj.git')
        p.git(str(mirror), 'fetch', '-q', 'origin', '+refs/heads/main:refs/heads/main')
        p.pg('refresh', check=True)
        payload = json.loads(p.pg('project-data', check=True).stdout)
        after, = payload['health'][0]['warn']
        self.assertEqual(after['label'], '无说明的固定等待')
        self.assertEqual((after['count'], after['delta'], after['items']), (0, -1, []))


    def test_远端不通时仍清理旧自动候选_保留手工候选与已转正的步骤(self):
        p = self.p
        def old_candidate(path):
            return step_file(Path(path).stem, '超了', kind='candidate', difficulty=None, types=None)

        chinese = 'steps/health-proj-test-sleep.md'
        english = 'steps/health-proj-test-flaky.md'
        promoted = 'steps/health-proj-test-slow-count.md'
        manual = 'steps/health-proj-test-ratio.md'
        p.init_layout({manual: old_candidate(manual)})
        plan = p.plan_path()
        for paths, subject in (
            ((chinese,), 'docs(plan): 登记主干代码健康提醒'),
            ((english, promoted), 'docs(plan): register code health warnings from main'),
        ):
            for path in paths:
                p.write_plan(path, old_candidate(path))
            p.git(plan, 'add', '--', *paths)
            p.git(plan, 'commit', '-qm', subject)
        p.write_plan(promoted, step_file(Path(promoted).stem, '已转为修补', scope=['tests/']))
        p.commit_plan()
        remote = Path(p.git(p.root, 'remote', 'get-url', 'origin').stdout.strip())
        remote.rename(remote.with_suffix('.unavailable'))
        refreshed = p.pg('refresh')
        self.assert_code(refreshed, 1)
        self.assertIn('proj 取远端失败', refreshed.stderr)
        self.assertFalse(Path(p.plan_path(chinese)).exists())
        self.assertFalse(Path(p.plan_path(english)).exists())
        self.assertIn('测试健康告警只在项目数据中显示', p.git(plan, 'log', '-1', '--format=%B').stdout)
        self.assertEqual(p.read_plan(manual), old_candidate(manual))
        self.assertIn('kind: fix', p.read_plan(promoted))
        head = p.git(plan, 'rev-parse', 'HEAD').stdout
        p.pg('refresh')
        self.assertEqual(p.git(plan, 'rev-parse', 'HEAD').stdout, head)
