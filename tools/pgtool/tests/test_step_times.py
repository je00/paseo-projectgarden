# -*- coding: utf-8 -*-
"""阶段时刻的规范样例，以及 pg step-data 接真实 Git 历史的测试。"""
import json
import unittest

from harness import Project, step_file
from test_spec import load
from pgtool import githistory as G, layoutgit as LG


class StageTimeSpec(unittest.TestCase):
    def test_按版本顺序找登记和连续细化的起点(self):
        for case in load('step-times.json'):
            with self.subTest(rule=case['why']):
                versions = [(v['at'], v['root'], v['detailed']) for v in case['versions']]
                self.assertEqual(list(LG.step_times(versions)), case['expect'])

    def test_上线标签选择和阶段时刻(self):
        for case in load('deploy-tags.json')['first']:
            with self.subTest(rule=case['why']):
                refs = [('refs/tags/' + name, name, '1795674700', 'commit', '') for name in case['tags']]
                deployment = G.first_deployment(refs, case.get('fallback'))
                self.assertEqual(G.deployment_cell(deployment, case['merged_at']), case['expect'])
                if 'fallback' in case:
                    self.assertEqual(deployment.at, case['fallback'])


class StepTrackHistory(unittest.TestCase):
    def test_步骤详情串起计划改名开工多分支合并和上线(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({
            'steps/done/notes.md': step_file('notes', '备齐说明', scope=['steps/export.md'], done='2026-11-26'),
            'steps/review.md': step_file('review', '复核方案', scope=['steps/export.md']),
            'steps/wide.md': step_file('wide', '通读计划', scope=['steps/']),
        }, repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        fixture = load('layout', 'layers.json')['step_track']
        plan = p.plan_path()
        fields = {'branches': ['proj:source', 'proj:renderer']}

        def plan_version(name, at, **props):
            p.write_plan(f'steps/{name}.md', step_file(name, '导出清单', **fields, **props))
            p.git(plan, 'add', '-A')
            p.git(plan, 'commit', '-qm', 'docs(plan): 更新导出清单', env={'GIT_COMMITTER_DATE': f'@{at} +0000'})

        def check_detail(state):
            detail = json.loads(p.pg('step-data', 'export', env={'PG_TZ': 'UTC'}, check=True).stdout)
            self.assertEqual((detail['state'], detail['detailed_by']), (state, []))
            self.assertEqual(detail['detailers'], fixture['detailers'])
            self.assertEqual(detail['track'], fixture[state])
            return detail

        registered, ready = (cell['at'] for cell in fixture['ready'][:2])
        plan_version('draft', registered)
        plan_version('draft', ready, scope=['content/'])
        p.git(plan, 'mv', 'steps/draft.md', 'steps/export.md')
        plan_version('export', ready + 60, scope=['content/'], aliases=['draft'])
        p.git(plan, 'update-ref', 'refs/pg/validated', 'HEAD')

        started, merged = (cell['at'] for cell in fixture['live'][2:4])
        records = [dict(repo='proj', branch=branch, ts=at, kind='start', effort='high', suggested=None)
                   for branch, at in (('source', started + 20), ('renderer', started), ('renderer', started + 40))]
        p.write('effort.jsonl', ''.join(json.dumps(record) + '\n' for record in records), root=p.state_path())
        check_detail('ready')
        for branch, merge_at in (('source', merged - 120), ('renderer', merged)):
            p.git(p.root, 'switch', '-qc', branch)
            p.write(f'content/{branch}.txt', '内容\n')
            p.git(p.root, 'add', 'content')
            p.git(p.root, 'commit', '-qm', 'feat: 导出清单')
            p.git(p.root, 'switch', '-q', 'main')
            p.git(p.root, 'merge', '-q', '--no-ff', branch, env={'GIT_COMMITTER_DATE': f'@{merge_at} +0000'})
            if branch == 'source':
                p.git(p.root, 'tag', 'deploy/20261126-0628Z')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        p.git(p.root, 'tag', 'deploy/20261126-0630Z-10')
        p.git(p.root, 'tag', '-am', '上线', 'deploy/20261126-0630Z-9')
        live = check_detail('live')
        self.assertEqual((live['merged_on'], live['deployed_on']), ('2026-11-26', '2026-11-26'))
