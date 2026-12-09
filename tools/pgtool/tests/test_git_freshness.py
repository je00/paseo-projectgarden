# -*- coding: utf-8 -*-
"""一次 pg 进程里先取数、再走写命令，核对之后读到的事实。"""
import json
from pathlib import Path
import unittest
import uuid

from harness import Project, layout_files, step_file


class GitFreshness(unittest.TestCase):
    def setUp(self):
        self.project = Project()
        self.addCleanup(self.project.close)

    def test_接入后立即认得新写的本地项目键(self):
        p = self.project
        p.git(p.root, 'remote', 'remove', 'origin')
        p.write('shared-config', f'[pg]\nprojectid = {uuid.uuid4()}\n', root=p.tmp)
        p.git(p.root, 'config', 'include.path', str(Path(p.tmp, 'shared-config')))
        result = p.py("""
from pgtool import plancommand, planstore

assert planstore.git_identity().key is None
config = plancommand.bootstrap()
print(planstore.git_identity().key)
print(planstore.project_for_config(config).key)
""", check=True)
        identity, registered = result.stdout.splitlines()[-2:]
        self.assertTrue(identity.startswith('local:'), identity)
        self.assertEqual(identity, registered)

    def test_领活接手和暂停后可读到新的副本和配置(self):
        p = self.project
        p.init_layout(hooks=True)
        p.git(p.root, 'config', 'branch.feat-x.codexsession', 'old')
        result = p.py("""
import json
from pgtool import core, planstore, take

core.load_config(planstore.find_project().config)

def show():
    tree = next(iter(core.worktrees()), {})
    cfg = planstore.code_config(core.ROOT)
    print('STATE', json.dumps([tree.get('branch'), tree.get('line'), tree.get('claudesession'),
                               cfg.last('branch.feat-x.codexsession')]))

show()
take.take(['feat-x', '--provider', 'claude'])
show()
take.start(['接手', 'feat-x', '--provider', 'sample'])
show()
take.pause(['feat-x', '--why', '等下一轮'])
show()
""", env={'CLAUDE_CODE_SESSION_ID': 'sample-freshness'}, check=True)
        self.assertEqual([json.loads(line[6:]) for line in result.stdout.splitlines() if line.startswith('STATE ')], [
            [None, None, None, 'old'],
            ['feat-x', '做一件事', 'sample-freshness', ''],
            ['feat-x', '接手', '', ''],
            [None, None, None, ''],
        ])

    def test_取远端后按新主干识别没有扩展名的文件(self):
        p = self.project
        files = layout_files()
        files['steps/feat-y.md'] = step_file('feat-y', '另一件', req='first', scope=['sample', 'example.dir', 'missing'])
        p.init_layout(files, hooks=True)
        old = p.head()
        writer = Path(p.tmp, 'writer')
        p.git(p.tmp, 'clone', '-q', p.remote, writer)
        p.write('sample', '文件\n', root=writer)
        p.write('example.dir/content', '目录\n', root=writer)
        p.git(writer, 'add', '-A')
        p.git(writer, 'commit', '-qm', 'feat: 新增文件和目录')
        p.git(writer, 'push', '-q', 'origin', 'main')
        result = p.py("""
from pgtool import core, planstore, take

core.load_config(planstore.find_project().config)
print(core.git_repos(use_mirror=False)['proj']['head'])
take.show_next(['--json'])
""", check=True)
        before, _, payload = result.stdout.partition('\n')
        self.assertEqual(before, old)
        step = next(x for x in json.loads(payload)['queue'] if x['step'] == 'feat-y')
        self.assertEqual(step['scope'], ['sample', 'example.dir/', 'missing/'])

    def test_合并推送和清理后立即认到新主干(self):
        p = self.project
        p.init_layout(hooks=True)
        p.pg('take', 'feat-x', check=True)
        wt = Path(p.home, '.cache/projectgarden/测试项目/proj-feat-x')
        p.write('x/change', '改动\n', root=wt)
        p.git(wt, 'add', '-A')
        p.git(wt, 'commit', '-qm', 'feat: 完成一步')
        result = p.py(f"""
import json
from pgtool import core, land, planstore

core.load_config(planstore.find_project().config)
print('BEFORE', core.git_repos(use_mirror=False)['proj']['head'])
assert planstore.git_identity({str(wt)!r})
land.main(['feat-x'])
repo = core.git_repos(use_mirror=False)['proj']
print('AFTER', json.dumps([repo['head'], repo['merge_of']['feat-x'], core.worktrees(),
                           planstore.git_identity({str(wt)!r}) is None]))
""", check=True)
        before = next(line[7:] for line in result.stdout.splitlines() if line.startswith('BEFORE '))
        head, merged, trees, removed = json.loads(result.stdout.splitlines()[-1][6:])
        self.assertNotEqual(head, before)
        self.assertEqual(head, merged)
        self.assertEqual(trees, [])
        self.assertTrue(removed)

    def test_装钩子后立即能检查新钩子及其路径(self):
        p = self.project
        p.init_layout(hooks=True)
        Path(p.path('.git/hooks/pre-commit')).unlink()
        result = p.py("""
import json
import subprocess
from pgtool import core, hooks, planstore

core.load_config(planstore.find_project().config)
wants = hooks.project_wants()
print(json.dumps([entry[2] for entry in hooks.problems(wants)]))
subprocess.run(['git', 'config', 'core.hooksPath', '~/.hooks'], check=True)
hooks.fix(wants)
print(json.dumps([(entry[2], entry[3]) for entry in hooks.problems(wants)]))
""", check=True)
        before, after = map(json.loads, result.stdout.splitlines())
        self.assertEqual(before, ['missing'])
        self.assertEqual(after, [['bypassed', str(Path(p.home, '.hooks'))]])
