"""Exercise the inbox CLI against isolated managed plan repositories."""
import json
from contextlib import closing
from pathlib import Path
import unittest

from harness import Project, inbox_file, layout_files
from test_layout import load
from test_take import wt_of
from pgtool import inbox, layout


class Inbox(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = layout_files()
        cls.pending = {
            'inbox/question.md': inbox_file('question', 'Which format?', kind='ask'),
            'inbox/manual.md': inbox_file('manual', 'Sign in'),
        }

    def project(self, files=None, **config):
        project = Project(layout=files, **config)
        self.addCleanup(project.close)
        return project

    def item(self, name):
        return json.loads(self.p.pg('inbox', 'show', name, '--json', check=True).stdout)

    def test_english_and_chinese_round_trip(self):
        prompt = 'Choose a format?  \r\n\r\n    A | B\r- keep  spaces'
        answer = '  Keep both.  \n\n## Details\n\n| A | B |\n~~~text\n' + 'x' * 350
        for language, headings in [('en', ('Request', 'Response')), ('zh', ('事项', '答复'))]:
            with self.subTest(language=language), closing(Project(layout=self.files, language=language)) as p:
                env = {'PG_LANG': language}
                initial = p.head(p.plan_path())
                p.pg('inbox', 'add', 'format', '--kind', 'ask', '--blocks', 'first,feat-x',
                     input='\n' + prompt + '\n \n', env=env, check=True)
                p.pg('inbox', 'add', 'sign-in', '--kind', 'todo', '--text', 'Sign in',
                     env=env, check=True)
                path = p.plan_path('inbox', 'format.md')
                original = Path(path).read_text()
                self.assertIn('\n## ' + headings[0] + '\n', original)
                stamps = {}
                for name in ('format', 'sign-in'):
                    props, _, _ = layout.read_props(Path(p.plan_path(inbox.path(name))).read_text())
                    stamps[name] = props['created_at']
                    self.assertIsInstance(inbox.timestamp(stamps[name]), int)
                ask, todo = json.loads(p.pg('inbox', 'list', '--pending', '--json', env=env, check=True).stdout)
                self.assertEqual((ask['id'], todo['id']), ('format', 'sign-in'))
                self.assertNotIn('created_at', ask)
                self.assertEqual(ask['prompt'], prompt.replace('\r\n', '\n').replace('\r', '\n'))
                self.assertEqual(ask['refs'], [
                    {'req': 'first', 'step': None, 'name': '第一项需求'},
                    {'req': 'first', 'step': 'feat-x', 'name': '做一件事'},
                ])
                empty = p.pg('inbox', 'respond', 'format', input=' \n\t', env=env)
                self.assertEqual(empty.returncode, 2)
                self.assertIn('答复不能为空' if language == 'zh' else 'Response cannot be empty', empty.stderr)
                p.pg('inbox', 'respond', 'format', '--rev', ask['rev'], input='\n\n' + answer + '\n\n',
                     env=env, check=True)
                self.assertFalse(Path(path).exists())
                resolved = Path(p.plan_path('inbox', 'resolved', 'format.md')).read_text()
                self.assertIn(f"\ncreated_at: {stamps['format']}\n", resolved)
                self.assertIn('\n## ' + headings[1] + '\n', resolved)
                self.assertIn(answer, resolved)
                p.pg('inbox', 'done', 'sign-in', '--rev', todo['rev'], input='', env=env, check=True)
                self.assertIn(f"\ncreated_at: {stamps['sign-in']}\n", Path(p.plan_path(inbox.path('sign-in', True))).read_text())
                items = json.loads(p.pg('inbox', 'list', '--resolved', '--json', env=env, check=True).stdout)
                by_id = {x['id']: x for x in items}
                self.assertEqual(by_id['format']['response'], answer)
                self.assertEqual(by_id['format']['state'], 'resolved')
                self.assertIsInstance(by_id['format']['resolved_at'], int)
                self.assertIsNone(by_id['sign-in']['response'])
                self.assertEqual(p.git(p.plan_path(), 'rev-list', '--count', initial + '..HEAD').stdout.strip(), '4')
                self.assertEqual(json.loads(p.pg('plan', 'check', '--json', check=True).stdout)['findings'], [])
                self.assertFalse(Path(p.plan_path('OWNER.md')).exists())
                self.assertFalse(list(Path(p.home).rglob('owner-done.json*')))

    def test_revisions_edit_reopen_and_remove(self):
        p = self.p = self.project({**self.files, **self.pending})
        plan = p.plan_path()

        def refused(args, message, **kw):
            result = p.pg('inbox', *args, **kw)
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            self.assertIn(message, result.stderr)
            self.assertEqual(p.head(plan), head)

        head = p.head(plan)
        for args, hint in [
            (('respond', 'question', '--rev', 'old', '--text', 'A'), '重新看了再提交'),
            (('done', 'manual', '--rev', 'old'), '重新看了再提交'),
            (('done', 'question'), 'pg inbox respond'),
            (('respond', 'manual', '--text', 'A'), 'pg inbox done'),
            (('rm', 'manual'), '要写 --why'),
            (('add', 'manual', '--kind', 'todo', '--text', 'Duplicate'), '收件箱里已经有'),
            (('add', 'missing', '--kind', 'ask', '--blocks', 'A1', '--text', 'Where?'), '找不到 A1'),
            (('add', 'bad', '--kind', 'ask', '--file', '-'), '二级标题'),
        ]:
            with self.subTest(args=args):
                if args[-1] == '-':
                    p.write('prompt.md', 'Question\n\n## Heading\n')
                    args = (*args[:-1], p.path('prompt.md'))
                refused(args, hint, input='')
        refused(('add', 'bad-fence', '--kind', 'ask'), '代码围栏没闭合', input='Question\n\n~~~txt\n')
        refused(('add', 'bad-text', '--kind', 'ask', '--text', 'a\nb'), '标准输入')
        p.pg('inbox', 'respond', 'question', '--text', 'A', check=True)
        p.pg('inbox', 'done', 'manual', input='Signed in\n\n  - note | literal', check=True)
        self.assertEqual(self.item('manual')['response'], 'Signed in\n\n  - note | literal')
        old = self.item('question')
        head = p.head(plan)
        for action in ('edit', 'reopen'):
            args = ('--text', 'B') if action == 'edit' else ()
            refused((action, 'question', '--rev', 'old', *args), '重新看了再提交')
        refused(('rm', 'question'), '要带 --rev')
        p.write('response.md', 'B\n\n  keep\n')
        p.pg('inbox', 'edit', 'question', '--rev', old['rev'], '--file', p.path('response.md'), check=True)
        changed = self.item('question')
        self.assertEqual(changed['response'], 'B\n\n  keep')
        self.assertNotEqual(old['rev'], changed['rev'])
        head = p.head(plan)
        refused(('rm', 'question', '--rev', old['rev']), '重新看了再提交')
        p.pg('inbox', 'reopen', 'question', '--rev', changed['rev'], check=True)
        reopened = self.item('question')
        self.assertEqual((reopened['state'], reopened['response'], reopened['resolved_at']), ('pending', None, None))
        p.pg('inbox', 'rm', 'question', '--why', 'No decision needed', check=True)
        self.assertIn('No decision needed', p.git(p.plan_path(), 'log', '-1', '--format=%B').stdout)
        p.pg('inbox', 'edit', 'manual', '--text', '', check=True)
        manual = self.item('manual')
        self.assertIsNone(manual['response'])
        p.pg('inbox', 'rm', 'manual', '--rev', manual['rev'], check=True)
        self.assertEqual(json.loads(p.pg('inbox', 'list', '--json', check=True).stdout), [])

    def test_hand_edit_only_pending_files(self):
        p = self.project({**self.files, 'inbox/question.md': self.pending['inbox/question.md']})
        pending = Path(p.plan_path('inbox', 'question.md'))
        pending.write_text(pending.read_text().replace('format?', 'color?'))
        p.pg('plan', 'push', 'inbox/question.md', check=True)
        p.pg('inbox', 'respond', 'question', '--text', 'Blue', check=True)
        path = Path(p.plan_path('inbox', 'resolved', 'question.md'))
        original = path.read_text()
        for kind in ('create', 'edit', 'delete'):
            with self.subTest(kind=kind):
                if kind == 'create':
                    new = path.with_name('another.md')
                    new.write_text(original.replace('name: question', 'name: another'))
                elif kind == 'edit':
                    path.write_text(original.replace('Blue', 'Green'))
                else:
                    path.unlink()
                out = p.pg('plan', 'push')
                self.assertEqual(out.returncode, 2)
                self.assertIn('hand-resolved', out.stderr)
                if kind == 'create':
                    new.unlink()
                path.write_text(original)

    def test_shared_protocol_fixture(self):
        fixture = load('inbox-protocol.json')
        p = self.project({**self.files, **fixture['files']}, name='Sample project', deploy=True, language='en')
        for language in ('en', 'zh'):
            with self.subTest(language=language):
                def data(*args):
                    return json.loads(p.pg(*args, env={'PG_LANG': language, 'PG_TZ': 'UTC'}, check=True).stdout)
                layers = data('groups', '--layers')
                expected = fixture['layers']
                for key in ('rows', 'project_details'):
                    self.assertEqual(layers[key], expected[key])
                self.assertNotIn('groups', layers)
                self.assertEqual(data('graph', '--json'), layers['project_details'][0]['graph'])
                self.assertEqual(layers['overview']['waiting'], expected['overview']['waiting'])
                self.assertEqual(data('step-data', 'idea'), fixture['step_data'])
                self.assertEqual(data('status', '--json')['inbox'], fixture['status_inbox'])

    def test_waiting_resolved_and_session_context(self):
        p = self.project({**self.files,
                          'inbox/unrelated.md': inbox_file('unrelated', 'Open settings'),
                          'inbox/verify.md': inbox_file('verify', 'Verify settings', ['feat-x'])}, deploy=True)
        card = {'title': 'Which format?', 'detail': 'Show this during rollout.', 'questions': [
            {'id': 'format', 'title': 'Default format?', 'kind': 'single', 'options': [
                {'label': 'A'}, {'label': 'B', 'recommended': True},
            ]},
        ]}
        reply = {'answers': [{'id': 'format', 'choices': ['B'], 'note': 'Complete it today'}], 'note': 'Keep both readers'}
        prompt = '### Which format?\n\nShow this during rollout.\n\nQ1、Default format?（单选）\n  - A\n  - B（推荐）'
        answer = 'Q1（Default format?）：B（补充：Complete it today）\n总备注：Keep both readers'
        p.pg('inbox', 'add', 'choose', '--kind', 'ask', '--blocks', 'first', '--questions', '-',
             input=json.dumps(card), check=True)
        p.pg('take', 'feat-x', check=True)
        tree = wt_of(p, 'feat-x')
        p.fake_claude([{'sessionId': 's', 'name': '测试项目 做一件事', 'status': 'busy', 'cwd': tree},
                       {'sessionId': 'plan', 'name': '测试项目 规划', 'status': 'idle', 'cwd': p.root}])
        p.config(agents=['claude'])

        def data(*args):
            return json.loads(p.pg(*args, check=True).stdout)

        before = data('groups', '--layers')
        waiting = before['overview']['waiting']
        self.assertEqual([(w['code'], w['action']['inbox']) for w in waiting],
                         [('inbox-respond', 'choose'), ('inbox-done', 'verify')])
        self.assertEqual([step['step'] for step in waiting[0]['blocking_steps']], ['feat-x', 'feat-y'])
        self.assertEqual(waiting[0]['questions'], card)
        self.assertEqual(waiting[0]['detail'], prompt)
        self.assertEqual(data('step-data', 'feat-x')['waiting'], waiting)
        p.pg('inbox', 'respond', 'choose', '--answers', '-', input=json.dumps(reply), check=True)
        p.pg('inbox', 'done', 'verify', input='', check=True)
        p.pg('inbox', 'done', 'unrelated', input='', check=True)
        after = data('groups', '--layers')
        self.assertEqual(after['overview']['waiting'], [])
        project, = after['project_details']
        self.assertEqual(project['resolved']['count'], 3)
        requirement, = project['requirements']
        self.assertEqual(set(requirement['resolved']), {'choose', 'verify'})
        self.assertEqual(data('step', 'show', 'feat-x', '--json')['mark'], 'developing')
        step = data('step-data', 'feat-x')
        self.assertEqual({item['id'] for item in step['resolved']}, {'choose', 'verify'})
        choice = next(item for item in step['resolved'] if item['id'] == 'choose')
        self.assertEqual((choice['prompt'], choice['response']), (prompt, answer))
        self.assertEqual((choice['questions'], choice['answers']), (card, reply))
        self.assertEqual(data('status', '--json')['inbox']['pending'], [])
        step_brief = p.pg('brief', '--step', 'feat-x', check=True).stdout
        for content in (prompt, answer):
            self.assertIn('\n'.join('> ' + line for line in content.split('\n')), step_brief)
        self.assertNotIn('Open settings', step_brief)
        for args in (('brief', '--session', 'plan'), ('status',)):
            out = p.pg(*args, check=True).stdout
            self.assertIn('Open settings', out)
            self.assertIn('pg inbox rm', out)
            self.assertIn(choice['rev'], out)
            self.assertIn(answer.split('\n')[0], out)
        choice_line = '> ' + answer.split('\n')[0]
        self.assertIn(choice_line, p.pg('take', 'feat-y', check=True).stdout)
        self.assertIn(choice_line, p.pg('brief', cwd=tree, check=True).stdout)
        started = p.start('做一件事', 'feat-x', check=True).stdout
        self.assertIn(choice_line, started)
        self.assertEqual(started.strip().splitlines()[-1], tree)
        review = p.pg('review', '--no-fetch', check=True).stdout
        self.assertIn(choice_line, review)


if __name__ == '__main__':
    unittest.main()
