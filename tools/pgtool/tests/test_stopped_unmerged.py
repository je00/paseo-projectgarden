# -*- coding: utf-8 -*-
"""Project the same stalled claim into the command line and board."""
import datetime
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from harness import SRC, step_file
from test_layout import load
sys.path.insert(0, SRC)
from pgtool import agents, core, layout, query, seats, stepstate, take


class StoppedUnmerged(unittest.TestCase):
    @patch.object(query.PF, 'attachment_index', lambda _project: {})
    @patch.multiple(core, REPOS=[('app', None)], LABELS={'app': 'app'}, ROOT='/project',
                    MANAGED=SimpleNamespace(state='/missing-state', req_sessions=Path('/missing-state/req-sessions.json')),
                    PLAN_DIR='/plan', CFG={'name': '样例', 'agents': ['claude']})
    def test_占着空闲过久在三个入口报告(self):
        fixture = load('stopped-unmerged.json')
        now = fixture['now']
        iso = lambda age: datetime.datetime.fromtimestamp(now - age, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        files = {'steps/work.md': step_file('work', '样例步', scope=['content/'])}
        lay = layout.from_files(files)
        tree = dict(repo='app', branch='work', path='/work', head='head', line='样例 样例步', paseosession='worker', claudesession='native')
        repos = {'app': {'mirror': False, 'remote_heads': {'work': 'head'}}}
        for c in fixture['cases']:
            with self.subTest(c['why']):
                row = dict(id='worker', name='样例 样例步', provider='codex/sample', cwd='/work',
                           status=c.get('status'), updatedAt=iso(c.get('age', 0)))
                if c.get('archived_age'):
                    row.update(status='closed', archivedAt=iso(c['archived_age']))
                if c.get('background'):
                    row['backgroundWork'] = {'runningCount': 1}
                listing = [row] if 'status' in c else []
                if c.get('other_running'):
                    listing.append(dict(row, id='other', status='running'))
                if child := c.get('child'):
                    listing.append(dict(row, id='review', name='', cwd='/elsewhere', background=True, status=child['status'],
                                        updatedAt=iso(child['age']), labels={'paseo.parent-agent-id': 'worker'}))
                permission = c.get('permission')
                permits = [{'agentId': 'worker' if permission is True else permission, 'description': '请确认'}] if permission else []
                native = []
                if c.get('native_busy'):
                    row['provider'] = 'claude/sample'
                    row['backgroundWork'] = {'count': 0}
                    native = [dict(id='native', name='命令行会话', agent='claude', cwd='/work', busy=True)]
                trees = [] if c.get('unclaimed') or c.get('detached') else [tree]
                claims = {('app', 'work'): row['name']} if c.get('detached') else {}
                starts = {('app', 'work'): {'run_ts': now - c['claimed_age']}} if 'claimed_age' in c else {}
                config = SimpleNamespace(last=lambda key: 'worker' if key.endswith('.paseosession') else '')
                events = {'native': dict(session='native', paseo_session_id='worker', cwd='/work',
                                         ts=now - c['event'], kind='stop')} if 'event' in c else {}
                pauses = {'app:work': {'at': now - 1, 'why': '暂停'}} if c.get('paused') else {}
                branch = c.get('branch', 'doing')
                with (patch.object(agents, '_paseo_json', side_effect=[None if c.get('unreadable') else listing, permits]),
                      patch.object(agents, 'paseo_command', return_value='paseo'),
                      patch.dict(agents.ADAPTERS, claude=lambda _: native),
                      patch.object(core, 'branch_state', return_value=branch),
                      patch.object(core.F, 'by_branch', return_value=starts),
                      patch.object(core.PS, 'code_config', return_value=config),
                      patch.object(core.LG, 'pause_facts', return_value=pauses),
                      patch.object(core.LF, 'lock_branch', return_value='work' if c.get('merging') else None)):
                    snapshot = agents.paseo_snapshot()
                    sessions, _, links = core.project_sessions(now, trees, snapshot)
                    facts = core.layout_facts(lay, repos, trees, sessions, events, now, claims=claims, read_only=True,
                                              paseo=snapshot, linkable_sessions=links)
                states = layout.states(lay, facts, 'app')
                groups, done_groups = core.project_rows(lay, states, {}, {}, with_effort=False)
                data = dict(layout=lay, facts=facts, states=states, line_limit=4, now=now, worktrees=trees,
                            groups=groups, done_groups=done_groups, repos={}, blocks=[], no_deploy=True,
                            deployment={'roles': {}, 'no_deploy': True, 'auto': False}, inbox={'pending': [], 'resolved': []},
                            unavailable_agents=[], linkable_sessions=[], events={}, lines=[])
                today = datetime.datetime.fromtimestamp(now, datetime.timezone.utc).date()
                (_, rows), overview, detail, waiting = query.board_project(data, {'id': 'sample', 'name': '样例'}, {}, query.overview_dates(today))
                self.assertEqual([w['code'] for w in waiting], [c['code']] if c['code'] else [])
                queue, _, _ = stepstate.evaluate(data)
                status = seats.of(data)
                expected = c['code'] == 'stopped-unmerged'
                self.assertEqual('待你处理' in '\n'.join(seats.text(status, now)), expected)
                self.assertEqual(queue['used'], int(bool(trees or claims) and branch == 'doing'))
                if view := c.get('expect'):
                    step, = detail['fixes']['steps']
                    cli, = query.records(data)
                    seat, = seats.status_json(status)['steps_taken']
                    link, = step['sessions']
                    busy, mark = view['status'] == 'busy', view['mark']
                    self.assertEqual((seat['session'], link['status'], link['id']), (view['status'], view['status'], 'worker'))
                    self.assertEqual([r['mark'] for r in (step, cli, seat, detail['graph']['nodes'][0])], [mark] * 4)
                    self.assertEqual((step['running'], cli['busy'], overview['running_count']), (busy, busy, int(busy)))
                    self.assertEqual(rows[0]['status_code'], 'running' if busy else 'waiting')
                    self.assertEqual(link.get('runtime_busy'), view.get('runtime_busy'))
                    if permission == 'review':
                        item, = waiting
                        self.assertEqual(item['action'], {'id': 'reply', 'step': 'work', 'session': row['name'], 'session_id': 'review'})
                        self.assertEqual(item['detail'], '请确认')
                if expected:
                    step, = detail['fixes']['steps']
                    self.assertEqual(step['mark'], 'stopped-unmerged')
                    item, = waiting
                    sid = 'worker' if c.get('openable') else None
                    stopped = {'at': now - c['age'], 'seconds': c['age'], 'session': row['name'], 'session_id': sid}
                    self.assertEqual(item['action'].get('session_id'), sid)
                    self.assertEqual(item['stopped'], stopped)
                    following, = take.next_payload(queue, {}, lambda _: [], {('app', 'content'): 'content/'})['taking']
                    shown, = seats.status_json(status)['steps_taken']
                    for payload in (following, shown):
                        self.assertEqual((payload['mark'], payload['stopped']), ('stopped-unmerged', stopped))
