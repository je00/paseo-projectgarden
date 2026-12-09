# -*- coding: utf-8 -*-
"""补测实际走镜像和临时检出，测试记录与进程都留在测试项目内。"""
import json
import os
from pathlib import Path
import shlex
import signal
import subprocess
import sys

from harness import wait_for
from test_health_standard import IDLE, SUITE, StandardProject


class Measure(StandardProject):
    def setup_main(self, run, *, second=False):
        unit = dict(SUITE, runner='plain', run=run)
        suites = [unit, dict(unit, name='web', run='true', tests=['web/tests/**'], code=['web/src/**'])] if second else [unit]
        self.definition(suites=suites)
        self.p.write('.gitignore', '/local-test.txt\n')
        self.p.write('.worktreeinclude', 'local-test.txt\n')
        self.repo()
        self.p.write('local-test.txt', 'dependency\n')
        self.budget = {'total': {suite['name']: 100 for suite in suites}}
        self.policy({'total-time': 'warn'}, budget=self.budget)
        self.p.pg('refresh', check=True)
        self.mirror = self.p.cache_path('proj.git')
        self.assertTrue(self.mirror.is_dir())
        self.p.env.update(IDLE, PG_HEALTH_CPUS='1')

    def history(self):
        return sorted(self.p.data_path('machine', 'health-times').glob('*/*.json'))

    def show(self):
        out = self.health('show', '--json')
        self.assert_code(out)
        return json.loads(out.stdout)['repos'][0]['groups'][0]

    def test_按镜像补测所选套_刷新后缺测消失_共享工作区不动(self):
        p = self.p
        self.setup_main('grep -qx dependency local-test.txt && test ! -e not-on-main', second=True)
        head = p.head()
        p.git(p.root, 'switch', '-qc', 'local-only')
        p.write('not-on-main', 'local commit')
        self.commit()
        p.write('draft.md', 'untouched')
        before = p.head(), p.git(p.root, 'status', '--porcelain').stdout
        self.assertEqual(self.show()['missing'], ['unit', 'web'])
        self.assertFalse(self.show()['pending'])
        cache = p.state_path('health.json')
        legacy = json.loads(cache.read_text())
        legacy['repos']['proj'].pop('version', None)
        legacy['groups']['proj/test'][-1].pop('missing')
        cache.write_text(json.dumps(legacy))
        p.pg('refresh', check=True)
        self.assertEqual(self.show()['missing'], ['unit', 'web'])
        self.assertEqual(self.history(), [])

        self.assert_code(self.health('measure', 'unit', '--repo', 'proj'))
        records = [json.loads(path.read_text()) for path in self.history()]
        self.assertEqual([(row['commit'], set(row['cpu_totals']), row['dirty']) for row in records], [(head, {'unit'}, False)])
        p.pg('refresh', check=True)
        self.assertEqual(self.show()['missing'], ['web'])
        self.assert_code(p.pg('health', 'measure', '--project', p.locations()['key'], cwd=p.tmp, env=IDLE))
        rows = self.history()
        p.pg('refresh', check=True)
        self.assertEqual(self.history(), rows)
        self.assertEqual(self.show()['missing'], [])
        self.assertEqual(json.loads(p.pg('project-data', check=True).stdout)['health'][0]['latest']['missing'], [])
        self.assert_code(self.health('measure'))
        self.assertEqual(self.history(), rows)
        self.assertEqual((p.head(), p.git(p.root, 'status', '--porcelain').stdout), before)
        self.assertEqual(Path(p.path('draft.md')).read_text(), 'untouched')
        self.policy({'total-time': 'off'}, budget=self.budget)
        self.assertTrue(self.show()['pending'])
        p.pg('refresh', check=True)
        self.assertFalse(self.show()['pending'])

    def test_先补换算再实测_无基准值的套不提示可补(self):
        self.setup_main('true', second=True)
        budget = {**self.budget, 'machine': 'reference-machine',
                  'base': {'commit': self.p.head(), 'at': '2026-12-03', 'total': {'unit': 0.001}}}
        self.policy({'total-time': 'warn'}, budget=budget)
        result = self.health('measure')
        self.assert_code(result)
        self.assertEqual(len(result.stdout.splitlines()), 1)
        self.assertIn('换算比', result.stdout)
        self.assertEqual(len(self.history()), 1)
        machine = self.show()['machine']['suites']
        self.assertEqual((machine['unit']['status'], machine['web']['status']), ('ready', 'no-base'))
        self.assert_code(self.health('measure', 'web'))
        self.assertEqual(len(self.history()), 1)

    def test_主干失败留下输出尾部和提交_不存无效记录(self):
        script = "print('OMIT-BEGINNING'); print('x' * 2100); print('TAIL-EXAMPLE'); raise SystemExit(7)"
        self.setup_main(f'{shlex.quote(sys.executable)} -c {shlex.quote(script)}')
        result = self.health('measure')
        self.assert_code(result, 1)
        for value in ('unit', self.p.head()[:10], '7', 'TAIL-EXAMPLE', '.worktreeinclude'):
            self.assertIn(value, result.stderr)
        self.assertNotIn('OMIT-BEGINNING', result.stderr)
        self.assertEqual(self.history(), [])
        self.assert_code(self.health('measure', 'missing'), 2)

    def test_同项目不能同时补测_取消后清掉检出和锁(self):
        p = self.p
        started = Path(p.tmp, 'started')
        self.setup_main(f'echo "$$" > {shlex.quote(str(started))}; exec sleep 60')
        before = p.git(str(self.mirror), 'worktree', 'list', '--porcelain').stdout
        for signum in (signal.SIGTERM, signal.SIGHUP):
            with self.subTest(signal=signum):
                process = p.spawn([sys.executable, '-m', 'pgtool', 'health', 'measure'], stdout=subprocess.DEVNULL)
                wait_for(lambda: started.exists() and started.stat().st_size > 0, what='补测已开始')
                test_pid = int(started.read_text())
                refused = self.health('measure')
                self.assert_code(refused, 1)
                self.assertIn('正在补测', refused.stderr)
                process.send_signal(signum)
                self.assertEqual(process.wait(timeout=10), 130)
                with self.assertRaises(ProcessLookupError):
                    os.kill(test_pid, 0)
                self.assertEqual(p.git(str(self.mirror), 'worktree', 'list', '--porcelain').stdout, before)
                self.assertEqual(self.history(), [])
                started.unlink()
