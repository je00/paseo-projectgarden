# -*- coding: utf-8 -*-
"""四层取数的排序、阻塞关系和 Git 事实。"""
import datetime
from zoneinfo import ZoneInfo
import fcntl
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from harness import Project, SRC, inbox_file, plan_file, req_file, step_file, wait_for
sys.path.insert(0, SRC)
from pgtool import core, layout, query, stepstate
from test_layout import load


class OverviewSpec(unittest.TestCase):
    def project_payload(self, files, today, *, facts=None, line_limit=4, deployment=None):
        dates = query.overview_dates(today)
        now = datetime.datetime.combine(today, datetime.time(), datetime.timezone.utc).timestamp()
        lay = layout.from_files(files)
        self.assertEqual(lay.problems, [])
        facts = {name: (facts or {}).get(name, {}) for name in lay.steps}
        states = layout.states(lay, facts, core.primary())
        groups, done_groups = core.project_rows(lay, states, {}, {}, with_effort=False)
        deployment = deployment or {'roles': {}, 'no_deploy': True, 'auto': False}
        data = dict(layout=lay, states=states, facts=facts, groups=groups, done_groups=done_groups,
                    blocks=core.blocks(lay, states, facts), repos={}, now=now, line_limit=line_limit,
                    deployment=deployment, inbox={'pending': [], 'resolved': []},
                    no_deploy=deployment['no_deploy'], unavailable_agents=[], linkable_sessions=[], events={})
        return query.board_project(data, {'id': 'sample', 'name': '样例'}, {}, dates)

    @patch.multiple(core, REPOS=[('app', None)], LABELS={'app': 'app'})
    @patch.dict(os.environ, PG_TZ='UTC')
    def test_项目进度和零碎修补历史(self):
        fixture = load('layers.json')
        today = datetime.date.fromisoformat(fixture['today'])
        deployment = {'roles': {'app': 'run'}, 'bad': [], 'no_deploy': False, 'auto': True}
        for case in fixture['project_progress']:
            with self.subTest(name=case['name']):
                files = {'PLAN.md': plan_file(case['open'])}
                for path in case['requirements']:
                    name = Path(path).name
                    files[f'requirements/{path}.md'] = req_file(name, name)
                for path, fields in case['steps'].items():
                    name = Path(path).name
                    files[f'steps/{path}.md'] = step_file(name, name, scope=['content/'], **fields)
                (_, rows), overview, detail, _ = self.project_payload(
                    files, today, facts=case.get('facts'), deployment=deployment)
                self.assertEqual(overview['progress'], case['expect'])
                self.assertEqual([row['stage'] for row in rows if row['kind'] == 'fix'], case['fix_stages'])
                fixes = detail['fixes']
                self.assertEqual({s['step']: [s['state'], s['completed_on']] for s in fixes['steps']}, case['fixes'])
                self.assertEqual(fixes['count'], len(case['fixes']))

    def test_candidate_triage_groups_preserve_the_candidate_list(self):
        fixture = load('layers.json')
        case = fixture['candidate_details']
        files = {path: '\n'.join(lines) + '\n' for path, lines in case['files'].items()}
        _, _, detail, waiting = self.project_payload(files, datetime.date.fromisoformat(fixture['today']))
        self.assertEqual(waiting, [])
        groups = detail['candidate_triage']
        self.assertEqual({key: [{k: row[k] for k in ('step', 'triage')} for row in rows]
                          for key, rows in groups.items()}, case['expect'])
        rows = [{k: v for k, v in row.items() if k != 'triage'} for group in groups.values() for row in group]
        self.assertEqual(detail['candidates'], {'count': len(rows), 'steps': sorted(rows, key=lambda r: r['step'])})

    def test_需求数据带出是不是_AI_拟定(self):
        fixture = load('layers.json')
        cases = fixture['ai_drafted']['cases']
        files = {'PLAN.md': plan_file([case['req'] for case in cases])}
        for case in cases:
            files[f"requirements/{case['req']}.md"] = req_file(
                case['req'], f"需求 {case['req']}", confirmed=case['confirmed_with'] is not None,
                confirmed_with=case['confirmed_with'])
        _, _, detail, _ = self.project_payload(files, datetime.date.fromisoformat(fixture['today']))
        got = {row['req']: row['auto'] for row in detail['requirements']}
        for case in cases:
            with self.subTest(confirmed_with=case['confirmed_with']):
                self.assertIs(got[case['req']], case['auto'])

    def test_项目详情带上线方式(self):
        fixture = load('layers.json')
        today = datetime.date.fromisoformat(fixture['today'])
        for case in fixture['deploy_modes']:
            with self.subTest(case=case['deployment']):
                _, _, detail, _ = self.project_payload({}, today, deployment=case['deployment'])
                self.assertEqual({key: detail[key] for key in case['expect']}, case['expect'])

    @patch.dict(os.environ, PG_TZ='UTC')
    def test_待上线清单按整步和分段汇总(self):
        fixture = load('layers.json')
        today = datetime.date.fromisoformat(fixture['today'])
        default = {'roles': {'app': 'run'}, 'bad': [], 'no_deploy': False, 'auto': True}
        for case in fixture['deploy_list']:
            deployment = case.get('deployment', default)
            repos = [(name, None) for name in deployment['roles']]
            labels = {name: name for name, _ in repos}
            with self.subTest(name=case['name']), patch.multiple(core, REPOS=repos, LABELS=labels):
                files = {'PLAN.md': plan_file(case['open'])}
                for path in case['requirements']:
                    name = Path(path).name
                    files[f'requirements/{path}.md'] = req_file(
                        name, f'需求 {name}', confirmed=name not in case.get('unconfirmed', ()))
                for path, fields in case['steps'].items():
                    name = Path(path).name
                    options = {'scope': ['content/'], **fields}
                    files[f'steps/{path}.md'] = step_file(name, f'步骤 {name}', **options)
                (_, rows), _, detail, waiting = self.project_payload(
                    files, today, facts=case['facts'], deployment=deployment)
                deploy = ['deploy'] if case['deploy_row'] else []
                self.assertEqual([row['action']['id'] for row in rows if row['kind'] == 'deploy'], deploy)
                self.assertEqual([item['code'] for item in waiting if item['code'] == 'deploy'], deploy)
                listing = detail['deploy_list']
                self.assertEqual(listing, case['expect'])
                stages = {row.get('req'): row['stage'] for row in rows if row['kind'] in ('requirement', 'fix')}
                for group in listing['groups']:
                    self.assertEqual(group['stage'], stages.get(group['req'], 'deliver'))

    def test_首条结构化阻塞原因(self):
        for case in load('layers.json')['blocked_steps']:
            with self.subTest(case=case):
                state = case.get('state', 'ready')
                req = 'sample' if 'req' in case else None
                lay = SimpleNamespace(reqs={req: case['req']} if req else {})
                pre_start = stepstate.pre_start_blocker(lay, {'req': req, 'scope': [], 'difficulty': None, 'types': []}, state)
                row = dict(step='sample-step', name='样例步', req=req, state=state, mark=case.get('mark'), no_deploy=False,
                           difficulty=None, types=[], hits=None, detailed_by=[], waiting_after=[])
                evaluated = dict(running=False, claimed=False, action=None, why=[pre_start] if pre_start else case.get('why', []))
                result = query._layer_step(row, {'branches': case.get('branches', {})}, None, evaluated)
                self.assertNotIn('blocked_reason', result)
                self.assertEqual(result['blocked'], case['expect'])
                self.assertEqual(result['blocker_codes'], case.get('blocker_codes', []))
                self.assertEqual(result['overlapping_steps'], case.get('overlapping_steps', []))
                for key in ('paused_reason', 'paused_at'):
                    self.assertEqual(result[key], case.get(key))

    @patch.multiple(core, REPOS=[('app', None)], LABELS={'app': 'app'})
    def test_步骤动作与占位来自同一份事实(self):
        fixture = load('layers.json')
        today = datetime.date.fromisoformat(fixture['today'])
        for case in fixture['step_actions']:
            with self.subTest(case['why']):
                files = {
                    'requirements/sample.md': req_file('sample', '样例需求', confirmed=case.get('confirmed', True)),
                    'steps/sample-step.md': step_file('sample-step', '样例步', req='sample',
                                                     scope=case.get('scope', ['content/']), after=case.get('after')),
                    'steps/other-step.md': step_file('other-step', '查资料', scope=['other/']),
                }
                (_, rows), _, detail, waiting = self.project_payload(
                    files, today, facts={'sample-step': case['fact']}, line_limit=1)
                step, = detail['requirements'][0]['steps']
                self.assertEqual({key: step[key] for key in case['expect']}, case['expect'])
                self.assertEqual([item['code'] for item in waiting if item['step'] == 'sample-step'], case.get('waiting', []))
                self.assertEqual(step['sessions'], case['fact'].get('session_links', []))
                if 'status_code' in case:
                    self.assertEqual(next(row for row in rows if row.get('req') == 'sample')['status_code'], case['status_code'])
                if 'reply' in case:
                    self.assertEqual(waiting[0]['action'], case['reply'])
                if step['action']:
                    requirement = next(row for row in rows if row.get('req') == 'sample')
                    self.assertEqual(requirement['action'], step['action'])

    def test_范围阻塞保留全部相交路径和参数(self):
        labels = {'proj': '主仓库', 'archive': '记录'}

        def scope(raw):
            return layout.scope_items(raw, labels, 'proj')

        for case in load('layers.json')['scope_guard']:
            with self.subTest(scope=case['scope']):
                step = dict(step='sample-step', name='样例步', scope=scope(case['scope']), waiting_after=[])
                taking = [dict(row, scope=scope(row['scope'])) for row in case['taking']]
                why = stepstate.guard(step, taking, case['limit'])
                self.assertEqual([stepstate.blocker_data(reason) for reason in why], case['expect'])

    def test_同一完成日期用于格子和停了几天(self):
        case = load('layers.json')
        dates = query.overview_dates(datetime.date.fromisoformat(case['today']))
        rows = [
            query.overview_row({'id': p['id']}, dates, map(datetime.date.fromisoformat, p['completed']),
                               p['running'], p['waiting_count'], deploying=p.get('deploying', False))
            for p in case['projects']
        ]
        out = query.overview_payload(dates, rows, [])
        want = case['expect']
        self.assertEqual(out['dates'], want['dates'])
        for key in ('projects', 'other_projects'):
            self.assertEqual([p['id'] for p in out[key]], want[key])
        combined = out['projects'] + out['other_projects']
        self.assertEqual([p['idle_days'] for p in combined], want['idle_days'])
        self.assertEqual(combined[1]['daily_completed'], want['working'])
        self.assertEqual(combined[1]['running_count'], 1)
        self.assertTrue(out['projects'][-1]['deploying'])
        self.assertEqual(combined[-2]['last_completed'], '2026-11-15')


