# -*- coding: utf-8 -*-
"""Paseo 的会话给状态、开工记录、项目分组和步详情用。"""
import json
import os
from pathlib import Path
from shlex import quote
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
from types import SimpleNamespace
import time
import unittest
from unittest.mock import patch

from harness import Project, layout_files, plan_file, req_file, step_file
from test_spec import load
from test_take import efforts, wt_of
from pgtool import agents, query


class SessionActivitySpec(unittest.TestCase):
    def test_paseo_discovers_windows_shims_and_honors_explicit_overrides(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            bundled = root / 'Programs' / 'Paseo' / 'resources' / 'bin' / 'paseo.cmd'
            explicit = root / 'explicit.cmd'
            other = root / 'other.cmd'
            on_path = root / 'path' / 'paseo.cmd'
            for file in (bundled, explicit, other, on_path):
                file.parent.mkdir(parents=True, exist_ok=True)
                file.touch()
                file.chmod(0o755)
            with patch.object(sys, 'platform', 'win32'), patch.dict(
                    os.environ, {'LOCALAPPDATA': str(root), 'PATH': str(on_path.parent),
                                 'HOME': str(root), 'USERPROFILE': str(root), 'PATHEXT': '.CMD'}, clear=True):
                lookup = agents.paseo_command
                self.assertEqual(lookup(), str(on_path))
                os.environ['PATH'] = ''
                self.assertEqual(lookup(), str(bundled))
                os.environ.update(PASEO_CLI=str(other), PASEO_BIN=str(explicit))
                self.assertEqual(lookup(), str(explicit))
                explicit.unlink()
                self.assertEqual(lookup(), str(other))
                other.unlink()
                self.assertIsNone(lookup())

    def test_windows_paseo_shim_uses_home_from_environment(self):
        home = r"C:\local account\paseo % home"
        command = r'C:\Program Files\Paseo\resources\bin\paseo.cmd'
        args = ['ls', '--global', '--all', '--json']
        with patch.object(sys, 'platform', 'win32'), patch.dict(
                os.environ, PASEO_HOME=home, PASEO_HOST='elsewhere', ComSpec=r'C:\Windows\System32\cmd.exe'), \
                patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, b'[]')) as run:
            self.assertEqual(agents._paseo_json(command, args, time.monotonic() + 1), [])
            self.assertEqual(run.call_args.args[0],
                             r'"C:\Windows\System32\cmd.exe" /d /v:off /s /c ""%PG_PASEO_SHIM%" ls --global --all --json"')
            self.assertEqual(run.call_args.kwargs['env']['PG_PASEO_SHIM'], command)
            self.assertEqual(run.call_args.kwargs['env']['PASEO_HOME'], home)
            self.assertNotIn('PASEO_HOST', run.call_args.kwargs['env'])

    @staticmethod
    def snapshot(rows, permits=()):
        # 两条命令并行拉，按子命令给回复，不按调用先后。
        replies = {'ls': rows, 'permit': permits}
        with (patch.object(agents, 'paseo_command', return_value='paseo'),
              patch.object(agents, '_paseo_json', side_effect=lambda exe, args, deadline: replies[args[0]])):
            return agents.paseo_snapshot()

    def test_Paseo快照并行拉会话列表和待批准_两条共用三秒期限(self):
        rows = [dict(id='main', name='校对清单', cwd='/work', provider='claude/sample', status='idle')]
        replies = {'ls': rows, 'permit': [{'agentId': 'main', 'description': '请确认'}]}
        barrier = threading.Barrier(2, timeout=5)
        deadlines = []

        def fetch(exe, args, deadline):
            deadlines.append(deadline)
            barrier.wait()  # 串行拉时第一条等不到第二条，这里抛 BrokenBarrierError
            return replies[args[0]]

        with (patch.object(agents, 'paseo_command', return_value='paseo'),
              patch.object(agents, '_paseo_json', side_effect=fetch)):
            began = time.monotonic()
            snapshot = agents.paseo_snapshot()
        self.assertEqual(snapshot['main']['waiting'], '请确认')
        self.assertEqual(len(deadlines), 2)
        self.assertEqual(deadlines[0], deadlines[1])
        self.assertAlmostEqual(deadlines[0] - began, 3.0, delta=0.5)

    def test_Paseo快照列表读不到就整份读不到_只有开着的会话才要待批准(self):
        row = dict(id='main', name='校对清单', cwd='/work', provider='claude/sample', status='idle')
        for why, rows, permits, expect in (
                ('列表读不到', None, [], None),
                ('有开着的会话、待批准读不到', [row], None, None),
                ('会话都关了、待批准读不到', [dict(row, status='closed')], None, ['main']),
                ('会话都归档了、待批准读不到', [dict(row, archivedAt='2026-12-15T00:00:00Z')], None, ['main'])):
            with self.subTest(why):
                got = self.snapshot(rows, permits)
                self.assertEqual(None if got is None else sorted(got), expect)
        calls = []

        def listing(exe, args, deadline):
            calls.append(args[0])
            return [row]

        with (patch.object(agents, 'paseo_command', return_value='paseo'),
              patch.object(agents, '_paseo_json', side_effect=listing)):
            self.assertEqual(sorted(agents.paseo_snapshot(permissions=False)), ['main'])
        self.assertEqual(calls, ['ls'])

    def test_宿主子会话合并到主会话并保留等批入口(self):
        main = dict(id='main', name='示例项目 校对清单', cwd='/work', provider='codex/sample', status='idle')
        tree = dict(path='/work', paseosession='main')
        deployment = dict(roles={'app': 'auto'}, no_deploy=False, bad=[])
        for case in load('layout', 'paseo-sessions.json')['descendants']:
            with self.subTest(case['why']):
                rows = [dict(main, status=case.get('main_status', 'idle'))]
                rows.extend(dict(main, **row) for row in case['rows'])
                snapshot = self.snapshot(rows, case.get('permissions', []))
                _, _, linked = agents.project_sessions([], 0, '/project', [tree], snapshot)
                status = {s['id']: agents.session_link('worktree', s)['status'] for s in linked}
                self.assertEqual(status, case['expect'])
                if reply := case.get('reply'):
                    # A standalone deploy session uses the same snapshot but has no branch binding.
                    rows[0]['name'] = '示例项目 上线'
                    snapshot = self.snapshot(rows, case['permissions'])
                    deploy, _, _ = agents.project_sessions([], 0, '/work', [], snapshot)
                    row = query._deploy_action(dict(sessions=deploy, now=0), {'name': '示例项目'}, deployment, {})
                    item, = row['waiting']
                    action = item['action']
                    name = rows[0]['name'] if reply[0] == 'main' else reply[1]
                    self.assertEqual((action['session_id'], action['session'], item['detail']), (reply[0], name, reply[2]))

    def test_配对的Claude忙态只补空闲会话(self):
        fixture = load('layout', 'paseo-sessions.json')
        tree = dict(path='/work', paseosession='main', claudesession='native')
        main = dict(id='main', name='校对清单', cwd='/work', provider='claude/sample', backgroundWork={'count': 0})
        for case in fixture['paired']:
            with self.subTest(case):
                local = dict(fixture['native']['agent'], sessionId='native', cwd='/work', status=case.get('native_status', 'busy'))
                permits = [{'agentId': 'main', 'description': '请确认'}] if case.get('permission') else []
                snapshot = self.snapshot([dict(main, status=case['status'])], permits)
                with (patch.object(agents, 'which', return_value='claude'),
                      patch.object(agents.subprocess, 'run', return_value=SimpleNamespace(stdout=json.dumps([local])))):
                    active, missing, linked = agents.project_sessions(['claude'], 0, '/project', [tree], snapshot)
                self.assertEqual(missing, [])
                self.assertEqual([s['id'] for s in active], [] if case['status'] == 'closed' else ['main'])
                expected = dict(id='main', source='paseo', provider='claude', name=main['name'], match='binding', **case['expect'])
                self.assertEqual(agents.step_session_links(main['name'], [tree], linked, ''), [expected])

    def test_Codex会话目录缺失或为空时不报读不到(self):
        with TemporaryDirectory() as home, patch.dict(os.environ, CODEX_HOME=home):
            self.assertEqual(agents.sessions(['codex'], 0, home), ([], []))
            Path(home, 'sessions').mkdir()
            self.assertEqual(agents.sessions(['codex'], 0, home), ([], []))

    def test_Codex会话目录无权读取时仍报读不到(self):
        with TemporaryDirectory() as home, patch.dict(os.environ, CODEX_HOME=home):
            Path(home, 'sessions').mkdir()
            with patch.object(os, 'scandir', side_effect=PermissionError):
                self.assertEqual(agents.sessions(['codex'], 0, home), ([], ['codex']))

    def test_Codex子线程并入原生主线程(self):
        fixture = load('layout', 'paseo-sessions.json')['codex_threads']
        now = fixture['now']
        main = dict(id='main', name='校对清单', cwd='/work', provider='codex/sample', status='idle')
        tree = dict(path='/work', paseosession='main', codexsession='native-main')
        snapshot = self.snapshot([main])
        for case in fixture['cases']:
            with self.subTest(case['why']), TemporaryDirectory() as directory, patch.dict(os.environ, CODEX_HOME=directory):
                folder = Path(directory, 'sessions', '2026', '01', '01')
                folder.mkdir(parents=True)
                for thread in case['threads']:
                    meta = dict(id=thread['id'], cwd='/work')
                    if parent := thread.get('parent_thread_id'):
                        meta['parent_thread_id'] = parent
                    events = [{'type': 'session_meta', 'payload': meta},
                              {'type': 'event_msg', 'payload': {'type': thread['event']}}]
                    path = folder / (thread['id'] + '.jsonl')
                    path.write_text(''.join(json.dumps(event) + '\n' for event in events), encoding='utf-8')
                    modified = now - thread.get('age', 0)
                    os.utime(path, (modified, modified))
                self.assertEqual([(s['id'], s['busy']) for s in agents.codex(now)], [('native-main', case['busy'])])
                _, _, linked = agents.project_sessions(['codex'], now, '/project', [tree], snapshot)
                link, = agents.step_session_links(main['name'], [tree], linked, '')
                self.assertEqual(link['status'], 'busy' if case['busy'] else 'idle')
                self.assertEqual('runtime_busy' in link, case['busy'])


