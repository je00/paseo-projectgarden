# -*- coding: utf-8 -*-
"""分组约定，以及从临时项目到 pg groups 的输入和出口。"""
import datetime
from zoneinfo import ZoneInfo
import json
import os
import unittest
from unittest.mock import patch

from harness import Project, inbox_file, plan_file, req_file, step_file
from test_layout import load
from pgtool import parse, query, stepstate


class GroupsSpec(unittest.TestCase):
    def test_分组样例(self):
        for case in load('groups.json'):
            with self.subTest(case['why']), patch.dict(os.environ, {'PG_TZ': 'Asia/Shanghai'}):
                now = datetime.datetime.fromisoformat(case['day']).replace(tzinfo=ZoneInfo('Asia/Shanghai')).timestamp()
                projects = []
                for p in case['projects']:
                    deployment = parse.deploy_roles(p['repos'], p.get('deploy'), p.get('manuals', {}))
                    data = {'inbox': {'pending': [], 'resolved': []}, **p['data'], 'now': now}
                    facts, actions = data.get('facts', {}), p.get('actions', {})
                    steps = {r['step']: {'running': r['state'] == 'in-progress' and facts.get(r['step'], {}).get('session') == 'busy',
                                         'action': actions.get(r['step'])}
                             for g in data['groups'] + data.get('done_groups', []) for r in g['rows']}
                    projects.append(query.group_project(data, p['project'], deployment, steps))
                self.assertEqual(query.group_payload(projects), case['expect'])

    def test_需求行状态优先级(self):
        for case in load('row-status.json'):
            with self.subTest(case['why']):
                rows, expected = case['steps'], case['expect']
                result = stepstate.work_status(case['req'], rows)
                action = next((r['action'] for r in rows if r['step'] == expected['action_step']), None)
                if 'action_req' in expected:
                    action = {'id': 'detail', 'req': expected['action_req']}
                self.assertEqual(result, {'status_code': expected['status_code'], 'action': action,
                                          'running_step': expected['running_step']})