class LayerProject(unittest.TestCase):
    def project(self):
        p = Project()
        self.addCleanup(p.close)
        return p

    def show(self, p, *args, **kw):
        return json.loads(p.pg(*args, check=True, **kw).stdout)


class DeployLayers(LayerProject):
    def setUp(self):
        p = self.p = self.project()
        self.gate = Path(p.tmp, 'deploy-gate')
        command = f'touch "{self.gate}.started"; while [ ! -f "{self.gate}.release" ]; do sleep 0.05; done'
        p.init_layout({'steps/sample.md': step_file('sample', '改清单', scope=['items.txt'])},
                      repos=[{'name': 'proj', 'path': '.', 'deploy': command}])
        p.git(p.root, 'switch', '-qc', 'sample')
        edit = p.commit(p.root, 'items.txt', '样例\n', 'feat: 改清单')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.git(p.root, 'switch', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'sample')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        self.deploy_fixture = load('paseo-sessions.json')['deploy']
        self.deploy_agent = dict(self.deploy_fixture['agent'], cwd=p.root, status='running')

    def assert_view(self, code, *, session_id=None, detail=None, pending=True):
        p = self.p
        board = self.show(p, 'groups', '--layers')
        overview = board['overview']
        project, = overview['projects'] + overview['other_projects']
        deploying = code == 'deploying'
        waiting = code in ('deploy', 'reply')
        self.assertEqual((project['deploying'], project['waiting_count'], overview['waiting_count'], project['running_count']),
                         (deploying, int(waiting), int(waiting), 0))
        self.assertEqual(bool(overview['projects']), deploying or waiting)
        deploy_rows = [r for r in board['rows'] if r['kind'] == 'deploy']
        if code is None:
            self.assertEqual(deploy_rows, [])
        else:
            row, = deploy_rows
            self.assertEqual((row['status_code'], row['stage']), ('deploying' if deploying else 'waiting', 'deploy'))
            self.assertNotIn('group', row)
            if deploying:
                self.assertIsNone(row['action'])
                self.assertEqual(row.get('session_id'), session_id)
            elif code == 'reply':
                item, = overview['waiting']
                action = {'id': 'reply', 'session': self.deploy_agent['name'], 'session_id': session_id}
                self.assertEqual(row['action'], action)
                reply = dict(action=action, code='reply', detail=detail)
                self.assertEqual(row['waiting'], [reply])
                self.assertEqual(item, dict(reply, project=project['id'], req=None, step=None, blocking_steps=[]))
            else:
                self.assertEqual(row['action']['id'], 'deploy')
        step = self.show(p, 'step-data', 'sample')
        self.assertEqual((step['state'], step['deploying']), ('merged' if pending else 'live', deploying))
        self.assertEqual([w['code'] for w in step['waiting']], ['deploy'] if code == 'deploy' else [])
        return board['project_details'][0]

    def test_上线会话运行_待批准_空闲和退出(self):
        p, agent = self.p, self.deploy_agent
        self.assertEqual(self.assert_view('deploy')['deploy_sessions'], [])
        for case in self.deploy_fixture['cases']:
            with self.subTest(case):
                permission = case.get('permission')
                permits = [{'agentId': agent['id'], 'description': permission}] if permission else []
                session = dict(agent, status=case['paseo_status'], name=case.get('name', agent['name']))
                p.fake_paseo([session], permits)
                details = self.assert_view(case['board_code'], session_id=agent['id'], detail=permission)
                links = [dict(id=agent['id'], source='paseo', provider='claude', name=session['name'],
                              status=case['status'], match='name')] if case.get('linked', True) else []
                self.assertEqual(details['deploy_sessions'], links)

    def test_提问事件用原生编号_回到上线会话或恢复运行(self):
        p, agent = self.p, self.deploy_agent

        def event(kind):
            p.pg('event', kind, '--agent', 'claude', '--session', 'native-ship', '--text', '先核对清单吗？',
                 env={'PASEO_AGENT_ID': agent['id']}, check=True)

        p.fake_paseo([dict(agent, status='idle')])
        event('waiting')
        self.assert_view('reply', session_id=agent['id'], detail='先核对清单吗？')
        events = Path(p.locations()['events']) / 'claude-native-ship.jsonl'
        old = json.loads(events.read_text().splitlines()[-1])
        old['ts'] -= 25 * 3600
        events.write_text(json.dumps(old) + '\n')
        self.assert_view('deploy')
        event('waiting')
        p.fake_paseo([dict(agent, status='error')])
        self.assert_view('deploy')
        event('start')
        p.fake_paseo([agent])
        self.assert_view('deploying', session_id=agent['id'])

    def test_上线锁来自非上线会话_待上线数清零也保持(self):
        p = self.p
        p.fake_paseo([dict(self.deploy_agent, name='测试项目 规划')])
        deploy = p.spawn([sys.executable, '-m', 'pgtool', 'deploy'])
        started = Path(f'{self.gate}.started')
        wait_for(started.exists, what='上线命令拿锁后开始')
        lock = p.state_path('land-proj.lock')
        self.assertEqual(json.loads(lock.read_text())['kind'], 'deploy')
        self.assert_view('deploying')
        p.git(p.root, 'tag', 'deploy/20261130-0900')
        p.git(p.root, 'push', '-q', 'origin', 'refs/tags/deploy/20261130-0900')
        self.assert_view('deploying', pending=False)
        Path(f'{self.gate}.release').touch()
        self.assertEqual(deploy.wait(timeout=15), 0)
        self.assert_view(None, pending=False)
        with lock.open('w') as fd:
            fcntl.flock(fd, fcntl.LOCK_EX)
            json.dump({'kind': 'land', 'holder': '上线有关的步骤'}, fd)
            fd.flush()
            self.assert_view(None, pending=False)
            fd.seek(0)
            fd.truncate()
            json.dump({'holder': '打上线标记（旧锁）'}, fd)
            fd.flush()
            self.assert_view('deploying', pending=False)
        self.assert_view(None, pending=False)


