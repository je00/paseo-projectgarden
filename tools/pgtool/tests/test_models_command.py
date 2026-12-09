# -*- coding: utf-8 -*-
"""在临时项目里照约定读写模型表。"""
import json
import unittest

from harness import Project
from test_spec import load


class ModelsCommand(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)
        self.config = self.p.data_path('config')
        self.model_list = self.p.data_path('cache', 'model-list.json')
        self.log = self.p.data_path('machine', 'models-log.jsonl')
        self.fixture = load('layout', 'model-commands.json')

    def write(self, name, data):
        path = self.model_list if name == self.model_list.name else self.config / name
        self.p.write(path, json.dumps(data, ensure_ascii=False) + '\n')

    def files(self, pattern):
        roots = (self.config, self.model_list.parent, self.log.parent)
        return {path.name: path.read_bytes() for root in roots for path in root.glob(pattern) if path.is_file()}

    def test_照样例读写模型表(self):
        fixture = self.fixture
        self.p.init_layout(name=fixture['project'])
        self.write('models.json', fixture['default'])
        self.write('model-list.json', fixture['list'])
        tables = {'models.json': fixture['default']}
        history = []
        for case in fixture['cases']:
            with self.subTest(case['why']):
                before = self.files('model*.json*')
                args = case['args']
                if 'changes' in case:
                    args = [*args, json.dumps(case['changes'])]
                stdin = json.dumps(case['input']) if 'input' in case else None
                result = self.p.pg('models', *args, cwd=self.p.tmp, input=stdin,
                                   env={'PG_LANG': case.get('lang', 'zh')})
                self.assertEqual(result.returncode, case.get('code', 0), result.stdout + result.stderr)
                if result.returncode:
                    self.assertEqual(result.stdout, '')
                    for piece in case['stderr']:
                        self.assertIn(piece, result.stderr)
                elif 'expect' in case:
                    shown = json.loads(result.stdout)
                    expect = case['expect']
                    self.assertEqual(shown['project'], expect['project'])
                    name = 'models.%s.json' % shown['project'] if shown['project'] else 'models.json'
                    self.assertEqual(shown['rows'], tables.get(name, {'rows': {}})['rows'])
                    providers = {key: dict(group) for key, group in fixture['list']['providers'].items()}
                    for key, group in providers.items():
                        if key in expect.get('unavailable', []):
                            group['available'] = False
                        if key in expect.get('labels', {}):
                            group['label'] = expect['labels'][key]
                        if key in expect.get('updated_models', {}):
                            group['models'] = expect['updated_models'][key]
                        if 'unavailable' in expect:
                            group['ts'] = shown['model_list'][key]['ts']
                    self.assertEqual(shown['model_list'], providers)
                    for key, cell in expect['cells'].items():
                        self.assertEqual(shown['cells'][key], cell, key)
                else:
                    self.assertEqual(json.loads(result.stdout), {'ok': True})

                if not case.get('log'):
                    after = self.files('model*.json*')
                    if args[0] == 'list-set' and result.returncode == 0:
                        after.pop(self.model_list.name)
                        before.pop(self.model_list.name)
                    self.assertEqual(after, before)
                    continue
                for rec in case['log']:
                    name = 'models.%s.json' % rec['project'] if 'project' in rec else 'models.json'
                    rows = tables.setdefault(name, {'rows': {}})['rows']
                    if rec['to'] is None:
                        del rows[rec['row']]
                    else:
                        rows[rec['row']] = rec['to']
                actual = {name: json.loads(body) for name, body in self.files('models*.json').items()}
                self.assertEqual(actual, tables)
                records = [json.loads(line) for line in self.log.read_text(encoding='utf-8').splitlines()]
                history.extend(case['log'])
                self.assertEqual([{k: v for k, v in rec.items() if k != 'ts'} for rec in records], history)

    def legacy_tables(self):
        fixture = load('layout', 'model-list-set.json')
        self.p.init_layout(name='测试项目')
        self.write('model-list.json', fixture['legacy_list'])
        for name, table in fixture['tables'].items():
            self.write(name, table)
        return fixture

    def test_交名单迁默认表和各项目覆盖_沿用省略的提供方(self):
        fixture = self.legacy_tables()
        before = self.files('models*.json')
        result = self.p.pg('models', 'list-set', input=json.dumps(fixture['input']), cwd=self.p.tmp)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {'ok': True})
        saved = json.loads(self.model_list.read_text())['providers']
        self.assertEqual(saved['antigravity'], fixture['legacy_list']['providers']['antigravity'])
        shown = json.loads(self.p.pg('models', 'show', '--project', '测试项目', check=True).stdout)
        for provider, expected in fixture['expected_models'].items():
            self.assertEqual(shown['model_list'][provider]['models'], expected)
        self.assertEqual(shown['cells']['backend/hard']['used'], fixture['expected_tables']['models.测试项目.json']['rows']['backend/hard'])
        for name, expected in fixture['expected_tables'].items():
            self.assertEqual(json.loads((self.config / name).read_text()), expected)
            self.assertEqual((self.config / (name + '.bak')).read_bytes(), before[name])
        self.assertEqual(self.files('models-log*'), {})
        for provider, label in fixture['expected_labels'].items():
            self.assertEqual(shown['model_list'][provider]['label'], label)
        aliases = saved['claude']['aliases']
        self.assertEqual(aliases['sample-opus'], 'sample-opus-1')
        self.assertEqual(aliases['sample-fable[1m]'], 'sample-fable')
        flags = self.p.py(
            "from pgtool import effort as F, models as M\n"
            "actual = {'provider': 'claude', 'model': 'sample-fable', 'effort': 'high',\n"
            "          'suggested': {'provider': 'claude', 'model': 'sample-fable[1m]', 'effort': 'high'}}\n"
            "print(F.flags(actual, model_names=M.full_model_names(M.read_list())))", check=True)
        self.assertEqual(flags.stdout.strip(), '[]')
        self.p.pg('models', 'list-set', input=json.dumps(fixture['input']), check=True)
        self.assertEqual(len(self.files('*.bak*')), 2)
        payload = fixture['input']
        payload['sample-provider'] = payload['sample-provider']['models']
        self.p.pg('models', 'list-set', input=json.dumps(payload), check=True)
        latest = json.loads(self.model_list.read_text())
        self.assertEqual(latest['providers']['sample-provider']['label'], '样例提供方')

    def test_窗口后缀以新名单为准_支持显式清空一家名单(self):
        fixture = self.legacy_tables()
        claude = fixture['legacy_list']['providers']['claude']['models']
        claude[1].pop('full')
        self.write('model-list.json', fixture['legacy_list'])
        payload = fixture['input']
        payload['antigravity'] = []
        self.p.pg('models', 'list-set', input=json.dumps(payload), check=True)
        shown = json.loads(self.p.pg('models', 'show', '--project', '测试项目', check=True).stdout)
        self.assertEqual(shown['rows'], fixture['expected_tables']['models.测试项目.json']['rows'])
        self.assertEqual(shown['model_list']['antigravity']['models'], [])
        self.assertIsNone(shown['cells']['fallback']['used'])

    def test_收到新名单时_也能迁移旧名单没登记的窗口后缀(self):
        fixture = self.legacy_tables()
        self.model_list.unlink()
        self.p.pg('models', 'list-set', input=json.dumps(fixture['input']), check=True)
        shown = json.loads(self.p.pg('models', 'show', '--project', '测试项目', check=True).stdout)
        self.assertEqual(shown['rows'], fixture['expected_tables']['models.测试项目.json']['rows'])

    def test_旧名单多个别名指向同一完整名_保留此前支持的档(self):
        fixture = self.legacy_tables()
        legacy = fixture['legacy_list']
        legacy['providers']['claude']['models'].insert(0, {
            'id': 'sample-opus-low', 'full': 'sample-opus-1', 'efforts': ['low'],
        })
        self.write('model-list.json', legacy)
        shown = json.loads(self.p.pg('models', 'show', check=True).stdout)
        self.assertEqual(shown['cells']['backend/hard']['used'],
                         {'provider': 'claude', 'model': 'sample-opus-1', 'effort': 'high'})

    def test_读旧表自动迁移_换写前留原样备份(self):
        fixture = self.legacy_tables()
        before = self.files('model*.json*')
        self.p.pg('models', 'set', '{"deploy": null}', check=True)
        self.assertEqual(self.files('model*.json*'), before)
        shown = json.loads(self.p.pg('models', 'show', '--project', '测试项目', check=True).stdout)
        self.assertEqual(shown['rows'], fixture['expected_tables']['models.测试项目.json']['rows'])
        self.assertEqual(shown['model_list']['claude']['models'][0]['id'], 'sample-opus-1')
        for name in fixture['tables']:
            self.assertEqual((self.config / (name + '.bak')).read_bytes(), before[name])
        self.assertEqual(self.model_list.read_bytes(), before['model-list.json'])

    def test_坏名单不换名单也不迁表(self):
        fixture = self.legacy_tables()
        before = self.files('model*')
        model = fixture['input']['claude'][0]
        for payload in ('{', '{}', '[]', '{"claude":[],"claude":[]}',
                        json.dumps({'claude': [model, model]}),
                        json.dumps({'claude': [dict(model, defaultThinkingOptionId='max')]}),
                        json.dumps({'claude': [dict(model, thinkingOptionIds=['low', 'low'])]}),
                        json.dumps({'claude': [dict(model, thinkingOptionIds='low')]}),
                        json.dumps({'claude': [model], 'codex': [dict(model, model=chr(0xd800))]}),
                        json.dumps({'claude': [model], 'codex': {}}),
                        json.dumps({'claude': {'label': '', 'models': [model]}})):
            with self.subTest(payload):
                result = self.p.pg('models', 'list-set', input=payload)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn('名单', result.stderr)
                self.assertNotIn('Traceback', result.stderr)
                self.assertEqual(self.files('model*'), before)

    def test_空表可查看_坏参数不落盘(self):
        shown = json.loads(self.p.pg('models', 'show', cwd=self.p.tmp, check=True).stdout)
        self.assertEqual((shown['project'], shown['rows'], shown['model_list']), (None, {}, {}))
        self.assertEqual(shown['cells']['fallback'], {'here': None, 'used': None, 'gone': False, 'from': None})
        for payload, reason in [
            ('{', 'JSON'),
            ('[]', '非空 JSON 对象'),
            ('{}', '非空 JSON 对象'),
            ('{"fallback":null,"fallback":null}', 'fallback'),
            ('{"backend/hard":{"provider":[],"model":"m-a"}}', 'backend/hard'),
        ]:
            with self.subTest(payload):
                result = self.p.pg('models', 'set', payload)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn(reason, result.stderr)
                self.assertNotIn('Traceback', result.stderr)
                self.assertEqual(self.files('model*.json*'), {})

    def test_坏表和写不了记录都保留原表(self):
        self.write('model-list.json', self.fixture['list'])
        change = json.dumps({'dispatch': self.fixture['default']['rows']['fallback']})
        table = self.config / 'models.json'
        self.p.write(table, '{')
        result = self.p.pg('models', 'set', change)
        self.assertEqual(result.returncode, 2)
        self.assertIn('表文件读不出来', result.stderr)
        self.assertEqual(table.read_bytes(), b'{')
        log = self.log
        self.assertFalse(log.exists())

        self.write('models.json', self.fixture['default'])
        before = table.read_bytes()
        log.mkdir(parents=True)
        result = self.p.pg('models', 'set', change)
        self.assertEqual(result.returncode, 2)
        self.assertIn('读写模型表失败', result.stderr)
        self.assertEqual(table.read_bytes(), before)
        self.assertEqual(list(log.iterdir()), [])
