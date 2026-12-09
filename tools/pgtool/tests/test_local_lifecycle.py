import json
from pathlib import Path
import unittest

from harness import Project


class LocalLifecycle(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)

    def test_本地主干闭环(self):
        p = self.p
        p.init_layout()
        p.git(p.root, 'remote', 'remove', 'origin')
        p.git(p.root, 'branch', '-m', 'trunk')
        p.config(gated=['trunk'], deploy=True)
        base = p.head()
        p.pg('take', 'feat-x', check=True)
        worktree = Path(p.home, '.cache/projectgarden/测试项目/proj-feat-x')
        self.assertEqual(p.head(worktree), base)
        edit = p.commit(worktree, 'x/change.txt', 'local\n', 'feat: change')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        tip = p.head(worktree)

        p.pg('pause', 'feat-x', '--why', '稍后再做', check=True)
        self.assertFalse(worktree.exists())
        queue = json.loads(p.pg('next', '--json', check=True).stdout)
        self.assertEqual((queue['used'], queue['paused'][0]['step']), (0, 'feat-x'))
        p.start('继续', 'feat-x', check=True)
        self.assertEqual(p.head(worktree), tip)

        p.write('README.md', '共享检出里的改动\n')
        blocked = p.pg('land', 'feat-x')
        self.assertNotEqual(blocked.returncode, 0)
        self.assertIn('有未提交改动', blocked.stderr)
        self.assertEqual(p.head(), base)
        self.assertEqual(Path(p.path('README.md')).read_text(), '共享检出里的改动\n')
        p.git(p.root, 'restore', 'README.md')
        p.pg('land', 'feat-x', '--dry-run', check=True)
        self.assertEqual(p.head(), base)
        p.pg('land', 'feat-x', check=True)
        self.assertEqual(p.git(p.root, 'rev-list', '--parents', '-1', 'HEAD').stdout.split()[1:], [base, tip])
        self.assertEqual(Path(p.path('x/change.txt')).read_text(), 'local\n')
        self.assertFalse(worktree.exists())
        self.assertEqual(p.step_state('feat-x'), 'live')
        self.assertIn('name: feat-x', p.read_plan('steps/done/feat-x.md'))

    def test_远端没有主干时保留远端步分支(self):
        p = self.p
        p.init_layout()
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:refs/heads/feat-x')
        p.git(p.remote, 'update-ref', '-d', 'refs/heads/main')
        p.git(p.root, 'update-ref', '-d', 'refs/remotes/origin/main')
        base = p.head()
        p.git(p.root, 'checkout', '-qb', 'idle')
        p.write('README.md', '共享检出里另一分支的改动\n')
        main_checkout = Path(p.tmp, 'other-main')
        worktree = Path(p.tmp, 'external-step')
        p.git(p.root, 'worktree', 'add', '-q', main_checkout, 'main')
        p.git(p.root, 'worktree', 'add', '-qb', 'feat-x', worktree, 'main')
        edit = p.commit(worktree, 'x/change.txt', 'linked\n', 'feat: change')
        self.assertEqual(edit.returncode, 0, edit.stderr)

        p.pg('land', 'feat-x', check=True)
        self.assertEqual(p.head(), base)
        self.assertEqual(Path(p.path('README.md')).read_text(), '共享检出里另一分支的改动\n')
        self.assertEqual((main_checkout / 'x/change.txt').read_text(), 'linked\n')
        self.assertFalse(p.remote_has('refs/heads/main'))
        self.assertTrue(p.remote_has('refs/heads/feat-x'))
        p.git(p.root, 'worktree', 'remove', worktree)
        p.pg('plan', 'tidy', check=True)
        self.assertFalse(p.git(p.root, 'branch', '--list', 'feat-x').stdout.strip())

        main_tip = p.head(main_checkout)
        p.git(p.root, 'worktree', 'remove', main_checkout)
        p.git(p.root, 'worktree', 'add', '-qb', 'feat-y', worktree, 'main')
        edit = p.commit(worktree, 'y/change.txt', 'free\n', 'feat: change')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        tip = p.head(worktree)
        p.pg('land', 'feat-y', check=True)
        self.assertEqual(p.git(p.root, 'rev-list', '--parents', '-1', 'main').stdout.split()[1:], [main_tip, tip])
        self.assertEqual(p.head(), base)

    def test_零提交的领活提示(self):
        p = self.p
        unborn = Path(p.tmp, 'unborn')
        p.allow_stub('claude')
        p.git(p.tmp, 'init', '-qb', 'trunk', unborn)
        p.pg('plan', 'init', cwd=unborn, check=True)
        result = p.pg('take', cwd=unborn)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('.gitignore', result.stderr)
        self.assertIn('初始提交', result.stderr)
        row, = json.loads(p.pg('groups', '--layers', check=True).stdout)['projects']
        self.assertIs(row['zero_commit'], True)