class LayerCommands(LayerProject):
    def test_待接手置顶和阻塞复用_旧报错和事项分开(self):
        p = self.project()
        agent = {'sessionId': 'sample-error', 'name': '测试项目 恢复清单', 'cwd': p.root}
        p.fake_claude([dict(agent, status='idle')])
        p.init_layout({
            'PLAN.md': plan_file(['lists']),
            'requirements/lists.md': req_file('lists', '清单'),
            'steps/resume-list.md': step_file('resume-list', '恢复清单', req='lists', aliases=['旧名'], scope=['list/']),
            'steps/sort-list.md': step_file('sort-list', '清单排序', kind='fix', scope=['list/sort.txt']),
        }, agents=['claude'], line_limit=1, deploy=True)
        model = {'provider': 'codex', 'model': 'sample-model', 'effort': 'medium'}
        p.write('models.json', json.dumps({'rows': {'backend/medium': model}}), root=p.data_path('config'))
        self.assertEqual(self.show(p, 'models', 'show')['cells']['backend/medium']['used'], model)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:refs/heads/resume-list')

        def overview():
            return self.show(p, 'groups', '--layers')

        branches = [{'repo': 'proj', 'branch': 'resume-list'}]
        action = {'id': 'resume', 'step': 'resume-list', 'model': model, 'branches': branches, 'resume_kind': 'paused'}
        row = overview()['rows'][0]
        self.assertEqual((row['status_code'], row['action']), ('session-idle', None))
        self.assertIsNone(self.show(p, 'step-data', 'resume-list')['paused_reason'])
        p.start('恢复清单', 'resume-list', check=True)
        tree = Path(p.home, '.cache/projectgarden/测试项目/proj-resume-list')
        p.fake_claude([])
        p.pg('event', 'error', '--agent', 'claude', '--session', 'sample-error', '--text', '旧会话报错', cwd=tree, check=True)
        self.assertEqual([w['action']['id'] for w in overview()['overview']['waiting']], ['reassign'])
        paused, = self.show(p, 'next', '--json')['paused']
        self.assertEqual((paused['step'], paused['ok'], paused['why']), ('resume-list', False, []))
        p.fake_claude([dict(agent, status='busy')])
        p.pg('pause', '旧名', '--why', '等一份清单', check=True)
        board = overview()
        self.assertEqual(board['overview']['waiting'], [])
        self.assertEqual((board['rows'][0]['status_code'], board['rows'][0]['action']), ('ready-to-resume', action))
        row, = board['project_details'][0]['requirements'][0]['steps']
        for view in (row, self.show(p, 'step-data', 'resume-list')):
            self.assertEqual((view['blocker_codes'], view['claimed'], view['action']), ([], False, action))

        queued = self.show(p, 'next', '--json')
        paused, = queued['paused']
        self.assertEqual([x['step'] for x in queued['queue']], ['sort-list'])
        self.assertEqual((paused['step'], paused['paused_reason'], paused['branches'], paused['ok'], paused['suggestions']['main']),
                         ('resume-list', '等一份清单', branches, True, model))
        self.assertEqual((paused['claimed'], paused['resume_kind']), (False, 'paused'))
        for command in ('next', 'status'):
            text = p.pg(command, check=True).stdout
            self.assertLess(text.index('待接手'), text.index('清单排序'), text)
            self.assertIn('等一份清单', text)
        paused_status, = p.status()['steps_paused']
        self.assertEqual(paused_status['paused_at'], paused['paused_at'])
        self.assertEqual((paused_status['claimed'], paused_status['resume_kind']), (False, 'paused'))
        self.assertNotIn('why', paused_status)

        p.pg('take', check=True)
        self.assertEqual([x['step'] for x in p.status()['steps_taken']], ['sort-list'])
        blocked, = (r for r in self.show(p, 'next', '--json')['paused'] if r['step'] == 'resume-list')
        self.assertFalse(blocked['ok'])
        self.assertEqual([w['code'] for w in blocked['why']], ['overlap', 'full'])
        self.assertNotEqual(p.start('接手清单', 'resume-list').returncode, 0)
        board = overview()
        self.assertEqual((board['rows'][0]['status_code'], board['rows'][0]['action']), ('paused', None))
        row, = board['project_details'][0]['requirements'][0]['steps']
        detail = self.show(p, 'step-data', 'resume-list')
        for view in (row, detail):
            self.assertEqual(view['mark'], 'paused')
            self.assertEqual((view['paused_reason'], view['paused_at']), ('等一份清单', paused['paused_at']))
            self.assertEqual(view['blocked'], blocked['why'][0])
            self.assertEqual(view['blocker_codes'], ['overlap', 'full'])
            self.assertIsNone(view['action'])
            self.assertEqual(view['overlapping_steps'], [{'step': 'sort-list', 'name': '清单排序', 'req': None}])
        self.assertEqual(detail['blockers'], blocked['why'])

        p.pg('inbox', 'add', 'get-list', '--kind', 'todo', '--blocks', 'resume-list', '--text', '给清单', check=True)
        self.assertEqual([w['action']['id'] for w in overview()['overview']['waiting']], ['inbox-done'])
        p.pg('event', 'error', '--agent', 'claude', '--session', 'sample-error', '--text', '新的会话报错', check=True)
        self.assertEqual([w['action']['id'] for w in overview()['overview']['waiting']], ['inbox-done', 'reassign'])

    def test_占槽和待开工阻塞(self):
        p = self.project()
        p.init_layout({
            'PLAN.md': plan_file(['reports']),
            'requirements/reports.md': req_file('reports', '生成报表'),
            'steps/assemble.md': step_file('assemble', '汇总报表', req='reports', scope=['reports/'],
                                           after=['prepare', 'review']),
            'steps/export.md': step_file('export', '导出样例', req='reports', scope=['export/']),
            'steps/prepare.md': step_file('prepare', '准备资料', scope=['source/']),
            'steps/review.md': step_file('review', '复核样例', scope=['review/']),
            'steps/verify.md': step_file('verify', '核对文案', scope=['copy/']),
        }, name='Sample', line_limit=2)
        operations = ((), ('take', 'prepare'), ('take', 'review'), ('limit', 'set', '1', '--project', 'Sample'))
        for operation, case in zip(operations, load('layers.json')['seat_guard']):
            with self.subTest(operation=operation):
                if operation:
                    p.pg(*operation, check=True)
                board = self.show(p, 'groups', '--layers')
                project, = board['project_details']
                self.assertEqual(project['seats'], case['seats'])
                limit, = self.show(p, 'limit', 'show', '--json')['projects']
                self.assertEqual(project['seats'], {'used': limit['used'], 'limit': limit['effective']})

                report, = project['requirements']
                step_rows = {row['step']: row for row in report['steps'] + project['fixes']['steps']}
                for step, key in (('assemble', 'dependent'), ('export', 'independent'), ('verify', 'independent')):
                    detail = self.show(p, 'step-data', step, env={'PG_LANG': 'en'})
                    self.assertEqual(step_rows[step]['blocker_codes'], case[key], step)
                    self.assertEqual(detail['blocker_codes'], case[key], step)

                group, = [row for row in board['rows'] if row.get('req') == 'reports']
                self.assertEqual(group['status_code'], 'ready')
                action = group['action']
                self.assertEqual(action and (action['id'], action['step']), ('start', case['start']) if case['start'] else None)

    def test_需求正文和逐件待办复用分组和领活规则(self):
        p = self.project()
        ideas = load('layers.json')['idea_details']
        pending, open_req, unlisted = 'need-info', 'list-view', 'later'
        names = [('sort-list', '清单排序'), ('show-guide', '显示说明'), ('make-export', '导出清单')]
        item = '确认样表内容'
        ask = '请选一种排法。\n\n- 逐行\n- 分组'
        want = '保留 **Markdown**。\n\n```md\n## 代码里的标题\n```\n\n### 子标题\n留着。'
        sort_paths = ['content/guide.txt', 'content/archive/', 'content/archive/form.txt', 'content/check.txt', 'schema/parts.txt']
        files = {
            **{path: '\n'.join(lines) + '\n' for path, lines in ideas['files'].items()},
            'PLAN.md': plan_file([pending, open_req, 'another']),
            'inbox/check-sample.md': inbox_file('check-sample', item, [open_req, 'make-export', 'show-guide']),
            'inbox/later.md': inbox_file('later', '以后再核对'),
            'inbox/verify-idea.md': inbox_file('verify-idea', '先核对候选', ['idea']),
            f'requirements/{pending}.md': req_file(pending, '补充条件', confirmed=False).replace(
                '做这个。', '另有需求原文。\n\n待确认事项：\n' + ask),
            f'requirements/{open_req}.md': req_file(open_req, '清单视图').replace('做这个。', want),
            f'requirements/{unlisted}.md': req_file(unlisted, '补充导出条件', confirmed=False).replace(
                'from: owner\n', 'from: owner\nfrom_idea: [' + ', '.join(ideas['from_idea']) + ']\n'),
            'requirements/another.md': req_file('another', '导出视图'),
            'steps/sort-list.md': step_file(*names[0], req=open_req, scope=sort_paths, aliases=['OLD1'],
                                           text='给清单排序。\n\n## 验收标准\n- 第一条\n  - 子项\n\n## 边界\n留原文。'),
            'steps/show-guide.md': step_file(*names[1], req='another', scope=['content/', 'schema/', 'attachments/']),
            'steps/make-export.md': step_file(*names[2], req='another', scope=['export/']),
            'steps/later-step.md': step_file('later-step', '以后写', req=unlisted, scope=['later/']),
            'steps/z-fix.md': step_file('z-fix', '修正附件说明', scope=['attachments/cover.txt']),
            'steps/idea.md': step_file('idea', '加一个入口', kind='candidate'),
            'steps/done/first-pass.md': step_file('first-pass', '先写清单', req=open_req,
                                                 done=datetime.datetime.now(ZoneInfo('Asia/Shanghai')).date().isoformat()),
        }
        p.fake_claude([{'sessionId': 'sample-turn', 'name': '样例工程 清单排序', 'status': 'busy', 'cwd': p.root}])
        p.init_layout(files, name='样例工程', agents=['claude'], deploy=True, line_limit=2)
        p.write('model-list.json', json.dumps({'providers': {'claude': {
            'models': [{'id': 'demo-model', 'full': '示范模型全名', 'efforts': ['high']}]}}}), root=p.data_path('cache'))
        p.pg('take', 'sort-list', '--provider', 'claude', '--model', 'demo-model', '--effort', 'high',
             env={'CLAUDE_CODE_SESSION_ID': 'sample-turn'}, check=True)
        p.pg('take', 'z-fix', check=True)
        worktree = os.path.join(p.home, '.cache/projectgarden', '样例工程', 'proj-sort-list')
        old = (datetime.datetime.now(ZoneInfo('Asia/Shanghai')) - datetime.timedelta(days=25)).isoformat()
        p.git(worktree, 'commit', '-q', '--allow-empty', '-m', 'feat: 整理清单\n\nStep: OLD1, another',
              env={'GIT_AUTHOR_DATE': old, 'GIT_COMMITTER_DATE': old})
        p.git(worktree, 'commit', '-q', '--allow-empty', '-m', 'docs: 分支上的另一个提交')
        p.pg('event', 'start', '--agent', 'claude', '--session', 'sample-turn', check=True)
        event_path = Path(p.locations()['events'], 'claude-sample-turn.jsonl')
        event_at = json.loads(event_path.read_text().splitlines()[-1])['ts']
        # Claude 没给活动时刻时，从对应会话的本地日志取文件时间。
        transcript = Path(p.home, '.claude', 'projects', 'sample', 'sample-turn.jsonl')
        p.write(str(transcript), '{}\n')
        os.utime(transcript, (event_at + 1, event_at + 1))

        config = ('--config', p.plan_path('config.json'))
        out = self.show(p, 'groups', '--layers', *config, cwd=p.tmp)
        groups = self.show(p, 'groups', *config)
        self.assertEqual(out['rows'], groups['rows'])
        self.assertNotIn('groups', out)
        self.assertEqual(out['projects'][0]['key'], p.locations()['key'])
        overview = out['overview']
        summary, = overview['projects']
        self.assertEqual(summary['progress'], {'open_requirements': 4, 'total': 5, 'done': 1})
        self.assertEqual(summary['running_steps'], [{'step': 'sort-list', 'name': names[0][1], 'req': open_req}])
        self.assertEqual(overview['waiting_count'], 3)
        clarify, clarify_unlisted, blocked = overview['waiting']
        self.assertEqual((clarify['req'], clarify['code'], clarify['detail']), (pending, 'clarify', ask))
        self.assertEqual((clarify_unlisted['req'], clarify_unlisted['code']), (unlisted, 'clarify'))
        self.assertEqual((blocked['code'], blocked['detail']), ('inbox-done', item))
        for waiting in (clarify, blocked):
            self.assertTrue({'status', 'text'}.isdisjoint(waiting))
        self.assertEqual([s['step'] for s in blocked['blocking_steps']], ['make-export', 'show-guide', 'sort-list'])

        detail, = out['project_details']
        self.assertEqual(detail['fixes']['count'], 1)
        self.assertEqual(detail['candidates']['steps'][0]['step'], 'idea')
        self.assertEqual(detail['ideas'], ideas['expect'])
        self.assertEqual(detail['nonurgent']['count'], 2)
        self.assertEqual([(row['id'], row['prompt'], row['blocks']) for row in detail['nonurgent']['items']],
                         [('later', '以后再核对', []), ('verify-idea', '先核对候选', ['idea'])])
        reqs = {r['req']: r for r in detail['requirements']}
        self.assertEqual(reqs[unlisted]['from_idea'], ideas['from_idea'])
        self.assertEqual(reqs[open_req]['from_idea'], [])
        self.assertEqual(reqs[open_req]['sections'][1], {'title': '需求目标', 'text': want, 'section_id': 'goal'})
        guide = next(s for s in reqs['another']['steps'] if s['step'] == 'show-guide')
        self.assertEqual(guide['state'], 'ready')
        overlaps = [
            {'step': 'sort-list', 'name': names[0][1], 'req': open_req},
            {'step': 'z-fix', 'name': '修正附件说明', 'req': None},
        ]
        self.assertEqual(guide['overlapping_steps'], overlaps)
        later, = reqs[unlisted]['steps']
        clarification = {'code': 'clarify', 'req': unlisted, 'name': '补充导出条件'}
        self.assertEqual((later['state'], later['blocked']), ('ready', clarification))
        self.assertEqual(later['blocker_codes'], ['clarify', 'full'])

        step = self.show(p, 'step-data', 'OLD1', *config)
        self.assertEqual((step['state'], step['running'], step['scope']), ('in-progress', True, sort_paths))
        self.assertEqual(step['overlapping_steps'], [])
        self.assertEqual(step['branch_commits']['count'], 2)
        self.assertGreaterEqual(step['branch_commits']['last_at'], event_at - 10)
        self.assertEqual([c['subject'] for c in step['commits']], ['feat: 整理清单'])
        self.assertEqual(step['sections'][0], {'title': '验收标准', 'text': '- 第一条\n  - 子项', 'section_id': 'acceptance'})
        self.assertEqual(step['session'], {'status': 'busy', 'name': '样例工程 清单排序', 'last_at': int(event_at + 1),
                                           'provider': 'claude', 'model': '示范模型全名', 'effort': 'high'})
        self.assertEqual(step['waiting'][0]['detail'], item)
        guide_detail = self.show(p, 'step-data', 'show-guide')
        self.assertEqual(guide_detail['overlapping_steps'], guide['overlapping_steps'])
        self.assertEqual(guide['blocked'], {
            'code': 'overlap', **overlaps[0],
            'scope_items': [{'repo': 'proj', 'path': path.rstrip('/')} for path in sort_paths],
        })
        self.assertEqual(guide_detail['blocked'], guide['blocked'])
        row = next(r for r in out['rows'] if r.get('req') == open_req)
        self.assertEqual(row['status_code'], 'waiting')
        queue = self.show(p, 'next', '--json')['queue']
        later, = [row for row in queue if row['step'] == 'later-step']
        self.assertEqual((later['ok'], later['why'][0]), (False, clarification))
        next_why = next(s['why'] for s in queue if s['step'] == 'show-guide')
        expected = [
            guide['blocked'],
            dict(overlaps[1], code='overlap', scope_items=[{'repo': 'proj', 'path': 'attachments/cover.txt'}]),
            {'code': 'full', 'used': 2, 'limit': 2},
        ]
        self.assertEqual(guide_detail['blockers'], expected)
        self.assertEqual(next_why, expected)
        messages = (
            '与已开工步骤「清单排序」重叠在 ' + '、'.join(sort_paths[:3]) + ' 等 5 处',
            '与已开工步骤「修正附件说明」重叠在 attachments/cover.txt',
            '并行步骤上限已满（2/2 步；等不得的加 --over-limit "<理由>"）',
        )
        for args, code in [(('next',), 0), (('status',), 0), (('brief',), 0),
                           (('take', 'show-guide'), 2), (('start', '显示说明', 'show-guide'), 2)]:
            with self.subTest(command=args[0]):
                result = p.pg(*args)
                output = result.stdout + result.stderr
                self.assertEqual(result.returncode, code, output)
                self.assertEqual(output.count('与已开工步骤'), 2, output)
                for message in messages:
                    self.assertIn(message, output)
                if args[0] in ('next', 'status', 'brief'):
                    self.assertIn('需求「补充导出条件」还没敲定', output)
                self.assertNotRegex(output, '在写的|在做|范围不合格式')
        idea = self.show(p, 'step-data', 'idea')
        self.assertEqual([x['prompt'] for x in idea['inbox_prerequisites']], ['先核对候选'])
        self.assertNotEqual(p.pg('step-data', 'no-such-step').returncode, 0)

        p.pg('event', 'waiting', '--agent', 'claude', '--session', 'sample-turn', check=True)
        paused = self.show(p, 'groups', '--layers', *config)['overview']
        self.assertEqual(paused['projects'][0]['running_count'], 0)
        self.assertIn('reply', [x['code'] for x in paused['waiting']])


