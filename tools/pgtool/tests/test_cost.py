# -*- coding: utf-8 -*-
"""pg review 的「花费」：四个数、上一周、读不到、价目表盖写。会话记录是假 HOME 里造的（照 Claude Code 的格式），不读本机的。
认法本身的样例在 spec/fixtures/costs.json（test_spec 逐条对），这里在临时项目上真跑 pg review。"""
import datetime
import json
import os
import re
import time
import unittest

from harness import Project, plan_file, req_file, step_file

DAY = 86400

LAYOUT = {
    'PLAN.md': plan_file(['shop']),
    'requirements/shop.md': req_file('shop', '登录改版'),
    'steps/login-style.md': step_file('login-style', '登录页换新样式', req='shop', scope=['web/'], aliases=['3']),
    'steps/done/pay-callback.md': step_file('pay-callback', '接支付回调', req='shop', scope=['pay/'], aliases=['5', '回调'],
                                          done='2026-11-15'),
    'steps/fix-flaky.md': step_file('fix-flaky', '修偶发红', req='shop', scope=['tests/'], aliases=['6']),
}

M = 1000000          # 价目表盖写成一百万 token 一美元：一次调用一百万输入 token 就是一美元


def enc(path):
    """Claude Code 放一个工作目录的会话记录的目录名。"""
    return re.sub(r'[^A-Za-z0-9]', '-', path)