class GroupsCommand(unittest.TestCase):
    def project(self):
        p = Project()
        self.addCleanup(p.close)
        return p

    def groups(self, p, *args):
        return json.loads(p.pg('groups', *args, check=True).stdout)

    def test_已敲定的需求登记第一步后进入开发且可以领步(self):
        p = self.project()
        p.init_layout({'PLAN.md': plan_file(['export']),
                       'requirements/export.md': req_file('export', '导出报表')})

        def row(*args):
            return next(r for r in self.groups(p, *args)['rows'] if r.get('req') == 'export')

        unsplit = row('--layers')
        self.assertEqual((unsplit['stage'], unsplit['status_code'], unsplit['action']),
                         ('promote', 'needs-details', {'id': 'detail', 'req': 'export'}))

        p.pg('step', 'add', 'export-csv', '导出 CSV', '--req', 'export', '--scope', 'app/',
             '--difficulty', 'easy', '--type', 'backend', '--hit', '0', check=True)
        split = row()
        self.assertEqual((split['stage'], split['status_code'], split['action']['id'], split['action']['step']),
                         ('develop', 'ready', 'start', 'export-csv'))
        ready, = json.loads(p.pg('next', '--json', check=True).stdout)['queue']
        self.assertEqual((ready['step'], ready['ok']), ('export-csv', True))
        p.pg('take', 'export-csv', check=True)

    def test_多项目_没人干活_长标题_空项目_多条待你处理和零碎修补(self):
        main, empty, fixes = (self.project() for _ in range(3))
        empty.env['PASEO_HOME'] = fixes.env['PASEO_HOME'] = main.env['PASEO_HOME']
        title = '一个用来检查长标题是否完整传给插件的需求' * 4
        reqs = [(f'req-{n}', title if n == 0 else f'要说清的需求 {n}') for n in range(12)]
        files = {f'requirements/{n}.md': req_file(n, t, confirmed=False) for n, t in reqs}
        files['PLAN.md'] = plan_file(reqs)
        repos = [{'name': 'proj', 'path': '.', 'deploy': True}]
        main.init_layout(files, name='样例一', repos=repos)
        empty.init_layout({}, name='样例二', repos=repos)
        fixes.init_layout({f'steps/fix-{i}.md': step_file(f'fix-{i}', f'零碎修补 {i}', scope=[f'f{i}']) for i in range(2)},
                          name='样例三', repos=repos)
        out = self.groups(main)
        self.assertNotIn('groups', out)
        self.assertEqual([(r['stage'], r['status_code']) for r in out['rows']], [('promote', 'waiting')] * 12 + [('develop', 'ready')])
        self.assertFalse(any('group' in r for r in out['rows']))
        self.assertEqual([p['name'] for p in out['projects']], ['样例一', '样例二', '样例三'])
        self.assertEqual([r['title'] for r in out['rows'][:-1]], [t for _, t in reqs])
        fix = out['rows'][-1]
        self.assertEqual((fix['kind'], fix['action']['step']), ('fix', 'fix-0'))
        self.assertNotIn('title', fix)
        self.assertIsNone(fix['action']['model'])
        self.assertFalse(any(row['project'] == out['projects'][1]['id'] for row in out['rows']))

    def test_从会话待办合并和上线记录给按钮和分组(self):
        p = self.project()
        reqs = [('reply', '处理提问'), ('ship', '上线样例'), ('verify', '核对样例')]
        files = {f'requirements/{n}.md': req_file(n, t) for n, t in reqs}
        for n, t in reqs:
            files[f'steps/{n}-step.md'] = step_file(f'{n}-step', t + '的步', req=n, scope=[f'{n}/'])
        files['PLAN.md'] = plan_file(reqs)
        item = '抽样复核附件（保留原文）'
        nonurgent = '--config'
        files['inbox/verify.md'] = inbox_file('verify', item, ['verify', 'verify-step'])
        files['inbox/later.md'] = inbox_file('later', nonurgent, ['ship-step'])
        p.fake_claude([{'sessionId': 'question-id', 'name': '样例项目 处理提问的步', 'status': 'idle', 'cwd': p.root}])
        p.init_layout(files, name='样例项目', agents=['claude'], repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        p.pg('take', 'reply-step', check=True)
        p.pg('event', 'waiting', '--agent', 'claude', '--session', 'question-id', check=True)
        p.git(p.root, 'switch', '-q', '-c', 'ship-step')
        edit = p.commit(p.root, 'ship/example.txt', '新内容\n', 'feat: 完成样例')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.git(p.root, 'switch', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'ship-step')
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')

        config = ('--config', p.plan_path('config.json'))
        out = self.groups(p, *config)
        self.assertEqual([r['status_code'] for r in out['rows']], ['waiting', 'waiting', 'waiting', 'merged'])
        self.assertEqual([r['action']['id'] for r in out['rows'][:3]], ['reply', 'inbox-done', 'deploy'])
        self.assertEqual(out['rows'][0]['action'], {'id': 'reply', 'step': 'reply-step',
                                                  'session': '样例项目 处理提问的步', 'session_id': 'question-id'})
        waiting, = out['rows'][1]['waiting']
        self.assertEqual((waiting['code'], waiting['detail']), ('inbox-done', item))
        action = waiting['action']
        later, = out['rows'][-1]['nonurgent_items']
        self.assertEqual((action['inbox'], later['id'], later['prompt']), ('verify', 'later', nonurgent))
        for slug, rev in ((action['inbox'], action['rev']), (later['id'], later['rev'])):
            p.pg('inbox', 'done', slug, '--rev', rev, *config, cwd=p.tmp, input='', check=True)

        now = datetime.datetime.now(ZoneInfo('Asia/Shanghai'))
        tag = 'deploy/' + now.strftime('%Y%m%d-%H%M')
        p.git(p.root, 'tag', tag)
        out = self.groups(p, *config)
        self.assertEqual([r['status_code'] for r in out['rows']], ['waiting', 'ready', 'completed'])
        self.assertEqual(out['rows'][-1]['completed'], now.date().isoformat())
        self.assertEqual(out['projects'][0]['nonurgent'], 0)


if __name__ == '__main__':
    unittest.main()