class StepClassification(LayerProject):
    def test_项目列表和步详情透传判定项_终端展示难度类型(self):
        p = self.project()
        req = 'sample'
        examples = load('layers.json')['step_classification']
        files = {'PLAN.md': plan_file([req]), f'requirements/{req}.md': req_file(req, '整理清单')}
        for example in examples:
            name, kind = example['step'], example['kind']
            link = {'req': req} if kind == 'req' else {'kind': kind}
            files[f'steps/{name}.md'] = step_file(name, example['title'], **link, **example['fields'])
        p.init_layout(files)

        project, = self.show(p, 'groups', '--layers')['project_details']
        requirement, = project['requirements']
        groups = {'req': requirement['steps'], 'fix': project['fixes']['steps'], 'candidate': project['candidates']['steps']}
        listed = {r['step']: r for r in self.show(p, 'step', 'list', '--json')}
        head, *lines = p.pg('step', 'list', check=True).stdout.splitlines()
        with self.subTest(source='终端表头'):
            self.assertIn('难度与类型', head)
        for example in examples:
            name, fields = example['step'], example['fields']
            with self.subTest(step=name):
                row, = (r for r in groups[example['kind']] if r['step'] == name)
                detail = self.show(p, 'step-data', name)
                for source, data in [('项目列表', row), ('步详情', detail), ('终端 JSON', listed[name])]:
                    with self.subTest(source=source):
                        self.assertEqual({k: v for k, v in data.items() if k in fields}, fields)
                line, = (line for line in lines if line.startswith(example['title'] + ' '))
                self.assertEqual(line.rsplit('  ', 1)[-1], example['list_text'])


