# -*- coding: utf-8 -*-
"""纯计划范围、合并事实和上线预览在临时项目里的验收。"""
import datetime
import json
from pathlib import Path
import unittest

from harness import Project, step_file
from test_spec import load


class EmptyMerge(unittest.TestCase):
    def test_只有改动代码仓文件的步需要上线(self):
        cases = load('layout', 'empty-merge.json')
        project = Project()
        self.addCleanup(project.close)
        files = {f"steps/{case['step']}.md": step_file(case['step'], case['title'], scope=case['scope']) for case in cases}
        files['steps/follow-up.md'] = step_file('follow-up', '按方案实施', scope=['work/'], after=['survey'])
        project.init_layout(files, repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        project.git(project.root, 'tag', 'deploy/20000101-0000')
        project.git(project.root, 'push', '-q', 'origin', 'refs/tags/deploy/20000101-0000')
        tz = datetime.timezone(datetime.timedelta(hours=8))
        merged_at = datetime.datetime.now(tz) - datetime.timedelta(days=1)
        day = merged_at.date().isoformat()

        self.assertEqual([step['step'] for step in self.detail(project, 'follow-up')['waiting_after']], ['survey'])
        for case in cases:
            step = case['step']
            with self.subTest(step=step):
                project.pg('take', step, check=True)
                before = self.detail(project, step)
                self.assertEqual(before['no_deploy'], case['before_no_deploy'])
                self.assertEqual(len(before['track']), 4 if case['before_no_deploy'] else 5)
                if 'file' in case:
                    wt = Path(project.home, '.cache/projectgarden/测试项目', 'proj-' + step)
                    edit = project.commit(wt, case['file'], '改动\n', 'feat: 提交文件改动\n\nStep: ' + step)
                    self.assertEqual(edit.returncode, 0, edit.stderr)
                land = project.pg('land', step, env={'GIT_COMMITTER_DATE': merged_at.isoformat()}, check=True)
                top, parent = project.git(project.root, 'rev-parse', 'origin/main^{tree}', 'origin/main^1^{tree}').stdout.splitlines()
                self.assertEqual(top == parent, 'file' not in case)
                after = self.detail(project, step)
                self.assertEqual((after['state'], after['no_deploy']), (case['state'], case['no_deploy']))
                self.assertEqual(len(after['track']), 4 if case['no_deploy'] else 5)
                self.assertEqual((after['merged_on'], after['deployed_on']), (day, None))
                shown = json.loads(project.pg('step', 'show', step, '--json', check=True).stdout)
                self.assertEqual([b['state'] for b in shown['branches']], ['done' if case['no_deploy'] else 'merged'])
                self.assertEqual(shown['in_done'], case['no_deploy'])
                if case['no_deploy']:
                    self.assertEqual(after['completed_on'], day)
                    self.assertIn('补一个空提交', land.stdout)
                    self.assertIn('现在：已完成', land.stdout)
                    self.assertIn('done: ' + day, project.read_plan('steps/done/' + step + '.md'))
                    self.assertEqual(self.detail(project, 'follow-up')['waiting_after'], [])
                    self.assertIn('没有新提交可上线', project.pg('deploy', '--dry-run', check=True).stdout)
                rows = json.loads(project.pg('groups', check=True).stdout)['rows']
                self.assertEqual(any((r['action'] or {}).get('id') == 'deploy' for r in rows), not case['no_deploy'])
                self.assertEqual(any(r['code'] == 'deploy' for r in after['waiting']), not case['no_deploy'])

        preview = project.pg('deploy', '--dry-run', check=True).stdout
        self.assertIn('要上线的步：「整理需求」、「更新代码仓说明」', preview)
        self.assertNotIn('survey', preview)
        released = project.pg('deploy', check=True).stdout
        self.assertIn('这次上线的步：「更新代码仓说明」、「整理需求」', released)
        self.assertNotIn('survey', released)
        self.assertNotIn('梳理方案', released)
        self.assertIsNone(self.detail(project, 'survey')['deployed_on'])
        self.assertIn('领到「按方案实施」', project.pg('take', 'follow-up', check=True).stdout)

    def detail(self, project, step):
        return json.loads(project.pg('step-data', step, check=True).stdout)
