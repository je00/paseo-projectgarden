# -*- coding: utf-8 -*-
"""测试健康跑法与同一棵树的预算，在临时仓库里验证。"""
import fcntl
import json
from pathlib import Path
import shlex
import shutil
import sys
import unittest

from harness import CACHE
from test_health_standard import IDLE, SUITE, StandardProject

PYTHON = shlex.quote(sys.executable)
UNIT = '''import unittest
from helper import VALUE

class Example(unittest.TestCase):
    def test_it(self):
        self.assertEqual(VALUE, 1)
'''


def evaluate_observation(project, record, *, env=None):
    """Save a synthetic observation with exact CPU values, then evaluate it through pg health."""
    return project.py(f'''
import os
import uuid
from pgtool import cli, health as H, health_runner as R, health_times as T
history = T.History(os.getcwd(), {project.head()!r})
trees = R.trees_at(history.root, history.head, H.standard_at(history.root, history.head)['suites'])
history.store(T.from_json({record!r}), dirty=False, stamp=uuid.uuid4().hex, suite_tree=trees)
cli.main(['health'])
''', env=env)


class QuotaHealth(StandardProject):
    def setUp(self):
        super().setUp()
        self.p.env['PG_HEALTH_CPUS'] = '4'
        self.p.env['PG_QUOTA_WAIT_SECONDS'] = '0.1'

    def records(self):
        paths = self.p.data_path('machine', 'health-times').glob('*/*.json')
        return {next(iter(row['cpu_totals'])): row for row in (json.loads(path.read_text()) for path in paths)}

    def test_开的套按跑法领_没开原样跑(self):
        run = 'echo "{jobs}/${PG_QUOTA_JOBS-unset}"'
        self.definition(suites=[dict(SUITE, runner='plain', run=run),
                                dict(SUITE, name='serial', runner='plain', run='echo "$PG_QUOTA_JOBS"')])
        self.repo()
        self.policy({}, enabled=False)
        out = self.health('run', 'unit')
        self.assert_code(out)
        self.assertEqual(out.stdout.strip(), '{jobs}/unset')
        self.assertFalse(self.records())
        self.policy({})
        out = self.health('run')
        self.assert_code(out)
        self.assertEqual(out.stdout.splitlines(), ['4/4', '1'])
        for name, jobs in [('unit', 4), ('serial', 1)]:
            row = self.records()[name]
            self.assertEqual((row['jobs'], row['quota'], row['over']), (jobs, 4, False))

    def test_超领记录按机器忙处理(self):
        self.definition(suites=[dict(SUITE, runner='plain', run='echo "{jobs}"')])
        self.repo()
        self.policy({'total-time': 'block'}, budget={'total': {'unit': 0.000001}})
        directory = self.p.data_path('machine', 'quota')
        directory.mkdir(parents=True)
        with (directory / 'take.lock').open('a') as mutex:
            fcntl.flock(mutex, fcntl.LOCK_EX)
            out = self.health('run')
        self.assert_code(out)
        self.assertIn('超领', out.stderr)
        self.assertEqual(self.records()['unit']['jobs'], 1)
        self.assertTrue(self.records()['unit']['over'])
        verdict = self.health()
        self.assert_code(verdict)
        self.assertIn('机器忙', verdict.stdout)

    def test_init_给_node_test_命令加并行参数_老定义给提示(self):
        self.repo()
        self.p.write('package.json', json.dumps({'scripts': {'test': 'node --test test/*.mjs'}}))
        self.p.write('web/package.json', json.dumps({'scripts': {'pretest': 'true', 'test': 'node --test tests/'}}))
        self.commit()
        self.assert_code(self.health('init'))
        suites = json.loads(Path(self.p.path('.health.json')).read_text())['groups'][0]['suites']
        self.assertEqual([suite['run'] for suite in suites],
                         ['node --test --test-concurrency={jobs} test/*.mjs', 'npm test'])
        self.definition(suites=[dict(SUITE, runner='node', run='echo "$PG_QUOTA_JOBS"')])
        self.commit()
        self.policy({})
        out = self.health('run')
        self.assert_code(out)
        self.assertIn('note:', out.stderr)
        self.assertEqual(out.stdout.strip(), '1')


