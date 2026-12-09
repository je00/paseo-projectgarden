# -*- coding: utf-8 -*-
"""pg health 在派生仓库上（代码健康配置写了 upstream）：只量自家加的、改的，合上游不红（第 52 步的验收题）。
临时目录里造一个「上游」仓库打版本标签，派生仓库从它起步、自家改、合上游的新版本；自家的行怎么认的逐条样例在
spec/fixtures/health-own.json（test_spec.py 跑），这里只测命令把它们接起来。"""
import json
import os
import unittest

from test_health import Base, L, RATIO

BIGM = {'id': 'big', 'count': {'lines': {'files': ['**/*.py']}}, 'worse': 'bigger', 'new_max': 50, 'grow': 0.1}
SLEEPS = {'id': 'sleeps', 'count': {'regex': {'pattern': r'time\.sleep\(', 'files': ['**/*.py']}}, 'worse': 'longer'}
UP = {'tags': 'v[0-9]*'}
OWN = ''.join('own%d = %d\n' % (i, i) for i in range(5))          # 自家加在上游文件开头的 5 行


class Fork(Base):
    def upstream(self, files, tag, name='upstream'):
        """上游仓库 name：照 files 改（None 是删）、提交、打标签 -> 目录。"""
        p, d = self.p, os.path.join(self.p.tmp, name)
        if not os.path.isdir(d):
            p.git(p.tmp, 'init', '-q', '-b', 'main', d)
        for rel, text in files.items():
            if text is None:
                os.remove(os.path.join(d, rel))
            else:
                p.write(rel, text, root=d)
        p.git(d, 'add', '-A')
        p.git(d, 'commit', '-q', '--no-verify', '-m', '上游 %s' % tag)
        p.git(d, 'tag', tag)
        return d

    def derive(self, up, tag):
        """派生仓库（p.root）从上游的 tag 起步，主干和这个标签都推上自家远端。"""
        p = self.p
        p.git(p.root, 'fetch', '-q', up, 'refs/tags/*:refs/tags/*')
        p.git(p.root, 'reset', '-q', '--hard', tag)
        p.git(p.root, 'push', '-q', '-f', 'origin', 'HEAD:main', tag)

    def config(self, metrics, baseline, upstream=UP, files=None):
        """主干上自家改的 files，加代码健康配置（带 upstream）和基线，提交推上去。"""
        p = self.p
        p.write('.health.json', json.dumps({'upstream': upstream, 'groups': [{'name': 'arch', 'baseline': 'tools/arch-baseline.json',
                                                                             'metrics': metrics}]}))
        self.set_levels({m['id']: 'block' for m in metrics})
        self.commit('ci: 定义指标\n\narch-baseline: 起基线', files, baseline)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')

    def merge_upstream(self, up, tag):
        p = self.p
        p.git(p.root, 'fetch', '-q', up, 'refs/tags/%s:refs/tags/%s' % (tag, tag))
        return p.git(p.root, 'merge', '-q', '--no-edit', tag, check=False)

    def ok(self, r, tag=None):
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.lines(r, 'red:'), [], r.stdout)
        if tag:
            self.assertTrue(self.lines(r, 'note: upstream: 跟 %s（' % tag), r.stdout)


