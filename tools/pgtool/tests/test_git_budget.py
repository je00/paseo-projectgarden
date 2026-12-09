# -*- coding: utf-8 -*-
"""在临时项目里量 pg 直接起的 Git 进程。"""
import json
from pathlib import Path
import unittest

from harness import Project, layout_files, step_file


class GitBudget(unittest.TestCase):
    def setUp(self):
        self.project = Project()
        self.addCleanup(self.project.close)
        files = layout_files()
        files['steps/feat-y.md'] = step_file(
            'feat-y', '另一件', req='first', scope=['y/'] + ['y%d/' % i for i in range(12)])
        files['steps/feat-z.md'] = step_file('feat-z', '第三件', req='first', scope=['z/'])
        self.project.init_layout(files, hooks=True)

    def count(self, args, **kwargs):
        trace = Path(self.project.tmp, 'trace.jsonl')
        trace.unlink(missing_ok=True)
        self.project.pg(*args, env={'GIT_TRACE2_EVENT': str(trace), **kwargs.pop('env', {})},
                        check=True, **kwargs)
        events = (json.loads(line) for line in trace.read_text(encoding='utf-8').splitlines())
        # Git 内部起的进程（如 fetch 的传输、land 推送触发的钩子）继承父进程的 sid。
        return sum(e['event'] == 'start' and '/' not in e['sid'] for e in events)

    def test_命令的次数预算(self):
        with self.subTest(command='take'):
            self.assertLessEqual(self.count(('take', 'feat-x')), 20)
        for args, budget in [
            (('status',), 10), (('step', 'list'), 10), (('req', 'list'), 10), (('plan', 'check'), 10),
            (('step', 'show', 'feat-x'), 11), (('next',), 13), (('groups', '--layers'), 8),
            (('plan', 'path', '--json'), 4), (('hooks',), 5),
        ]:
            with self.subTest(command=' '.join(args)):
                self.assertLessEqual(self.count(args), budget)

    def test_在做和空树合并的步数增加时状态查询的次数不变(self):
        p = self.project
        p.pg('take', 'feat-x', check=True)
        one = self.count(('status',))
        for step in ('feat-y', 'feat-z'):
            p.pg('take', step, check=True)
        self.assertEqual(self.count(('status',)), one)
        groups = ('groups', '--layers')
        before_merge = self.count(groups)
        for step in ('feat-x', 'feat-y', 'feat-z'):
            wt = Path(p.home, '.cache/projectgarden/测试项目', 'proj-' + step)
            p.git(wt, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'docs: 写入计划')
            p.git(p.root, 'merge', '-q', '--no-verify', '--no-ff', step)
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        self.assertEqual(self.count(groups), before_merge)

    def test_放步和合并的次数预算(self):
        p = self.project
        p.pg('take', 'feat-x', check=True)
        with self.subTest(command='pause'):
            self.assertLessEqual(self.count(('pause', 'feat-x', '--why', '暂时放下')), 15)
        p.pg('take', 'feat-x', check=True)
        wt = Path(p.home, '.cache/projectgarden/测试项目/proj-feat-x')
        p.write('x/change', '改动\n', root=wt)
        p.git(wt, 'add', '-A')
        p.git(wt, 'commit', '-q', '--no-verify', '-m', 'feat: 完成一步')
        with self.subTest(command='land'):
            self.assertLessEqual(self.count(('land', 'feat-x')), 40)

    def test_Git_钩子的次数预算(self):
        p = self.project
        p.pg('take', 'feat-x', check=True)
        p.write('change.txt', '改动\n')
        p.git(p.root, 'add', '-A')
        with self.subTest(hook='pre-commit'):
            self.assertLessEqual(self.count(('hook', 'pre-commit', '--managed'),
                                            env={'GIT_INDEX_FILE': p.path('.git', 'index')}), 19)
        old = p.head()
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', 'feat: 更新主干')
        with self.subTest(hook='pre-push'):
            self.assertLessEqual(self.count(('hook', 'git-pre-push', '--managed', 'origin', p.remote),
                                            input=f'refs/heads/main {p.head()} refs/heads/main {old}\n'), 16)