class Budgets(StandardProject):
    def suite(self, **budget):
        self.definition(suites=[dict(SUITE, runner='plain', run='true')])
        self.p.write('tests/test_case.py', '# 样例\n')
        self.p.write('src/example.py', 'VALUE = 1\n')
        self.repo({'total-time': 'block'}, budget=dict(budget, total={'unit': 100}))

    def timing(self, n, *, others=0):
        return evaluate_observation(self.p, {'version': 2, 'times': {'unit': {}}, 'cpu_totals': {'unit': n},
                                             'wall': 95, 'cpus': 4, 'others': others}, env=IDLE)

    def test_按套复用实测_覆盖不相关文件与压扁和变基(self):
        p = self.p
        unit = dict(SUITE, runner='plain', run='true')
        self.definition(suites=[unit, dict(unit, name='web', tests=['web/tests/**'], code=['web/src/**'])])
        p.write('src/example.py', 'VALUE = 0\n')
        self.repo({'total-time': 'warn'}, budget={'total': {'unit': 100, 'web': 100}})
        output = Path(p.tmp, 'health-verdict.json')

        def readings():
            self.assert_code(self.health('--json', str(output)))
            details = json.loads(output.read_text())['groups'][0]['metrics'][0]['details']
            return {row['suite']: (row['status'], row['now']) for row in details}

        self.assert_code(self.health('run'))
        initial = readings()
        self.assertEqual([status for status, _ in initial.values()], ['ok', 'ok'])
        for command, value in [('squash', 1), ('rebase', 2)]:
            with self.subTest(command=command):
                p.git(p.root, 'switch', '-qc', command)
                p.write('src/example.py', f'VALUE = {value}\n')
                self.commit()
                tip = p.head()
                p.write('notes.md', command)
                self.assert_code(self.health('run', 'unit'))
                branch = readings()
                self.assertEqual(branch['unit'][0], 'ok')
                self.assertEqual(branch['web'], initial['web'])
                self.commit()
                p.git(p.root, 'switch', '-q', 'main')
                self.definition(title=command, suites=[unit, dict(unit, name='web', tests=['web/tests/**'], code=['web/src/**'])])
                self.commit()
                if command == 'squash':
                    p.git(p.root, 'merge', '-q', '--squash', command)
                    self.commit()
                else:
                    p.git(p.root, 'rebase', '-q', 'main', command)
                    p.git(p.root, 'switch', '-q', 'main')
                    p.git(p.root, 'merge', '-q', '--ff-only', command)
                self.assertEqual(p.git(p.root, 'merge-base', '--is-ancestor', tip, 'HEAD', check=False).returncode, 1)
                self.assertEqual(readings(), branch)
        p.write('tests/新增 样例.py', '# new\n')
        dirty = readings()
        self.assertIsNone(dirty['unit'][1])
        self.assertEqual(dirty['web'], initial['web'])

    def test_整趟只看同树且等于预算只提示_忙时超了也只提示(self):
        p = self.p
        self.suite()
        for n in (30, 31):
            self.assert_code(self.timing(n))
        p.git(p.root, 'switch', '-qc', 'work')
        p.write('src/example.py', 'VALUE = 2\n')
        self.commit()
        for n, others, code, word in [(150, 0, 1, 'red:'), (100, 0, 0, 'warn:'),
                                       (150, 4, 0, 'warn:')]:
            with self.subTest(n=n, others=others):
                out = self.timing(n, others=others)
                self.assert_code(out, code)
                self.assertIn(f'{word} test/total-time unit', out.stdout)
                self.assertIn('机器忙' if others else 'CPU 秒', out.stdout)
        p.git(p.root, 'commit', '-qm', 'chore: 同一棵树', '--allow-empty')
        self.assertIn('机器忙', self.health().stdout)

    def test_没有记录只在文件有变化时拦_外机只提醒(self):
        p = self.p
        self.suite()
        p.git(p.root, 'switch', '-qc', 'work')
        p.write('notes.md', '文档\n')
        self.commit()
        out = self.health()
        self.assert_code(out)
        self.assertFalse(self.lines(out, 'red: test/total-time'))
        p.write('src/example.py', 'VALUE = 2\n')
        self.commit()
        out = self.health()
        self.assert_code(out, 1)
        self.assertIn('pg health run unit', out.stdout)
        self.policy({'total-time': 'block'}, budget={'machine': 'elsewhere', 'total': {'unit': 100}})
        out = self.timing(150)
        self.assert_code(out)
        self.assertIn('note: not measured: test/total-time', out.stdout)
        self.assertIn('在基准机上运行 pg health ratio', out.stdout)

    def test_复用检查凭证时补量新树_仍缺量测给出下一步命令(self):
        p = self.p
        block = Path(p.tmp, 'fail-measurement')
        unit = dict(SUITE, runner='plain', run=f'test ! -e {shlex.quote(str(block))}')
        self.definition(suites=[unit, dict(unit, name='web', run='exit 9', tests=['web/tests/**'], code=['web/src/**'])])
        check = [
            {'name': '单元测试', 'run': f'{PYTHON} -m pgtool health run unit', 'paths': ['src/']},
        ]
        budget = {'total': {'unit': 100, 'web': 100}}
        self.repo({'total-time': 'block'}, hooks=True, budget=budget, check=check)
        p.pg('take', 'feature', check=True)
        wt = p.git(p.root, 'worktree', 'list', '--porcelain').stdout.split('worktree ')[-1].splitlines()[0]
        p.commit(wt, 'src/example.py', 'VALUE = 1\n', 'feat: 改业务代码')
        p.pg('check', cwd=wt, env=IDLE, check=True)
        p.commit(p.root, 'notes.md', '主干独立改动\n', 'docs: 改说明')
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        before = p.head()
        # 模拟凭证从另一台机器带回来，本机没有该套实测。
        record, = p.data_path('machine', 'health-times').glob('*/*.json')
        record.unlink()

        block.touch()
        failed = p.pg('land', cwd=wt, env=IDLE)
        self.assert_code(failed, 1)
        output = failed.stdout + failed.stderr
        self.assertIn('单元测试 …… 查过了', output)
        self.assertIn('补量测试：pg health run unit', output)
        self.assertIn('下一步：先跑 pg health run unit', output)
        self.assertEqual(p.git(p.root, 'ls-remote', 'origin', 'refs/heads/main').stdout.split()[0], before)

        self.policy({'total-time': 'warn'}, budget=budget, check=check)
        block.unlink()
        p.pg('check', cwd=wt, env=IDLE, check=True)
        record, = p.data_path('machine', 'health-times').glob('*/*.json')
        record.unlink()
        block.touch()
        warned = p.pg('check', cwd=wt, env=IDLE)
        self.assert_code(warned)
        self.assertIn('补量测试：pg health run unit\n', warned.stdout)
        self.assertIn('下一步：先跑 pg health run unit', warned.stdout)
        block.unlink()

        p.pg('land', cwd=wt, env=IDLE, check=True)
        log = p.state_path('land-logs/proj-feature-check.log')
        self.assertIn('单元测试 …… 查过了', log.read_text())
        self.assertIn('补量测试：pg health run unit', log.read_text())
        record, = p.data_path('machine', 'health-times').glob('*/*.json')
        self.assertEqual(set(json.loads(record.read_text())['cpu_totals']), {'unit'})
        self.assertEqual(p.git(p.root, 'log', '-1', '--format=%s', 'origin/main').stdout.strip(),
                         "Merge branch 'feature'")

    def test_主干缺实测时项目数据也显示量不到(self):
        self.suite(machine='elsewhere')
        self.p.pg('refresh', check=True)
        group, = json.loads(self.p.pg('project-data', check=True).stdout)['health']
        self.assertEqual(group['latest']['status'], 'unmeasured')
        self.assertIn('test/total-time unit', group['latest']['unmeasured'][0])

    def test_被测代码变慢_测试文件不动也会确认单类超时(self):
        p = self.p
        self.definition()
        p.write('src/__init__.py', '')
        p.write('src/example.py', 'def work():\n    pass\n')
        p.write('tests/test_class.py', '''import unittest
from src.example import work

class Example(unittest.TestCase):
    def test_work(self):
        work()
''')
        self.repo({'class-time': 'block'}, budget={'class': 0.02})
        self.assert_code(self.health('run'))
        self.assert_code(self.health())
        p.git(p.root, 'switch', '-qc', 'work')
        p.write('src/example.py', '''import time

def work():
    end = time.process_time() + 0.05
    while time.process_time() < end:
        pass
''')
        self.commit()
        self.assert_code(self.health('run'))
        out = self.health()
        self.assert_code(out, 1)
        self.assertIn('test_class.py::Example', out.stdout)


