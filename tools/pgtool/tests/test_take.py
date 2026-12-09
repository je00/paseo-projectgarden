# -*- coding: utf-8 -*-
"""在临时 Git 项目中领活、检查并行额度和范围、暂停以及并发领活。"""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

from harness import Project, plan_file, req_file, step_file

PLAN = {
    'PLAN.md': plan_file(['login', 'payment']),
    'requirements/login.md': req_file('login', '登录改版'),
    'requirements/payment.md': req_file('payment', '支付回调', confirmed=False),
    'requirements/reports.md': req_file('reports', '查看报表'),
    'steps/login-ui.md': step_file('login-ui', '登录页', req='login', scope=['web/login/', '机器:测试机'], aliases=['10', '旧登录']),
    'steps/login-rate.md': step_file('login-rate', '限流', req='login', scope=['api/login/']),
    'steps/remember-me.md': step_file('remember-me', '记住我', req='login', scope=['web/login/remember.ts']),
    'steps/payment.md': step_file('payment', '收回调', req='payment', scope=['pay/']),
    'steps/reports.md': step_file('reports', '导数据', req='reports', scope=['reports/']),
    'steps/copy-fix.md': step_file('copy-fix', '改文案', kind='fix', scope=['web/pay/']),
    'steps/no-scope.md': step_file('no-scope', '没范围的', kind='fix'),
    'steps/idea.md': step_file('idea', '以后再说', kind='candidate'),
}


def efforts(p):
    path = p.state_path('effort.jsonl')
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def nxt(p):
    return json.loads(p.pg('next', '--json', check=True).stdout)


def codes(q):
    return [(x['step'], [(w['code'], w.get('step')) for w in x['why']]) for x in q['queue']]


def wt_of(p, b):
    return os.path.join(p.home, '.cache/projectgarden/测试项目/proj-%s' % b)