def iso(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def call(ts, mid, cwd, tools=(), model='model-t', inp=M, out=0):
    return {'type': 'assistant', 'timestamp': iso(ts), 'cwd': cwd, 'sessionId': 'x',
            'message': {'id': mid, 'model': model, 'role': 'assistant',
                        'content': [{'type': 'tool_use', 'id': 't' + mid, 'name': n, 'input': i} for n, i in tools] or [{'type': 'text', 'text': '好'}],
                        'usage': {'input_tokens': inp, 'output_tokens': out, 'cache_read_input_tokens': 0, 'cache_creation_input_tokens': 0}}}


def user(ts, cwd, text, side=False):
    return {'type': 'user', 'timestamp': iso(ts), 'cwd': cwd, 'isSidechain': side, 'message': {'role': 'user', 'content': text}}


class Cost(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p = cls.p = Project()
        p.init_layout(LAYOUT)
        p.fake_claude([])
        p.config(agents=['claude'], prices={'model-t': {'input': 1, 'output': 1, 'cache_read': 1, 'cache_write_5m': 1, 'cache_write_1h': 1},
                                            'claude-opus-5-5': {'input': 1, 'output': 1, 'cache_read': 1, 'cache_write_5m': 1, 'cache_write_1h': 1}})
        cls.cfg = p.plan_path('config.json')
        wt = p.py('from pgtool import core as C\nC.load_config(%r)\nprint(C.WTROOT)' % cls.cfg, check=True).stdout.strip()
        now = cls.now = int(time.time())
        cls.before = int(p.git(p.root, 'rev-list', '--count', 'HEAD').stdout)      # 起项目的几个提交：时刻是现在，算这一周落地的

        def at(ts):
            return {'GIT_AUTHOR_DATE': '@%d +0800' % ts, 'GIT_COMMITTER_DATE': '@%d +0800' % ts}

        def branch(name, msg, ts, merge_at):
            p.git(p.root, 'checkout', '-q', '-b', name, 'main')
            p.write(name + '.txt', msg + '\n')
            p.git(p.root, 'add', '-A')
            p.git(p.root, 'commit', '-q', '--no-verify', '-m', msg, env=at(ts))
            p.git(p.root, 'checkout', '-q', 'main')
            p.git(p.root, 'merge', '-q', '--no-ff', '--no-verify', '-m', "Merge branch '%s'" % name, name, env=at(merge_at))

        branch('pay-callback', 'feat(pay): 接回调\n\nStep: 5', now - 10 * DAY, now - 9 * DAY)          # 上一周合的
        branch('login-style', 'feat: 换样式\n\nStep: 3', now - 3 * DAY, now - 2 * DAY)
        branch('fix-flaky', 'fix: 登录页按钮错位\n\nStep: 3', now - 2 * DAY, now - DAY)                  # 修这一周合的步 3：修补
        branch('unregistered', 'feat: 示例', now - DAY, now - DAY)
        p.write('note.txt', '直接提交\n')
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', 'fix: 不知道修哪步', env=at(now - DAY // 2))  # 没写 Step:
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')

        logs = cls.logs = os.path.join(p.home, '.claude', 'projects')
        root, t = p.root, now - 2 * DAY

        def session(cwd, name, rows, mtime=None):
            d = os.path.join(logs, enc(cwd))
            f = os.path.join(d, name + '.jsonl')
            os.makedirs(os.path.dirname(f), exist_ok=True)
            with open(f, 'w', encoding='utf-8') as fh:
                fh.write(''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n' for r in rows))
            if mtime:
                os.utime(f, (mtime, mtime))
            return f

        # 协调：开在项目根、没领步。2 美元（盖写了价的模型也照盖写的算），代理自己造的不算
        session(root, 'coord', [user(t, root, '排一下活'),
                                call(t, 'c1', root, [('Bash', {'command': 'pg next'})]),
                                call(t + 1, 'c2', root, model='claude-opus-5-5'),
                                call(t + 2, 'c3', root, model='<synthetic>')])
        # 做一步的 A：开在工作副本里。4 美元，流程活 2（推送一次、推送后没发工具的一次）；同一次调用分两行写的只算一次
        a = os.path.join(wt, 'proj-login-style')
        session(a, 'step-a', [user(t, a, '做步 3'),
                              call(t, 'a1', a, [('Read', {'file_path': a + '/x.py'})]),
                              call(t, 'a1', a),
                              call(t + 1, 'a2', a, [('Bash', {'command': 'python3 -m pytest -q'})]),
                              call(t + 2, 'a3', a, [('Bash', {'command': 'git push -q origin login-style'})]),
                              call(t + 3, 'a4', a)])
        # 做一步的 B：开在项目根、跑了 pg take。3 美元，流程活 2（领步、审查子代理里的一次）；没价的模型单列 token
        session(root, 'step-b', [user(t, root, '领一步'),
                                 call(t, 'b1', root, [('Bash', {'command': 'cd %s && pg take 6' % root})]),
                                 call(t + 1, 'b2', root, [('Edit', {'file_path': root + '/x.py'})]),
                                 call(t + 2, 'b3', root, [('Edit', {})], model='mystery-model', inp=600, out=400)])
        session(root, os.path.join('step-b', 'subagents', 'agent-r1'), [user(t, root, '审查这次改动，只读', side=True),
                                                                        call(t + 3, 'r1', root, [('Read', {})])])
        # 分叉出来的会话复制了 B 的头一次调用：按调用去重，不重算
        session(root, 'step-b-fork', [user(t, root, '接着来'), call(t, 'b1', root, [('Bash', {'command': 'cd %s && pg take 6' % root})])])
        # 别的项目的会话不算
        other = os.path.join(p.tmp, 'other')
        session(other, 'o', [user(t, other, '别的'), call(t, 'o1', other, inp=5 * M)])
        # 上一周：协调 1 美元
        session(root, 'coord-old', [user(now - 9 * DAY, root, '上周'), call(now - 9 * DAY, 'p1', root)], mtime=now - 9 * DAY)
        # 早就没动过的记录不读
        session(root, 'ancient', [user(now - 30 * DAY, root, '老'), call(now - 30 * DAY, 'z1', root, inp=100 * M)], mtime=now - 30 * DAY)

    @classmethod
    def tearDownClass(cls):
        cls.p.close()

    def review_data(self, env=None):
        r = self.p.pg('review', '--config', self.cfg, '--json', '--no-fetch', env=env, check=True)
        return json.loads(r.stdout)

    def test_四个数和上一周(self):
        review = self.review_data()
        c = review['cost']
        w, v = c['week'], c['prev']
        days = json.loads(self.p.pg('project-data', env={'PG_TZ': 'UTC'}, check=True).stdout)['days']
        self.assertEqual([w['step_merges'], v['step_merges']], [2, 1])
        for period, costs in (('week', w), ('prev', v)):
            self.assertEqual(review['merges'][period], {key: costs[key] for key in ('since', 'until', 'step_merges')})
            self.assertNotIn('total_merges', costs)
        self.assertEqual(sum(day['step_merges'] for day in days), w['step_merges'])
        self.assertEqual([review['flow'][period]['n'] for period in ('week', 'prev')], [2, 1])
        self.assertAlmostEqual(w['usd'], 9)
        self.assertEqual(w['unpriced'], {'mystery-model': 1000})
        self.assertAlmostEqual(w['per_step_merge'], 4.5)
        self.assertAlmostEqual(w['coord']['usd'], 2)
        self.assertAlmostEqual(w['coord']['share'], 2 / 9)
        self.assertAlmostEqual(w['process']['usd'], 4)
        self.assertAlmostEqual(w['process']['share'], 4 / 7)
        self.assertEqual(w['fix'], {'commits': self.before + 4, 'fixes': 1, 'no_step': 1, 'share': 1 / (self.before + 4)})
        self.assertEqual(w['gaps'], [])
        self.assertAlmostEqual(v['usd'], 1)
        self.assertAlmostEqual(v['per_step_merge'], 1)
        self.assertAlmostEqual(v['coord']['share'], 1)
        self.assertIsNone(v['process'])                     # 上一周没有做一步的会话
        self.assertEqual(v['fix'], {'commits': 1, 'fixes': 0, 'no_step': 0, 'share': 0})

    def test_报告里一节_带再前七天(self):
        out = self.p.pg('review', '--config', self.cfg, '--no-fetch', check=True).stdout
        self.assertIn('\n- 步骤合并 2 次', out)
        self.assertNotIn('总合并', out)
        self.assertNotIn('每周复盘', out)
        self.assertNotIn('上周', out)
        part = out[out.index('## 8. 花费'):]
        self.assertIn('每合并步骤 4.50 美元（再前 7 天 1.00）', part)
        self.assertIn('步骤合并 2 次', part)
        self.assertIn('协调占 22%（再前 7 天 100%）', part)
        self.assertIn('流程活占 57%（再前 7 天 读不到', part)
        self.assertIn('修补提交占', part)
        self.assertIn('没价', part)
        self.assertIn('mystery-model', part)

    def test_没有会话记录目录_读不到_别的照出(self):
        c = self.review_data(env={'CLAUDE_CONFIG_DIR': os.path.join(self.p.tmp, 'nowhere')})['cost']
        for w in (c['week'], c['prev']):
            self.assertIsNone(w['usd'])
            self.assertIsNone(w['per_step_merge'])
            self.assertIsNone(w['coord'])
            self.assertIsNone(w['process'])
            self.assertTrue(any('读不到' in g for g in w['gaps']), w['gaps'])
        self.assertEqual(c['week']['fix']['fixes'], 1)       # 修补只看 git，照出
        out = self.p.pg('review', '--config', self.cfg, '--steps', '--no-fetch', env={'CLAUDE_CONFIG_DIR': os.path.join(self.p.tmp, 'nowhere')})
        self.assertEqual(out.returncode, 0)

    def test_记录格式认不出_读不到(self):
        bad = os.path.join(self.p.tmp, 'bad')
        d = os.path.join(bad, 'projects', enc(self.p.root))
        os.makedirs(d)
        with open(os.path.join(d, 'x.jsonl'), 'w', encoding='utf-8') as f:
            f.write('{"kind":"turn","who":"assistant"}\nnot json\n')
        c = self.review_data(env={'CLAUDE_CONFIG_DIR': bad})['cost']
        self.assertIsNone(c['week']['usd'])
        self.assertTrue(any('认不出' in g for g in c['week']['gaps']), c['week']['gaps'])

    def test_未接入的代理花费提示(self):
        code = ('import json\nfrom pgtool import core as C, cost as K\nC.load_config(%r)\nd = C.collect()\n'
                'C.CFG["agents"] = %r\nprint(json.dumps(K.collect(d, d["now"]), ensure_ascii=False))')
        for agents, usd, words in ((['claude', 'codex'], 9, ('codex', '没算')), ([], None, ('读不到',))):
            with self.subTest(agents=agents):
                info = json.loads(self.p.py(code % (self.cfg, agents), check=True).stdout)
                messages = info['notes'] if agents else info['week']['gaps']
                self.assertTrue(any(all(word in msg for word in words) for msg in messages), messages)
                self.assertAlmostEqual(info['week']['usd'], usd)


class ExternalWorktreeCost(unittest.TestCase):
    def test_别处的工作副本用工作目录归进做一步的花费(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        p.config(agents=['claude'], prices={'model-t': {'input': 1, 'output': 1, 'cache_read': 1,
                                                      'cache_write_5m': 1, 'cache_write_1h': 1}})
        p.fake_claude([])
        wt = os.path.join(p.tmp, 'external-worktree')
        p.git(p.root, 'worktree', 'add', '-qb', 'feat-x', wt, 'origin/main')
        cwd = os.path.join(wt, 'src')
        for where, name in ((cwd, 'step'), (p.root, 'coord'), (os.path.join(p.tmp, 'unrelated'), 'other')):
            rows = [user(time.time(), where, '做事'), call(time.time(), name, where)]
            p.write('.claude/projects/%s/%s.jsonl' % (enc(where), name),
                    ''.join(json.dumps(row) + '\n' for row in rows), root=p.home)
        result = p.pg('review', '--config', p.plan_path('config.json'), '--json', '--no-fetch', check=True)
        week = json.loads(result.stdout)['cost']['week']
        self.assertEqual(week['usd'], 2)
        self.assertEqual(week['coord']['usd'], 1)
        self.assertEqual(week['process']['step_usd'], 1)


if __name__ == '__main__':
    unittest.main()