class AdapterProject(StandardProject):
    def run_suite(self, runner, run, files, item, *, directory=None, env=None):
        suite = dict(SUITE, runner=runner, run=run, tests=['**/test*', '**/*_test.go'], code=['src/**'])
        if directory:
            suite['dir'] = directory
        self.definition(suites=[suite])
        for rel, body in files.items():
            self.p.write(rel, body)
        self.repo()
        self.policy({'total-time': 'warn', 'class-time': 'warn'}, budget={'total': {'unit': 999}})
        out = self.p.pg('health', 'run', env=dict(IDLE, **(env or {})))
        self.assert_code(out)
        histories = list(self.p.data_path('machine', 'health-times').glob('*/*.json'))
        self.assertEqual(len(histories), 1, histories)
        record = json.loads(histories[0].read_text())
        self.assertGreater(record['cpu_totals']['unit'], 0)
        if item:
            self.assertGreater(record['times']['unit'][item], 0)
        return record

    def nonexistent(self):
        out = self.health('run', 'unit', '--only', 'missing::Missing')
        self.assert_code(out, 2)
        self.assertIn('没跑到', out.stdout + out.stderr)


class PythonAdapters(AdapterProject):
    def test_unittest_保留发现路径_单跑确认匹配了测试(self):
        item = 'tests/test_a.py::Example'
        run = 'echo "jobs=$PG_QUOTA_JOBS"; ' + SUITE['run']
        rec = self.run_suite('unittest', run,
                             {'tests/test_a.py': UNIT, 'tests/helper.py': 'VALUE = 1\n'}, item)
        self.assertGreater(rec['cpu']['unit'][item], 0)
        once = self.health('run', 'unit', '--only', item)
        self.assert_code(once)
        self.assertIn('jobs=1', once.stdout)
        self.nonexistent()

    def test_pytest_参数化不重复_单跑不存在的项(self):
        candidate = shutil.which('pytest')
        if not candidate:
            import importlib.util
            if importlib.util.find_spec('pytest') is None:
                self.skipTest('本机没装 pytest')
        run = shlex.quote(candidate) if candidate else f'{PYTHON} -m pytest'
        item = 'tests/test_a.py::(module)'
        rec = self.run_suite('pytest', run + ' -q tests', {'tests/test_a.py': '''
import pytest

@pytest.mark.parametrize("value", [1, 2])
def test_it(value):
    assert value > 0
'''}, item)
        self.assertGreater(rec['cpu']['unit'][item], 0)
        self.assertFalse(rec.get('twice', {}).get('unit'))
        self.nonexistent()


