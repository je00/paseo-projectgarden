# -*- coding: utf-8 -*-
"""在临时项目里检查跨机器时长、基准记录和自动测量。"""
import fcntl
import json
from pathlib import Path
import runpy
import shlex
import sys
import tarfile
from tempfile import TemporaryDirectory
from textwrap import dedent
import unittest
from unittest.mock import call, patch

from harness import wait_for
from test_health_run import evaluate_observation
from test_health_standard import BASELINE, IDLE, SUITE, StandardProject

PYTHON = shlex.quote(sys.executable)
ITEM = 'tests/test_example.py::Example'
SAMPLE_ENV = dict(IDLE, PG_HEALTH_CPUS='4')
MEASURE = dedent('''
    import json, os, sys
    from contextlib import nullcontext
    from pathlib import Path
    from types import SimpleNamespace
    from unittest.mock import patch
    from pgtool import cli, health_runner as R, quota as Q
    from pgtool.health_times import cpus_now

    samples = iter(json.loads(os.environ['MACHINE_SAMPLES']))
    def run(root, suite, **kw):
        assert Path(root, '.local-test-file').read_text() == 'test dependency'
        assert Path(root, 'sample.txt').read_text() == 'reference'
        cpu, others = next(samples)
        return R.Observation(0, {'cpu_totals': {suite['name']: cpu}, 'others': others,
                                'cpus': cpus_now()}, runtime=R.fingerprint(root, suite)['runtime'])
    def grant(maximum, *, full, wait):
        assert maximum is None
        assert full and not wait
        value = next(jobs)
        return nullcontext(SimpleNamespace(jobs=value, over=False) if value else None)
    jobs = iter(json.loads(os.environ['MACHINE_GRANTS']))
    with patch.object(R, 'run_once', run), patch.object(Q, 'reserve', grant):
        sys.argv[1:] = ['health', 'ratio', *json.loads(os.environ['MACHINE_ARGS'])]
        cli.main()
''')


class MachineProject(StandardProject):
    def setup_machine(self, *, class_time=False, runner=None, command=None, extra=()):
        p = self.p
        p.init_layout()
        kind = runner or ('times' if class_time else 'plain')
        suite = dict(SUITE, runner=kind, run=command or 'true # {jobs}')
        if class_time:
            suite['one'] = f'{PYTHON} single.py {{out}}'
            p.write('single.py', dedent(f'''
                import json, sys
                json.dump({{'times': {{'unit': {{'{ITEM}': 1}}}},
                            'cpu': {{'unit': {{'{ITEM}': 37}}}}}}, open(sys.argv[1], 'w'))
            '''))
        self.definition(suites=[suite, *extra])
        p.write(BASELINE, '{}\n')
        p.write('sample.txt', 'reference')
        p.write('.gitignore', '/.local-test-file\n')
        p.write('.worktreeinclude', '.local-test-file\n')
        p.write('.local-test-file', 'test dependency')
        self.commit()
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        self.main = p.head()
        self.machine_file = p.data_path('machine', 'health-machine')
        self.machine_file.parent.mkdir(parents=True, exist_ok=True)
        self.machine_file.write_text('local-machine\n')
        self.budget = {'machine': 'base-machine', 'class': 12, 'total': {'unit': 100},
                       'base': {'commit': self.main, 'total': {'unit': 20}, 'at': '2026-11-30'}}
        self.levels = {'class-time' if class_time else 'total-time': 'block'}
        self.apply_budget()

    def apply_budget(self):
        self.policy(self.levels, budget=self.budget)

    def config_budget(self):
        return json.loads(self.p.read_plan('config.json'))['repos'][0]['health']['test']['budget']

    def machine(self, *, project_data=False):
        if project_data:
            out = self.p.pg('project-data', env=SAMPLE_ENV, check=True)
            return json.loads(out.stdout)['health'][0]['machine']
        out = self.p.pg('health', 'show', '--json', env=SAMPLE_ENV, check=True)
        return json.loads(out.stdout)['repos'][0]['groups'][0]['machine']

    def calibrate(self, *args, samples=((42, 0), (40, 0), (41, 0)), grants=(4, 4, 4)):
        env = dict(SAMPLE_ENV, MACHINE_SAMPLES=json.dumps(samples), MACHINE_GRANTS=json.dumps(grants),
                   MACHINE_ARGS=json.dumps(args))
        return self.p.py(MEASURE, env=env)

    def timing(self, total, item=0, **env):
        record = {'version': 2, 'times': {'unit': {ITEM: 1}}, 'cpu': {'unit': {ITEM: item}},
                  'cpu_totals': {'unit': total}, 'cpus': 4, 'others': 0}
        return evaluate_observation(self.p, record, env=dict(SAMPLE_ENV, **env))


