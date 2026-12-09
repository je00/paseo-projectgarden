# -*- coding: utf-8 -*-
"""只读命令与 status 共用步骤格和记号；Step trailer 继续识别迁移的别名。"""
from contextlib import redirect_stderr
from io import StringIO
import json
import os
from pathlib import Path
import unittest

from harness import Project, inbox_file, step_file
from test_spec import load
from pgtool import layout, query


def js(p, *args):
    return json.loads(p.pg(*args, '--json', check=True).stdout)


class StepFilters(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sample = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/sample'
        cls.project = {'layout': layout.from_files(layout.read_dir(sample)), 'no_deploy': False}
        cls.rows = [
            dict(step=step, state=state, req=req, kind=kind, in_done=state == 'live')
            for step, state, req, kind in (
                ('login-page', 'in-progress', 'shop-login', 'req'),
                ('onboarding-copy', 'live', 'onboarding', 'req'),
                ('typo-fix', 'ready', None, 'fix'),
                ('dark-mode', 'candidate', None, 'candidate'),
                ('reports-export', 'ready', 'reports', 'req'),
            )
        ]

    def test_按状态归档和类别筛选(self):
        for options, expected in [({'state': '已开工'}, 'login-page'), ({'state': '已上线'}, 'onboarding-copy'),
                                  ({'done': True}, 'onboarding-copy'), ({'fix': True}, 'typo-fix'),
                                  ({'candidate': True}, 'dark-mode'), ({'state': 'candidate'}, 'dark-mode')]:
            with self.subTest(options=options):
                self.assertEqual([r['step'] for r in query.pick(self.rows, options, self.project)], [expected])

    def test_退役的状态不再接受(self):
        for label in ('待细化', '待开工', '进行中'):
            with self.subTest(label=label), redirect_stderr(StringIO()), self.assertRaises(SystemExit) as refused:
                list(query.pick(self.rows, {'state': label}, self.project))
            self.assertEqual(refused.exception.code, 2)


class Commands(unittest.TestCase):
    def prepare_login_attachments(self, p, login_page):
        source = Path(p.tmp, 'source.png')
        image = b'\x89PNG\r\n\x1a\n\x00\xff'
        source.write_bytes(image)
        missing = load('attachments.json')['commands']['missing']
        self.assertEqual(json.loads(p.pg(*missing['args'], check=True).stdout), missing['expect'])

        before = p.head(p.plan_path())
        p.pg('attach', 'draft', 'add', '--step', 'login-page', str(source), check=True)
        draft, = js(p, 'attach', 'draft', 'list')['attachments']
        self.assertEqual(draft['path'], 'draft:steps/login-page/source.png')
        self.assertEqual(p.head(p.plan_path()), before)
        self.assertEqual(js(p, 'attach', 'list'), {'attachments': [], 'total_bytes': 0})

        path = 'steps/login-page.md'
        p.write_plan(path, login_page)
        p.pg('plan', 'push', path, check=True)
        p.pg('attach', 'promote', draft['path'], check=True)
        p.pg('attach', 'add', '--req', 'shop-login', str(source), check=True)
        formal = 'assets/steps/login-page/source.png'
        row, removed_draft = js(p, 'attach', 'show', formal, draft['path'])
        self.assertEqual((row['path'], row['digest'], row['size'], row['kind'], row['mime']),
                         (formal, draft['digest'], len(image), 'image', 'image/png'))
        self.assertEqual(removed_draft, {'path': draft['path'], 'found': False})

        absolute = Path(p.pg('attach', 'path', formal, check=True).stdout.strip())
        self.assertEqual(absolute, Path(p.plan_path(formal)))
        absolute.write_bytes(image + b' working copy')
        exported = Path(p.tmp, 'export.png')
        p.pg('attach', 'show', formal, '--out', str(exported), check=True)
        self.assertEqual(exported.read_bytes(), image)
        self.assertEqual(p.pg('attach', 'path', formal).returncode, 2)
        absolute.write_bytes(image)

    def check_login_attachment_metadata(self, p, shown):
        listed = js(p, 'attach', 'list', '--step', 'login-page')
        self.assertEqual(shown['attachments'], listed['attachments'])
        details = json.loads(p.pg('step-data', 'login-page', check=True).stdout)
        self.assertEqual(details['req_attachments'], listed['req_attachments'])
        self.assertEqual(js(p, 'req', 'show', 'shop-login')['attachments'], listed['req_attachments'])
        self.assertIn(listed['attachments'][0]['path'], p.pg('brief', '--step', 'login-page', check=True).stdout)
        board = json.loads(p.pg('groups', '--layers', check=True).stdout)['project_details'][0]['requirements'][0]
        self.assertEqual(board['attachments'], listed['req_attachments'])
        self.assertEqual(next(step for step in board['steps'] if step['step'] == 'login-page')['attachments'],
                         listed['attachments'])

    def test_查步_需求_待办和短名别名(self):
        sample = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/sample'
        files = {str(f.relative_to(sample)): f.read_text(encoding='utf-8') for f in sample.rglob('*.md')}
        login_page = files.pop('steps/login-page.md')
        p = Project.with_layout(files, repos=[{'name': 'proj', 'label': 'app', 'path': '.'}, {'name': 'ops', 'path': 'ops'}])
        self.addCleanup(p.close)
        self.prepare_login_attachments(p, login_page)
        p.pg('take', 'login-page', check=True)
        tree = os.path.join(p.home, '.cache/projectgarden/测试项目/proj-login-page')
        r = p.commit(tree, 'x.txt', 'x\n', 'feat: 改登录页\n\nStep: 12, login-page')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        p.git(tree, 'push', '-q', 'origin', 'login-page')
        p.pg('inbox', 'done', 'renew-domain', '--text', '续好了', check=True)

        rows = js(p, 'step', 'list', '--all')
        status = p.status()
        every = {s['step']: (s['state'], s['mark']) for s in rows}
        flat = [s for b in status['requirements'] for s in b['steps']] + status['standalone_steps']
        self.assertEqual(every, {s['step']: (s['state'], s['mark']) for s in flat})
        self.assertEqual(every['login-page'], ('in-progress', 'paused'))
        for args, wanted in [(['--grep', '12'], ['login-page']), (['--req', '报表'], ['reports-export'])]:
            with self.subTest(args=args):
                self.assertEqual([s['step'] for s in js(p, 'step', 'list', *args)], wanted)
        bad_state = p.pg('step', 'list', '--state', '快好了')
        self.assertEqual(bad_state.returncode, 2)
        self.assertIn('候选', bad_state.stderr)
        self.assertEqual(p.pg('step', 'list', '--idea').returncode, 2)
        self.assertNotIn(' 别名', p.pg('step', 'list', check=True).stdout.splitlines()[0])
        shown = js(p, 'step', 'show', '12')
        self.check_login_attachment_metadata(p, shown)
        self.assertEqual((shown['step'], shown['path']), ('login-page', p.plan_path('steps/login-page.md')))
        self.assertIn('## 验收标准', shown['body'])
        self.assertIn('  状态  已开工 · 已暂停', p.pg('step', 'show', '12', check=True).stdout)
        archived = p.pg('step', 'show', 'onboarding-copy', check=True)
        self.assertNotIn('  分支  ', archived.stdout)
        self.assertEqual(js(p, 'step', 'show', 'onboarding-copy')['branches'], [])
        self.assertEqual([x['subject'] for x in shown['recent_commits']], ['feat: 改登录页'])
        partial = p.pg('step', 'show', '登录', '--json')
        self.assertEqual(partial.returncode, 2)
        self.assertIn('login-page', [s['step'] for s in json.loads(partial.stdout)['candidates']])
        reqs = js(p, 'req', 'list')
        self.assertEqual([s['req'] for s in reqs[:3]], ['shop-login', 'checkout', 'reports'])
        self.assertEqual(reqs[0]['state'], 'in-development')
        self.assertEqual(reqs[1]['state'], 'to-clarify')
        self.assertTrue(all(not {'on', 'queued'} & r.keys() for r in reqs))
        self.assertTrue(all('order' not in r for r in status['requirements']))
        self.assertIn('待澄清', p.pg('req', 'list', check=True).stdout)
        self.assertEqual(reqs[-1]['state'], 'live')
        pending = js(p, 'inbox', 'list', '--pending')
        self.assertEqual([(o['prompt'], o['blocks']) for o in pending],
                         [('给测试账号开短信权限', ['login-api']), ('定结账要不要游客模式', ['checkout'])])
        resolved = js(p, 'inbox', 'show', 'renew-domain')
        self.assertEqual((resolved['state'], resolved['response']), ('resolved', '续好了'))

    def test_收口步的同名分支在本地仍可查到(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/done/finished.md': step_file('finished', '已上线的步', done='2026-11-10')})
        p.git(p.root, 'branch', 'finished')
        shown = js(p, 'step', 'show', 'finished')
        self.assertEqual(shown['branches'], [{'repo': 'proj', 'branch': 'finished', 'state': 'doing'}])

    def test_看板计划提示的路径和命令行一致(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({})
        path = p.plan_path('steps/unfinished.md')
        p.write_plan('steps/unfinished.md', '还没写属性。\n')
        self.assertIn(path, p.pg('plan', 'check').stdout)
        self.assertTrue(any(s.startswith(path + '（no-props）') for s in p.stale()))

    def test_刚合并的步不经_status_就显示已合并(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/update.md': step_file('update', '改代码', scope=['src/'])})
        p.py('from pgtool import core as C; C.load_config(%r); C.fetch_once()' % p.plan_path('config.json'), check=True)
        self.assertEqual(js(p, 'step', 'show', 'update')['state'], 'ready')
        taken = p.pg('take', 'update', check=True)
        tree = os.path.join(p.home, '.cache/projectgarden/测试项目/proj-update')
        self.assertEqual(p.commit(tree, 'src/item', '改动\n', 'fix: 改代码').returncode, 0)
        p.pg('land', cwd=tree, check=True)
        self.assertEqual([s['state'] for s in js(p, 'step', 'list')], ['merged'])
        self.assertEqual(js(p, 'step', 'show', 'update')['state'], 'merged')
        self.assertRegex(p.pg('step', 'list', '--state', 'Merged', env={'PG_LANG': 'en'}, check=True).stdout,
                         r'改代码\s+Merged')
        self.assertIn('方案页：' + p.plan_path('steps/update.md'), taken.stdout)

    def test_多个仓库分别有部署标记才算已上线(self):
        p, other = Project(), Project()
        self.addCleanup(p.close)
        self.addCleanup(other.close)
        p.init_layout({'steps/sync.md': step_file('sync', '同步两个仓库', kind='fix', scope=['README.md', '任务:README.md'],
                                                  repos=['网站', '任务'])},
                      repos=[{'name': 'proj', 'path': '.', 'label': '网站'},
                             {'name': 'jobs', 'path': os.path.relpath(other.root, p.root), 'label': '任务'}])
        p.pg('take', 'sync', check=True)

        def merge(pr, name):
            tree = os.path.join(p.home, '.cache/projectgarden/测试项目/%s-sync' % name)
            result = p.commit(tree, 'feature.txt', '一行\n', 'feat: 加一步')
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            p.git(pr.root, 'merge', '-q', '--no-ff', 'sync')
            p.git(pr.root, 'push', '-q', 'origin', 'HEAD:main')

        def tag(pr):
            name = 'deploy/20990101-1200'
            pr.git(pr.root, 'tag', name)
            pr.git(pr.root, 'push', '-q', 'origin', name)

        state = lambda: js(p, 'step', 'show', 'sync')['state']
        merge(p, 'proj')
        self.assertEqual(state(), 'in-progress')
        merge(other, 'jobs')
        tag(p)
        self.assertEqual(state(), 'merged')
        tag(other)
        self.assertEqual(state(), 'live')
        self.assertEqual(js(p, 'step', 'list', '--done'), [])

    def test_查格式用正文_不需要暂存(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        p.write_plan('inbox/check.md', inbox_file('check', '确认事项', ['missing']))
        result = p.pg('plan', 'check', '--json')
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn({'code': 'inbox-blocks', 'path': 'inbox/check.md', 'level': 'red'}, json.loads(result.stdout)['findings'])


class CommandHelp(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = Project()
        cls.addClassCleanup(cls.p.close)
        cls.p.init_layout({})

    def test_布局和领活命令的帮助不依赖项目(self):
        bare = Project()
        self.addCleanup(bare.close)
        both = {'take': '--provider', 'req confirm': 'confirm', 'step detail': 'detail',
                'step list': None, 'inbox list': 'list'}
        unconfigured = (
            'req list', 'req add', 'req order', 'req rename', 'req who',
            'step show', 'step add', 'step scope', 'step repos', 'step unbranch', 'step move', 'step triage', 'step rename', 'step rm',
            'inbox add', 'inbox rm', 'plan check', 'plan tidy',
        )
        for configured in (False, True):
            p = self.p if configured else bare
            commands = tuple(both) if configured else (*both, *unconfigured)
            for command in commands:
                with self.subTest(configured=configured, command=command):
                    result = p.pg(*command.split(), '--help')
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    prefix = '用法：pg ' if command in both else 'pg '
                    self.assertIn(prefix + command, result.stdout)
                    if hint := both.get(command):
                        self.assertIn(hint, result.stdout)

    def test_未知命令提示用法(self):
        for args, stream, hint in (
            (('no-such-command',), 'stdout', 'pg 是 Project Garden 的命令行'),
            (('plan', 'no-such-subcommand', '--help'), 'stderr', 'pg plan check'),
            (('plan', 'no-such-subcommand', '--dry-run'), 'stderr', 'pg plan check'),
        ):
            with self.subTest(args=args):
                result = self.p.pg(*args)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn(hint, getattr(result, stream))


if __name__ == '__main__':
    unittest.main()