class Merge(Fork):
    def test_自家改大红_合上游不红_标签没推到自家远端跑不了(self):
        p = self.p
        up = self.upstream({'big.py': L(100), 'a.py': L(10), 's.py': 'time.sleep(1)\n' + L(3)}, 'v1.0')
        self.derive(up, 'v1.0')
        self.config([BIGM, SLEEPS], {'big': {'mine.py': 60}, 'sleeps': 0}, files={'a.py': OWN + L(10), 'mine.py': L(60)})
        self.ok(self.health(), 'v1.0')                         # 上游的 big.py 100 行、上游的 sleep 都不算
        draft = json.loads(self.health('arch', '--draft').stdout)
        self.assertEqual(draft, {'big': {'mine.py': 60}, 'sleeps': 0})

        # 自家改大：登记过的涨过比例、自家在上游文件里加的行超了新项界限、自家加的 sleep
        p.git(p.root, 'checkout', '-q', '-b', 'grow')
        self.commit('feat: 改大', {'mine.py': L(70), 'a.py': 'time.sleep(2)\n' + OWN + L(46) + L(10)})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        red = self.lines(r, 'red:')
        self.assertTrue(any(l.startswith('red: arch/big mine.py 从 60 增至 70') for l in red), red)
        self.assertTrue(any(l.startswith('red: arch/big a.py 为 52') for l in red), red)
        self.assertTrue(any(l.startswith('red: arch/sleeps 数量从 0 项增至 1 项') and 'a.py:1' in l for l in red), red)
        self.assertFalse([l for l in red if 'big.py' in l or 's.py' in l], red)
        p.git(p.root, 'checkout', '-q', 'main')

        # 上游 v1.1 把很多文件改大（包括自家改过的 a.py），加大文件、加 sleep、加测试
        self.upstream({'big.py': L(400), 'a.py': L(300), 's.py': 'time.sleep(1)\n' + L(3) + 'time.sleep(3)\n' * 3,
                       'huge.py': L(900), 'tests/test_up.py': L(100)}, 'v1.1')
        p.git(p.root, 'checkout', '-q', '-b', 'merge-up')
        self.assertEqual(self.merge_upstream(up, 'v1.1').returncode, 0)
        r = self.health()
        self.ok(r, 'v1.1')
        self.assertNotIn('放宽了基线', r.stdout)
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-edit', 'merge-up')
        self.ok(self.health(), 'v1.1')

        # 看板的镜像从自家远端拉：标签没推上去，比较点会停在 v1.0，宁可跑不了，提示推标签
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        m, wt = os.path.join(p.tmp, 'mirror.git'), os.path.join(p.tmp, 'wt')
        p.git(p.tmp, 'clone', '-q', '--mirror', p.remote, m)
        p.git(m, 'worktree', 'add', '-q', '--detach', wt, 'main')
        r = self.health(cwd=wt)
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('git push origin v1.1', r.stderr)
        p.git(p.root, 'push', '-q', 'origin', 'v1.1')
        p.git(m, 'fetch', '-q', '--prune', 'origin')
        self.ok(self.health(cwd=wt), 'v1.1')

        # 本机的标签也删了：合并提交合的 v1.1 照样认出来
        p.git(p.root, 'tag', '-d', 'v1.0', 'v1.1')
        r = self.health()
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('git push origin v1.1', r.stderr)

    def test_合上游解冲突加了自家的行照常红_写了理由过(self):
        p = self.p
        up = self.upstream({'a.py': L(10)}, 'v1.0')
        self.derive(up, 'v1.0')
        mine = L(10).replace('x = 5\n', 'x = 5  # 自家\n')
        self.config([BIGM], {'big': {}}, files={'a.py': mine})
        self.ok(self.health(), 'v1.0')
        self.upstream({'a.py': L(10).replace('x = 5\n', 'x = 5  # 上游\n')}, 'v1.1')
        self.assertNotEqual(self.merge_upstream(up, 'v1.1').returncode, 0)                 # 冲突
        p.write('a.py', L(10).replace('x = 5\n', 'x = 5  # 自家，也照上游\n') + ''.join('y%d = 1\n' % i for i in range(60)))
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '--no-edit')
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertTrue(self.lines(r, 'red: arch/big a.py 为 61'), r.stdout)
        self.commit('ci: 合上游 v1.1 解冲突加的行进基线\n\narch-baseline: 合上游 v1.1，解冲突加了自家的行', baseline={'big': {'a.py': 61}})
        self.ok(self.health(), 'v1.1')


class Subtree(Fork):
    def test_subtree目录跟它的上游比_pull新版本不红(self):
        p = self.p
        up = self.upstream({'a.py': L(10)}, 'v1.0')
        self.derive(up, 'v1.0')
        lib = self.upstream({'x.py': L(10), 'y.py': L(100)}, 'lib-1', name='lib')
        p.git(p.root, 'subtree', 'add', '-q', '--prefix=vendor/lib', lib, 'main', '--squash')
        self.config([BIGM], {'big': {}}, upstream=dict(UP, subtrees=['vendor/lib']))
        r = self.health()
        self.ok(r, 'v1.0')
        self.assertIn('vendor/lib 跟 ', self.lines(r, 'note: upstream:')[0])

        p.git(p.root, 'checkout', '-q', '-b', 'grow')
        self.commit('feat: 改大库里的文件', {'vendor/lib/x.py': L(10) + ''.join('z%d = 1\n' % i for i in range(60))})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertTrue(self.lines(r, 'red: arch/big vendor/lib/x.py 为 60'), r.stdout)
        p.git(p.root, 'checkout', '-q', 'main')

        self.upstream({'x.py': L(300), 'y.py': L(500), 'w.py': L(900)}, 'lib-2', name='lib')
        p.git(p.root, 'subtree', 'pull', '-q', '--prefix=vendor/lib', lib, 'main', '--squash', '-m', 'build: 合 lib 上游 lib-2')
        self.ok(self.health(), 'v1.0')

        # 配了的目录在，却找不到它的 subtree 提交：跑不了
        self.commit('feat: 另一个目录', {'vendor/other/z.py': L(3)})
        with open(p.path('.health.json')) as f:
            cfg = json.load(f)
        p.write('.health.json', json.dumps(dict(cfg, upstream=dict(UP, subtrees=['vendor/lib', 'vendor/other']))))
        r = self.health()
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('git-subtree-dir: vendor/other', r.stderr)