class MachineAcceptance(unittest.TestCase):
    def test_验收的慢提交把整套测试跑三遍(self):
        script = Path(__file__).resolve().parents[1] / 'scripts' / 'verify-health-machines.py'
        acceptance = runpy.run_path(str(script))
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        top = Path(temp.name)
        work = acceptance['Workspace'](top)
        # 替身用最小归档响应 git archive，每次 git commit 保存提交里的入口。
        with tarfile.open(top / 'source.tar', 'w') as archive:
            scripts = tarfile.TarInfo('scripts')
            scripts.type = tarfile.DIRTYPE
            scripts.mode = 0o755
            archive.addfile(scripts)
        wrappers = {}
        wrapper = acceptance['WRAPPER']

        def git(command, *args, cwd=None):
            if command == 'rev-parse':
                return {'--show-toplevel': str(top), '--verify': 'source', 'HEAD': str(len(wrappers))}[args[0]]
            if command == 'commit':
                wrappers[str(len(wrappers) + 1)] = (work.repo / wrapper).read_text(encoding='utf-8')
            return ''

        with patch.object(work, 'git', side_effect=git):
            commits = acceptance['prepare'](work, 'HEAD')

        config = acceptance['read_json'](work.repo / '.health.json')
        command = config['groups'][0]['suites'][0]['run'].replace('{jobs}', '4')
        executable, entry, *args = shlex.split(command)
        self.assertEqual((executable, entry), ('python3', wrapper))
        for key, count in [('good_commit', 1), ('regressed_commit', 3)]:
            with self.subTest(commit=key):
                with patch.object(sys, 'argv', [entry, *args]), patch('subprocess.run') as run:
                    exec(compile(wrappers[commits[key]], entry, 'exec'), {})
                expected = call([sys.executable, 'scripts/tests.py', '--jobs', '4'], check=True)
                self.assertEqual(run.call_args_list, [expected] * count)


class WrappedRunnerRating(unittest.TestCase):
    def test_包装命令的静态探测跳过运行时版本_其他指纹照比(self):
        from pgtool import health_standard as S

        machine = S.Machine('.', {'machine': 'reference', 'base': {'commit': 'head', 'total': {'unit': 1}}})
        machine.reference = False
        machine.saved = {'suites': {'unit': {'at': '2026-12-03', 'commit': 'head', 'cpu': 2, 'ratio': 2,
                                            'machine': 'reference', 'fingerprint': {'runtime': '3.12', 'cpus': 4}}}}
        for runtime, cpus, expected in [(None, 4, 'ready'), ('3.12', 4, 'ready'),
                                        ('3.13', 4, 'fingerprint-changed'), (None, 2, 'fingerprint-changed')]:
            with self.subTest(runtime=runtime, cpus=cpus), patch.object(S.R, 'fingerprint', return_value={'runtime': runtime, 'cpus': cpus}):
                self.assertEqual(machine._rating(SUITE)['status'], expected)


