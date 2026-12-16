"""临时仓库覆盖纯本地的部署标记、检查凭证、审查记录和依赖检出。"""
import json
from pathlib import Path
import shlex
import unittest

from harness import Project


class LocalProject(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)
        self.p.init_layout()

    def refs(self, cwd, *prefixes):
        return self.p.git(cwd, 'for-each-ref', '--format=%(objectname) %(refname)', *prefixes).stdout.splitlines()


class LocalDeploy(LocalProject):
    def test_shared_marker_visible_after_refresh_without_fetching_into_checkout(self):
        p = self.p
        p.config(repos=[{'name': 'proj', 'path': '.', 'deploy': 'true', 'deploy_scope': 'shared'}],
                 release={'mode': 'manual'})
        p.git(p.root, 'switch', '-qc', 'feat-x')
        p.commit(p.root, 'x/price', '100', 'feat: update price')
        p.git(p.root, 'switch', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'feat-x')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        p.git(p.remote, 'update-ref', 'refs/pg/deploy/20261201-1200Z', p.head())
        p.pg('refresh', check=True)
        step = json.loads(p.pg('step-data', 'feat-x', check=True).stdout)
        self.assertEqual((step['state'], step['awaiting']), ('deployed', 'release'))
        self.assertFalse(self.refs(p.root, 'refs/pg/deploy/', 'refs/tags/deploy/'))

    def test_switching_scope_preserves_legacy_history(self):
        p = self.p
        p.config(repos=[{'name': 'proj', 'path': '.', 'deploy': 'true'}])
        for ref in ('refs/tags/deploy/20261101-0012Z', 'refs/pg/deploy/20261102-0012Z'):
            p.git(p.root, 'update-ref', ref, p.head())
        p.pg('deploy', 'mode', 'set', 'auto', '--command', 'true', '--local', check=True)
        for ref in ('refs/tags/deploy/20261101-0012Z', 'refs/pg/deploy/20261102-0012Z'):
            p.git(p.root, 'update-ref', '-d', ref)
        records = json.loads(p.pg('project-data', check=True).stdout)['deploys']
        self.assertEqual([r['ts'] for r in records], [1793578320, 1793491920])
        p.git(p.root, 'tag', 'deploy/20261001-1200Z')
        p.pg('deploy', check=True)
        self.assertFalse(self.refs(p.remote, 'refs/tags/deploy/', 'refs/pg/deploy/'))

    def test_同一组里的本地仓库和远端仓库各自打标记(self):
        p = self.p
        p.git(p.root, 'switch', '-qc', 'feat-x')
        self.assertEqual(p.commit(p.root, 'x/a.txt', '新功能\n', 'feat: 做一件事').returncode, 0)
        p.git(p.root, 'switch', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', '-m', "Merge branch 'feat-x'", 'feat-x')
        top = p.head()
        p.git(p.tmp, 'clone', '-q', p.remote, p.path('api'))
        follower = p.head(p.path('api'))
        p.git(p.root, 'remote', 'remove', 'origin')
        ran = Path(p.tmp, 'deployed')
        command = 'echo {commit} "$(git rev-parse HEAD)" >> ' + shlex.quote(str(ran))
        p.config(repos=[{'name': 'proj', 'path': '.', 'deploy': command},
                        {'name': 'api', 'path': 'api', 'deploy': {'with': 'proj'}}])

        preview = p.pg('deploy', '--dry-run')
        with self.subTest(command='preview'):
            self.assertEqual(preview.returncode, 0, preview.stdout + preview.stderr)
            self.assertIn(top[:8], preview.stdout)
            self.assertIn('做一件事', preview.stdout)
        self.assertFalse(ran.exists())
        self.assertEqual(self.refs(p.root, 'refs/tags/deploy/'), [])
        self.assertEqual(self.refs(p.remote, 'refs/tags/deploy/'), [])

        p.pg('deploy', check=True)
        self.assertEqual([line.split()[0] for line in self.refs(p.root, 'refs/tags/deploy/')], [top])
        self.assertEqual([line.split()[0] for line in self.refs(p.remote, 'refs/tags/deploy/')], [follower])
        self.assertIn('做一件事', p.read_plan('steps/done/feat-x.md'))
        p.pg('deploy', check=True)
        self.assertEqual(ran.read_text(encoding='utf-8').splitlines(), [f'{top} {top}'])

    def test_origin尚无主干时预览和标记使用本地trunk(self):
        p = self.p
        p.git(p.root, 'branch', '-m', 'trunk')
        p.config(gated=['trunk'])
        top = p.head()

        with self.subTest(command='preview'):
            preview = p.pg('deploy', '--mark', top, '--dry-run', check=True)
            self.assertIn(top[:8], preview.stdout)
        self.assertEqual(self.refs(p.root, 'refs/tags/deploy/'), [])
        p.pg('deploy', '--mark', top, check=True)
        before = self.refs(p.root, 'refs/tags/deploy/')
        (tag,) = before
        self.assertRegex(tag, rf'^{top} refs/tags/deploy/\d{{8}}-\d{{4}}Z$')
        p.pg('deploy', '--mark', top, check=True)
        self.assertEqual(self.refs(p.root, 'refs/tags/deploy/'), before)
        self.assertEqual(self.refs(p.remote, 'refs/tags/deploy/'), [])


class LocalRecords(LocalProject):
    def test_origin尚无主干时检查与审查凭证只用本机(self):
        p = self.p
        p.git(p.root, 'branch', '-m', 'trunk')
        p.git(p.root, 'switch', '-qc', 'feature')
        self.assertEqual(p.commit(p.root, 'protected/a.txt', '改动\n', 'feat: 改动').returncode, 0)
        head = p.head()
        p.config(gated=['trunk'], repos=[{'name': 'proj', 'path': '.', 'check': 'true', 'review_paths': ['protected/']}])
        trace = Path(p.tmp, 'git-trace')
        env = {'GIT_TRACE': str(trace)}

        out = p.pg('check', env=env, check=True).stdout
        self.assertIn('还没有审查记录', out)
        p.pg('reviewed', '--by', '审查者', env=env, check=True)
        p.pg('reviewed', '--by', '审查者', env=env, check=True)
        self.assertNotIn('还没有审查记录', p.pg('check', env=env, check=True).stdout)
        local = self.refs(p.root, 'refs/checks/', 'refs/reviews/')
        self.assertIn(f'{head} refs/checks/{head}', local)
        self.assertTrue(any(' refs/checks/stages/' in row for row in local))
        self.assertTrue(any(' refs/reviews/' in row for row in local))
        self.assertEqual(self.refs(p.remote, 'refs/checks/', 'refs/reviews/'), [])
        self.assertNotRegex(trace.read_text(encoding='utf-8'), r'\b(?:ls-remote|push)\b.*refs/(?:checks|reviews)/')


class LocalDependency(LocalProject):
    def test_依赖检出创建和刷新都选本地主干(self):
        p = self.p
        p.git(p.tmp, 'clone', '-q', p.remote, p.path('api'))
        p.git(p.root, 'remote', 'remove', 'origin')
        p.git(p.root, 'branch', '-m', 'trunk')
        p.config(gated=['trunk'], repos=[{'name': 'proj', 'path': '.'},
                                        {'name': 'api', 'path': 'api', 'depends_on': 'proj'}])
        initial = p.head()
        p.git(p.root, 'switch', '-qc', 'scratch')
        config = p.plan_path('config.json')
        script = f'from pgtool import core, deprepos\ncore.load_config({config!r})\n'

        dep = p.py(script + "print(deprepos.ensure('api', 'feature')['path'])", check=True).stdout.strip()
        self.assertEqual(p.head(dep), initial)
        self.assertEqual(p.commit(p.root, 'next.txt', '第二版\n', 'feat: 第二版').returncode, 0)
        advanced = p.head()
        p.git(p.root, 'branch', '-f', 'trunk', advanced)
        p.py(script + "deprepos.ensure('api', 'feature', refresh=True)", check=True)
        self.assertEqual(p.head(dep), advanced)
