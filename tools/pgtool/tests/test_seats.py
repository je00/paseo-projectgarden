# -*- coding: utf-8 -*-
"""工作副本里的会话和事件推记号；status、开工提示和看板共用同一批步。"""
import json
import time
import unittest

from harness import Project, layout_files, inbox_file
from test_take import PLAN, wt_of


class Commands(unittest.TestCase):
    def test_status_brief_复盘按步出_老线会话不列(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(PLAN, read_first={'plan': ['业务规矩.md'], 'step': ['工作/通用.md'], 'release': ['RELEASE.md']})
        p.pg('take', '10', check=True)
        tree = wt_of(p, 'login-ui')
        p.fake_claude([{'sessionId': 's1', 'name': '刚开工的会话', 'status': 'busy', 'cwd': tree},
                       {'sessionId': 's2', 'name': '测试项目 主线', 'status': 'idle', 'cwd': p.root},
                       {'sessionId': 's3', 'name': '测试项目 支付线', 'status': 'idle', 'cwd': p.root},
                       {'sessionId': 's4', 'name': '测试项目 规划', 'status': 'idle', 'cwd': p.root},
                       {'sessionId': 's5', 'name': '测试项目 复盘', 'status': 'idle', 'cwd': p.root},
                       {'sessionId': 's6', 'name': '测试项目 review', 'status': 'idle', 'cwd': p.root},
                       {'sessionId': 's7', 'name': '测试项目 发布', 'status': 'idle', 'cwd': p.root}])
        p.config(agents=['claude'])

        js = p.status()
        self.assertEqual([(t['step'], t['block'], t['worktree'], t['session'], t['mark'])
                          for t in js['steps_taken']], [('login-ui', '登录改版', True, 'busy', 'developing')])
        self.assertLess(abs(js['steps_taken'][0]['since'] - time.time()), 600)
        self.assertEqual(js['steps_taken'][0]['paths'], [tree])
        self.assertEqual([(x['step'], x['ok']) for x in js['steps_next']], [
            ('login-rate', True), ('remember-me', False), ('payment', False), ('reports', True), ('copy-fix', True),
        ])
        blocked = js['steps_next'][1]
        self.assertNotIn('why', blocked)
        self.assertEqual(blocked['blockers'], [{'code': 'overlap', 'step': 'login-ui', 'name': '登录页', 'req': 'login',
                                                'scope_items': [{'repo': 'proj', 'path': 'web/login/remember.ts'}]}])
        self.assertEqual(js['steps_next'][2]['blockers'], [{'code': 'clarify', 'req': 'payment', 'name': '支付回调'}])

        out = p.pg('status', check=True).stdout
        self.assertIn('## 占着的步（1 步，并行步骤上限 4）', out)
        self.assertRegex(out, r'「登录页」（登录改版）：占了 \d+ 分钟；工作副本在；会话在跑（刚开工的会话）')
        self.assertIn('1. 「限流」（登录改版）可领', out)
        self.assertIn('与已开工步骤「登录页」重叠在 web/login/remember.ts', out)
        self.assertNotIn('主线', out)
        for key, value in (('--session', 's1'), ('--step', 'login-ui')):
            b = p.pg('brief', key, value, check=True).stdout
            self.assertIn('这是做「登录页」的会话', b)
            self.assertIn('分支 `login-ui`：工作副本 ' + tree, b)
            self.assertIn('开工先读：工作/通用.md', b)
        for session, role in (('s4', '规划'), ('s5', '复盘'), ('s6', 'review')):
            with self.subTest(role=role):
                b = p.pg('brief', '--session', session, check=True).stdout
                self.assertIn(f'这是「{role}」会话', b)
                self.assertIn('开工先读：业务规矩.md', b)
        release = p.pg('brief', '--session', 's7', check=True).stdout
        self.assertIn('这是「发布」会话', release)
        self.assertIn('开工先读：RELEASE.md', release)
        self.assertIn('还没对上哪一步', p.pg('brief', '--session', 's2', check=True).stdout)

        rv = p.pg('review', '--no-fetch', check=True).stdout
        candidates = [line for line in rv.splitlines() if '归档候选' in line]
        self.assertTrue(any('测试项目 主线' in line for line in candidates), rv)
        self.assertFalse(any('刚开工' in line or '规划' in line for line in candidates), candidates)

    def test_Claude在共用检出领步_按会话编号显示运行和提问(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(agents=['claude'])
        p.fake_claude([])
        sid = 'sample-claude'
        p.pg('take', 'feat-x', '--provider', 'claude', env={'CLAUDE_CODE_SESSION_ID': sid}, check=True)
        session = {'sessionId': sid, 'name': '自动标题', 'nameSource': 'derived', 'cwd': p.root}
        for state, session_key, mark, text in (('busy', 'busy', 'developing', '会话在跑'),
                                               ('idle', 'idle', 'session-idle', '会话空闲'),
                                               ('idle', 'wait', 'action-needed', '会话在问你')):
            with self.subTest(session_key):
                p.fake_claude([dict(session, status=state)])
                if session_key == 'wait':
                    p.pg('event', 'waiting', '--agent', 'claude', '--session', sid, '--text', '待回复', check=True)
                taken, = p.status()['steps_taken']
                self.assertEqual((taken['session'], taken['mark']), (session_key, mark))
                self.assertEqual([s['name'] for s in taken['sessions']], [session['name']])
                next_taken, = json.loads(p.pg('next', '--json', check=True).stdout)['taking']
                self.assertEqual(next_taken['session'], session_key)
                for command in ('status', 'next'):
                    self.assertIn(text, p.pg(command, check=True).stdout)

    def test_分支和会话事实推记号(self):
        p = Project()
        self.addCleanup(p.close)
        files = dict(layout_files(), **{'inbox/access.md': inbox_file('access', '开测试权限', ['feat-x'])})
        p.init_layout(files, repos=[{'name': 'proj', 'path': '.', 'check': 'true', 'review_paths': ['guard/']}])
        p.pg('take', 'feat-x', check=True)
        tree = wt_of(p, 'feat-x')
        r = p.commit(tree, 'guard/key-check.txt', '保持默认值\n', 'feat: 改校验说明')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        p.fake_claude([{'sessionId': 's', 'name': '测试项目 做一件事', 'status': 'busy', 'cwd': tree}])
        p.config(agents=['claude'])

        def mark():
            out = p.pg('step', 'show', 'feat-x', '--json', check=True).stdout
            return json.loads(out)['mark']

        self.assertEqual(mark(), 'action-needed')
        p.pg('inbox', 'done', 'access', input='', check=True)
        self.assertEqual(mark(), 'developing')
        p.pg('check', cwd=tree, check=True)
        self.assertEqual(mark(), 'in-review')
        p.pg('reviewed', '--by', '测试', cwd=tree, check=True)
        self.assertEqual(mark(), 'developing')

        code = ('import fcntl,json,os\nfrom pgtool import core as C, landfacts as F\n'
                'C.load_config(%r)\n'
                'd=C.MANAGED.state\nos.makedirs(d,exist_ok=True)\n'
                'with open(F.lock_path(d,"proj"),"w+") as f:\n'
                ' fcntl.flock(f,fcntl.LOCK_EX)\n'
                ' f.write(json.dumps({"branch":"feat-x"}));f.flush()\n'
                ' print(C.collect(light=True,use_mirror=False)["states"]["steps"]["feat-x"][1])'
                % p.plan_path('config.json'))
        self.assertEqual(p.py(code, check=True).stdout.strip(), 'merging')
        p.pg('event', 'waiting', '--session', 's', '--cwd', tree, '--text', '待回复', check=True)
        self.assertEqual(mark(), 'action-needed')


if __name__ == '__main__':
    unittest.main()