class MachineVerdicts(MachineProject):
    def test_整趟按比例判且只放宽一成(self):
        self.setup_machine()
        self.assert_code(self.calibrate())
        for n, code, prefix in [(150, 0, None), (180, 0, 'warn:'), (215, 0, 'warn:'), (220, 0, 'warn:'), (221, 1, 'red:')]:
            with self.subTest(n=n):
                out = self.timing(n)
                self.assert_code(out, code)
                if prefix:
                    self.assertIn(f'{prefix} test/total-time unit', out.stdout)
                else:
                    self.assertFalse(self.lines(out, 'warn:'))
                if n > 200:
                    self.assertIn(f'本机 {n}', out.stdout)
                    self.assertIn('÷ 2', out.stdout)
                    self.assertIn('换算后累计', out.stdout)
                    self.assertIn('/100 基准机 CPU 秒', out.stdout)
                if 200 < n <= 220:
                    self.assertIn('基准机测得同样的结果会拦截', out.stdout)

    def test_没比例只记一行并区分基准记录缺失(self):
        self.setup_machine(class_time=True)
        self.levels['total-time'] = 'block'
        for available, expected in [(True, '尚未校准测速比例'), (False, '在基准机上运行 pg health ratio')]:
            with self.subTest(available=available):
                if not available:
                    self.budget.pop('base')
                self.apply_budget()
                out = self.timing(500)
                self.assert_code(out)
                lines = self.lines(out, 'note:')
                self.assertEqual(len(lines), 1, out.stdout)
                self.assertIn(expected, lines[0])
                self.assertIn('pg health ratio', lines[0])
                self.assertFalse(self.lines(out, 'warn:'))

    def test_单类超出五成才红_登记项按原数加两成(self):
        self.setup_machine(class_time=True)
        self.p.write(BASELINE, json.dumps({'class-time': {'unit/' + ITEM: 10}}))
        self.commit()
        self.assert_code(self.calibrate())
        for n, prefix in [(24, None), (30, 'warn:'), (36, 'warn:'), (37, 'red:')]:
            with self.subTest(n=n):
                out = self.timing(50, item=n)
                self.assert_code(out, int(prefix == 'red:'))
                if prefix:
                    self.assertIn(f'{prefix} test/class-time unit', out.stdout)
                    self.assertIn('/12 基准机 CPU 秒', out.stdout)
                if prefix == 'warn:':
                    self.assertIn('基准机测得同样的结果会拦截', out.stdout)
        self.assert_code(self.p.pg('health', 'base', env=SAMPLE_ENV))
        # 计划配置和代码基线先后合入时，旧提交也按同样的界限判。
        converted = Path(self.p.path(BASELINE)).read_text()
        self.p.git(self.p.root, 'checkout', 'HEAD', '--', BASELINE)
        self.assert_code(self.timing(50, item=20))
        self.p.write(BASELINE, converted)
        self.commit('ci: 切换基准机\n\ntest-baseline: 换算 CPU 秒')
        self.assert_code(self.timing(50, item=20))

    def test_基准提交变了旧比例照用_机器或指纹变了就不用(self):
        self.setup_machine()
        self.assert_code(self.calibrate())
        self.assertEqual(self.machine(), self.machine(project_data=True))
        self.assertEqual(self.machine()['suites']['unit']['ratio'], 2)
        stored, = (self.machine_file.parent / 'health-ratio').glob('*.json')
        saved = stored.read_text()
        data = json.loads(saved)
        data['suites']['unit']['fingerprint']['os'] = 'System 1'
        stored.write_text(json.dumps(data))
        self.assertEqual(self.machine()['suites']['unit']['status'], 'fingerprint-changed')
        stored.write_text(saved)
        self.budget['base']['commit'] = '1' * 40
        self.apply_budget()
        self.assertEqual(self.machine()['suites']['unit']['status'], 'stale')
        self.assert_code(self.timing(250), 1)
        out = self.timing(250, PG_HEALTH_CPUS='6')
        self.assert_code(out)
        self.assertIn('软硬件环境已变化', out.stdout)
        path = self.p.data_path('config', 'machine.json')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"quota": 2}')
        self.assertEqual(self.machine()['suites']['unit']['status'], 'fingerprint-changed')
        path.unlink()
        self.budget['machine'] = 'changed-machine'
        self.apply_budget()
        self.assertEqual(self.machine()['suites']['unit']['status'], 'machine-changed')
        self.assert_code(self.timing(250))

    def test_有比例在异机能收紧预算和档位_显示两种秒数(self):
        self.setup_machine()
        self.assert_code(self.calibrate())
        self.assert_code(self.timing(150))
        for args in [('set', 'test', '--budget', 'total.unit=90'), ('set', 'test/total-time', '--level', 'block')]:
            if '--level' in args:
                self.levels['total-time'] = 'warn'
                self.budget = self.config_budget()
                self.apply_budget()
            out = self.p.pg('health', *args, env=SAMPLE_ENV)
            self.assert_code(out)
        self.assertEqual(self.config_budget()['total']['unit'], 90)
        self.assertEqual(self.p.read_plan('config.json').count('"block"'), 1)
        shown = self.p.pg('health', 'show', env=SAMPLE_ENV)
        self.assertIn('本机约 180', shown.stdout)


