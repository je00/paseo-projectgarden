# -*- coding: utf-8 -*-
"""多仓项目通过子仓库和工作副本定位同一托管计划。"""
import json
from pathlib import Path
import unittest

from harness import Project


def nested_repos(p):
    paths = {n: p.path(n) for n in ('app', 'workers')}
    p.write('.git/info/exclude', '/app/\n/workers/\n')
    for name, path in paths.items():
        remote = str(Path(p.tmp) / (name + '.git'))
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', remote)
        p.git(p.root, 'clone', '-q', remote, path)
        p.commit(path, 'code.txt', '起点\n', 'chore: 起仓库')
        p.git(path, 'push', '-q', 'origin', 'HEAD:main')
    return dict(paths, records=p.root)


class LayoutRepos(unittest.TestCase):
    def test_主仓库在项目目录下时_跨仓库共用托管计划(self):
        p = Project()
        self.addCleanup(p.close)
        paths = nested_repos(p)
        repos = [
            {'name': 'app', 'path': '.', 'check': 'true', 'deploy': ':'},
            {'name': 'workers', 'path': '../workers', 'check': 'true', 'deploy': ':'},
            {'name': 'records', 'path': '..', 'deploy': True},
        ]
        p.init_layout({}, hooks=True, checkout=paths['app'], project_dir='..', repos=repos)
        for top in (paths['app'], paths['workers']):
            p.git(top, 'tag', 'deploy/20261101-1200')
            p.git(top, 'push', '-q', 'origin', 'refs/tags/deploy/20261101-1200')
            self.assertEqual(p.locations(cwd=top, fresh=True), p.locations())

        p.pg('step', 'add', 'default-repo', '默认仓库', '--fix', '--difficulty', 'medium',
             '--type', 'backend', '--hit', '0', '--scope', 'code.txt', cwd=paths['workers'], check=True)
        shown = json.loads(p.pg('step', 'show', 'default-repo', '--json', check=True).stdout)
        self.assertEqual([b['repo'] for b in shown['branches']], ['app'])
        p.pg('step', 'add', 'sync-code', '同步代码', '--fix', '--difficulty', 'medium', '--type', 'backend',
             '--hit', '0', '--scope', 'code.txt', '--scope', 'workers:code.txt',
             '--repo', 'app', '--repo', 'workers', check=True)
        self.assertIn('没有新提交可上线', p.pg('deploy', '--dry-run', check=True).stdout)
        took = p.pg('take', 'sync-code', check=True)
        self.assertIn('方案页：' + p.plan_path('steps/sync-code.md'), took.stdout)
        trees = Path(p.home) / '.cache/projectgarden/测试项目'
        for name in ('app', 'workers'):
            wt = trees / (name + '-sync-code')
            self.assertEqual(p.locations(cwd=wt), p.locations())
            result = p.commit(wt, 'code.txt', '代码改动\n', 'fix: 同步代码')
            self.assertEqual(result.returncode, 0, result.stderr)
        p.pg('land', cwd=trees / 'workers-sync-code', check=True)
        self.assertIn('要上线的步：「同步代码」', p.pg('deploy', '--dry-run', check=True).stdout)
        p.pg('deploy', check=True)
        self.assertIn('name: sync-code', p.read_plan('steps/done/sync-code.md'))
        for top in paths.values():
            self.assertEqual(p.git(top, 'ls-tree', '--name-only', 'origin/main', '--', 'steps', 'PLAN.md').stdout, '')
