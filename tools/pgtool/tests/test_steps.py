# -*- coding: utf-8 -*-
"""pg review 的「按步耗时和返工」：开工 → 首个提交 → 最后提交 → 合并 → 上线四段，检查几趟，返工迹象，探路的漏判和白探。"""
import datetime
import json
import os
import sys
import time
import unittest

from harness import Project, req_file, step_file
from test_spec import load
from pgtool import steps

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'src'))

H = 3600
BJ = datetime.timezone(datetime.timedelta(hours=8))

LAYOUT = {
    'steps/%s.md' % slug: step_file(slug, name, aliases=[alias])
    for slug, name, alias in [('feat-x', '换登录样式', '11'), ('flaky', '修偶发红', '12'), ('scout-pay', '探路：接支付回调', '13'),
                              ('feat-pay', '接支付回调', '14'), ('feat-one', '审查一轮', '15'), ('feat-sms', 'SMS: Send alerts', '17'),
                              ('plain-en', '英文说明', '18')]
}
LAYOUT['steps/done/scout-sms.md'] = step_file('scout-sms', 'Scout: 17', aliases=['16'], done='2026-11-01')


class ScoutConclusionSpec(unittest.TestCase):
    def test_周复盘按结论算白探(self):
        for case in load('scout-conclusions.json'):
            with self.subTest(rule=case['why']):
                plan = {'scout': dict(name='探路：示例', scout=True, docs=[], body=case['body'])}
                result = steps.scouts([{'step': 'scout', 'scout': True}], plan, {})
                self.assertEqual(result['wasted'], ['scout'] if case['wasted'] else [])


