# -*- coding: utf-8 -*-
"""依赖别的仓库（repos[].depends_on）在临时项目里真跑：扩展仓库 ext 的检查要对着主仓库 proj 的最新主干跑。
领到 ext 的步开一份 proj 远端主干的游离检出；pg check 拿到它（{dep}、PG_MAIN_PROJ）；pg land 合之前换到最新主干、照跑检查，
合完删掉；pg pause 也删。"""
import json
import os
from pathlib import Path
import shlex
import sys
import unittest

from harness import Project, plan_file, req_file, step_file
from test_health_standard import GROUP, IDLE

FILES = {
    'PLAN.md': plan_file([('extension', '扩展')]),
    'requirements/extension.md': req_file('extension', '扩展'),
    'steps/feat.md': step_file('feat', '插件页', req='extension', repos=['ext'], scope=['ext:src/']),
    'steps/feat2.md': step_file('feat2', '插件设置', req='extension', repos=['ext'], scope=['ext:conf/']),
}


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


class DependsOn(unittest.TestCase):
    def test_领到开一份_检查拿到它_合之前换到最新主干_合完放下都删(self):
        p = Project()
        self.addCleanup(p.close)
        ctl = os.path.join(p.tmp, 'ctl')
        os.makedirs(ctl)
        p.commit(p.root, 'VERSION', 'v1\n', 'chore: 版本 v1')
        ext = os.path.join(p.tmp, 'ext.git')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', ext)
        p.git(p.tmp, 'clone', '-q', ext, p.path('ext'))
        p.commit(p.path('ext'), 'README.md', '扩展\n', 'chore: 起仓库')
        p.git(p.path('ext'), 'push', '-q', 'origin', 'HEAD:main')
        check = 'cat {dep}/VERSION > %s/seen-dep; echo "$PG_MAIN_PROJ" > %s/seen-env' % (ctl, ctl)
        p.write('.gitignore', '/ext/\n')
        p.init_layout(FILES, hooks=True, repos=[{'name': 'proj', 'path': '.'},
                                   {'name': 'ext', 'path': 'ext', 'check': check, 'depends_on': 'proj'}], line_limit=10)
        wts = os.path.join(p.home, '.cache/projectgarden/测试项目')
        wt, dep = os.path.join(wts, 'ext-feat'), os.path.join(wts, 'ext-feat--proj-main')

        out = p.pg('take', 'feat', check=True).stdout
        self.assertIn(dep, out)
        self.assertEqual(p.head(dep), p.git(p.root, 'rev-parse', 'origin/main').stdout.strip())     # 游离在远端主干上
        p.commit(wt, 'src/a.txt', '插件\n', 'feat(ext): 插件页')
        p.pg('check', cwd=wt, check=True)
        self.assertEqual(read(os.path.join(ctl, 'seen-dep')), 'v1\n')
        self.assertEqual(read(os.path.join(ctl, 'seen-env')).strip(), dep)
        self.assertIn('检查 …… 查过了', p.pg('check', cwd=wt, check=True).stdout)
        p.write('VERSION', '本机改动\n', root=dep)
        r = p.pg('check', cwd=wt, check=True)
        self.assertIn('依赖仓库的检出不干净或读不到，不留段凭证', r.stdout)
        self.assertEqual(read(os.path.join(ctl, 'seen-dep')), '本机改动\n')
        p.git(dep, 'restore', 'VERSION')

        got = json.loads(p.pg('status', '--json', check=True).stdout)['steps_taken']       # 会话问得到这一步的工作副本和依赖检出
        self.assertEqual([(t['paths'], t['deps']) for t in got],
                         [([wt], [{'repo': 'ext', 'branch': 'feat', 'dep': 'proj', 'path': dep, 'env': 'PG_MAIN_PROJ'}])])
        self.assertIn(dep, p.pg('brief', '--step', '插件页', check=True).stdout)
        out = p.pg('land', 'feat', '--dry-run', check=True).stdout
        self.assertIn('依赖仓库 proj 的检出 %s 取远端换到最新主干' % dep, out)
        self.assertNotIn('--force', out)

        other = os.path.join(p.tmp, 'other')                   # 别人往主仓库主干推了 v2
        p.git(p.tmp, 'clone', '-q', p.remote, other)
        p.commit(other, 'VERSION', 'v2\n', 'chore: 版本 v2')
        p.git(other, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        out = p.pg('land', 'feat', check=True).stdout
        self.assertEqual(read(os.path.join(ctl, 'seen-dep')), 'v2\n', out)     # 这棵树查过，可依赖的主干动了：照跑
        self.assertFalse(os.path.exists(dep))
        self.assertNotIn(dep, p.git(p.root, 'worktree', 'list').stdout)

        p.pg('take', 'feat2', check=True)
        dep2 = os.path.join(wts, 'ext-feat2--proj-main')
        self.assertTrue(os.path.isdir(dep2))
        p.pg('pause', 'feat2', '--why', '测试放下', check=True)
        self.assertFalse(os.path.exists(dep2))


class HealthDependency(unittest.TestCase):
    def test_单类健康复测继承检查段的依赖检出(self):
        p = Project()
        self.addCleanup(p.close)
        p.commit(p.root, 'VERSION', 'v1\n', 'chore: 主干版本')
        ext = p.path('ext')
        remote = os.path.join(p.tmp, 'ext.git')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', remote)
        p.git(p.tmp, 'clone', '-q', remote, ext)
        p.write('.health.json', json.dumps({'groups': [GROUP]}), root=ext)
        p.commit(ext, 'tests/test_dep.py', """import os
from pathlib import Path
import time
import unittest

primed = False

class A_Prime(unittest.TestCase):
    def test_prime(self):
        global primed
        primed = True

class B_UsesDep(unittest.TestCase):
    def test_dep(self):
        self.assertEqual(Path(os.environ['PG_MAIN_PROJ'], 'VERSION').read_text().strip(), 'v1')
        if primed:
            end = time.process_time() + 0.07
            while time.process_time() < end:
                pass
""", 'test: 有依赖的测试套')
        p.git(ext, 'push', '-q', 'origin', 'HEAD:main')
        p.write('.gitignore', '/ext/\n')
        setting = {'enabled': True, 'levels': {'class-time': 'block'}, 'budget': {'class': 0.03}}
        command = shlex.quote(sys.executable) + ' -m pgtool health run'
        p.init_layout(FILES, repos=[{'name': 'proj', 'path': '.'},
                                   {'name': 'ext', 'path': 'ext', 'check': command, 'depends_on': 'proj',
                                    'health': {'test': setting}}])
        p.pg('take', 'feat', check=True)
        wt = str(Path(p.home, '.cache/projectgarden/测试项目/ext-feat'))
        p.commit(wt, 'src/example.py', 'VALUE = 1\n', 'feat(ext): 样例代码')
        out = p.pg('check', cwd=wt, env=IDLE, check=True)
        self.assertIn('留了凭证', out.stdout)


if __name__ == '__main__':
    unittest.main()
