# -*- coding: utf-8 -*-
"""在临时项目里照部署方式的命令样例跑配置、查看和接入。"""
import json
from pathlib import Path
import unittest

from harness import Project
from test_spec import load


class DeployModeCommand(unittest.TestCase):
    def setUp(self):
        self.project = Project()
        self.addCleanup(self.project.close)


    def test_照样例配和查看部署方式(self):
        p = self.project
        fixture = load('deploy-mode-commands.json')
        expected = fixture['config']
        p.init_layout({}, **expected)
        self.config = Path(p.plan_path('config.json'))
        for case in fixture['cases']:
            with self.subTest(case['why']):
                for path, body in case.get('manuals', {}).items():
                    p.write(path, body)
                before = self.config.read_bytes()
                output = p.pg('deploy', 'mode', *case['args'])
                printed = output.stdout + output.stderr
                self.assertEqual(output.returncode, case['code'], printed)
                for line in case['output']:
                    self.assertIn(line, printed)
                if 'deploy' in case:
                    if '--repo' in case['args']:
                        repo = case['args'][case['args'].index('--repo') + 1]
                        row = next(r for r in expected['repos'] if repo in (r['name'], r.get('label')))
                        row['deploy'] = case['deploy']
                    else:
                        expected['deploy'] = case['deploy']
                    if 'deploy_scope' in case:
                        (row if '--repo' in case['args'] else expected)['deploy_scope'] = case['deploy_scope']
                    if 'command_repo' in case:
                        name, command = case['command_repo']
                        next(r for r in expected['repos'] if r['name'] == name)['deploy'] = command
                    self.assertEqual(json.loads(self.config.read_text()), expected)
                else:
                    self.assertEqual(self.config.read_bytes(), before)
        self.assertFalse(any(Path(p.path(repo, file)).exists()
                             for repo in ('.', 'web') for file in ('ran-deploy', 'ran-new-deploy')))

    def test_生成的空模板能引导补齐而且不会当作已经填好(self):
        p = self.project
        fixture = load('deploy-mode-commands.json')
        self.assertEqual(p.pg('deploy', 'mode', 'template', check=True).stdout, fixture['template'])
        self.assertEqual(p.pg('deploy', 'mode', 'template', env={'PG_LANG': 'en'}, check=True).stdout,
                         fixture['template_en'])
        for lang, key in [('en', 'release_template_en'), ('zh', 'release_template')]:
            result = p.pg('release', 'mode', 'template', env={'PG_LANG': lang}, check=True)
            self.assertEqual(result.stdout, fixture[key])
        self.assertFalse(Path(p.env['PASEO_HOME']).exists())
        p.pg('init', '--language', 'en', check=True)
        template = p.pg('deploy', 'mode', 'template', check=True).stdout
        self.assertEqual(template, fixture['template_en'])
        self.config = Path(p.plan_path('config.json'))
        before = self.config.read_bytes()
        p.write('DEPLOY.md', template)
        result = p.pg('deploy', 'mode', 'set', 'manual')
        self.assertEqual(result.returncode, 2)
        for title in ('部署前查什么', '怎么部署', '怎么验证', '怎么回退'):
            self.assertIn(f'「{title}」没有正文', result.stderr)
        self.assertEqual(self.config.read_bytes(), before)
        filled = '\n'.join(line + '\n\n步骤说明。' if line.startswith('## ') else line
                           for line in template.split('\n'))
        p.write('DEPLOY.md', filled)
        p.pg('deploy', 'mode', 'set', 'manual', check=True)
        self.assertEqual(json.loads(self.config.read_text())['deploy'], {'manual': True})
        self.assertIn('main：手工', p.pg('deploy', 'mode', 'show', check=True).stdout)

    def test_接入默认不部署_重复接入保留新设置(self):
        p = self.project
        p.pg('init', '--name', '样例项目', check=True)
        config = Path(p.plan_path('config.json'))
        self.assertEqual(json.loads(config.read_text())['deploy'], True)
        self.assertIn('main：不部署', p.pg('deploy', 'mode', 'show', check=True).stdout)

        p.pg('deploy', 'mode', 'set', 'auto', '--command', 'make release', check=True)
        self.assertEqual(json.loads(config.read_text()), {
            'name': '样例项目', 'language': 'zh', 'deploy': {'with': 'main'},
            'repos': [{'name': 'main', 'path': '.', 'deploy': 'make release'}],
        })
        before = config.read_bytes()
        p.pg('init', check=True)
        self.assertEqual(config.read_bytes(), before)
        self.assertIn('main：自动', p.pg('deploy', 'mode', 'show', check=True).stdout)

    def test_scoped_deployment_and_external_releases(self):
        from harness import plan_file, req_file, step_file

        p = self.project
        p.init_layout({'PLAN.md': plan_file(['shop']), 'requirements/shop.md': req_file('shop', 'Shop'),
                       'steps/cart.md': step_file('cart', 'Cart', req='shop', scope=['cart/'])},
                      repos=[{'name': 'app', 'path': '.', 'deploy': 'true'}])
        run = lambda *args: p.pg(*args, check=True).stdout
        config = Path(p.plan_path('config.json'))
        before = config.read_text()
        config.write_text(json.dumps(dict(json.loads(before), release={'mode': 'manual'})))
        self.assertNotEqual(p.pg('plan', 'push', 'config.json').returncode, 0)
        config.write_text(before)
        self.assertEqual(p.pg('release', 'mode', 'set', 'manual').returncode, 2)
        p.write('RELEASE.md', load('release-guide.json')[0]['text'])
        run('release', 'mode', 'set', 'manual')
        p.write('RELEASE.md', '## Preparation')
        self.assertIn('发布前查什么', run('release', 'mode', 'show'))
        self.assertEqual(p.pg('release').returncode, 2)
        run('release', 'target', 'set', 'api', '--prefix', 'api-v', '--path', 'cart/')
        run('release', 'target', 'set', 'ui', '--prefix', 'ui-v', '--path', '**/*.js', '--primary')
        self.assertIn('ui-v', run('release', 'mode', 'show'))
        self.assertEqual(p.pg('release', 'target', 'set', 'bad', '--prefix', 'ui-v1').returncode, 2)
        p.git(p.root, 'checkout', '-qb', 'cart')
        p.commit(p.root, 'cart/index.js', 'export default 1', 'feat: cart\n\nStep: cart')
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'cart')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        inventory = lambda: json.loads(run('release', 'status', '--json'))['repos'][0]
        info = inventory()
        self.assertEqual(len(info['guide_problems']), 4)
        self.assertFalse(info['stale'])
        self.assertEqual([r['target'] for r in info['targets']], ['api', 'ui'])
        api = info['targets'][0]
        self.assertEqual(api['steps'], [dict(step='cart', name='Cart', req='shop', req_name='Shop', awaiting='deploy')])
        self.assertEqual((api['draft'][0]['req'], api['bump']), ('shop', 'minor'))
        self.assertIn('还没部署验证', run('release', 'status'))
        run('deploy', 'mode', 'set', 'auto', '--command', 'true', '--local')
        run('deploy')
        self.assertTrue(Path(p.state_path('deploys.json')).is_file())
        self.assertFalse(p.git(p.root, 'for-each-ref', 'refs/tags/deploy/', 'refs/pg/deploy/').stdout)
        self.assertFalse(p.git(p.root, 'ls-remote', 'origin', 'refs/tags/deploy/*', 'refs/pg/deploy/*').stdout)
        board = lambda: json.loads(run('groups', '--layers'))
        info = board()
        self.assertEqual(info['overview']['waiting_count'], 0)
        self.assertEqual(info['rows'][0]['stage'], 'release')
        detail = json.loads(run('step-data', 'cart'))
        self.assertEqual([s['state'] for s in detail['track']][-3:], ['merged', 'deployed', 'live'])
        self.assertTrue(detail['deployed_on'])
        self.assertIsNone(detail['released_on'])
        details = info['project_details'][0]
        self.assertEqual(details['deploy_list']['total'], 0)
        self.assertEqual(details['release_list']['total'], 1)
        self.assertEqual(details['requirements'][0]['steps'][0]['state'], 'deployed')
        self.assertEqual(inventory()['targets'][0]['steps'][0]['awaiting'], 'release')
        for tag in ('api-v1', 'ui-v2-rc.1'):
            p.git(p.root, 'tag', tag)
        run('plan', 'tidy')
        self.assertTrue(Path(p.plan_path('steps/cart.md')).is_file())
        p.git(p.remote, 'tag', 'deploy/20261001-1200Z', 'main^')
        p.git(p.remote, 'tag', '-a', 'ui-v2', '-m', 'Final', 'main')
        run('refresh')
        self.assertEqual(board()['rows'][0]['version'], 'v2')
        self.assertTrue(Path(p.plan_path('steps/cart.md')).is_file())
        self.assertFalse(p.git(p.root, 'tag', '--list', 'ui-v2').stdout)
        self.assertEqual({r['tag'] for r in json.loads(run('project-data'))['releases']}, {'api-v1', 'ui-v2'})
        run('release', '--mark', 'ui-v2')
        self.assertTrue(Path(p.plan_path('steps/cart.md')).is_file())
        api, ui = inventory()['targets']
        self.assertTrue(api['changed'])
        self.assertFalse(ui['changed'])
        self.assertEqual(ui['base'], p.head())
        p.git(p.root, 'push', '-q', 'origin', 'api-v1')
        run('plan', 'tidy')
        self.assertTrue(Path(p.plan_path('steps/done/cart.md')).is_file())
        info = board()
        self.assertEqual(info['rows'][0]['version'], 'v2')
        req = info['project_details'][0]['requirements'][0]
        self.assertEqual([r['tag'] for r in req['releases']], ['api-v1', 'ui-v2'])
        self.assertEqual(req['version'], 'v2')
        self.assertTrue(p.git(p.root, 'tag', '--list', 'ui-v2').stdout)
        self.assertFalse(p.git(p.root, 'tag', '--list', 'deploy/*').stdout)
        p.git(p.remote, 'tag', '-d', 'deploy/20261001-1200Z')
        run('deploy', 'mode', 'set', 'auto', '--command', 'true', '--shared')
        p.commit(p.root, 'notes', 'change', 'docs: change')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        run('deploy')
        self.assertIn('refs/pg/deploy/', p.git(p.root, 'ls-remote', 'origin', 'refs/pg/deploy/*').stdout)
        self.assertFalse(p.git(p.root, 'ls-remote', '--tags', 'origin', 'deploy/*').stdout)


    def test_automatic_release_checks_remote_tags(self):
        p = self.project
        command = ('test "$(git rev-parse HEAD)" = {commit} && cd {root} && '
                   'if git tag -l v1.0.0 | grep -q .; then git commit --allow-empty -qm "chore(release): app 1.0.1" '
                   '&& git tag v1.0.1 && git push origin main v1.0.1; else git tag v1.0.0; fi')
        p.init_layout(repos=[{'name': 'app', 'path': '.'}], deploy=True, release={'mode': 'auto', 'command': command})
        p.git(p.root, 'checkout', '-qb', 'feat-x')
        p.commit(p.root, 'x/item', 'x', 'fix: item\n\nStep: A1')
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'feat-x')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        logs = Path(p.state_path('release-logs'))
        for case in load('deploy-mode-commands.json')['release_cases']:
            with self.subTest(case=case):
                r = p.pg('release', *case['args'])
                self.assertEqual(r.returncode, case['code'], r.stdout + r.stderr)
                for word in case['output']:
                    self.assertIn(word, r.stdout + r.stderr)
                self.assertEqual(len(list(logs.glob('app-*.log'))), case['logs'])
                if case['args'] == ['--dry-run']:
                    self.assertFalse(p.state_path('land-app.lock').exists())
                    self.assertFalse(logs.exists())
                self.assertEqual(Path(p.plan_path('steps/done/feat-x.md')).is_file(), case.get('archived', False))

    def test_release_recovers_from_failed_command_and_rejects_conflicts(self):
        p = self.project
        command = 'git tag -a v1.2.3 -m Final && git push origin v1.2.3 && echo failed && exit 7'
        p.init_layout(repos=[{'name': 'app', 'path': '.'}], deploy=True, release={'mode': 'auto', 'command': command})
        git = lambda *args: p.git(p.root, *args).stdout.strip()
        git('checkout', '-qb', 'feat-x')
        p.commit(p.root, 'x/file', 'x', 'feat: item\n\nStep: A1')
        git('tag', 'v9.0.0')
        git('push', '-q', 'origin', 'v9.0.0')
        git('checkout', '-q', 'main')
        info = lambda: json.loads(p.pg('release', 'status', '--json', check=True).stdout)['repos'][0]
        self.assertIsNone(info()['targets'][0]['base'])
        self.assertEqual(p.pg('release', '--mark', 'v9.0.0').returncode, 2)
        git('merge', '--no-ff', '-q', 'feat-x')
        p.commit(p.root, 'notes', 'updated', 'docs: details')
        git('push', '-q', 'origin', 'main')
        result = p.pg('release')
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('v1.2.3', result.stderr)
        self.assertIn('--mark', result.stderr)
        log, = p.state_path('release-logs').glob('*.log')
        self.assertIn('failed', log.read_text())
        self.assertTrue(Path(p.plan_path('steps/feat-x.md')).exists())
        git('tag', '-f', 'v1.2.3', 'HEAD^')
        conflict = p.pg('release', '--mark', 'v1.2.3')
        self.assertEqual(conflict.returncode, 2)
        for ref in ('HEAD', 'HEAD^'):
            self.assertIn(git('rev-parse', ref), conflict.stderr)
        self.assertEqual(git('rev-parse', 'v1.2.3'), git('rev-parse', 'HEAD^'))
        git('tag', '-d', 'v1.2.3')
        p.pg('release', '--mark', 'v1.2.3', check=True)
        self.assertTrue(Path(p.plan_path('steps/done/feat-x.md')).exists())
        git('remote', 'set-url', 'origin', p.path('offline'))
        self.assertTrue(info()['stale'])
        self.assertEqual(p.pg('release', '--mark', 'v1.2.3').returncode, 3)