class MachineCalibration(MachineProject):
    def test_只读额度环境变量的串行套量比例和实测都用一份(self):
        self.setup_machine(command='test "$PG_QUOTA_JOBS" = 1')
        for args in [('run', 'unit'), ('ratio', 'unit')]:
            with self.subTest(args=args):
                self.assert_code(self.p.pg('health', *args, env=SAMPLE_ENV))

    def test_临时副本用基准提交与本机文件_只取合格趟最小值(self):
        self.setup_machine()
        self.p.write('sample.txt', 'new branch')
        self.commit()
        out = self.calibrate(samples=((2, 99), (42, 0), (40, 0), (41, 0)),
                             grants=(None, 2, 4, 4, 4, 4))
        self.assert_code(out)
        self.assertEqual(self.machine()['suites']['unit']['ratio'], 2)
        self.assertEqual(self.p.git(self.p.root, 'worktree', 'list', '--porcelain').stdout.count('worktree '), 1)

    def test_基准机使用最新主干而非手上分支_写基准记录(self):
        self.setup_machine()
        self.budget = dict(self.budget, machine='local-machine')
        self.budget.pop('base')
        self.apply_budget()
        self.p.git(self.p.root, 'switch', '-qc', 'dev')
        self.p.write('sample.txt', 'new branch')
        self.commit()
        self.assert_code(self.calibrate())
        base = self.config_budget()['base']
        self.assertEqual((base['commit'], base['total']), (self.main, {'unit': 40}))
        self.assertEqual(self.machine()['suites']['unit']['ratio'], 1)

    def test_基准提交测试失败_输出尾部并清理工作副本(self):
        self.setup_machine(command='echo missing-dependency >&2; exit 7')
        out = self.p.pg('health', 'ratio', env=SAMPLE_ENV)
        self.assert_code(out, 1)
        self.assertIn('missing-dependency', out.stdout + out.stderr)
        self.assertIn('.worktreeinclude', out.stdout + out.stderr)
        self.assert_code(self.timing(500))
        self.assertEqual(self.p.git(self.p.root, 'worktree', 'list', '--porcelain').stdout.count('worktree '), 1)

    def test_同项目只量一次(self):
        self.setup_machine(command='touch "$SIGNAL"; read value < "$WAIT"')
        signal, fifo = Path(self.p.tmp, 'ready'), Path(self.p.tmp, 'wait')
        import os
        os.mkfifo(fifo)
        self.p.env.update(SAMPLE_ENV, SIGNAL=str(signal), WAIT=str(fifo))
        # 让第一趟在后台持有锁，同时用 pg 发起第二趟。
        proc = self.p.spawn([sys.executable, '-m', 'pgtool', 'health', 'ratio'])
        wait_for(signal.exists, what='第一趟测试运行')
        other = self.p.pg('health', 'ratio')
        self.assert_code(other, 1)
        self.assertIn('已经在量', other.stdout + other.stderr)
        proc.terminate()
        proc.wait(timeout=15)
        self.assertEqual(self.p.git(self.p.root, 'worktree', 'list', '--porcelain').stdout.count('worktree '), 1)

    def test_换基准机逐套转换预算和基线_无比例被拒(self):
        other = dict(SUITE, name='web', runner='plain', run='true # {jobs}')
        self.setup_machine(extra=[other])
        self.budget['base']['total']['web'] = 10
        self.budget['total']['web'] = 200
        self.apply_budget()
        self.p.write(BASELINE, json.dumps({'class-time': {'unit/' + ITEM: 4, 'web/' + ITEM: 5}, 'slow-count': 3}))
        self.commit()
        out = self.p.pg('health', 'base', env=SAMPLE_ENV)
        self.assert_code(out, 1)
        self.assertIn('pg health ratio', out.stdout + out.stderr)
        self.assert_code(self.calibrate('unit'))
        self.assert_code(self.calibrate('web', samples=((32, 0), (30, 0), (31, 0))))
        out = self.p.pg('health', 'base', env=SAMPLE_ENV)
        self.assert_code(out)
        budget = self.config_budget()
        self.assertEqual(budget['machine'], 'local-machine')
        self.assertEqual(budget['class'], 24)
        self.assertEqual(budget['class_suites'], {'web': 36})
        self.assertEqual(budget['class_units'], {'unit': 2, 'web': 3})
        self.assertEqual(budget['total'], {'unit': 200, 'web': 600})
        self.assertEqual(budget['base']['commit'], self.main)
        self.assertEqual(budget['base']['total'], {'unit': 40, 'web': 30})
        self.assertEqual(json.loads(Path(self.p.path(BASELINE)).read_text()),
                         {'class-time': {'unit/' + ITEM: 8, 'web/' + ITEM: 15},
                          'class-time:units': {'unit': 2, 'web': 3}, 'slow-count': 3})
        self.assertEqual(self.machine()['suites']['unit']['ratio'], 1)

    def test_刷新在后台量比例且同日最多两回(self):
        self.setup_machine(command='echo run >> "$CALLS"; exit 7')
        calls = Path(self.p.tmp, 'calls')
        lock = Path(self.p.locations()['state'], 'health-ratio.lock')
        env = dict(SAMPLE_ENV, CALLS=str(calls))

        def finished():
            try:
                with lock.open() as handle:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            return True

        for tries in range(1, 4):
            result = self.p.pg('refresh', env=env)
            self.assert_code(result)
            # 后台进程持锁，拿到 CPU 后还要创建工作副本、跑测试和清理。忙机上给这一整趟留一分钟。
            wait_for(finished, secs=60, what='后台量比例结束并释放锁')
            self.assertTrue(calls.exists(), '后台量比例未运行测试')
            self.assertEqual(calls.read_text().splitlines(), ['run'] * min(tries, 2))
            self.assertEqual(self.p.git(self.p.root, 'worktree', 'list', '--porcelain').stdout.count('worktree '), 1)
