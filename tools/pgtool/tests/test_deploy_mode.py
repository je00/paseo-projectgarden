# -*- coding: utf-8 -*-
"""在临时项目里照上线方式的命令样例跑配置、查看和接入。"""
import json
from pathlib import Path
import unittest

from harness import Project
from test_spec import load


class DeployModeCommand(unittest.TestCase):
    def setUp(self):
        self.project = Project()
        self.addCleanup(self.project.close)


    def test_照样例配和查看上线方式(self):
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
        for title in ('上线前查什么', '怎么上', '怎么验证', '怎么回退'):
            self.assertIn(f'「{title}」没有正文', result.stderr)
        self.assertEqual(self.config.read_bytes(), before)
        filled = '\n'.join(line + '\n\n步骤说明。' if line.startswith('## ') else line
                           for line in template.split('\n'))
        p.write('DEPLOY.md', filled)
        p.pg('deploy', 'mode', 'set', 'manual', check=True)
        self.assertEqual(json.loads(self.config.read_text())['deploy'], {'manual': True})
        self.assertIn('main：手工', p.pg('deploy', 'mode', 'show', check=True).stdout)

    def test_接入默认不上线_重复接入保留新设置(self):
        p = self.project
        p.pg('init', '--name', '样例项目', check=True)
        config = Path(p.plan_path('config.json'))
        self.assertEqual(json.loads(config.read_text())['deploy'], True)
        self.assertIn('main：不上线', p.pg('deploy', 'mode', 'show', check=True).stdout)

        p.pg('deploy', 'mode', 'set', 'auto', '--command', 'make release', check=True)
        self.assertEqual(json.loads(config.read_text()), {
            'name': '样例项目', 'language': 'zh', 'deploy': {'with': 'main'},
            'repos': [{'name': 'main', 'path': '.', 'deploy': 'make release'}],
        })
        before = config.read_bytes()
        p.pg('init', check=True)
        self.assertEqual(config.read_bytes(), before)
        self.assertIn('main：自动', p.pg('deploy', 'mode', 'show', check=True).stdout)