class Take(unittest.TestCase):
    def test_待开工队列的标题和空提示(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/entry.md': step_file('entry', '入口', scope=['app/'])})

        before = p.pg('next', check=True).stdout
        p.pg('take', 'entry', check=True)
        after = p.pg('next', check=True).stdout
        self.assertIn('待开工（按需求先后，再列零碎修补）：', before)
        self.assertIn('没有待开工的步', after)

    def test_只排就绪步骤_旧号仍可领(self):
        p = Project()
        self.addCleanup(p.close)
        sample = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/sample'
        p.init_layout({str(f.relative_to(sample)): f.read_text(encoding='utf-8') for f in sample.rglob('*.md')},
                      repos=[{'name': 'proj', 'label': 'app', 'path': '.'}, {'name': 'ops', 'path': 'ops'}])
        ids = [x['step'] for x in nxt(p)['queue']]
        self.assertIn('login-page', ids)
        self.assertNotIn('login-api', ids)
        self.assertIn('checkout-cart', ids)
        self.assertEqual(p.pg('take', '登录页拆开').returncode, 2)
        r = p.pg('take', '12', check=True)
        self.assertIn('登录页拆开', r.stdout)
        self.assertIn(p.plan_path('steps/login-page.md'), r.stdout)
        self.assertEqual([(e['kind'], e['step'], e['effort']) for e in efforts(p)], [('start', 'login-page', 'unknown')])

    def test_领活_需求澄清和范围_暂停已推和未推的分支(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(PLAN, line_limit=1)
        self.assertEqual(codes(nxt(p)), [('login-rate', []), ('login-ui', []), ('remember-me', []),
                                         ('payment', [('clarify', None)]), ('reports', []), ('copy-fix', [])])
        for step, why in [('payment', '还没敲定'), ('idea', '候选'), ('no-scope', '待细化')]:
            with self.subTest(step):
                result = p.pg('take', step)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn(why, result.stderr)
        p.pg('take', '旧登录', check=True)
        path = wt_of(p, 'login-ui')
        self.assertTrue(os.path.isdir(path))
        self.assertEqual(p.git(p.root, 'config', '--get', 'branch.login-ui.line').stdout.strip(), '登录页')
        self.assertEqual(codes(nxt(p)), [('login-rate', [('full', None)]), ('remember-me', [('overlap', 'login-ui'), ('full', None)]),
                                         ('payment', [('clarify', None), ('full', None)]), ('reports', [('full', None)]),
                                         ('copy-fix', [('full', None)])])
        bad = p.pg('take', 'remember-me', '--over-limit', '等不得')
        self.assertEqual(bad.returncode, 2, bad.stdout + bad.stderr)
        self.assertIn('重叠', bad.stderr)
        p.pg('take', 'copy-fix', '--over-limit', '等不得', check=True)
        draft = Path(wt_of(p, 'copy-fix'), 'draft.txt')
        draft.write_text('还没提交\n')
        bad = p.pg('pause', 'copy-fix', '--why', '稍后再做')
        self.assertIn('有没提交', bad.stderr)
        draft.unlink()
        state_dir = p.state_path()
        for filename in ('land-failed.json', 'paused.json'):
            p.write(filename, json.dumps({'proj:copy-fix': {'at': 10, 'head': p.head(wt_of(p, 'copy-fix')), 'why': '旧记录'}}),
                    root=state_dir)
        p.pg('pause', 'copy-fix', '--why', '稍后再做', check=True)
        for filename in ('land-failed.json', 'paused.json'):
            self.assertEqual(json.loads((state_dir / filename).read_text()), {})
        self.assertFalse(os.path.exists(wt_of(p, 'copy-fix')))
        self.assertIn('copy-fix', [x['step'] for x in nxt(p)['queue']])

        p.commit(path, 'login.txt', '改一下\n', 'feat: 改登录')
        bad = p.pg('pause', 'login-ui', '--why', '暂时没法做')
        self.assertIn('没推', bad.stderr)
        p.git(path, 'push', '-qu', 'origin', 'login-ui')
        result = p.pg('pause', 'login-ui', '--why', '暂时没法做', check=True)
        self.assertIn('pg start', result.stdout)
        self.assertFalse(os.path.exists(path))
        self.assertTrue(p.remote_has('refs/heads/login-ui'))
        self.assertNotIn('login-ui', [x['step'] for x in nxt(p)['queue']])
        self.assertEqual(p.pg('take', 'login-ui').returncode, 2)
        state = json.loads(p.pg('step', 'show', '10', '--json', check=True).stdout)
        self.assertEqual((state['state'], state['mark']), ('in-progress', 'paused'))
        self.assertEqual([e['kind'] for e in efforts(p)], ['start', 'start'])
        self.assertIn('已经开工', p.pg('step', 'detail', 'login-ui', '--difficulty', 'easy',
                                     '--type', 'docs', '--hit', '0').stderr)

    def test_同时领_不领到同一步也不领到重叠的(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(dict(PLAN, **{'steps/web-all.md': step_file('web-all', '整个前端', req='login', scope=['web/'])}))

        def race(a, b):
            procs = [subprocess.Popen([sys.executable, '-m', 'pgtool', 'take', x], cwd=p.root, env=p.env,
                                      text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for x in (a, b)]
            p.procs.extend(procs)
            outputs = [r.communicate(timeout=30) for r in procs]
            self.assertEqual(sorted(r.returncode for r in procs), [0, 2], outputs)
            return [x for x, r in zip((a, b), procs) if r.returncode == 0][0]

        chosen = race('login-ui', 'login-ui')
        p.pg('pause', chosen, '--why', '给下一组并发测试', check=True)
        race('login-ui', 'web-all')
        self.assertEqual(nxt(p)['used'], 1)

    def test_领步和接手的会话绑定_暂停后清除(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        fixture = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/start-records.json'
        cases = json.loads(fixture.read_text(encoding='utf-8'))['bindings']

        def bindings():
            result = p.git(p.root, 'config', '--get-regexp', r'^branch\.feat-x\.(claude|codex|paseo)session$', check=False)
            self.assertIn(result.returncode, (0, 1), result.stderr)
            return dict(line.split('.', 2)[2].split(' ', 1) for line in result.stdout.splitlines())

        for index, case in enumerate(cases):
            with self.subTest(case['why']):
                args = ('start', '做一件事', 'feat-x') if index else ('take', 'feat-x')
                provider = ('--provider', case['provider']) if 'provider' in case else ()
                p.pg(*args, *provider, env=case['env'], check=True)
                self.assertEqual(bindings(), case['expect'])

        p.git(wt_of(p, 'feat-x'), 'push', '-q', 'origin', 'feat-x')
        p.pg('pause', 'feat-x', '--why', '换人', check=True)
        self.assertEqual(bindings(), {})

    def test_换模型接手现成工作副本_记新开工且重试不重复(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        p.pg('take', 'feat-x', '--provider', 'codex', '--model', 'sample-old', '--effort', 'medium', check=True)
        original, = efforts(p)
        path = wt_of(p, 'feat-x')
        start = ('start', '接手会话', 'feat-x')
        actual = ('claude', 'sample-new', 'high')
        options = ('--provider', actual[0], '--model', actual[1], '--effort', actual[2])
        self.assertEqual(p.pg(*start, *options, cwd=path, check=True).stdout.splitlines()[-1], path)
        p.pg(*start, *options, cwd=path, check=True)
        p.pg(*start, cwd=path, check=True)

        before, after = efforts(p)
        self.assertEqual(before, original)
        self.assertEqual((after['kind'], after['step'], after['late']), ('start', 'feat-x', False))
        shown, = json.loads(p.pg('step', 'show', 'feat-x', '--json', check=True).stdout)['efforts']
        for row in (after, shown):
            self.assertEqual((row['provider'], row['model'], row['effort']), actual)


class AdoptWorktree(unittest.TestCase):
    def test_现成工作副本按约定认领(self):
        fixture = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/adopt-worktree.json'
        for case in json.loads(fixture.read_text(encoding='utf-8')):
            with self.subTest(case['why']):
                p = Project()
                try:
                    self.take_case(p, case)
                finally:
                    p.close()

    def take_case(self, p, case):
        p.init_layout(PLAN, line_limit=case.get('limit', 1))
        if case.get('taking'):
            p.pg('take', case['taking'], check=True)
        branch = case['step']
        wt = os.path.join(p.tmp, 'external-worktrees', branch)
        if pause := case.get('pause'):
            p.pg('take', branch, check=True)
            if pause == 'pushed':
                p.git(wt_of(p, branch), 'push', '-q', 'origin', branch)
            p.pg('pause', branch, '--why', '给下次领取', check=True)
            self.assertFalse(os.path.exists(wt_of(p, branch)))
            self.assertEqual(p.git(p.root, 'branch', '--list', branch).stdout, '')
        p.git(p.root, 'worktree', 'add', '-qb', branch, wt, 'origin/main')
        if case.get('remote_only'):
            p.git(wt, 'push', '-q', 'origin', branch)
            p.git(p.root, 'worktree', 'remove', wt)
        if case.get('line'):
            p.git(p.root, 'config', 'branch.%s.line' % branch, case['line'])
        if case.get('record'):
            p.py('from pgtool import effort as F\n'
                 'F.add(%r, {"repo": "proj", "branch": %r, "effort": "high", "kind": "start"})'
                 % (str(p.state_path()), branch),
                 check=True)
        before = efforts(p)
        if 'used' in case:
            queue = nxt(p)
            self.assertEqual(queue['used'], case['used'])
            self.assertNotIn(branch, [row['step'] for row in queue['queue']])

        result = p.pg('take', branch, '--provider', 'codex', env={'CODEX_THREAD_ID': 'adopting-session'},
                      cwd=p.root if case.get('remote_only') else wt)
        self.assertFalse(os.path.exists(wt_of(p, branch)))
        if 'refuse' in case:
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            self.assertIn(case['refuse'], result.stderr)
            if 'resume_while_claimed' in case:
                paused = next(row for row in queue['paused'] if row['step'] == branch)
                self.assertEqual((paused['claimed'], paused['resume_kind'], paused['why']),
                                 (True, 'orphan', case['resume_while_claimed']))
                for command in ('next', 'status'):
                    output = p.pg(command, check=True).stdout
                    self.assertTrue(any('原会话已结束' in line and wt in line for line in output.splitlines()), output)
                resume = p.pg('start', '接手会话', branch, cwd=wt, check=True)
                self.assertEqual(resume.stdout.splitlines()[-1], wt)
                self.assertEqual(nxt(p)['used'], case['used'])
                return
            if (blocker := case.get('resume_blocker')):
                resume = p.pg('start', '接手会话', branch, cwd=wt)
                self.assertEqual(resume.returncode, 2)
                self.assertIn(case['refuse'], resume.stderr)
                p.git(wt, 'push', '-q', 'origin', branch)
                p.git(p.root, 'worktree', 'remove', wt)
                paused, = nxt(p)['paused']
                self.assertEqual((paused['step'], paused['ok'], paused['why']), (branch, False, [blocker]))
            self.assertEqual(efforts(p), before)
            return

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(wt + '（已在这里）', result.stdout)
        self.assertEqual(nxt(p)['used'], case['used'])
        self.assertEqual(p.git(p.root, 'config', '--get', 'branch.%s.codexsession' % branch).stdout.strip(),
                         'adopting-session')
        *history, rec = efforts(p)
        self.assertEqual(history, before)
        self.assertEqual((rec['kind'], rec['step'], rec['late']), ('start', branch, False))
        again = p.pg('take', branch, cwd=wt)
        self.assertEqual(again.returncode, 2, again.stdout + again.stderr)
        self.assertIn('已开工', again.stderr)
        self.assertEqual(efforts(p), [*before, rec])
        if case.get('pause_external'):
            self.pause_external(p, branch, wt)

    def pause_external(self, p, branch, wt):
        p.commit(wt, 'login.txt', '未推送的改动\n', 'feat: 改登录')
        head = p.head(wt)
        draft = Path(wt, 'draft.txt')
        draft.write_text('未提交的改动\n', encoding='utf-8')

        result = p.pg('pause', branch, '--why', '稍后接手', cwd=wt, check=True)
        self.assertIn('留着工作副本 ' + wt, result.stdout)
        self.assertEqual(p.head(wt), head)
        self.assertEqual(draft.read_text(encoding='utf-8'), '未提交的改动\n')
        self.assertFalse(p.remote_has('refs/heads/' + branch))
        claim = p.git(p.root, 'config', '--get-regexp', rf'^branch\.{branch}\.(line|codexsession)$', check=False)
        self.assertEqual(claim.returncode, 1, claim.stdout + claim.stderr)
        queue = nxt(p)
        paused, = queue['paused']
        self.assertEqual((queue['used'], paused['step'], paused['claimed'], paused['paused_reason']),
                         (0, branch, False, '稍后接手'))

        resume = p.pg('start', '接手会话', branch, cwd=wt, check=True)
        self.assertEqual(resume.stdout.splitlines()[-1], wt)
        self.assertEqual(nxt(p)['used'], 1)
        self.assertEqual(json.loads(p.state_path('paused.json').read_text(encoding='utf-8')), {})

    def test_别的仓库开副本失败_原来的副本还在(self):
        p, other = Project(), Project()
        self.addCleanup(p.close)
        self.addCleanup(other.close)
        p.init_layout({'steps/joint.md': step_file('joint', '两仓库的步', scope=['x/', 'other:y/'],
                                                   repos=['proj', 'other'])},
                      repos=[{'name': 'proj', 'path': '.'}, {'name': 'other', 'path': other.root}])
        wt = os.path.join(p.tmp, 'external-worktree')
        p.git(p.root, 'worktree', 'add', '-qb', 'joint', wt, 'origin/main')
        os.makedirs(wt_of(p, 'joint').replace('proj-joint', 'other-joint'))
        result = p.pg('take', 'joint', cwd=wt)
        self.assertIn('路径已经被占用', result.stderr)
        self.assertEqual(p.git(wt, 'branch', '--show-current').stdout.strip(), 'joint')
        self.assertEqual(efforts(p), [])


class Models(unittest.TestCase):
    def test_模型编号按名单换完整名_领活状态和步详情一致(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        fixture = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/start-records.json'
        model_list = json.loads(fixture.read_text(encoding='utf-8'))['model_list']
        p.write('model-list.json', json.dumps(model_list), root=p.data_path('cache'))
        suggested = {'provider': 'claude', 'model': 'opus', 'effort': 'high'}
        p.write('models.json', json.dumps({'rows': {'fallback': suggested}}), root=p.data_path('config'))

        full_name = 'claude-opus-5-5'
        take = p.pg('take', 'feat-x', '--provider', 'claude', '--model', full_name, '--effort', 'high', check=True).stdout
        self.assertIn('主会话建议（后端） claude · %s · 档 high' % full_name, take)
        status = p.pg('status', check=True).stdout
        for command, output in (('pg take', take), ('pg status', status)):
            with self.subTest(command):
                self.assertNotIn('与建议不一致', output)

        rec, = json.loads(p.pg('step', 'show', 'feat-x', '--json', check=True).stdout)['efforts']
        self.assertEqual((rec['model'], rec['suggested'], rec['flags']), (full_name, dict(suggested, model=full_name), []))

    def test_建议解释用途_领活提示实际模型不同(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/entry.md': step_file('entry', '入口', scope=['app/'], types=['backend', 'docs'])})
        fallback = {'provider': 'sample-provider', 'model': 'sample-main', 'effort': 'medium'}
        p.write('models.json',
                json.dumps({'rows': {'backend/medium': fallback, 'fallback': fallback}}), root=p.data_path('config'))
        nxt_output = p.pg('next', check=True).stdout
        taken = p.pg('take', 'entry', '--provider', 'sample-provider', '--model', 'sample-actual',
                     '--effort', 'medium', check=True).stdout
        self.assertIn('与建议不一致', taken)
        for out in (nxt_output, taken):
            self.assertRegex(out, '兜底建议 .*主建议用不了')
            self.assertRegex(out, '次要类型（文档）建议 .*独立交给子代理')

    def test_只缺档_老步没有实用模型记录(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/entry.md': step_file('entry', '入口', scope=['app/']),
                       'steps/done/old.md': step_file('old', '旧步', done='2026-11-20')})
        p.py('from pgtool import effort as F\n'
             'F.add(%r, {"repo": "proj", "branch": "old", "effort": "high", "kind": "change"})'
             % str(p.state_path()), check=True)
        take = p.pg('take', 'entry', '--provider', 'sample-provider', '--model', 'sample-main', check=True).stdout
        step = p.pg('step', 'show', 'entry', check=True).stdout
        status = p.pg('status', check=True).stdout
        for out in (take, step, status):
            self.assertIn('档不明', out)
            self.assertNotIn('实际使用不明', out)
        old = p.pg('step', 'show', 'old', check=True).stdout
        self.assertIn('档位  high', old)
        self.assertNotIn('实际使用不明', old)
        self.assertNotIn('档不明', old)

    def test_建议和实用档_保存开工时的表_三处标出来(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/entry.md': step_file('entry', '入口', scope=['app/'], difficulty='hard',
                                                   types=['backend', 'docs'], hits=[1, 2, 3, 4])})
        table = p.data_path('config', 'models.json')
        expected = {'provider': 'claude', 'model': 'sample-main', 'effort': 'high'}
        p.write(table, json.dumps({'rows': {'backend/hard': expected,
                                           'docs/*': {'provider': 'codex', 'model': 'sample-docs', 'effort': 'low'},
                                           'review/hard': {'provider': 'antigravity', 'model': 'sample-review'}}}))
        got = nxt(p)['queue'][0]
        self.assertEqual((got['difficulty'], got['types'], got['hits']), ('hard', ['backend', 'docs'], [1, 2, 3, 4]))
        self.assertEqual(got['suggestions']['main'], expected)
        questions = '1 方案未定、2 高风险变更、3 跨仓库或协议变更、4 并发与时序'
        for args in (('next',), ('take', 'entry', '--provider', 'claude', '--model', 'sample-actual', '--effort', 'low'),
                     ('start', '测试线', 'entry')):
            with self.subTest(command=args[0]):
                out = p.pg(*args, env={'CLAUDE_EFFORT': 'high'}, check=True).stdout
                for word in ('hard', 'backend', 'docs', questions, '主会话建议', '次要类型',
                             '审查子代理建议', 'sample-main', 'sample-docs', 'sample-review'):
                    self.assertIn(word, out)
        rec, = efforts(p)
        self.assertEqual({k: rec[k] for k in ('difficulty', 'hits', 'provider', 'model', 'effort', 'suggested')},
                         {'difficulty': 'hard', 'hits': [1, 2, 3, 4], 'provider': 'claude', 'model': 'sample-actual',
                          'effort': 'high', 'suggested': expected})
        p.write(table, '{"rows": {}}', root=p.home)
        status = p.pg('status', check=True).stdout
        taken, _, rest = status.partition('## 接下来')
        self.assertRegex(taken, '「入口」[^\n]+与建议不一致')
        self.assertIn('与建议不一致', rest)
        out = p.pg('step', 'show', 'entry', check=True).stdout
        self.assertIn(questions, out)
        self.assertIn('与建议不一致', out)
        detail = json.loads(p.pg('step', 'show', 'entry', '--json', check=True).stdout)
        self.assertEqual(detail['difficulty'], 'hard')
        shown = detail['efforts'][0]
        self.assertEqual((shown['flags'], shown['suggested']), (['mismatch'], expected))

        p.pg('pause', 'entry', '--why', '换模型', check=True)
        out = p.pg('take', 'entry', check=True).stdout
        self.assertNotIn('建议', out)
        now = json.loads(p.pg('step', 'show', 'entry', '--json', check=True).stdout)['efforts'][0]
        self.assertEqual((now['provider'], now['model'], now['effort'], now['suggested'], now['flags']),
                         ('unknown', 'unknown', 'unknown', None, ['unknown']))
        self.assertEqual(len(efforts(p)), 2)
        self.assertIn('实际使用不明', p.pg('status', check=True).stdout)

    def test_Codex在共用检出领步_按会话轨迹记档和推状态(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(agents=['codex', 'claude'])
        p.fake_claude([])
        sid = 'sample-session'
        env = {'CODEX_THREAD_ID': sid}
        path = '.codex/sessions/2026/01/01/rollout-sample-%s.jsonl' % sid
        records = [{'type': 'session_meta', 'payload': {'id': sid, 'cwd': p.root}},
                   {'type': 'event_msg', 'payload': {'type': 'task_complete'}},
                   {'type': 'event_msg', 'payload': {'type': 'task_started'}},
                   {'type': 'turn_context', 'payload': {'effort': 'xhigh'}}]

        def save():
            p.write(path, ''.join(json.dumps(x) + '\n' for x in records), root=p.home)

        save()
        p.pg('take', 'feat-x', '--provider', 'codex', '--model', 'sample-code', env=env, check=True)
        self.assertEqual(efforts(p)[0]['effort'], 'xhigh')
        step, = p.status()['steps_taken']
        self.assertEqual((step['session'], step['mark']), ('busy', 'developing'))
        records.extend([{'type': 'event_msg', 'payload': {'type': 'turn_aborted'}},
                        {'type': 'event_msg', 'payload': {'type': 'item_completed'}}])
        save()
        step, = p.status()['steps_taken']
        self.assertEqual((step['session'], step['mark']), ('idle', 'session-idle'))
        p.fake_claude([{'sessionId': 'sample-handoff', 'name': '自动标题', 'nameSource': 'derived', 'status': 'idle', 'cwd': p.root}])
        p.pg('start', '做一件事', 'feat-x', '--provider', 'claude', '--model', 'sample-docs',
             env=dict(env, CLAUDE_CODE_SESSION_ID='sample-handoff'), check=True)
        records.append({'type': 'event_msg', 'payload': {'type': 'task_started'}})
        save()
        step, = p.status()['steps_taken']
        self.assertEqual((step['session'], step['mark']), ('idle', 'session-idle'))
        self.assertEqual([x['agent'] for x in step['sessions']], ['claude'])


if __name__ == '__main__':
    unittest.main()
