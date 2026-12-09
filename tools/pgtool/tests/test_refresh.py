# -*- coding: utf-8 -*-
"""刷新命令只在假的 HOME 和本地远端上跑。"""
from datetime import datetime, timedelta, timezone
import json
import os
import signal
import shlex
import sys
import time
import unittest
from pathlib import Path

from harness import Project, SRC, step_file, wait_for

sys.path.insert(0, SRC)
from pgtool.githistory import loc_cache  # noqa: E402


class Refresh(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)
        self.counter = Path(self.p.tmp, 'health-runs')
        self.command = f'printf "run\n" >> {shlex.quote(str(self.counter))}; printf "[]"'

    @property
    def cache(self):
        return self.p.cache_path()

    @property
    def state(self):
        return self.p.state_path()

    def init(self, files=None, command=None):
        metric = {'id': 'size', 'count': {'cmd': command or self.command}, 'worse': 'longer'}
        health = {'groups': [{'name': 'quality', 'title': '质量', 'baseline': 'baseline.json', 'metrics': [metric]}]}
        self.p.write('.health.json', json.dumps(health))
        self.p.write('baseline.json', '{}')
        policy = {'quality': {'enabled': True, 'levels': {'size': 'block'}}}
        self.p.init_layout(files, repos=[{'name': 'proj', 'path': '.', 'health': policy}])

    def data(self):
        return json.loads(self.p.pg('project-data', check=True).stdout)

    def test_连跑两轮只取一次远端和跑一次代码健康(self):
        p = self.p
        self.init()
        cfg = p.plan_path('config.json')
        p.pg('refresh', '--config', cfg, cwd=p.tmp, check=True)
        first = self.data()
        self.assertIsNotNone(first['fetched_at'])
        self.assertIsNotNone(first['health_at'])
        self.assertIn(p.head(), loc_cache(self.state / 'loc.json'))

        t0 = time.monotonic()
        p.pg('refresh', cwd=p.tmp, env={'PG_CONFIG': cfg}, check=True)
        self.assertLess(time.monotonic() - t0, 1)
        self.assertEqual(self.counter.read_text().splitlines(), ['run'])
        second = self.data()
        for field in ('fetched_at', 'health_at'):
            self.assertEqual(second[field], first[field])
        self.assertFalse((self.cache / 'snapshot.json').exists())

    def test_远端失败还跑代码健康补缓存清记录_恢复后马上重试(self):
        p = self.p
        self.init()
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:refs/heads/feat-x')
        self.cache.mkdir(parents=True)
        p.git(p.tmp, 'clone', '-q', '--mirror', p.remote, str(self.cache / 'proj.git'))
        failed = self.state / 'land-failed.json'
        self.state.mkdir(parents=True, exist_ok=True)
        failed.write_text(json.dumps({'proj:feat-x': {'at': time.time(), 'head': 'a' * 40, 'why': 'check'}}))
        Path(p.remote).rename(p.remote + '.offline')

        result = p.pg('refresh')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('proj 取远端失败', result.stderr)
        self.assertEqual(self.data()['health'][0]['latest']['commit'], p.head())
        self.assertIn(p.head(), loc_cache(self.state / 'loc.json'))
        self.assertEqual(json.loads(failed.read_text()), {})
        self.assertIsNone(self.data()['fetched_at'])

        Path(p.remote + '.offline').rename(p.remote)
        p.pg('refresh', check=True)
        self.assertIsNotNone(self.data()['fetched_at'])
        self.assertEqual(self.counter.read_text().splitlines(), ['run'])

    def test_分支合并删除或换头后清理_只读路径跳过旧记录(self):
        p = self.p
        branches = ('combine', 'delete', 'advance', 'stay')
        p.init_layout({f'steps/{b}.md': step_file(b, b, kind='fix', scope=[f'{b}/'], after=['delete'] if b == 'stay' else ())
                       for b in branches}, deploy=True)
        p.pg('refresh', check=True)
        root = p.root
        p.git(root, 'switch', '-qc', 'combine')
        self.assertEqual(p.commit(root, 'combine/example', '示例\n', 'feat: 准备合并').returncode, 0)
        head = p.head(root)
        p.git(root, 'push', '-q', 'origin', *(f'HEAD:refs/heads/{b}' for b in branches))
        at = time.time()
        record = {f'proj:{b}': {'at': at, 'head': head, 'why': '等接手'} for b in branches}
        pause_file = self.state / 'paused.json'
        p.write(pause_file.name, json.dumps(record), root=self.state)
        self.assertEqual(json.loads(p.pg('step-data', 'advance', check=True).stdout)['paused_at'], at)
        p.py(f'from pgtool import core as C\nC.load_config({p.plan_path("config.json")!r})\nC.refresh_cleanup()', check=True)
        self.assertEqual(json.loads(pause_file.read_text()), record)

        p.git(root, 'switch', '-q', 'main')
        p.git(root, 'merge', '-q', '--no-ff', 'combine')
        p.git(root, 'push', '-q', 'origin', 'main', 'HEAD:refs/heads/advance')
        p.git(root, 'push', '-q', 'origin', '--delete', 'delete')
        rows = json.loads(p.pg('groups', '--layers', check=True).stdout)['project_details'][0]['fixes']['steps']
        self.assertEqual({r['step']: r['paused_at'] for r in rows}, {'advance': None, 'combine': None, 'delete': None, 'stay': at})
        self.assertEqual(json.loads(pause_file.read_text()), record)
        p.pg('status', check=True)
        self.assertEqual(json.loads(pause_file.read_text()), {'proj:stay': record['proj:stay']})
        detail = json.loads(p.pg('step-data', 'stay', check=True).stdout)
        self.assertEqual([item['code'] for item in detail['blockers']], ['after'])
        self.assertEqual(detail['waiting_after'], [{'step': 'delete', 'name': 'delete', 'req': None}])

    def test_并发秒退_杀掉一轮后下一轮接着跑(self):
        p = self.p
        entered, proceed, fifo = (Path(p.tmp, name) for name in ('entered', 'proceed', 'hold'))
        os.mkfifo(fifo)
        p.stub_script('hold-health', 'touch "$1"\nif [ ! -e "$2" ]; then read unused < "$3"; fi\nprintf "[]"')
        self.init(command=shlex.join(['hold-health', str(entered), str(proceed), str(fifo)]))
        running = p.spawn([sys.executable, '-m', 'pgtool', 'refresh'])
        wait_for(lambda: entered.exists() or running.poll() is not None, what='进第一轮代码健康')
        self.assertTrue(entered.exists(), running.poll())

        t0 = time.monotonic()
        skipped = p.pg('refresh', check=True)
        self.assertLess(time.monotonic() - t0, 1)
        self.assertIn('已有一轮刷新在跑', skipped.stdout)
        self.assertEqual(json.loads(p.pg('refresh', '--json', check=True).stdout), {'skipped': True})
        fetched_at = self.data()['fetched_at']
        self.assertIsNotNone(fetched_at)

        os.killpg(running.pid, signal.SIGKILL)
        self.assertEqual(running.wait(timeout=5), -signal.SIGKILL)
        proceed.touch()
        self.assertEqual(json.loads(p.pg('refresh', '--json', check=True).stdout), {'skipped': False})
        out = self.data()
        self.assertEqual(out['fetched_at'], fetched_at)
        self.assertEqual(out['health'][0]['latest']['commit'], p.head())

    def test_测试时长回填并跨过短期裁剪(self):
        p = self.p
        unit = {'name': 'unit', 'runner': 'unittest', 'run': 'true', 'tests': ['tests/**'], 'code': ['src/**']}
        group = {'name': 'test', 'baseline': 'baseline.json', 'standard': 'test', 'metrics': [],
                 'suites': [unit, dict(unit, name='web', tests=['web/tests/**'])]}
        p.write('.health.json', json.dumps({'groups': [group]}))
        p.write('baseline.json', '{}')

        def repos(enabled, **setting):
            return [{'name': 'proj', 'label': 'app', 'path': '.', 'health': {'test': dict(enabled=enabled, **setting)}}]

        p.init_layout({}, repos=repos(False))
        self.assertEqual(self.data()['test_health'], 'off')
        self.assertIsNone(self.data()['test_duration'])
        p.config(repos=repos(True, budget={'machine': 'reference-example'}))
        self.assertEqual(self.data()['test_duration']['status'], 'uncalibrated')
        p.config(repos=repos(True))
        self.assertEqual(self.data()['test_duration']['status'], 'empty')

        today = datetime.now(timezone.utc).date()

        def merge(back, file):
            branch = f'example-{back}'
            day = today - timedelta(days=back)
            at = datetime.fromisoformat(day.isoformat() + 'T12:00:00+00:00')
            env = dict.fromkeys(('GIT_AUTHOR_DATE', 'GIT_COMMITTER_DATE'), at.isoformat())
            p.git(p.root, 'switch', '-qc', branch)
            p.write(file, branch)
            p.git(p.root, 'add', file)
            p.git(p.root, 'commit', '-qm', 'feat: sample', env=env)
            tip = p.head()
            p.git(p.root, 'switch', '-q', 'main')
            p.git(p.root, 'merge', '-q', '--squash', branch, env=env)
            p.git(p.root, 'commit', '-qm', 'feat: squash sample', env=env)
            return p.head(), (tip, at.timestamp() - 5)

        def observe(rows, *, prune=False):
            script = f"""from pathlib import Path
from unittest.mock import patch
from pgtool import health as H, health_runner as R, health_times as T
latest = T.History('.', 'HEAD')
if {prune!r}:
    for name in latest.names():
        Path(latest.dir, name).unlink()
    for i in range(T.KEEP):
        Path(latest.dir, f'0001-{{i:04}}.json').write_text('{{"version": 1}}')
for (tip, at), cpu in {rows!r}:
    hist = T.History('.', tip)
    trees = R.trees_at('.', tip, H.standard_at('.', tip)['suites'])
    with patch('time.time', return_value=at):
        hist.store(T.from_json(dict(version=2, times={{}}, cpu_totals=cpu, others=0, cpus=1)), False,
                   suite_tree={{name: trees[name] for name in cpu}})
print(len(latest.names()))
"""
            return int(p.py(script, check=True).stdout)

        first, one = merge(4, 'tests/sample.txt')
        second, two = merge(3, 'web/tests/sample.txt')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        observe([(one, {'unit': 20}), (two, {'web': 12})])
        plan = p.locations()['dir']
        plan_commit = p.head(plan)
        p.pg('refresh', check=True)
        path = self.state / 'test-duration.json'
        points = json.loads(path.read_text())['points']
        self.assertEqual(set(points), {'app/unit', 'app/web'})
        self.assertEqual(set(points['app/unit']), {first})
        self.assertEqual(set(points['app/web']), {second})

        short = self.state / 'health.json'
        state = json.loads(short.read_text())
        state['groups']['proj/test'] *= 60
        short.write_text(json.dumps(state))
        refresh = self.state / 'refresh.json'
        state = json.loads(refresh.read_text())
        state['fetch']['proj']['ok'] = 0
        refresh.write_text(json.dumps(state))
        third, three = merge(1, 'tests/sample.txt')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        self.assertEqual(observe([(three, {'unit': 33})], prune=True), 1)
        p.pg('refresh', check=True)
        self.assertEqual(len(json.loads(short.read_text())['groups']['proj/test']), 60)
        points = json.loads(path.read_text())['points']
        self.assertEqual(set(points['app/unit']), {first, third})
        self.assertEqual(set(points['app/web']), {second})
        out = json.loads(p.pg('project-data', env={'PG_TZ': 'UTC'}, check=True).stdout)
        self.assertEqual(out['test_health'], 'on')
        series = out['test_duration']
        self.assertEqual(series['status'], 'ok')
        self.assertEqual(series['suites'], [{'repo': 'proj', 'name': name} for name in ('unit', 'web')])
        self.assertEqual([day['seconds'] for day in series['days']], [[20, None], [20, 12], [20, 12], [33, 12], [33, 12]])
        self.assertEqual(p.head(plan), plan_commit)
        self.assertEqual(p.git(plan, 'status', '--porcelain').stdout, '')
