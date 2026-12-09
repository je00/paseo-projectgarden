# -*- coding: utf-8 -*-
"""项目数据约定和从临时项目到命令的取数。"""
import datetime
from zoneinfo import ZoneInfo
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

from harness import Project, step_file
from test_layout import load
from pgtool import core, githistory, hooks, projectdata


class ProjectDataSpec(unittest.TestCase):
    def test_项目数据样例(self):
        for case in load('project-data.json'):
            with self.subTest(case['why']), patch.dict(os.environ, {'PG_TZ': 'Asia/Shanghai'}):
                data = case['data']
                data['reminder_facts'].extend(map(hooks.project_reminder, case.get('hook_problems', [])))
                self.assertEqual(projectdata.project_data_payload(case['project'], data, case['groups']), case['expect'])


POLICY = {'quality': {'enabled': True, 'levels': {'size': 'block'}}}


class ProjectDataCommand(unittest.TestCase):
    def project(self, *, hooks=False, **config):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({}, hooks=hooks, **config)
        return p

    def test_machine_timezone_precedence_and_day_boundary(self):
        p = self.project()
        zones = ('UTC', 'America/Chicago', 'Asia/Shanghai')
        for zone in zones:
            with self.subTest(zone=zone):
                result = p.pg('timezone', 'show', '--json', env={'TZ': zone}, check=True)
                self.assertEqual(json.loads(result.stdout), {'configured': None, 'effective': zone})
        p.pg('timezone', 'set', 'Asia/Shanghai', check=True)
        env = {'TZ': 'America/Chicago'}
        out = json.loads(p.pg('groups', '--layers', env=env, check=True).stdout)
        self.assertEqual(out['timezone'], {'configured': 'Asia/Shanghai', 'effective': 'Asia/Shanghai'})
        script = ('from pgtool import clock; '
                  'print(clock.local_time(1796056200).date())')
        for overrides, date in (({}, '2026-12-01'), ({'PG_TZ': 'UTC'}, '2026-11-30')):
            self.assertEqual(p.py(script, env={**env, **overrides}, check=True).stdout.strip(), date)
        self.assertNotEqual(p.pg('timezone', 'set', 'Invalid/Zone').returncode, 0)
        self.assertNotEqual(p.pg('timezone', 'show', env={'PG_TZ': 'Invalid/Zone'}).returncode, 0)
        p.pg('timezone', 'set', 'system', check=True)
        result = p.pg('timezone', 'show', '--json', env=env, check=True)
        self.assertEqual(json.loads(result.stdout), {'configured': None, 'effective': 'America/Chicago'})

    def test_指定项目读本机镜像和上线记录(self):
        p = self.project(name='样例应用', repos=[{'name': 'proj', 'path': '.', 'deploy': ':', 'health': POLICY}],
                         shiplog='ship.md')
        p.git(p.root, 'switch', '-q', '-c', 'sample-change')
        p.git(p.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'feat: 样例改动')
        p.git(p.root, 'switch', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'sample-change')
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        commit = p.head()
        committed_at = int(p.git(p.root, 'log', '-1', '--format=%ct').stdout)
        checked_at = committed_at + 60
        at = datetime.datetime.now(ZoneInfo('Asia/Shanghai')).replace(hour=15, minute=0, second=0, microsecond=0)
        tag = 'deploy/' + at.strftime('%Y%m%d-%H%M')
        p.git(p.root, 'tag', tag)
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', tag)
        p.write('ship.md', f'## {at.date()}\n| 14:50 | {commit[:8]} | 样例上线说明 |\n')

        cache = p.cache_path()
        cache.mkdir(parents=True)
        p.git(p.tmp, 'clone', '-q', '--mirror', p.remote, str(cache / 'proj.git'))
        p.write('health.json', json.dumps({'groups': {'proj/quality': [{'commit': commit, 'ts': checked_at}]}}), root=p.state_path())
        p.git(p.root, 'tag', '-d', tag)
        config = p.plan_path('config.json')
        status = p.git(p.root, 'status', '--porcelain').stdout

        out = json.loads(p.pg('project-data', '--config', config, cwd=p.tmp, check=True).stdout)
        self.assertEqual(out['project'], {'id': '样例应用', 'name': '样例应用'})
        self.assertFalse(out['no_deploy'])
        self.assertTrue(out['loc'])
        self.assertEqual([day['step_merges'] for day in out['days']], [0] * 7)
        self.assertEqual(out['deploys'], [{'ts': at.timestamp(), 'commit': commit[:8], 'note': '样例上线说明'}])
        self.assertIsNone(out['fetched_at'])
        self.assertEqual(out['health_at'], checked_at)
        group, = out['health']
        self.assertEqual(group['head'], group['latest']['commit'])
        self.assertEqual(group['head_at'], committed_at)
        self.assertIn(commit, githistory.loc_cache(p.state_path('loc.json')))
        self.assertFalse((cache / 'snapshot.json').exists())
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, status)

    def test_代码健康优先远端主干_缺少远端引用时回退本地(self):
        p = self.project(gated=['trunk'], repos=[{'name': 'proj', 'path': '.', 'health': POLICY}])
        remote_ref = 'refs/remotes/origin/trunk'
        remote = p.head(), int(p.git(p.root, 'log', '-1', '--format=%ct').stdout)
        p.git(p.root, 'update-ref', remote_ref, remote[0])
        p.git(p.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'feat: 本地改动')
        local = p.head(), int(p.git(p.root, 'log', '-1', '--format=%ct').stdout)
        p.git(p.root, 'branch', 'trunk', local[0])
        cache = p.cache_path()
        cache.mkdir(parents=True)
        p.git(p.remote, 'update-ref', 'refs/heads/trunk', remote[0])
        p.git(p.tmp, 'clone', '-q', '--mirror', p.remote, str(cache / 'proj.git'))

        for expected, remove in [(remote, remote_ref), (local, 'refs/heads/trunk'), ((None, None), None)]:
            with self.subTest(expected=expected):
                group, = json.loads(p.pg('project-data', check=True).stdout)['health']
                self.assertEqual((group['head'], group['head_at']), expected)
                self.assertIsNone(group['latest'])
            if remove:
                p.git(p.root, 'update-ref', '-d', remove)

    def test_未知的步合成一条提醒_旧对账保留代号(self):
        p = self.project(hooks=True)
        refs = ('样例A', '样例B', '样例C', '样例D', '长' * 70)
        for ref in refs:
            p.git(p.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'fix: 样例改动', '-m', 'Step: ' + ref)
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')

        reminder, = json.loads(p.pg('project-data', check=True).stdout)['reminder_details']
        self.assertEqual((reminder['kind'], reminder['limit']), ('step-unknown', None))
        self.assertCountEqual(reminder['names'], refs)
        findings = json.loads(p.pg('plan', 'check', '--json', check=True).stdout)['findings']
        self.assertEqual(sum(row['code'] == 'step-unknown' for row in findings), len(refs))

    def test_计划错误按标题合并_旧对账保留路径(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(hooks=True)
        for name in ('feat-x', 'feat-y'):
            path = f'steps/{name}.md'
            p.write_plan(path, p.read_plan(path).replace('scope:', 'misspelled:'))
        reminders = json.loads(p.pg('project-data', check=True).stdout)['reminder_details']
        self.assertEqual(reminders, [{'kind': 'plan-format', 'names': ['做一件事', '另一件'], 'limit': None}])
        self.assertIn(p.plan_path('steps/feat-x.md') + '（unknown-key）：用 pg plan check 查格式', p.stale())

    def test_对账查出镜像远端和本地副本中已合分支的新提交(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({
            'steps/local-copy.md': step_file('local-copy', '本地副本', scope=['local/']),
            'steps/done/remote-copy.md': step_file('remote-copy', '远端分支', scope=['remote/'], done='2025-01-02'),
        }, repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        old = {'GIT_COMMITTER_DATE': '2025-01-01T12:00:00Z', 'GIT_AUTHOR_DATE': '2025-01-01T12:00:00Z'}
        for branch in ('local-copy', 'remote-copy', 'clean-copy'):
            p.git(p.root, 'switch', '-qc', branch)
            p.git(p.root, 'commit', '-q', '--allow-empty', '-m', 'feat: 样例改动', env=old)
            p.git(p.root, 'switch', '-q', 'main')
            p.git(p.root, 'merge', '-q', '--no-ff', branch, env=old)
        p.git(p.root, 'push', '-q', 'origin', 'main', 'clean-copy')
        wt = os.path.join(p.tmp, 'local-copy')
        p.git(p.root, 'worktree', 'add', '-q', wt, 'local-copy')
        p.git(wt, 'commit', '-q', '--allow-empty', '-m', 'fix: 本地新提交')
        p.git(p.root, 'switch', '-q', 'remote-copy')
        p.git(p.root, 'commit', '-q', '--allow-empty', '-m', 'fix: 远端新提交')
        p.git(p.root, 'push', '-q', 'origin', 'remote-copy')
        p.git(p.root, 'switch', '-q', 'main')
        cache = p.cache_path()
        cache.mkdir(parents=True)
        p.git(p.tmp, 'clone', '-q', '--mirror', p.remote, str(cache / 'proj.git'))

        collect = ('import json; from pgtool import core; core.load_config(%r); '
                   'print(json.dumps([name for kind, name, *rest in core.collect(light=True)["reminder_facts"] '
                   'if kind == "merged-branch-commits"]))') % p.plan_path('config.json')
        self.assertCountEqual(json.loads(p.py(collect, check=True).stdout), ['local-copy', 'remote-copy'])
        reminders = json.loads(p.pg('project-data', check=True).stdout)['reminder_details']
        self.assertIn({'kind': 'merged-branch-commits', 'names': ['local-copy', 'remote-copy'], 'limit': None}, reminders)

    def test_上线方式和空主干_用环境变量选项目(self):
        p = self.project(deploy=True, gated=['trunk'])

        out = json.loads(p.pg('project-data', cwd=p.tmp, env={'PG_CONFIG': p.plan_path('config.json')}, check=True).stdout)
        self.assertTrue(out['no_deploy'])
        self.assertEqual(out['loc'], [])
        self.assertEqual(out['deploys'], [])
        self.assertEqual([day['step_merges'] for day in out['days']], [0] * 7)

        missing = p.pg('project-data', '--config', p.path('missing.json'), cwd=p.tmp)
        self.assertEqual(missing.returncode, 2)
        self.assertEqual(missing.stdout, '')
        self.assertIn('读不了项目数据', missing.stderr)


if __name__ == '__main__':
    unittest.main()