class GoAdapter(AdapterProject):
    def test_go_量到包_单跑不存在的项(self):
        if not shutil.which('go'):
            self.skipTest('本机没装 Go')
        # 仍跑真 Go 测试二进制。编译缓存跨测试趟复用，不借用用户 Go 配置。
        rec = self.run_suite('go', "go test -vet=off '-gcflags=all=-N -l -dwarf=false' '-ldflags=-s -w' ./...",
                             {'server/go.mod': 'module example.invalid/sample\n\ngo 1.20\n',
                             'server/sample_test.go': '''package sample
import ("os/exec"; "testing")
func TestSample(t *testing.T) { _ = exec.Command }
'''}, 'server::(package)', directory='server',
                             env={'GOTOOLCHAIN': 'local', 'GOPROXY': 'off', 'GOFLAGS': '', 'GOWORK': 'off',
                                  'GOMAXPROCS': '1', 'GOCACHE': str(CACHE / 'tests-gocache')})
        self.assertGreater(rec['cpu']['unit']['server::(package)'], 0)
        self.assertEqual(rec['spawns']['unit'], {'server::(package)': 1})
        self.nonexistent()


class NodeAdapter(AdapterProject):
    def test_node_量到测试文件和子进程_单跑不存在的文件(self):
        if not shutil.which('node'):
            self.skipTest('本机没装 Node')
        item = 'tests/test_a.mjs'
        rec = self.run_suite('node', 'node --test tests/test_a.mjs', {item: '''import test from 'node:test';
import { spawnSync } from 'node:child_process';
test('example', () => { spawnSync(process.execPath, ['-e', '']); });
'''}, item)
        self.assertEqual(rec['spawns']['unit'][item], 1)
        self.nonexistent()


    def test_node_共享进程两种参数写法都核单跑(self):
        if not shutil.which('node'):
            self.skipTest('本机没装 Node')
        p = self.p
        supports_isolation = p.run(['node', '--test-isolation', 'none', '-e', ''])
        if supports_isolation.returncode:
            self.skipTest('该 Node 版本没有 --test-isolation')
        suite = dict(SUITE, runner='node', run='node --test --test-isolation none tests/a.test.mjs tests/b.test.mjs',
                     one='node --test --test-isolation none {file}', tests=['tests/*.mjs'])
        self.definition(suites=[suite])
        p.write('tests/a.test.mjs', 'globalThis.ready = true;\n')
        self.repo()
        p.git(p.root, 'switch', '-qc', 'work')
        p.write('tests/b.test.mjs', """import test from 'node:test';
import assert from 'node:assert/strict';
test('depends on a', () => assert.equal(globalThis.ready, true));
""")
        self.commit()
        self.policy({'alone': 'block'}, check='true')
        self.assert_code(self.health('run'))
        result = p.pg('check')
        self.assert_code(result, 1)
        self.assertIn('red: test/alone', result.stdout)


