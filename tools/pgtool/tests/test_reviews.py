# -*- coding: utf-8 -*-
"""安全路径要审查记录（pg reviewed、推 main 的钩子、pg check 的提醒）和帮助、开工提示：临时裸仓库当远端，假 HOME，pg 跑源码（见 harness.py）。"""
import json
import os
import unittest

from harness import Project


class Base(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)


class ReviewPaths(Base):
    """安全路径要审查记录（配置 repos[].review_paths，spec「审查记录」）：推 main 的提交碰了安全路径，要有认得到的审查记录。"""
    def setUp(self):
        self.p = Project(layout=True, hooks=True)
        self.addCleanup(self.p.close)
        self.p.remove_commit_hooks()

    def ran(self):
        if not os.path.exists(self.runs):
            return 0
        with open(self.runs) as f:
            return f.read().count('x')

    def guard(self, *paths, **settings):
        """在托管计划里配上安全路径，代码主干保持原样。"""
        p = self.p
        with open(p.plan_path('config.json'), encoding='utf-8') as f:
            cfg = json.load(f)
        cfg['repos'][0].update(settings, review_paths=list(paths))
        p.write_config(cfg)

    def branch(self, rel='pay/a.txt', msg='feat: 改付款'):
        p = self.p
        p.git(p.root, 'checkout', '-q', '-b', 'b')
        p.commit(p.root, rel, rel + '\n', msg)

    def merge(self):
        p = self.p
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-edit', 'b')
        return p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False)

    def test_没配不拦(self):
        self.branch()
        self.assertEqual(self.merge().returncode, 0)

    def test_碰了没记录拒_记了推得上_检查不重跑(self):
        p = self.p
        self.runs = os.path.join(p.tmp, 'runs')
        self.guard('pay/', check='echo x >> %s' % self.runs)
        self.branch()
        r = p.pg('check', check=True)
        self.assertIn('还没有审查记录', r.stdout)                                  # pg check 过了提醒一行，退出码不变
        self.assertIn('pay/a.txt', r.stdout)
        r = self.merge()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('审查记录', r.stderr)
        self.assertIn('pay/a.txt', r.stderr)                                      # 说清差什么
        self.assertIn('pg reviewed', r.stderr)                                    # 怎么补
        other = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False, env={'PG_LANG': 'en'})
        self.assertNotEqual(other.returncode, 0)
        self.assertIn('run `pg reviewed', other.stderr)
        self.assertNotRegex(other.stderr, r'[\u3400-\u9fff]')
        self.assertNotIn('要检查凭证', r.stderr)                                   # 检查凭证认得到
        p.git(p.root, 'reset', '-q', '--hard', 'HEAD^')
        p.git(p.root, 'checkout', '-q', 'b')
        r = p.pg('reviewed', '--by', '审查子代理', '--note', '看过付款改动', check=True)
        self.assertIn('记下了', r.stdout)
        refs = [l.split() for l in p.git(p.root, 'ls-remote', 'origin', 'refs/reviews/*').stdout.splitlines() if not l.endswith('^{}')]
        self.assertEqual(len(refs), 1)                                            # 推到远端了（标签对象，ls-remote 另列一行剥开的）
        body = p.git(p.root, 'cat-file', '-p', refs[0][0]).stdout
        self.assertIn('审查子代理', body)
        self.assertIn('看过付款改动', body)
        n = self.ran()
        self.assertGreater(n, 0)
        self.assertNotIn('还没有审查记录', p.pg('check', check=True).stdout)
        self.assertEqual(self.merge().returncode, 0)                              # 同一棵树查过了：补上记录不用再跑检查
        self.assertEqual(self.ran(), n)

    def reviewed_branch(self):
        p = self.p
        self.guard('pay/')
        self.branch()
        p.pg('reviewed', check=True)
        p.git(p.root, 'checkout', '-q', 'main')
        p.commit(p.root, 'm.txt', 'm\n', 'docs: 主干往前走')                       # 别人推的，没碰安全路径
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        p.git(p.root, 'checkout', '-q', 'b')

    def test_并进最新主干_补丁没变仍认(self):
        p = self.p
        self.reviewed_branch()
        p.git(p.root, 'merge', '-q', '--no-edit', 'main')
        r = p.pg('reviewed', check=True)
        self.assertIn('已经有审查记录', r.stdout)                                  # 补丁没变：不用重记
        self.assertEqual(self.merge().returncode, 0)

    def test_安全路径上又改一行就不认(self):
        p = self.p
        self.reviewed_branch()
        p.git(p.root, 'merge', '-q', '--no-edit', 'main')
        p.commit(p.root, 'pay/a.txt', 'pay/a.txt\n又改了\n', 'fix: 再改一行')
        r = self.merge()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('审查记录', r.stderr)

    def test_硬推放行留记录(self):
        p = self.p
        self.guard('pay/')
        self.branch()
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-edit', 'b')
        r = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', env={'PG_PUSH_REASON': '现网故障'})
        self.assertIn('没审查', r.stderr)
        self.assertTrue(p.remote_has('refs/unchecked/' + p.head()))

    def test_跨机器认_另一份克隆取得到记录(self):
        p = self.p
        self.guard('pay/')
        self.branch()
        p.pg('reviewed', check=True)
        for ref in p.git(p.root, 'for-each-ref', '--format=%(refname)', 'refs/reviews/').stdout.split():
            p.git(p.root, 'update-ref', '-d', ref)                                # 本机没有，只有远端
        p.git(p.root, 'push', '-q', 'origin', 'b')
        other = os.path.join(p.tmp, 'other')
        p.git(p.tmp, 'clone', '-q', '-b', 'b', p.remote, other)
        p.git(other, 'config', 'pg.projectid', p.git(p.root, 'config', 'pg.projectid').stdout.strip())
        r = p.pg('reviewed', cwd=other, check=True)
        self.assertIn('已经有审查记录', r.stdout)                                   # 另一份克隆里认得到远端的记录
        self.assertEqual(self.merge().returncode, 0)

    def test_没碰安全路径不用记_有没提交的改动拒(self):
        p = self.p
        r = p.pg('reviewed', check=True)
        self.assertIn('没配', r.stdout)
        self.guard('pay/')
        self.branch('web/a.txt', 'feat: 改页面')
        r = p.pg('reviewed', check=True)
        self.assertIn('没碰安全路径，不用记', r.stdout)
        p.write('web/a.txt', '没提交\n')
        r = p.pg('reviewed')
        self.assertEqual(r.returncode, 2)
        self.assertIn('没提交的改动', r.stderr)


class Help(Base):
    def test_帮助里领活和审查在开工前面(self):
        out = self.p.pg('--help', check=True).stdout
        at = lambda s: out.index('\n  pg %s ' % s)
        for c in ('next', 'take', 'pause', 'reviewed'):
            self.assertLess(at(c), at('start'), c)

    def test_开工提示指向领活(self):
        p = self.p
        p.init_layout()
        brief = p.pg('brief', check=True).stdout
        self.assertIn('pg next', brief)
        self.assertIn('pg take', brief)
        self.assertNotIn('开工用 `pg start', brief)
        self.assertIn('难度 中等（medium）', p.pg('start', '测试', 'feat-x', check=True).stdout)