class LayerHistory(LayerProject):
    def test_待细化随负责步和前置步合并解锁(self):
        p = self.project()
        reqs = {'reader': '查看清单', 'summary': '生成摘要', 'plain': '补充说明', 'source': '梳理资料'}
        files = {f'requirements/{name}.md': req_file(name, title) for name, title in reqs.items()}
        files.update({
            'PLAN.md': plan_file(reqs),
            'steps/a-report.md': step_file('a-report', '展示清单', req='reader', after=['prepare', 'z-notes']),
            'steps/b-summary.md': step_file('b-summary', '汇总清单', req='summary',
                                            scope=['steps/a-extra.md'], difficulty=None),
            'steps/a-extra.md': step_file('a-extra', '补清单解释', req='plain', after=['a-report']),
            'steps/plain-view.md': step_file('plain-view', '补页面说明', req='plain',
                                             scope=['steps/plain-view.md'], difficulty=None),
            'steps/a-notes.md': step_file('a-notes', '梳理样表', req='source',
                                          scope=['steps/a-report.md', 'steps/b-summary.md', 'steps/ready.md', 'notes/']),
            'steps/z-notes.md': step_file('z-notes', '查漏项', scope=['steps/a-report.md']),
            'steps/prepare.md': step_file('prepare', '备齐资料', scope=['source/']),
            'steps/ready.md': step_file('ready', '同步索引', scope=['index/']),
            'steps/wide.md': step_file('wide', '通读计划', kind='candidate', scope=['steps/', 'steps/plain-view.md.bak']),
            'steps/done/old-notes.md': step_file('old-notes', '归档的说明', scope=['steps/plain-view.md'], done='2026-11-28'),
        })
        p.init_layout(files, repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        config = ('--config', p.plan_path('config.json'))
        phases = load('layers.json')['detail_guard']
        owner = phases[0]['detailed_by'][0]
        for phase in phases:
            branch = phase.get('merge')
            with self.subTest(phase=branch or '未合并'):
                if branch:
                    p.git(p.root, 'switch', '-qc', branch)
                    if branch == owner['step']:
                        edit = p.commit(p.root, 'notes/sample.txt', '样表说明\n', 'docs: 梳理样表')
                        self.assertEqual(edit.returncode, 0, edit.stderr)
                    else:
                        p.git(p.root, 'commit', '-qm', 'docs: 完成样例', '--allow-empty')
                    p.git(p.root, 'switch', '-q', 'main')
                    p.git(p.root, 'merge', '-q', '--no-ff', branch)
                    p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')

                out = self.show(p, 'groups', '--layers', *config)
                actions = {r['req']: r['action'] for r in out['rows'] if r['kind'] == 'requirement'}
                self.assertEqual(actions['reader'], phase['action'])
                self.assertEqual(actions['summary'], None if branch is None else
                                 {'id': 'detail', 'step': 'b-summary'})
                self.assertEqual(actions['plain'], {'id': 'detail', 'step': 'plain-view'})
                self.assertFalse(any(w['req'] in reqs for w in out['overview']['waiting']))
                project, = out['project_details']
                steps = {s['step']: s for req in project['requirements'] for s in req['steps']}
                detail = self.show(p, 'step-data', 'a-report', *config)
                for row in (steps['a-report'], detail):
                    self.assertEqual(row['state'], 'needs-details')
                    for key in ('detailed_by', 'waiting_after'):
                        self.assertEqual(row[key], phase[key])
                    self.assertEqual(row['blocked'], phase['blocker'])
                    self.assertEqual(row['action'], phase['action'])
                self.assertEqual(detail['blockers'], [phase['blocker']])
                refused = p.pg('take', 'a-report')
                self.assertEqual(refused.returncode, 2)
                self.assertIn(phase['stderr'], refused.stderr)

                summary = steps['b-summary']
                self.assertEqual(summary['detailed_by'], [owner] if branch is None else [])
                self.assertEqual(summary['waiting_after'], [])
                self.assertEqual(steps['a-extra']['detailed_by'], [{'step': 'b-summary', 'name': '汇总清单', 'req': 'summary'}])
                plain = steps['plain-view']
                self.assertEqual((plain['detailed_by'], plain['waiting_after'], plain['blocked']),
                                 ([], [], {'code': 'details', 'missing': ['difficulty']}))
                ready = next(s for s in project['fixes']['steps'] if s['step'] == 'ready')
                self.assertEqual((ready['state'], ready['detailed_by']), ('ready', []))
                if branch == owner['step']:
                    self.assertEqual(steps[branch]['state'], 'merged')

    def test_合进主干就解锁并输出双向依赖(self):
        p = self.project()
        p.init_layout({
            'PLAN.md': plan_file(['reader', 'source']),
            'requirements/reader.md': req_file('reader', '查看清单'),
            'requirements/source.md': req_file('source', '备齐资料'),
            'steps/a-view.md': step_file('a-view', '展示清单', req='reader', scope=['view/'], after=['z-source', 'seed', 'a-fix']),
            'steps/z-source.md': step_file('z-source', '同步资料', req='source', scope=['source/']),
            'steps/a-fix.md': step_file('a-fix', '修正文案', scope=['copy/']),
            'steps/done/seed.md': step_file('seed', '整理初稿', done='2026-11-28'),
            'steps/done/archived-copy.md': step_file('archived-copy', '归档初稿', after=['seed'], done='2026-11-28'),
        }, repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        source_ref = {'step': 'z-source', 'name': '同步资料', 'req': 'source'}
        fix_ref = {'step': 'a-fix', 'name': '修正文案', 'req': None}
        layers = self.show(p, 'groups', '--layers', '--config', p.plan_path('config.json'))
        self.assertEqual(layers['overview']['waiting'], [])
        row, = next(r for r in layers['project_details'][0]['requirements'] if r['req'] == 'reader')['steps']
        blockers = [dict(ref, code='after') for ref in (source_ref, fix_ref)]
        self.assertEqual((row['state'], row['blocked'], row['waiting_after']),
                         ('ready', blockers[0], [source_ref, fix_ref]))

        before = self.show(p, 'step-data', 'a-view')
        self.assertEqual(before['after'], [dict(source_ref, state='ready', no_deploy=False),
                                          {'step': 'seed', 'name': '整理初稿', 'req': None, 'state': 'live', 'no_deploy': False},
                                          dict(fix_ref, state='ready', no_deploy=False)])
        self.assertEqual(before['dependents'], [])
        self.assertEqual(before['blockers'], blockers)
        queued, = [s for s in self.show(p, 'next', '--json')['queue'] if s['step'] == 'a-view']
        self.assertEqual((queued['ok'], queued['why']), (False, blockers))
        detail = self.show(p, 'step-data', 'seed')
        self.assertEqual(detail['dependents'], [
            {'step': 'a-view', 'name': '展示清单', 'req': 'reader', 'state': 'ready', 'no_deploy': False},
            {'step': 'archived-copy', 'name': '归档初稿', 'req': None, 'state': 'live', 'no_deploy': False},
        ])
        for step, label, title in [('a-view', '前置步', '整理初稿'), ('seed', '后续步', '归档初稿')]:
            output = p.pg('step', 'show', step, check=True).stdout
            self.assertIn(label, output)
            self.assertIn(title, output)
        self.assertEqual(self.show(p, 'step', 'show', 'a-view', '--json')['after'], before['after'])

        external = os.path.join(p.tmp, 'prepared')
        for args in [('take', 'a-view'), ('take', 'a-view', '--over-limit', '赶时间')]:
            refused = p.pg(*args)
            self.assertEqual(refused.returncode, 2)
            self.assertIn('等「同步资料」合并', refused.stderr)
        p.git(p.root, 'worktree', 'add', '-qb', 'a-view', external)
        for args in [('take', 'a-view'), ('start', '展示清单', 'a-view')]:
            refused = p.pg(*args, '--over-limit', '赶时间')
            self.assertEqual(refused.returncode, 2)
            self.assertIn('等「同步资料」合并', refused.stderr)
        p.git(p.root, 'worktree', 'remove', external)
        p.git(p.root, 'branch', '-d', 'a-view')

        claimed = p.pg('take', check=True).stdout
        self.assertIn('领到「同步资料」', claimed)
        tree = os.path.join(p.home, '.cache/projectgarden/测试项目/proj-z-source')
        edit = p.commit(tree, 'source/items.txt', '新资料\n', 'feat: 同步资料\n\nStep: z-source')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.pg('land', cwd=tree, check=True)
        partial = self.show(p, 'step-data', 'a-view')
        self.assertEqual(partial['waiting_after'], [fix_ref])
        self.assertEqual(partial['after'][0]['state'], 'merged')

        p.git(p.root, 'switch', '-qc', 'a-fix')
        edit = p.commit(p.root, 'copy/text.txt', '新文案\n', 'fix: 修正文案')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.git(p.root, 'switch', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'a-fix')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        self.assertEqual(self.show(p, 'step-data', 'a-view')['waiting_after'], [])
        self.assertIn('领到「展示清单」', p.pg('take', 'a-view', check=True).stdout)

    def test_一步按上线或合并日计一次(self):
        p = self.project()
        p.init_layout({'steps/copy.md': step_file('copy', '整理文案', scope=['content/'])}, deploy=True)
        today = datetime.datetime.now(ZoneInfo('Asia/Shanghai')).date()
        yesterday = today - datetime.timedelta(days=1)
        deployed = datetime.datetime.combine(today, datetime.time(), ZoneInfo('Asia/Shanghai'))
        deploy_tag = 'deploy/' + today.strftime('%Y%m%d') + '-0000'
        p.git(p.root, 'switch', '-q', '-c', 'copy')
        edit = p.commit(p.root, 'content/copy.md', '新文案\n', 'docs: 整理文案\n\nStep: copy')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.git(p.root, 'switch', '-q', 'main')
        stamp = datetime.datetime.combine(yesterday, datetime.time(13), ZoneInfo('Asia/Shanghai')).isoformat()
        p.git(p.root, 'merge', '-q', '--no-ff', 'copy', env={'GIT_COMMITTER_DATE': stamp})
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        config = ('--config', p.plan_path('config.json'))
        for deploy in (False, True):
            with self.subTest(deploy=deploy):
                if deploy:
                    p.config(deploy=None, repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
                    before = self.show(p, 'groups', '--layers', *config)['overview']
                    self.assertEqual(before['waiting'][0]['code'], 'deploy')
                    self.assertEqual(sum(before['projects'][0]['daily_completed']), 0)
                    p.git(p.root, 'tag', deploy_tag)
                out = self.show(p, 'groups', '--layers', *config)['overview']
                row, = out['other_projects']
                self.assertEqual(row['last_completed'], str(today if deploy else yesterday))
                self.assertEqual(row['daily_completed'][-2:], [int(not deploy), int(deploy)])
                step = self.show(p, 'step-data', 'copy')
                self.assertEqual(step['merged_on'], str(yesterday))
                self.assertEqual(step['deployed_on'], str(today) if deploy else None)
                states = ['needs-details', 'ready', 'in-progress']
                self.assertEqual([cell['state'] for cell in step['track']], states + (['merged', 'live'] if deploy else ['live']))
                live = {'state': 'live', 'at': int(datetime.datetime.fromisoformat(stamp).timestamp())}
                if deploy:
                    live.update(at=int(deployed.timestamp()), tag=deploy_tag)
                self.assertEqual(step['track'][-1], live)
                self.assertEqual(step['branch_commits']['count'], 1)