class Counts(Fork):
    def test_分叉点只计自家测试行且缺上游时不豁免(self):
        p = self.p
        test = 'pkg/tests/test_mine.py'
        up = self.upstream({'pkg/tests/test_up.py': L(50)}, 'v1.0')
        self.derive(up, 'v1.0')
        p.write('pkg/tests/test_binary.py', '\0' + L(5))
        os.symlink('test_mine.py', p.path('pkg/tests/test_link.py'))
        self.config([RATIO], {'ratio': {'pkg': 1.0}}, files={'pkg/m.py': L(20), test: L(20)})
        p.git(p.root, 'checkout', '-qb', 'feature')
        self.commit('refactor: 缩短自家代码', {'pkg/m.py': L(10)})
        self.ok(self.health(), 'v1.0')
        p.write(test, L(21))
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('测试行 20 → 21', result.stdout)

        p.write(test, L(20))
        self.upstream({'pkg/tests/test_up.py': L(55)}, 'v1.1')
        self.assertEqual(self.merge_upstream(up, 'v1.1').returncode, 0)
        p.git(p.root, 'tag', '-d', 'v1.0')
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('测试行 20，', result.stdout)
        self.assertTrue(self.lines(result, 'note: upstream: 分叉点'), result.stdout)

    def test_比值和命令只算自家的(self):
        p = self.p
        up = self.upstream({'pkg/m.py': L(100), 'pkg/tests/test_m.py': L(50)}, 'v1.0')
        self.derive(up, 'v1.0')
        cmd = ('import json, os, subprocess\n'
               'own = open(os.environ["PG_HEALTH_OWN"]).read().split()\n'
               'ref = subprocess.run(["git", "rev-parse", "v1.0^{commit}"], capture_output=True, text=True).stdout.strip()\n'
               'print(json.dumps({"pkg/m.py": 1, "pkg/n.py": 2, "pkg": 4, "total": 3, "own_n": int("pkg/n.py" in own),\n'
               '                  "up_ok": int(os.environ["PG_HEALTH_UPSTREAM"] == ref)}))\n')
        metrics = [{'id': 'ratio', 'count': {'ratio': {'packages': ['pkg'], 'files': ['**/*.py'], 'tests': ['**/tests/**']}},
                    'worse': 'bigger', 'grow': 0.1},
                   {'id': 'cmd', 'count': {'cmd': 'python3 tools/c.py'}, 'worse': 'bigger'}]
        self.config(metrics, {}, files={'pkg/n.py': L(10), 'pkg/tests/test_n.py': L(20), 'tools/c.py': cmd})
        out = os.path.join(p.tmp, 'result.json')
        r = self.health('--json', out)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(out) as f:
            rec = json.load(f)
        self.assertEqual(rec['upstream']['tag'], 'v1.0')
        now = {m['id']: m for m in rec['groups'][0]['metrics']}
        self.assertEqual((now['ratio']['now'], now['ratio']['tests']), ({'pkg': 2.0}, {'pkg': 20}))      # 自家测试 20 行 ÷ 自家代码 10 行
        self.assertEqual(now['cmd']['now'], {'pkg/n.py': 2, 'pkg': 4, 'total': 3, 'own_n': 1, 'up_ok': 1})

        p.git(p.root, 'tag', '-d', 'v1.0')                  # 一个对上的标签都没有：跑不了
        r = self.health()
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('找不到上游版本标签', r.stderr)
        self.assertIn('git push origin', r.stderr)


