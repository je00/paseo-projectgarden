# -*- coding: utf-8 -*-
import os
import unittest
from unittest.mock import patch

from harness import Project


class CommandParity(unittest.TestCase):
    def test_默认跑法和真解释器输出一致(self):
        project = Project()
        self.addCleanup(project.close)
        project.write('commit-message', '标题不合规\n')
        project.write('工作目录.txt', '换到了假 HOME', root=project.home)
        large = 'x' * (128 * 1024)
        cases = (
            ('命令输出中文', project.pg, ('words',), {}, (0, '测试', '')),
            ('命令拒绝提交', project.pg, ('hook', 'commit-msg', 'commit-message'), {}, (1, '', '提交说明没过')),
            ('参数无效', project.pg, ('plan', 'init', '--unknown'), {}, (2, '', '--unknown')),
            ('命令读取输入', project.pg, ('hook', 'git-pre-push', '--managed'),
             {'input': 'HEAD 123 refs/heads/main 000\n'}, (1, '', '推 main 不放行')),
            ('指定目录和环境', project.py,
             ("import os; print(os.environ['PG_TEST_MARKER']); print(open('工作目录.txt').read())",),
             {'cwd': project.home, 'env': {'PG_TEST_MARKER': '指定的环境'}}, (0, '指定的环境\n换到了假 HOME', '')),
            ('未捕获异常', project.py, ("def f():\n    raise RuntimeError('没有接住')\nf()",), {},
             (1, '', 'RuntimeError: 没有接住')),
            ('退出消息', project.py, ("raise SystemExit('退出消息')",), {}, (1, '', '退出消息')),
            ('管道同时收发大块数据', project.py,
             ("import sys; print('x' * 131072); print('x' * 131072, file=sys.stderr); print(len(sys.stdin.read()))",),
             {'input': large}, (0, large + '\n131072', large)),
        )
        for name, command, args, options, (code, stdout, stderr) in cases:
            with self.subTest(name=name):
                actual = command(*args, **options)
                expected = command(*args, real='对照', **options)
                self.assertEqual((actual.returncode, actual.stdout, actual.stderr),
                                 (expected.returncode, expected.stdout, expected.stderr))
                self.assertEqual(actual.returncode, code)
                for output, fragment in ((actual.stdout, stdout), (actual.stderr, stderr)):
                    if fragment:
                        self.assertIn(fragment, output)
                    else:
                        self.assertEqual(output, '')


class OuterEnvironment(unittest.TestCase):
    def test_外层跑法设的变量不漏进被测命令(self):
        outer = {'PG_QUOTA_JOBS': '4', 'PG_HEALTH_DIR': '/外层', 'PG_HEALTH_ONLY': 'x', 'PG_LAND_TICK_SECONDS': '9',
                 'PYTEST_ADDOPTS': '-p pg_pytest', 'GOFLAGS': '-p=4', 'NODE_OPTIONS': '--import x'}
        project = Project.__new__(Project)          # 只算环境，不建仓库、不起子进程
        with patch.dict(os.environ, outer), patch('harness._git_dir', return_value=None):
            project._prepare()
        self.addCleanup(project.close)
        self.assertEqual(sorted(k for k in outer if k in project.env), [])
