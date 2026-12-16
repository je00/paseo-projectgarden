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
        run('release', 'mode', 'set', 'manual')
        run('release', 'target', 'set', 'api', '--prefix', 'api-v', '--path', 'cart/')
        run('release', 'target', 'set', 'ui', '--prefix', 'ui-v', '--path', '**/*.js', '--primary')
        self.assertIn('ui-v', run('release', 'mode', 'show'))
        self.assertEqual(p.pg('release', 'target', 'set', 'bad', '--prefix', 'ui-v1').returncode, 2)
        p.git(p.root, 'checkout', '-qb', 'cart')
        p.commit(p.root, 'cart/index.js', 'export default 1', 'feat: cart')
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'cart')
        p.git(p.root, 'push', '-q', 'origin', 'main')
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
