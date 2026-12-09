# -*- coding: utf-8 -*-
"""提交前拦大文件（pg hooks 装的 pre-commit、pre-merge-commit、pre-push）：临时仓库实测，见 harness.py。
认法（上限、允许名单怎么对路径）的样例在 spec/fixtures/big-files.json，test_spec 跑。"""
import json
import os
from pathlib import Path
import unittest

from harness import Project

HAN = r'[\u3400-\u9fff]'

KB = 1024
MB = 1024 * KB


class Base(unittest.TestCase):
    def setUp(self):
        self.p = Project(layout=True, hooks=True)
        self.addCleanup(self.p.close)
        # 这里只测文件大小钩子。
        Path(self.p.path('.git', 'hooks', 'commit-msg')).unlink()

    def put(self, rel, size, binary=True, root=None):
        p = os.path.join(root or self.p.root, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f:
            f.write((b'\x89PNG\r\n\x1a\n\0' if binary else b'') + (b'\0' if binary else b'x') * (size - (9 if binary else 0)))

    def commit(self, msg, *flags, cwd=None, env=None):
        self.p.git(cwd or self.p.root, 'add', '-A')
        return self.p.git(cwd or self.p.root, 'commit', '-q', *flags, '-m', msg, check=False, env=env)

    def repo_cfg(self, **kw):
        self.p.config(repos=[dict({'name': 'proj', 'path': '.'}, **kw)])


class Commit(Base):
    def test_新加超限的拒_说文件大小和怎么办(self):
        self.put('data/dump.bin', 2 * MB)
        for lang, fragment in (('en', 'commit rejected'), ('zh', '没提交上')):
            with self.subTest(lang=lang):
                r = self.commit('feat(x): add a large file', env={'PG_LANG': lang})
                self.assertNotEqual(r.returncode, 0)
                for text in ('data/dump.bin', '2.0 MB', '1.0 MB', '.gitignore', 'big_file_allow', fragment):
                    self.assertIn(text, r.stderr)
                if lang == 'en':
                    self.assertNotRegex(r.stderr, HAN)

    def test_写进允许名单的过(self):
        self.repo_cfg(big_file_allow=['data/*.bin'])
        self.put('data/dump.bin', 2 * MB)
        r = self.commit('feat(x): 真要进仓库的大文件')
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_上限可以改(self):
        self.repo_cfg(big_file_limit='100 KB')
        self.put('a.bin', 200 * KB)
        r = self.commit('feat(x): 两百 KB')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('100 KB', r.stderr)

    def test_不到上限的二进制只提醒(self):
        self.put('img/logo.png', 300 * KB)
        r = self.commit('feat(x): 加个图标')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('img/logo.png', r.stderr)
        self.assertIn('二进制', r.stderr)
        self.put('notes.txt', 300 * KB, binary=False)                                 # 文本的不说话
        r = self.commit('docs(x): 加个文本')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn('notes.txt', r.stderr)

    def test_改大到超限的拒(self):
        self.put('gen/table.txt', 500 * KB, binary=False)
        self.assertEqual(self.commit('feat(x): 半兆的表').returncode, 0)
        self.put('gen/table.txt', 1536 * KB, binary=False)
        r = self.commit('feat(x): 表变大了')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('gen/table.txt', r.stderr)
        self.assertIn('1.5 MB', r.stderr)

    def test_删掉和挪动原有的大文件都过(self):
        self.put('old.bin', 2 * MB)
        self.assertEqual(self.commit('chore(x): 原来就有的大文件', '--no-verify').returncode, 0)
        os.makedirs(self.p.path('moved'))
        self.p.git(self.p.root, 'mv', 'old.bin', 'moved/old.bin')
        r = self.commit('refactor(x): 挪个地方')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.p.git(self.p.root, 'rm', '-q', 'moved/old.bin')
        r = self.commit('chore(x): 删掉大文件')
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_查暂存的那份不查工作区(self):
        self.put('a.bin', 2 * MB)
        self.p.git(self.p.root, 'add', 'a.bin')
        self.put('a.bin', 10)                                                       # 工作区改小了，暂存的还是 2 MB
        r = self.p.git(self.p.root, 'commit', '-q', '-m', 'feat(x): 暂存了大的', check=False)
        self.assertNotEqual(r.returncode, 0)


class MergeAndPush(Base):
    def push(self, ref='main', env=None, cwd=None):
        return self.p.git(cwd or self.p.root, 'push', '-q', 'origin', 'HEAD:' + ref, check=False, env=env)

    def test_跳过钩子提交的_推主干拦_推分支不拦(self):
        self.put('big.bin', 2 * MB)
        self.assertEqual(self.commit('feat(x): 跳过钩子', '--no-verify').returncode, 0)
        self.p.write('a.txt', '1\n')
        self.commit('fix(x): 后面又改一点')
        for lang, fragment in (('en', 'PG_PUSH_REASON cannot override'), ('zh', '硬推理由')):
            r = self.push('main', env={'PG_LANG': lang})
            self.assertNotEqual(r.returncode, 0)
            for text in ('big.bin', '2.0 MB', fragment):
                self.assertIn(text, r.stderr)
            if lang == 'en':
                self.assertNotRegex(r.stderr, HAN)
        r = self.push('main', env={'PG_PUSH_REASON': '等不得'})                    # 硬推理由不放行：推上去的大文件留在历史里
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.push('side').returncode, 0)                           # 分支随便推
        self.p.git(self.p.root, 'rm', '-q', 'big.bin')                              # 后来删了也拦：历史里还在
        self.commit('chore(x): 删掉')
        r = self.push('main')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('big.bin', r.stderr)

    def test_往主干合带大文件的分支_合并时拦(self):
        p = self.p
        p.git(p.root, 'checkout', '-q', '-b', 'feat')
        self.put('big.bin', 2 * MB)
        self.commit('feat(x): 分支上跳过钩子', '--no-verify')
        p.git(p.root, 'checkout', '-q', 'main')
        for lang, fragment in (('en', 'commit rejected'), ('zh', '没提交上')):
            r = p.git(p.root, 'merge', '-q', '--no-ff', '-m', 'Merge feat', 'feat',
                      check=False, env={'PG_LANG': lang})
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('big.bin', r.stderr)
            self.assertIn(fragment, r.stderr)
            if lang == 'en':
                self.assertNotRegex(r.stderr, HAN)
            p.git(p.root, 'merge', '--abort')

    def test_已在主干上的大文件_合并和推都不重复拦(self):
        p = self.p
        p.git(p.root, 'branch', 'old')                                              # 大文件进主干之前开的分支
        self.repo_cfg(big_file_allow=['big.bin'])                                    # 当初写进了允许名单
        self.put('big.bin', 2 * MB)
        self.assertEqual(self.commit('feat(x): 允许的大文件').returncode, 0)
        self.assertEqual(self.push('main').returncode, 0)
        self.repo_cfg()                                                              # 后来名单删了
        self.commit('chore(x): 名单删了')
        self.assertEqual(self.push('main').returncode, 0)
        p.git(p.root, 'checkout', '-q', 'old')
        p.write('b.txt', '1\n', root=p.root)
        self.commit('fix(x): 老分支上改一点')
        r = p.git(p.root, 'merge', '-q', '--no-ff', '-m', 'Merge main into old', 'main', check=False)   # 把主干并进分支
        self.assertEqual(r.returncode, 0, r.stderr)
        p.git(p.root, 'checkout', '-q', 'main')
        r = p.git(p.root, 'merge', '-q', '--no-ff', '-m', 'Merge old', 'old', check=False)              # 再合回主干
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.push('main')
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_同步上游带进来的大文件_合并和推都不拦(self):
        p = self.p
        up_bare, up = os.path.join(p.tmp, 'up.git'), os.path.join(p.tmp, 'up')     # 派生仓库的上游
        p.git(p.tmp, 'clone', '-q', '--bare', p.remote, up_bare)
        p.git(p.tmp, 'clone', '-q', up_bare, up)
        self.put('vendor/big.gif', 2 * MB, root=up)
        self.commit('feat(x): 上游加的大图', '--no-verify', cwd=up)
        p.git(up, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        p.git(p.root, 'remote', 'add', 'upstream', up_bare)
        p.git(p.root, 'fetch', '-q', 'upstream')
        r = p.git(p.root, 'merge', '-q', '--no-ff', '-m', 'Merge upstream', 'upstream/main', check=False)
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.push('main')
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_远端还没有主干时先推分支再推主干_照拦(self):
        p = self.p
        bare = os.path.join(p.tmp, 'mirror.git')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', bare)
        p.git(p.root, 'remote', 'add', 'mirror', bare)
        self.put('big.bin', 2 * MB)
        self.commit('feat(x): 跳过钩子', '--no-verify')
        self.assertEqual(p.git(p.root, 'push', '-q', 'mirror', 'HEAD:refs/heads/feat', check=False).returncode, 0)
        r = p.git(p.root, 'push', '-q', 'mirror', 'HEAD:main', check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('big.bin', r.stderr)

    def test_恢复主干上删掉的大文件不拦(self):
        p = self.p
        self.repo_cfg(big_file_allow=['big.bin'])
        self.put('big.bin', 2 * MB)
        self.commit('feat(x): 允许的大文件')
        self.assertEqual(self.push('main').returncode, 0)
        self.repo_cfg()
        p.git(p.root, 'rm', '-q', 'big.bin')
        self.commit('chore(x): 删掉，名单也删了')
        self.assertEqual(self.push('main').returncode, 0)
        r = p.git(p.root, 'checkout', 'HEAD~1', '--', 'big.bin', check=False)
        self.assertEqual(r.returncode, 0, r.stderr)
        r = p.git(p.root, 'commit', '-q', '-m', 'fix(x): 恢复回来', check=False)
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.push('main')
        self.assertEqual(r.returncode, 0, r.stderr)


class Config(Base):
    def test_名单不是字符串列表_当没有名单拦(self):
        self.repo_cfg(big_file_allow='*.bin')
        self.put('a.bin', 2 * MB)
        r = self.commit('feat(x): 名单写成了字符串')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('字符串列表', r.stderr)

    def test_项目配置读不了_只提醒不拦(self):
        self.p.git(self.p.plan_path(), 'update-ref', '-d', 'refs/pg/validated')
        self.put('a.bin', 2 * MB)
        r = self.commit('feat(x): 配置坏了')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('a.bin', r.stderr)
        self.assertIn('只提醒不拦', r.stderr)


class HookRepos(Base):
    def test_项目外的仓库也装_上限按它那条(self):
        p = self.p
        other = os.path.join(p.tmp, 'other')
        p.git(p.tmp, 'init', '-q', '-b', 'main', other)
        p.machine_config(hook_repos=[{'path': other, 'big_file_limit': '100 KB', 'big_file_allow': ['keep/*']}])
        self.assertIn('hook_repos，1 个', p.pg('hooks', '--all', check=True).stdout)      # 数仓库，不数钩子
        for k in ('pre-commit', 'pre-merge-commit', 'pre-push'):
            self.assertTrue(os.path.exists(os.path.join(other, '.git/hooks', k)), k)
        r = p.pg('hooks', '--all', '--check')
        self.assertEqual(r.returncode, 0)
        self.assertIn('hook_repos，1 个', r.stdout)
        self.put('a.bin', 200 * KB, root=other)
        r = self.commit('feat(x): 两百 KB', cwd=other)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('a.bin', r.stderr)
        os.remove(os.path.join(other, 'a.bin'))
        self.put('keep/b.bin', 200 * KB, root=other)
        r = self.commit('feat(x): 名单里的', cwd=other)
        self.assertEqual(r.returncode, 0, r.stderr)


    def test_别的工具的pre_push不换_只说一句(self):
        # Git LFS 这类已经装了 pre-push 的：不换也不串接，换坏了推不上去比少一道兜底代价大；提交时那道照拦
        p = self.p
        bare, other = os.path.join(p.tmp, 'other.git'), os.path.join(p.tmp, 'other')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', bare)
        p.git(p.tmp, 'clone', '-q', bare, other)
        lfs = '#!/bin/sh\ncommand -v git-lfs >/dev/null 2>&1 || exit 2\ngit lfs pre-push "$@"\n'
        p.write('.git/hooks/pre-push', lfs, root=other)
        os.chmod(os.path.join(other, '.git/hooks/pre-push'), 0o755)
        p.machine_config(hook_repos=[{'path': other}])
        r = p.pg('hooks', '--all', check=True)
        self.assertIn('兜底没装', r.stdout)
        with open(os.path.join(other, '.git/hooks/pre-push'), encoding='utf-8') as f:
            self.assertEqual(f.read(), lfs)                                            # 原样没动
        self.assertTrue(os.path.exists(os.path.join(other, '.git/hooks/pre-commit')))
        r = p.pg('hooks', '--all', '--check')
        self.assertEqual(r.returncode, 0, r.stdout)                                    # 不算钩子不对（看板不标）
        self.assertIn('兜底没装', r.stdout)
        self.put('big.bin', 2 * MB, root=other)
        r = self.commit('feat(x): 大文件', cwd=other)
        self.assertNotEqual(r.returncode, 0)                                           # 提交时照拦
        self.assertIn('big.bin', r.stderr)

    def test_配了检查的仓库_pre_push被占着照旧算不对(self):
        p = self.p
        self.repo_cfg(check='true')
        p.write('.git/hooks/pre-push', '#!/bin/sh\nexit 0\n')
        r = p.pg('hooks', '--check', '--json')
        self.assertEqual(r.returncode, 1)
        self.assertIn({'where': 'proj', 'kind': 'pre-push', 'state': 'foreign'}, json.loads(r.stdout))

if __name__ == '__main__':
    unittest.main()