class OtherAdapters(StandardProject):
    def test_times_自带产物和_plain_只交整趟的_CPU(self):
        artifacts = {
            'json': ('{"times":{"classes":{"item":1}},"cpu":{"classes":{"item":0.5}}}', {'item': 1}),
            'junit': ('<testsuite><testcase classname="Case" file="test_demo.py" time="2"/></testsuite>',
                      {'test_demo.py::Case': 2}),
        }
        suites = [dict(SUITE, name=name, runner='times', run=f"printf '%s' {shlex.quote(body)} > {{out}}")
                  for name, (body, _) in artifacts.items()]
        suites.append(dict(SUITE, name='plain', runner='plain', run='echo 普通跑法'))
        self.definition(suites=suites)
        self.repo()
        self.policy({'total-time': 'warn'}, budget={'total': {suite['name']: 999 for suite in suites}})
        self.assert_code(self.health('run'))
        paths = self.p.data_path('machine', 'health-times').glob('*/*.json')
        records = [json.loads(path.read_text()) for path in paths]
        self.assertEqual(len(records), len(suites))
        times = {}
        for record in records:
            self.assertEqual(record['version'], 2)
            self.assertGreater(sum(record['cpu_totals'].values()), 0)
            times.update(record['times'])
        self.assertEqual(times, {name: expected for name, (_, expected) in artifacts.items()} | {'plain': {}})
        runs = self.health('--runs')
        self.assert_code(runs)
        self.assertRegex(runs.stdout, r'(?m)^\d{4}-\d{2}-\d{2}  \d+ 趟：')
        self.assertIn('合计 3 趟', runs.stdout)


class Flaky(StandardProject):
    def test_顺序才过的两趟只提醒_主干告警留在健康卡_拦截时红(self):
        p = self.p
        self.definition()
        p.write('tests/helper.py', 'READY = False\n')
        p.write('tests/test_a.py', '''import unittest
import helper

class Before(unittest.TestCase):
    def test_it(self):
        helper.READY = True
''')
        p.write('tests/test_b.py', '''import unittest
import helper

class After(unittest.TestCase):
    def test_it(self):
        self.assertTrue(helper.READY)
''')
        self.repo()
        self.policy({'flaky': 'warn'}, check='true')
        p.git(p.root, 'switch', '-qc', 'flaky-work')
        p.write('src/example.py', 'VALUE = 1\n')
        self.commit()
        for _ in range(2):
            run = self.health('run', '--seed', '1')
            self.assert_code(run)
            self.assertIn('1', run.stdout)
            out = self.health()
            self.assert_code(out)
            self.assertIn('warn: test/flaky', out.stdout)
            self.assert_code(p.pg('check', env=IDLE))
        p.pg('refresh', check=True)
        path = 'steps/health-proj-test-flaky.md'
        self.assertFalse(Path(p.plan_path(path)).exists())
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        mirror = p.cache_path('proj.git')
        p.git(str(mirror), 'fetch', '-q', 'origin', '+refs/heads/main:refs/heads/main')
        p.pg('refresh', check=True)
        self.assertFalse(Path(p.plan_path(path)).exists())
        data = json.loads(p.pg('project-data', check=True).stdout)
        warning = next(row for row in data['health'][0]['warn'] if row['metric'] == 'flaky')
        self.assertIsNone(warning['step'])
        self.assertIn('test_b.py::After', warning['items'][0]['text'])
        self.assertIn('2 次', warning['items'][0]['text'])
        self.policy({'flaky': 'block'}, check='true')
        self.assert_code(self.health('run', '--seed', '1'), 1)
        self.assert_code(self.health(), 1)


    def test_遇错即停后的单跑恢复不能掩盖尚未执行的回归(self):
        p = self.p
        self.definition(suites=[dict(SUITE, run=SUITE['run'] + ' -f')])
        p.write('tests/test_stop.py', """import unittest

polluted = False

class A_Order(unittest.TestCase):
    def test_order(self):
        self.assertFalse(polluted)

class B_Polluter(unittest.TestCase):
    def test_pollute(self):
        global polluted
        polluted = True

class C_Regression(unittest.TestCase):
    def test_bug(self):
        self.assertEqual(2, 1)
""")
        self.repo()
        check = f'{PYTHON} -m pgtool health run --seed 6'
        self.policy({'flaky': 'warn'}, check=check)
        replay = self.health('run', '--seed', '6')
        self.assert_code(replay, 1)
        self.assertIn('C_Regression', replay.stderr)
        self.assert_code(p.pg('check', env=IDLE), 1)
        self.assertNotEqual(p.git(p.root, 'rev-parse', '--verify', 'refs/checks/' + p.head(), check=False).returncode, 0)
