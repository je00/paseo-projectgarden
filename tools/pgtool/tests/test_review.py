# -*- coding: utf-8 -*-
"""复盘报告：代码健康新增提醒、清理里的归档候选、近 7 天上线几次、中英文用词。"""
import json
import os
import sys
import time
import unittest

from harness import Project
from test_spec import load

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'src'))
from pgtool import cli, clock, core as B, cost as K, i18n, review as R, steps as S, words as WD  # noqa: E402

DAY = 86400


class HealthReview(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(B.CFG)
        B.CFG.clear()
        B.CFG.update({'name': '测试项目', 'repos': [{'name': 'proj', 'health': {'arch': {'enabled': True}}}]})

    def tearDown(self):
        B.CFG.clear()
        B.CFG.update(self.cfg)

    def test_复盘报告列出新增提醒(self):
        now = time.time()
        previous = now - 8 * DAY
        date = clock.local_time(previous).strftime('%m-%d')
        new_file = 'c.py 850（新项，上限 800）'
        for why, old, current, present, absent in (
            ('按条目名比，数字和括号变了不算新',
             ['a.py 1901', 'b.py 900'],
             ['a.py 1950（新项，上限 800）', 'b.py 905（新项，上限 800）', new_file],
             ['新增 1 条', 'c.py'], ['a.py']),
            ('之前没有这类就都算新', [], [new_file], ['新增 1 条', 'c.py'], []),
            ('写比较日期', [], ['c.py 850'], [f'跟 {date} 比'], ['一周前']),
            ('没有可疑项', [], [], ['没有拦截或提醒'], []),
        ):
            with self.subTest(why=why):
                records = [
                    {'commit': 'c' * 40, 'ts': ts, 'red': [], 'tighten': [], 'title': '架构', 'labels': {'big': '大文件'}, 'warn': {'big': rows} if rows else {}}
                    for ts, rows in ((previous, old), (now, current))
                ]
                out = '\n'.join(R.health_part({'health': {'proj/arch': records}}, now))
                for word in present:
                    self.assertIn(word, out)
                for word in absent:
                    self.assertNotIn(word, out)


class Cleanup(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(B.CFG)
        B.CFG.clear()
        B.CFG.update({'name': '测试项目'})        # 没写 roles：默认规划、上线、项目管理（一步一个会话没有主线）

    def tearDown(self):
        B.CFG.clear()
        B.CFG.update(self.cfg)

    def line(self, key, title=None):
        return {'key': key, 'busy': False, 'branches': [],
                'sessions': [{'name': '测试项目 ' + (title or key), 'agent': 'claude', 'id': key, 'busy': False}]}

    def test_默认角色不当归档候选(self):
        d = {'blocks': [], 'lines': [self.line(key) for key in ('规划', '上线', '项目管理', '立项')]}
        rows = '\n'.join(R.cleanup_part(d, time.time()))
        self.assertIn('测试项目 立项', rows)
        for key in ('规划', '上线', '项目管理'):
            self.assertNotIn('测试项目 ' + key, rows)

    def test_没写roles_主线不再是固定角色(self):
        out = '\n'.join(R.cleanup_part({'blocks': [], 'lines': [self.line('主线')]}, time.time()))
        self.assertIn('主线', out)

    def test_写了roles的照写的(self):
        B.CFG['roles'] = ['主线']
        self.assertEqual(R.cleanup_part({'blocks': [], 'lines': [self.line('主线')]}, time.time()), [])
        out = '\n'.join(R.cleanup_part({'blocks': [], 'lines': [self.line('规划')]}, time.time()))
        self.assertIn('规划', out)

    def test_规划常驻与任务会话分开判归档(self):
        fixture = load('session-kinds.json')
        now = time.time()
        for project, interactive in ((fixture['project'], '规划｜当面规划'), ('My Shop', 'planning | interactive')):
            B.CFG['name'] = project
            cases = [c for c in fixture['cases'] if 'resident' in c and c.get('project', fixture['project']) == project]
            sessions = [dict(name=c['session'], id=str(i), agent='codex', busy=False) for i, c in enumerate(cases)]
            interactive_session = next(s for s in sessions if s['name'] == f'{project} {interactive}')
            for busy in (False, True):
                with self.subTest(project=project, interactive_busy=busy), i18n.using('zh'):
                    interactive_session['busy'] = busy
                    lines = B.lines_of([], {}, sessions, {}, [], now, B.fixed_roles(), [], {})
                    out = '\n'.join(R.cleanup_part({'blocks': [], 'lines': lines}, now))
                    for c in cases:
                        self.assertEqual(f'「{c["session"]}」' in out, not c['resident'], c['session'])

    def test_归档保留未合分支需求指派和等待批准(self):
        for key, title, blocks, branches, session in (
            ('规划', '规划｜立项', [], [{'merged': False}], {}),
            ('规划', '规划｜立项', [{'in_done': False, 'who': ['规划']}], [], {}),
            ('规划', '规划｜立项', [], [], {'waiting': 'Allow command'}),
            ('规划', '规划｜立项', [], [], {'busy': True}),
            ('上线', '上线｜发布', [], [], {}),
        ):
            with self.subTest(title=title, blocks=blocks, branches=branches, session=session):
                line = self.line(key, title)
                line['branches'] = branches
                line['sessions'][0].update(session)
                self.assertEqual(R.cleanup_part({'blocks': blocks, 'lines': [line]}, time.time()), [])

    def test_归档的说法照技能(self):
        d = {'blocks': [], 'lines': [self.line('服务端')]}
        out = '\n'.join(R.cleanup_part(d, time.time()))
        self.assertIn('服务端', out)
        self.assertIn('直接归档', out)
        self.assertIn('拿不准做没做完的列出待确认', out)


class Deploys(unittest.TestCase):
    """上线次数、最近上线以 deploy/* 标记为准；上线记录文件只补说明。"""

    def setUp(self):
        self.p = Project()
        self.p.init_layout()

    def tearDown(self):
        self.p.close()

    def collect(self):
        code = ('import json\nfrom pgtool import core as C\nC.load_config(%r)\nC.fetch_once()\nd = C.collect()\n'
                'print(json.dumps({"deploys": d["deploys"], "deploy": d["deploy"]}, ensure_ascii=False))') % self.p.plan_path('config.json')
        return json.loads(self.p.py(code, check=True).stdout)

    def tag(self, name):
        self.p.git(self.p.root, 'tag', name)
        self.p.git(self.p.root, 'push', '-q', 'origin', name)

    def test_空缓存的_no_fetch_可以复盘(self):
        p = self.p
        p.config(repos=[{'name': 'proj', 'path': '.', 'health': {'test': {'enabled': True}}}])
        result = p.pg('review', '--no-fetch', check=True)
        self.assertIn('复盘', result.stdout)
        self.assertIn('## 近 7 天', result.stdout)
        self.assertNotIn('每周复盘', result.stdout)

    def test_只打标记也算上线(self):
        self.tag(time.strftime('deploy/%Y%m%d-%H%M', time.gmtime(time.time() + 7 * 3600)))     # 北京时间一小时前：复盘只算近 7 天
        d = self.collect()
        self.assertEqual(len(d['deploys']), 1)
        self.assertEqual(d['deploys'][0][1][:8], d['deploy']['commit'])
        out = self.p.pg('review', '--config', self.p.plan_path('config.json'), '--no-fetch', check=True).stdout
        self.assertIn('上线 1 次', out)

    def test_标记和上线记录是同一次_只算一次_时间用标记的(self):
        sha = self.p.head()
        self.p.write('上线记录.md', '# 上线记录\n\n## 2026-01-02\n| 时间 | 提交 | 带了 |\n|---|---|---|\n| 09:30 | `%s` | 第一次 |\n' % sha[:7])
        self.p.config(shiplog='上线记录.md')
        self.p.git(self.p.root, 'add', '-A')
        self.p.git(self.p.root, 'commit', '-q', '-m', 'docs: 上线记录')
        self.p.git(self.p.root, 'push', '-q', 'origin', 'HEAD:main')
        self.p.git(self.p.root, 'tag', 'deploy/20261117-0930', sha)
        self.p.git(self.p.root, 'push', '-q', 'origin', 'deploy/20261117-0930')
        d = self.collect()
        self.assertEqual(len(d['deploys']), 1)
        ts, commit, what = d['deploys'][0]
        self.assertTrue(sha.startswith(commit) or commit.startswith(sha[:7]))
        self.assertEqual(what, '第一次')
        self.assertEqual(int(ts), int(d['deploy']['ts']))          # 跟概览「现网 … 上线」同一个时间

    def test_同一个提交几行记录_取标记之前最近的那行(self):
        # 记录写的是开始上线的时间，标记打在上完以后：13:38 开始的「第十八次」19:33 打标记，20:15 的「上线后三件」没打标记
        sha = self.p.head()
        self.p.write('上线记录.md', '# 上线记录\n\n## 2026-11-16\n| 时间 | 提交 | 带了 |\n|---|---|---|\n'
                     '| 20:15–20:45 | %s | 上线后三件 |\n| 13:38–19:3x | %s | 第十八次 |\n' % (sha[:7], sha[:7]))
        self.p.config(shiplog='上线记录.md')
        self.p.git(self.p.root, 'add', '-A')
        self.p.git(self.p.root, 'commit', '-q', '-m', 'docs: 上线记录')
        self.p.git(self.p.root, 'push', '-q', 'origin', 'HEAD:main')
        self.p.git(self.p.root, 'tag', 'deploy/20261116-1933', sha)
        self.p.git(self.p.root, 'push', '-q', 'origin', 'deploy/20261116-1933')
        d = self.collect()
        self.assertEqual([w for _, _, w in d['deploys']], ['第十八次'])


class Wording(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(B.CFG)
        self.slug = B.SLUG
        B.CFG.clear()
        B.CFG.update({'name': '测试项目', 'repos': []})
        B.SLUG = 'test-review-wording-nonexistent'

    def tearDown(self):
        B.CFG.clear()
        B.CFG.update(self.cfg)
        B.SLUG = self.slug

    def sample_data(self):
        now = 1764547200
        week = {'since': now - 7 * DAY, 'until': now, 'step_merges': 2}
        prev = {'since': now - 14 * DAY, 'until': now - 7 * DAY, 'step_merges': 1}
        cost_week = {**week, 'usd': 9.0, 'unpriced': {'m1': 100}, 'per_step_merge': 4.5,
                     'coord': {'usd': 2.0, 'share': 2 / 9}, 'process': {'usd': 4.0, 'share': 4 / 7, 'step_usd': 7.0},
                     'fix': {'commits': 4, 'fixes': 1, 'no_step': 0, 'share': 0.25}, 'gaps': []}
        cost_prev = {**prev, 'usd': 1.0, 'unpriced': {}, 'per_step_merge': 1.0,
                     'coord': {'usd': 1.0, 'share': 1.0}, 'process': None,
                     'fix': {'commits': 1, 'fixes': 0, 'no_step': 0, 'share': 0.0},
                     'gaps': [K.t('Unavailable: no sessions found for this project in the past 7 days')]}
        return {
            'now': now, 'groups': [], 'done_groups': [], 'blocks': [], 'lines': [], 'repos': {},
            'stale': [], 'health': {}, 'inbox': {'resolved': []}, 'coding': [], 'line_limit': 4,
            'deploys': [], 'deploy': None, 'no_deploy': True,
            'loc': [{'ts': now - 8 * DAY, 'code': 100, 'test': 50, 'doc': 20},
                    {'ts': now, 'code': 120, 'test': 60, 'doc': 25}],
            'merges': {'week': week, 'prev': prev},
            'flow': {'week': {'n': 2, 'wait_med': 1.0, 'wait_p75': 2.0, 'resync': 50.0},
                     'prev': {'n': 1, 'wait_med': 0.5, 'wait_p75': 0.5, 'resync': 0.0}},
            'tot': {k: 0 for k in WD.step_cells(True)},
            'steps_data': {'rows': [], 'scouts': {'scout_steps': 0, 'pairs': [], 'missed': [], 'wasted': [], 'unassessed': []}},
            'cost_data': {'week': cost_week, 'prev': cost_prev, 'notes': []},
        }

    def test_中英文复盘报告与帮助不用周复盘和本周上周(self):
        cases = (
            ('en',
             ('# Review for 测试项目 on ', '## Past 7 days', 'in the past 7 days', 'prior 7 days', 'Past 7 days:'),
             ('weekly review', 'this week', 'last week'),
             'Review report in Markdown'),
            ('zh',
             ('# 测试项目复盘 ', '## 近 7 天', '近 7 天', '再前 7 天'),
             ('每周复盘', '周复盘', '这一周', '上一周', '本周', '上周', '这周', '一周'),
             '复盘报告：'),
        )
        for lang, present, absent, help_head in cases:
            with self.subTest(lang=lang), i18n.using(lang):
                text = '\n'.join((R.report(self.sample_data()), R.t(R.HELP), '\n'.join(S.part({'rows': []})),
                                  WD.text(), cli.t(cli.GENERAL)))
                lower = text.lower()
                self.assertIn(help_head, R.t(R.HELP))
                for word in present:
                    self.assertIn(word, text)
                for word in absent:
                    self.assertNotIn(word.lower(), lower)


if __name__ == '__main__':
    unittest.main()