class PaseoSessions(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)

    def data(self, *args, **kw):
        return json.loads(self.p.pg(*args, check=True, **kw).stdout)

    def test_规划标题带说明时仍用规划阅读清单(self):
        p = self.p
        p.init_layout(read_first={'plan': ['规划规矩.md'], 'step': ['做步规矩.md']})
        fixture = load('session-kinds.json')
        cases = [case for case in fixture['cases'] if case.get('task') in ('澄清', '立项')]
        p.fake_paseo([{'id': str(i), 'name': case['session'].replace(fixture['project'], '测试项目', 1),
                       'cwd': p.root, 'provider': 'codex/model', 'status': 'idle'} for i, case in enumerate(cases)])
        for i, case in enumerate(cases):
            with self.subTest(case['why']):
                text = p.pg('brief', '--session', str(i), check=True).stdout
                self.assertIn('开工先读：规划规矩.md', text)
                self.assertNotIn('做步规矩.md', text)

    def test_需求会话用完整快照匹配并按记录时刻排序_读不到快照照给记录(self):
        p = self.p
        p.init_layout(files=dict(layout_files(), **{
            'PLAN.md': plan_file([('first', '第一项需求'), ('planned', '已敲定的需求')]),
            'requirements/planned.md': req_file('planned', '已敲定的需求')}))
        p.pg('req', 'add', 'sample', '样例需求', '--original', '请登记样例', check=True)
        p.pg('take', 'feat-x', check=True)
        case = load('req-sessions.json')['board']
        record = Path(p.locations()['state']) / 'req-sessions.json'
        record.write_text(json.dumps({'version': 2, 'reqs': case['records']}), encoding='utf-8')
        p.fake_paseo([dict(row, cwd=p.tmp + '/outside') for row in case['snapshot']], case['permissions'])

        def links(**kwargs):
            data = self.data('groups', '--layers', **kwargs)
            reqs = data['project_details'][0]['requirements']
            self.assertEqual({r['req']: r['state'] for r in reqs}, case['states'])
            return {r['req']: r['sessions'] for r in reqs}

        def linked(expect):
            return {req: [dict(s, source='paseo', match='record') for s in rows] for req, rows in expect.items()}

        self.assertEqual(links(), linked(case['expect']))
        self.assertEqual(links(env={'PASEO_CLI': p.tmp + '/missing-cli'}), linked(case['unreadable']))

    def test_第三家按绑定看运行等待空闲和归档(self):
        p = self.p
        p.init_layout(line_limit=1)
        fixture = load('layout', 'paseo-sessions.json')
        agent = fixture['agent']
        sid = agent['id']
        p.fake_paseo([dict(agent, status='running')])
        p.pg('take', 'feat-x', '--provider', 'quartz-provider', '--model', 'opening-model', '--effort', 'reported',
             env={'PASEO_AGENT_ID': sid}, check=True)
        record, = efforts(p)
        self.assertEqual((record['provider'], record['model'], record['effort']),
                         ('quartz-provider', 'opening-model', 'measured'))
        self.assertIn('会话在跑（Paseo 上改过的标题）', p.pg('status', check=True).stdout)

        for case in fixture['cases']:
            with self.subTest(case['why']):
                status, running = case['expect']['status'], case['expect']['running']
                rows = [dict(agent, status=case['status'])] if 'status' in case else []
                p.fake_paseo(rows, case.get('permissions', []))
                expected = case['expect']
                status_data = p.status()
                seat, = status_data['steps_taken']
                self.assertEqual(seat['session'], status)
                queue = self.data('next', '--json')
                self.assertEqual(queue['taking'][0]['session'], status)
                detail = self.data('step-data', 'feat-x')
                session = detail['session']
                self.assertEqual(session['status'], status)
                if status != 'none':
                    self.assertEqual((session['name'], session['provider'], session['model'], session['effort']),
                                     (agent['name'], 'quartz-provider', 'orbit/query-mini', 'measured'))
                board = self.data('groups', '--layers')
                overview = board['overview']
                project, = overview['projects'] + overview['other_projects']
                self.assertEqual(project['running_count'], running)
                replies = [w for w in overview['waiting'] if w['action']['id'] == 'reply']
                if status == 'wait':
                    reply, = replies
                    self.assertEqual((reply['action']['session_id'], reply['detail']), (sid, '确认样例'))
                else:
                    self.assertEqual(replies, [])
                link_status = case['expect']['link_status']
                links = [dict(id=sid, source='paseo', provider='quartz-provider', name=agent['name'],
                              status=link_status, match='binding')] if link_status else []
                row = board['project_details'][0]['requirements'][0]['steps'][0]
                self.assertEqual((row['step'], row['running']), ('feat-x', bool(running)))
                self.assertEqual(row['sessions'], links)
                self.assertEqual(detail['sessions'], links)
                resume_kind = expected.get('resume_kind')
                action = {'id': 'resume', 'step': 'feat-x', 'model': None, 'resume_kind': resume_kind,
                          'branches': [{'repo': 'proj', 'branch': 'feat-x'}]} if resume_kind else None
                for view in (row, detail):
                    self.assertEqual((view['mark'], view['claimed'], view['action']), (expected['mark'], True, action))
                self.assertEqual(seat['mark'], expected['mark'])
                self.assertEqual(board['project_details'][0]['graph']['nodes'][0]['mark'], expected['mark'])
                for paused in (queue['paused'], status_data['steps_paused']):
                    self.assertEqual([(r['step'], r['ok'], r['claimed'], r['resume_kind']) for r in paused],
                                     [('feat-x', True, True, resume_kind)] if resume_kind else [])
                if status in ('idle', 'none'):
                    requirement, = (r for r in board['rows'] if r['kind'] == 'requirement')
                    self.assertEqual((requirement['status_code'], requirement['action']),
                                     ('ready-to-resume' if resume_kind else 'session-idle', action))

    def test_绑定再目录再名字_接手后旧号不再认(self):
        p = self.p
        p.init_layout(repos=[{'name': 'proj', 'path': '.', 'deploy': 'true'}])
        p.pg('take', 'feat-x', env={'PASEO_AGENT_ID': 'previous'}, check=True)
        wt = wt_of(p, 'feat-x')
        p.git(wt, 'push', '-q', 'origin', 'feat-x')
        p.pg('pause', 'feat-x', '--why', '样例换人', check=True)
        fixture = load('layout', 'paseo-sessions.json')['step_matches']
        row = {'provider': fixture['provider'], 'thinking': 'auto', 'status': 'running'}
        p.fake_paseo([dict(row, id='current', cwd=p.tmp + '/elsewhere', name='新会话')])
        p.pg('start', '做一件事', 'feat-x', '--provider', 'quartz-provider', '--model', 'other', '--effort', 'reported',
             env={'PASEO_AGENT_ID': 'current'}, check=True)
        self.assertEqual(efforts(p)[-1]['effort'], 'reported')
        dirs = {'root': p.root, 'tree': wt, 'child': wt.replace(p.home, '~', 1) + '/src', 'other': p.tmp + '/other'}
        agents = {a['id']: dict(row, id=a['id'], name=a['name'], status=a['status'], cwd=dirs[a['dir']])
                  for a in fixture['agents']}
        p.fake_paseo(list(agents.values()))
        detail = self.data('step-data', 'feat-x')
        session = detail['session']
        self.assertEqual((session['name'], session['model'], session['effort']), ('新会话', 'other', 'reported'))
        p.fake_paseo([agents[sid] for sid in ('previous', 'named', 'directory')])
        self.assertEqual(self.data('step-data', 'feat-x')['session']['name'], '目录对上')
        p.fake_paseo([agents['previous'], agents['named']])
        self.assertEqual(self.data('step-data', 'feat-x')['session']['name'], agents['named']['name'])
        self.assertEqual(detail['sessions'], fixture['expect'])

        p.fake_paseo(list(agents.values()))
        edit = p.commit(wt, 'x/sample.txt', '样例\n', 'feat: 加样例')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.git(p.root, 'merge', '-q', '--no-ff', 'feat-x')
        p.git(p.root, 'push', '-q', 'origin', 'main')
        merged = self.data('step-data', 'feat-x')
        self.assertEqual((merged['state'], merged['running'], merged['sessions']), ('merged', False, fixture['expect']))

        Path(p.plan_path('steps/feat-x.md')).unlink()
        p.write_plan('steps/done/feat-x.md', step_file('feat-x', '做一件事', req='first', done='2026-11-27'))
        p.commit_plan()
        done = self.data('step-data', 'feat-x')
        self.assertEqual((done['state'], done['running'], done['session']['status']), ('live', False, 'none'))
        self.assertEqual([s['id'] for s in done['sessions']], fixture['done_ids'])

    def test_与本地编号去重_列不到Paseo时照旧(self):
        p = self.p
        p.init_layout(agents=['claude'])
        p.fake_claude([])
        row = {'id': 'paseo-same', 'provider': 'claude/current-model', 'status': 'running',
               'name': 'Paseo 名字', 'cwd': p.root}
        p.fake_paseo([row])
        p.pg('take', 'feat-x', '--provider', 'claude',
             env={'PASEO_AGENT_ID': row['id'], 'CLAUDE_CODE_SESSION_ID': 'native-same'}, check=True)
        paired = {'sessionId': 'native-same', 'name': '本地名字', 'cwd': p.root, 'status': 'busy'}
        p.fake_claude([paired])
        seat, = p.status()['steps_taken']
        self.assertEqual(seat['sessions'], [{'name': row['name'], 'agent': 'claude', 'busy': True}])
        self.assertIn('这是做「做一件事」的会话', p.pg('brief', '--session', 'native-same', check=True).stdout)
        p.pg('event', 'start', '--agent', 'claude', '--session', 'native-same', '--cwd', wt_of(p, 'feat-x'), check=True)
        p.fake_paseo([])
        self.assertEqual(p.status()['steps_taken'][0]['session'], 'none')

        native = load('layout', 'paseo-sessions.json')['native']
        p.fake_claude([dict(native['agent'], cwd=wt_of(p, 'feat-x'))])
        self.assertEqual(self.data('step-data', 'feat-x')['sessions'], native['expect'])
        p.fake_claude([paired])
        p.env['PASEO_CLI'] = p.stub + '/not-installed'
        baseline, = p.status()['steps_taken']
        self.assertEqual(baseline['session'], 'busy')
        self.assertEqual(baseline['sessions'][0]['name'], paired['name'])
        self.assertEqual(self.data('step-data', 'feat-x')['sessions'], native['unavailable'])
        p.env['PASEO_CLI'] = p.stub + '/paseo'
        finished = Path(p.tmp, 'slow-paseo-finished')
        code = f'import time; from pathlib import Path; time.sleep(5); Path({str(finished)!r}).touch()'
        stall = f'exec {quote(sys.executable)} -c {quote(code)}'
        listed = quote(json.dumps([row], ensure_ascii=False))
        for why, stub in (('退出非零', 'exit 1'), ('非法 JSON', 'echo "not JSON"'), ('列表超时', stall),
                          ('权限超时', f'case "$1" in ls) printf \'%s\\n\' {listed};; *) {stall};; esac')):
            with self.subTest(why):
                p.stub_script('paseo', stub)
                self.assertEqual(p.status(real_paseo_timeout=True)['steps_taken'], [baseline])
                self.assertFalse(finished.exists(), '卡住的替身应该在返回前被超时终止')
                if why == '列表超时':
                    detail = self.data('step-data', 'feat-x', real_paseo_timeout=True)
                    self.assertEqual((detail['session']['status'], detail['sessions']), ('busy', native['unavailable']))