class Edges(Fork):
    """维护分支的标签、删掉的旧标签、只看改到的项碰上合上游、split --rejoin、./ 开头的项。"""

    def test_比较点取最新版本_旧版本标签没了不误报(self):
        p = self.p
        up = self.upstream({'a.py': L(10)}, 'v1.0')
        self.derive(up, 'v1.0')
        self.config([BIGM], {'big': {}})
        # 上游从 v1.0 拉维护分支打很多补丁出 v1.9；主线少几个提交出 v2.0（git describe 会停在提交更少的那个）
        p.git(up, 'checkout', '-q', '-b', 'maint')
        for i in range(8):
            p.write('m%d.py' % i, L(3), root=up)
            p.git(up, 'add', '-A')
            p.git(up, 'commit', '-q', '--no-verify', '-m', 'm%d' % i)
        p.git(up, 'tag', 'v1.9')
        p.git(up, 'checkout', '-q', 'main')
        self.upstream({'big.py': L(400)}, 'v2.0')
        self.assertEqual(self.merge_upstream(up, 'v1.9').returncode, 0)
        self.assertEqual(self.merge_upstream(up, 'v2.0').returncode, 0)
        self.ok(self.health(), 'v2.0')                         # 跟 v1.9 比，big.py 400 行会算成自家的
        self.upstream({'big.py': L(500)}, 'v2.1')
        self.assertEqual(self.merge_upstream(up, 'v2.1').returncode, 0)
        p.git(p.root, 'tag', '-d', 'v2.0')                  # 早先合过的版本标签没了：已经在 v2.1 里，不算没推
        self.ok(self.health(), 'v2.1')
        p.git(p.root, 'tag', '-d', 'v1.9')                  # 维护分支的 v1.9 不在 v2.1 里：它独有的改动会算成自家的，跑不了
        r = self.health()
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('git push origin v1.9', r.stderr)

    def test_只看改到的项_上游改到自家碰过的文件不算改到(self):
        p = self.p
        up = self.upstream({'a.py': L(10)}, 'v1.0')
        self.derive(up, 'v1.0')
        self.config([dict(BIGM, only_changed=True)], {'big': {}}, files={'a.py': OWN * 12 + L(10)})     # 自家的 60 行，早先就超了
        p.git(p.root, 'checkout', '-q', '-b', 'merge-up')
        self.upstream({'a.py': L(40)}, 'v1.1')
        self.assertEqual(self.merge_upstream(up, 'v1.1').returncode, 0)
        r = self.health()
        self.ok(r, 'v1.1')                                    # 上游改的，不是这次自家改的
        self.commit('feat: 自家又改了 a.py', {'a.py': OWN * 12 + 'z = 1\n' + L(40)})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertTrue(self.lines(r, 'red: arch/big a.py 为 61'), r.stdout)

    def test_subtree_rejoin以后自家的改动照算(self):
        p = self.p
        up = self.upstream({'a.py': L(10)}, 'v1.0')
        self.derive(up, 'v1.0')
        lib = self.upstream({'x.py': L(10)}, 'lib-1', name='lib')
        p.git(p.root, 'subtree', 'add', '-q', '--prefix=vendor/lib', lib, 'main', '--squash')
        self.config([BIGM], {'big': {}}, upstream=dict(UP, subtrees=['vendor/lib']),
                    files={'vendor/lib/x.py': L(10) + ''.join('z%d = 1\n' % i for i in range(60))})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        p.git(p.root, 'subtree', 'split', '-q', '--prefix=vendor/lib', '--rejoin', '--squash')
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)          # rejoin 的 squash 提交是自家改过的，不当上游
        self.assertTrue(self.lines(r, 'red: arch/big vendor/lib/x.py 为 60'), r.stdout)

    def test_命令的项开头带点斜杠照认(self):
        p = self.p
        up = self.upstream({'a.py': L(10)}, 'v1.0')
        self.derive(up, 'v1.0')
        metrics = [{'id': 'cmd', 'count': {'cmd': 'echo \'{"./mine.py": 2, "./a.py": 1}\''}, 'worse': 'bigger'}]
        self.config(metrics, {}, files={'mine.py': L(3)})
        out = os.path.join(p.tmp, 'result.json')
        r = self.health('--json', out)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(out) as f:
            now = {m['id']: m for m in json.load(f)['groups'][0]['metrics']}
        self.assertEqual(now['cmd']['now'], {'./mine.py': 2})


if __name__ == '__main__':
    unittest.main()