class Steps(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p = cls.p = Project()
        doc = '工作/方案/支付.md'
        references = '`spec/README.md`、`docs/adr/0001.md`、`GLOSSARY.md`、`docs/baseline.md`、`工作/方案/通用.md`'
        background = 'requirements/background.md'
        req = 'requirements/payment.md'
        layout = dict(LAYOUT, **{
            req: req_file('payment', '支付方案'),
            background: req_file('background', '共同背景'),
            'steps/scout-pay.md': step_file('scout-pay', '探路：回调前提',
                                           scope=['steps/feat-notes.md', req],
                                           text=f'参考 {references} 和 `{background}`，结论见 `{doc}`「验证」。'),
            'steps/feat-pay.md': LAYOUT['steps/feat-pay.md'] + f'\n照 `{doc}` 实现。\n',
            'steps/feat-x.md': LAYOUT['steps/feat-x.md'] + f'\n参考 {references} 和 `{background}`。\n',
            'steps/feat-one.md': LAYOUT['steps/feat-one.md'] + f'\n照 `{req}` 执行。\n',
            'steps/done/feat-notes.md': step_file('feat-notes', '落实结论', done='2026-11-01'),
            'steps/scout-title.md': step_file('scout-title', '探路：英文说明'),
        })
        p.init_layout(layout, workdocs=['工作/方案'])
        cls.cfg = p.plan_path('config.json')
        cls.base = base = int(time.time()) - 3 * 86400
        cls.t = {}
        eff = []

        def at(ts):
            return {'GIT_AUTHOR_DATE': '@%d +0800' % ts, 'GIT_COMMITTER_DATE': '@%d +0800' % ts}

        def branch(name, commits, merge_at, started=None, changes=()):
            p.git(p.root, 'checkout', '-q', '-b', name, 'main')
            for i, (ts, msg) in enumerate(commits):
                p.write('%s-%d.txt' % (name, i), msg + '\n')
                p.git(p.root, 'add', '-A')
                p.git(p.root, 'commit', '-q', '--no-verify', '-m', msg, env=at(ts))
            p.git(p.root, 'checkout', '-q', 'main')
            p.git(p.root, 'merge', '-q', '--no-ff', '--no-verify', '-m', "Merge branch '%s'" % name, name, env=at(merge_at))
            if started is not None:
                eff.append({'repo': 'proj', 'branch': name, 'line': '测试', 'effort': 'medium', 'hits': [], 'kind': 'start', 'late': False, 'ts': started})
            for ts, lv in changes:
                eff.append({'repo': 'proj', 'branch': name, 'effort': lv, 'why': '改档', 'kind': 'change', 'ts': ts})
            cls.t[name] = merge_at

        for path in references.split('、'):
            p.write(path.strip('`'), '# 通用参考\n')
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', 'docs: 加公共参考', env=at(base - 11 * 86400))
        # 16：探路步早就合了、收进已做文件；打第一个上线标记以前合的
        branch('scout-sms', [(base - 10 * 86400, 'docs(plan): 探路短信')], base - 10 * 86400 + H)
        first_tag = 'deploy/' + datetime.datetime.fromtimestamp(base - H, BJ).strftime('%Y%m%d-%H%M')
        p.git(p.root, 'tag', first_tag)
        # 11：开工 base，首个提交 +1h，最后 +3h，合并 +4h；修补 2/3、审查两轮，没探路 → 漏判；中途改过一次档
        branch('feat-x', [(base + 1 * H, 'feat(login): 换新样式'),
                          (base + 2 * H, 'fix(login): 照独立审查改边框'),
                          (base + 3 * H, 'fix(login): 照审查第二轮改')],
               base + 4 * H, started=base, changes=[(base + 2 * H, 'high')])
        # 12：没记开工（查不到那段空着）；主提交就是 fix，不算返工
        branch('flaky', [(base + 5 * H, 'fix(test): 修偶发红')], base + 6 * H)
        # 13：探路结论写在引用的方案页，方案页删了也从 Git 读到。
        p.git(p.root, 'checkout', '-q', '-b', 'scout-pay', 'main')
        p.write(doc, '# 验证\n\n前提全对、做法没变。\n')
        p.write('spec/README.md', '# 通用参考\n\n修正一处错字。\n')
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', 'docs(plan): 探路写结论', env=at(base + 7 * H))
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-verify', '-m', "Merge branch 'scout-pay'", 'scout-pay', env=at(base + 8 * H))
        p.git(p.root, 'rm', '-q', doc)
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', 'docs: 收掉探路方案', env=at(base + 8 * H + 60))
        cls.t['scout-pay'] = base + 8 * H
        eff.append({'repo': 'proj', 'branch': 'scout-pay', 'line': '测试', 'effort': 'low', 'hits': [], 'kind': 'start', 'late': False, 'ts': base + 6 * H})
        # 14：探过路的开写步，返工多也不算漏判
        branch('feat-pay', [(base + 10 * H, 'test(pay): 先写会红的'),
                            (base + 11 * H, 'feat(pay): 接回调'),
                            (base + 12 * H, 'fix(pay): 照审查改'),
                            (base + 13 * H, 'fix(pay): 照审查第二轮改')],
               base + 14 * H, started=base + 9 * H + 1800)
        # 15：一轮审查落成两个提交（先红的题、照审查改），算一轮；修补 2/4 不过半
        branch('feat-one', [(base + 10 * H, 'feat(one): 一'), (base + 10 * H + 60, 'feat(one): 二'),
                            (base + 10 * H + 120, 'test(one): 审查补的几条（先红）'), (base + 10 * H + 180, 'fix(one): 照独立审查改')],
               base + 10 * H + 600)
        # 17：探过路（16，不在这一周），返工多也不算漏判
        branch('feat-sms', [(base + 11 * H, 'feat(sms): 发'), (base + 11 * H + 60, 'fix(sms): 照审查改'),
                            (base + 11 * H + 120, 'fix(sms): 照审查第二轮改')], base + 11 * H + 600)
        # 18：说明大多没写类型，修补认不出
        branch('plain-en', [(base + 12 * H, 'Tests for thing (red)'), (base + 12 * H + 60, 'thing: done'),
                            (base + 12 * H + 120, 'docs: thing')], base + 12 * H + 600)
        # 上线：+15h 打一个标记，四步都带上
        cls.deploy = datetime.datetime.fromtimestamp(base + 15 * H, BJ).replace(second=0)
        tag = 'deploy/' + cls.deploy.strftime('%Y%m%d-%H%M')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        p.git(p.root, 'tag', tag)
        p.git(p.root, 'push', '-q', 'origin', tag)
        # 记档
        with p.state_path('effort.jsonl').open('w', encoding='utf-8') as f:
            for r in eff:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        # 代码健康的时长：feat-x 分支上两趟（1 分钟、2 分钟），主干上那趟不算
        root = p.git(p.root, 'rev-list', '--max-parents=0', 'main').stdout.split()[0]
        history = p.data_path('machine', 'health-times', root[:12])
        history.mkdir(parents=True, exist_ok=True)
        fx = p.git(p.root, 'rev-list', '--no-merges', 'feat-x', '-n', '2').stdout.split()
        for i, (c, wall) in enumerate([(fx[0], 60.0), (fx[1], 120.0), (p.head(), 30.0)]):
            name = f'2026111{i}T000000Z-{c[:10]}-{i}.json'
            with (history / name).open('w', encoding='utf-8') as f:
                json.dump({'version': 1, 'commit': c, 'wall': wall, 'start': 0, 'end': 0, 'id': str(i)}, f)
        cls.out = json.loads(p.pg('review', '--config', cls.cfg, '--no-fetch', '--json', check=True).stdout)
        cls.rows = {r['branch']: r for r in cls.out['steps']['rows']}

    @classmethod
    def tearDownClass(cls):
        cls.p.close()

    def test_这一周合了的步都在(self):
        self.assertEqual(set(self.rows), {'feat-x', 'flaky', 'scout-pay', 'feat-pay', 'feat-one', 'feat-sms', 'plain-en'})
        self.assertEqual(self.rows['feat-x']['step'], 'feat-x')

    def test_四段时间(self):
        s = self.rows['feat-x']['seg']
        self.assertEqual(s['start'], 1 * H)
        self.assertEqual(s['write'], 2 * H)
        self.assertEqual(s['wait'], 1 * H)
        self.assertEqual(s['deploy'], int(self.deploy.timestamp()) - self.t['feat-x'])

    def test_查不到开工的那段空着(self):
        r = self.rows['flaky']
        self.assertIsNone(r['seg']['start'])
        self.assertIn('start', r['gaps'])
        self.assertEqual(r['seg']['write'], 0)
        self.assertEqual(r['seg']['wait'], 1 * H)

    def test_修补占比和审查轮数(self):
        for branch, why, expected in (
            ('feat-x', '两轮审查', (2, 3, 2)),
            ('flaky', '主提交就是 fix 的不算返工', (0, 1, 0)),
            ('feat-pay', '先写会红的测试不算修补', (2, 4, 2)),
            ('feat-one', '一轮审查落成两个提交算一轮', (2, 4, 1)),
        ):
            with self.subTest(branch=branch, why=why):
                row = self.rows[branch]
                self.assertEqual((row['fixes'], row['commits'], row['rounds']), expected)
        self.assertEqual(self.rows['feat-x']['effort_changes'], 1)

    def test_说明大多没写类型的修补认不出(self):
        r = self.rows['plain-en']
        self.assertIsNone(r['fixes'])
        self.assertIn('fix_share', r['gaps'])

    def test_打上线标记以前合的不算这一周上线(self):
        self.assertNotIn('scout-sms', self.rows)

    def test_检查按分支上的提交认(self):
        c = self.rows['feat-x']['checks']
        self.assertEqual(c['runs'], 2)
        self.assertEqual(c['minutes'], 3.0)
        self.assertEqual(self.rows['flaky']['checks']['runs'], 0)

    def test_探路按名称别名和工作文档配对(self):
        self.assertTrue(self.rows['scout-pay']['scout'])
        self.assertFalse(self.rows['feat-pay']['scout'])
        s = self.out['steps']['scouts']
        self.assertCountEqual(s['pairs'], [
            ['scout-pay', 'feat-pay'], ['scout-pay', 'feat-notes'], ['scout-pay', 'feat-one'],
            ['scout-sms', 'feat-sms'], ['scout-title', 'plain-en'],
        ])
        self.assertEqual(s['missed'], ['feat-x'])          # 14、17 返工也多，但探过路；15 一轮、修补不过半
        self.assertEqual(s['wasted'], ['scout-pay'])     # 在 Git 里已删的方案页读到结论

    def test_只出这一节的开关(self):
        out = self.p.pg('review', '--config', self.cfg, '--no-fetch', '--steps', check=True).stdout
        self.assertIn('按步耗时和返工', out)
        self.assertNotIn('代码健康的拦截和提醒', out)
        self.assertIn('换登录样式', out)
        self.assertIn('漏判', out)

    def test_完整报告里也有这一节(self):
        out = self.p.pg('review', '--config', self.cfg, '--no-fetch', check=True).stdout
        self.assertIn('按步耗时和返工', out)

    def test_不带config往上找(self):
        out = self.p.pg('review', '--no-fetch', '--steps', check=True).stdout
        self.assertIn('换登录样式', out)


if __name__ == '__main__':
    unittest.main()
