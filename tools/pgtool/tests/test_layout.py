# -*- coding: utf-8 -*-
"""spec/fixtures/layout/：新布局（需求页、步文件、PLAN.md、inbox/）的读法、查法和推状态，逐条照样例跑。"""
import json
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime
from io import StringIO
import os
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'src'))
from pgtool import inbox, layout as L, planedit, planwrite  # noqa: E402
from pgtool.i18n import using  # noqa: E402

FIX = os.path.normpath(os.path.join(HERE, '..', '..', '..', 'spec', 'fixtures', 'layout'))


def load(name):
    with open(os.path.join(FIX, name), encoding='utf-8') as f:
        return json.load(f)


def text(lines):
    return '\n'.join(lines) + ('\n' if lines else '')


def project(fx, files=None):
    """读样例项目，再照 files 改（null 是删）。"""
    got = L.read_dir(os.path.join(FIX, fx['dir']))
    for path, lines in (files or {}).items():
        if lines is None:
            got.pop(path, None)
        else:
            got[path] = text(lines)
    return L.from_files(got)


def pick(got, want):
    """got 只留 want 里写了的键：样例只钉它要钉的。"""
    return {k: got.get(k) for k in want}


class Layout(unittest.TestCase):
    def test_计划写命令的参数与正文校验(self):
        files = {
            'requirements/shop.md': planedit.document(
                {'name': 'shop', 'title': '商城登录', 'from': 'owner', 'confirmed': '2026-11-27', 'confirmed_with': 'grilling'},
                '\n## 原始需求\n要能登录\n'),
            **{f'steps/{name}.md': planedit.document({'name': name, 'title': title, 'kind': 'candidate'}, '\n修正文档。\n')
               for name, title in (('make-rule', '修正文档命令'), ('archive-note', '修正归档说明'))},
            'ideas/i20261202-034542.md': planedit.idea_document('i20261202-034542', '2026-12-02T03:45:42Z', '启用日期筛选'),
        }
        layout = L.from_files(files)
        def not_started(_):
            return False

        ctx = planwrite.Context({}, '2026-11-27', 'grilling', not_started, not_started, None, 'zh', '2026-12-02T03:45:42Z')
        for case in load('commands.json'):
            validation = case.get('validation')
            if validation is None:
                continue
            with self.subTest(why=case['why']), using(case.get('language', 'zh')):
                with self.assertRaises(planedit.Refuse) as refused:
                    if validation == 'idea-text':
                        raw = case['stdin'] if 'stdin' in case else case['args'][2]
                        planedit.idea_document('i20261202-034542', '2026-12-02T03:45:42Z', raw)
                    else:
                        op, pos, options = planedit.parse_args(case['args'])
                        self.assertEqual(validation, 'edit')
                        if op == 'idea edit':
                            options['replacement'] = pos[1]
                        planedit.edit(files, layout, op, pos, options, ctx)
                for expected in case.get('stderr', ()):
                    self.assertIn(expected, str(refused.exception))

    def test_req_rm_preview(self):
        from pgtool import reqremove

        fixture = load('req-rm.json')
        for case in fixture['cases']:
            with self.subTest(why=case['why']):
                files = {**fixture['files'], **case.get('files', {})}
                lay = L.from_files({path: text(lines) for path, lines in files.items()})
                self.assertEqual(lay.problems, [])
                started = set(case.get('started', []))
                result = reqremove.preview(lay, case['requirement'], lambda step: step['name'] in started)
                self.assertEqual(result, case['expect'])

    def test_removal_read_only(self):
        from pgtool import plancommand

        for kind in ('req', 'step'):
            cmd = [kind, 'rm', 'example']
            apply = [*cmd, '--why', 'Duplicate', '--cascade', '--rev', 'abc']
            self.assertTrue(plancommand.is_read_only(['--config', 'config.json', *cmd, '--preview', '--json']))
            self.assertTrue(plancommand.is_read_only([*apply, '--dry-run', '--project', 'test']))
            self.assertFalse(plancommand.is_read_only(apply))

    def test_step_rm_preview_and_changes(self):
        from pgtool import stepremove

        fixture = load('step-rm.json')
        write = fixture['write']
        for case in fixture['cases']:
            with self.subTest(why=case['why']), using('en'):
                files = {path: text(lines) for path, lines in {**fixture['files'], **case.get('files', {})}.items()}
                path = write['crlf']
                files[path] = files[path].replace('\n', '\r\n')
                lay = L.from_files(files)
                self.assertEqual(lay.problems, [])
                ref = case['step']
                index = case.get('index', fixture['index'])

                def started(step):
                    return step['name'] in case.get('started', ())

                def remove(**opts):
                    return stepremove.remove(files, lay, ref, opts, started, index=index)

                info = stepremove.preview(lay, ref, started, index=index)
                self.assertEqual(info, case['expect'])
                report = stepremove.describe(info)
                if not info['ok']:
                    with self.assertRaises(planedit.Refuse) as blocked:
                        remove(rev='stale', cascade=True)
                    self.assertEqual(str(blocked.exception), report)
                    for blocker in info['blockers']:
                        for row in blocker['steps']:
                            self.assertIn('{name} ({step})'.format(**row), report)
                            self.assertIn('pg step after', report)
                            self.assertIn('archived', report)
                    continue
                if not info['inbox_delete'] and not info['inbox_unlink']:
                    expected = dict.fromkeys([lay.steps[ref]['path'], *info.get('attachments', {}).get('removed', [])])
                    self.assertEqual(remove().changes, expected)
                    self.assertEqual(remove(cascade=True).changes, expected)
                    continue
                with self.assertRaisesRegex(planedit.Refuse, '--cascade') as unconfirmed:
                    remove(rev=info['rev'])
                self.assertIn(report, str(unconfirmed.exception))
                for item in ('only-pending', 'only-resolved', 'shared-pending', 'shared-resolved', *fixture['index']):
                    self.assertIn(item, report)
                with self.assertRaisesRegex(planedit.Refuse, 'Refresh'):
                    remove(rev=stepremove.preview(lay, ref, started)['rev'])
                result = remove(rev=info['rev'], cascade=True)
                changes = dict.fromkeys(write['delete'])
                for path, (before, after) in write['replace'].items():
                    changes[path] = files[path].replace(before, after, 1)
                self.assertEqual(result.changes, changes)
                self.assertEqual((result.subject, result.body), (write['subject'], write['body']))

    def test_短名(self):
        for c in load('short-names.json'):
            with self.subTest(name=c['name']):
                self.assertEqual(L.short_ok(c['name']), c['ok'], c['why'])

    def test_bilingual_sections_and_questions(self):
        fixture = load('bilingual.json')
        question = '- What should happen next?'
        for doc in fixture['documents']:
            name = doc['questions']
            for prefix in (f'### {name}\n', f'{name}:\n', f'**{name}：** '):
                with self.subTest(language=doc['language'], prefix=prefix):
                    bodies = ['Text.', f'~~~md\n## Ignore\n{name}: inside code\n~~~\n\n{prefix}{question}',
                              'Text.', 'Text.', 'Text.']
                    body = '\n\n'.join(f'## {h}\n{b}' for h, b in zip(doc['sections'], bodies))
                    req = '---\nname: example\ntitle: Example\nfrom: owner\n---\n' + body
                    self.assertEqual(L.read_file('requirements/example.md', req)[1], [])
                    parts = L.sections(body, kind='req')[1]
                    self.assertEqual([part['section_id'] for part in parts], fixture['section_ids'])
                    self.assertEqual(L.clarification_text(parts), question)
            body = '\n'.join(f'## {h}\nText.' for h in doc['step_sections'])
            self.assertEqual([part['section_id'] for part in L.sections(body, kind='step')[1]], fixture['step_ids'])

    def test_nonstandard_sections(self):
        fixture = load('bilingual.json')
        for case in fixture['invalid_sections']:
            headings = fixture['documents'][0]['sections'][:]
            for index, value in case['replace'].items():
                headings[int(index)] = value
            body = '\n'.join(f'## {h}\nText.' for h in headings)
            req = '---\nname: example\ntitle: Example\nfrom: owner\n---\n' + body
            self.assertEqual([p['code'] for p in L.read_file('requirements/example.md', req)[1]], [case['code']])
        for name in ('要你做或定的', '要' '\u8001\u677f' '做或定的'):
            body = f'## 需求目标\n### {name}\nHidden\n{name}: Hidden'
            self.assertEqual(L.clarification_text(L.sections(body, kind='req')[1]), '')
        body = '## 完成标准\nText.\n## 要读的\nText.'
        self.assertEqual([part['section_id'] for part in L.sections(body, kind='step')[1]], [None, None])

    def test_title_weights_in_both_file_types(self):
        fixture = load('bilingual.json')
        for case in fixture['titles']:
            title = ''.join(ch * count for ch, count in case['pattern'])
            req_body = '\n'.join(f'## {h}\nText.' for h in fixture['documents'][0]['sections'])
            files = {
                'requirements/example.md': f'---\nname: example\ntitle: "{title}"\nfrom: owner\n---\n{req_body}',
                'steps/example.md': f'---\nname: example\ntitle: "{title}"\nkind: fix\n---\nExample.',
            }
            for path, contents in files.items():
                with self.subTest(path=path, title=title):
                    self.assertEqual(not L.read_file(path, contents)[1], case['valid'])

    def test_一个文件的读法和查法(self):
        for c in load('files.json'):
            with self.subTest(why=c['why']):
                fields, probs = L.read_file(c['path'], text(c['lines']))
                self.assertEqual(sorted(p['code'] for p in probs), c['expect']['problems'], '%s：%s' % (c['why'], probs))
                want = c['expect'].get('fields')
                if want:
                    got = {k: [list(b) for b in v] if k == 'branches' else v for k, v in fields.items()}
                    self.assertEqual(pick(got, want), want, c['why'])

    def test_inbox_file_format(self):
        from pgtool import i18n, query

        fixture = load('inbox.json')
        path = fixture['base']
        with open(os.path.join(FIX, 'sample', path), encoding='utf-8') as f:
            base = f.read()
        fields, problems = L.read_file(path, base)
        self.assertEqual(problems, [])
        self.assertEqual(pick(fields, fixture['fields']), fixture['fields'])
        for case in fixture['cases']:
            with self.subTest(case=case):
                fields, problems = L.read_file(path, base.replace(*case['replace'], 1))
                self.assertEqual(sorted(p['code'] for p in problems), case['codes'])
                if 'fields' in case:
                    self.assertEqual(pick(fields, case['fields']), case['fields'])
        for case in fixture['documents']:
            path = case['path']
            raw = text(case['lines']).replace('\n', '\r\n') if case.get('crlf') else text(case['lines'])
            with self.subTest(case=case['why']):
                item, problems = L.read_file(path, raw)
                self.assertEqual(sorted(p['code'] for p in problems), case['codes'])
                if 'display' in case:
                    with i18n.using('zh' if item['language'] == 'en' else 'en'):
                        self.assertEqual(pick(inbox.protocol(L.Layout(), item), case['display']), case['display'])
                        if 'show' in case:
                            with patch.object(L, 'read_dir', return_value={path: raw}):
                                with redirect_stdout(StringIO()) as out:
                                    query.inbox_query('inbox show', [item['id']], {})
                                with redirect_stdout(StringIO()) as listing:
                                    query.inbox_query('inbox list', [], {})
                            for part in case['show']:
                                self.assertIn(part, out.getvalue())
                            self.assertNotIn('```pg-', out.getvalue())
                            self.assertIn(case['display']['questions']['title'], listing.getvalue())
                            self.assertNotIn('### ', listing.getvalue())

    def test_inbox_pending_order(self):
        fixture = load('inbox.json')['pending_order']
        lay = L.Layout()
        for row in fixture['items']:
            name = row['id']
            registration = [f'{key}: {row[key]}' for key in ('created', 'created_at') if key in row]
            item, problems = L.read_file(inbox.path(name), text([
                '---', f'name: {name}', 'kind: todo', *registration, '---', '', '## Request', '', 'Follow up.',
            ]))
            self.assertEqual(problems, [])
            lay.inbox[name] = item
        self.assertEqual([item['id'] for item in inbox.entries(lay)], fixture['expected'])

    def test_inbox_registration_round_trips(self):
        fixture = load('inbox.json')['registration_round_trips']
        now = datetime.fromisoformat(fixture['registered_at'])
        with patch.object(planwrite.clock, 'local_time', return_value=now) as local_time:
            registered = planwrite.edit_ctx()._replace(language='en')
        resolved = registered._replace(timestamp=fixture['resolved_at'])
        pending_path = 'inbox/format.md'
        for case in fixture['cases']:
            with self.subTest(actions=case['actions']):
                expected = text(['---', 'name: format', 'kind: ask', *case['fields'], '---',
                                 '', '## Request', '', 'Which format?'])
                files = {} if case['actions'][0] == 'add' else {pending_path: expected}
                for action in case['actions']:
                    ctx = registered if action == 'add' else resolved
                    opts = {'kind': 'ask', 'replacement': 'Which format?' if action == 'add' else action}
                    result = planedit.edit(files, L.from_files(files), 'inbox ' + action, ['format'], opts, ctx)
                    files = {path: raw for path, raw in {**files, **result.changes}.items() if raw is not None}
                    raw, = files.values()
                    registration = [line for line in raw.splitlines() if line.startswith(('created:', 'created_at:'))]
                    self.assertEqual(registration, case['fields'], action)
                self.assertEqual(files, {pending_path: expected})
        local_time.assert_called_once_with()

    def test_inbox_card_commands(self):
        from pgtool import i18n, planedit, planwrite

        fixture = load('inbox.json')['commands']
        ctx = planwrite.Context({}, '2026-11-28', '', None, None, None, 'en', '2026-12-01T06:03:22Z')
        files = {path: text(lines) for path, lines in fixture['files'].items()}

        def apply(args, value=''):
            op, pos, opts = planedit.parse_args(['inbox', *args])
            if op in planedit.INBOX_TEXT_OPS:
                with patch('sys.stdin', StringIO(value)):
                    opts['replacement'] = planwrite.inbox_input(op, opts)
            result = planedit.edit(files, L.from_files(files), op, pos, opts, ctx)
            for path, contents in result.changes.items():
                if contents is None:
                    del files[path]
                else:
                    files[path] = contents
            lay = L.from_files(files)
            self.assertEqual(lay.problems, [])
            return lay.inbox['card']

        pending, resolved = inbox.path('card'), inbox.path('card', resolved=True)
        with i18n.using('en'), TemporaryDirectory() as root:
            reply = os.path.join(root, 'reply.json')
            with open(reply, 'w', encoding='utf-8') as f:
                f.write(fixture['answer_input'])
            note = os.path.join(root, 'reply.md')
            with open(note, 'w', encoding='utf-8', newline='\n') as f:
                f.write('  File note.\n\n## Preserve the heading\n')

            item = apply(['add', 'card', '--kind', 'ask', '--questions', '-'], fixture['card_input'])
            self.assertEqual(item['questions'], fixture['questions'])
            self.assertEqual(item['prompt'], fixture['prompt_fence'])
            original = files[pending]
            for case in fixture['refusals']:
                with self.subTest(args=case['args']), redirect_stderr(StringIO()) as err:
                    before = dict(files)
                    with self.assertRaises((planedit.Refuse, SystemExit)) as error:
                        apply(case['args'], case.get('stdin', ''))
                    self.assertIn(case['message'], err.getvalue() or str(error.exception))
                    self.assertEqual(files, before)

            item = apply(['respond', 'card', '--rev', item['rev'], '--answers', reply])
            self.assertEqual(item['answers'], fixture['answers'])
            self.assertEqual(item['response'], fixture['answer_fence'])
            self.assertNotIn(pending, files)
            for args, value, expected in (
                (['--text', ' One line. '], '', {'answers': [], 'note': 'One line.'}),
                (['--file', note], '', {'answers': [], 'note': 'File note.\n\n## Preserve the heading'}),
                ([], ' \ufeffStdin note.\n ', {'answers': [], 'note': 'Stdin note.'}),
                (['--answers', '-'], fixture['answer_input'], fixture['answers']),
            ):
                item = apply(['edit', 'card', '--rev', item['rev'], *args], value)
                self.assertEqual(item['answers'], expected)
            item = apply(['reopen', 'card', '--rev', item['rev']])
            self.assertEqual(item['questions'], fixture['questions'])
            self.assertIsNone(item['answers'])
            self.assertEqual(files[pending], original)
            self.assertNotIn(resolved, files)
            item = apply(['respond', 'card', '--text', 'Fresh reply'])
            self.assertEqual(item['answers'], {'answers': [], 'note': 'Fresh reply'})

    def test_样例项目读出来的(self):
        fx = load('project.json')
        lay = L.load(os.path.join(FIX, fx['dir']))
        want = fx['sample']
        self.assertEqual(sorted(lay.reqs), sorted(want['reqs']))
        self.assertEqual(sorted(lay.steps), sorted(want['steps']))
        for name, w in want['reqs'].items():
            self.assertEqual(pick(lay.reqs[name], w), w, name)
        for name, w in want['steps'].items():
            got = dict(lay.steps[name], branches=[list(b) for b in L.branches(lay.steps[name], fx['main_repo'])])
            self.assertEqual(pick(got, w), w, name)
        self.assertEqual(lay.plan, want['plan'])
        self.assertEqual([pick(lay.ideas[item['id']], item) for item in want['ideas']], want['ideas'])
        for state in ('pending', 'resolved'):
            items = inbox.entries(lay, resolved=state == 'resolved')
            self.assertEqual(len(items), len(want['inbox'][state]))
            self.assertEqual([pick(item, spec) for item, spec in zip(items, want['inbox'][state])], want['inbox'][state])
        self.assertEqual(lay.problems, want['problems'])

    def test_想法分行长度和手动顺序(self):
        fixture = load('layers.json')['idea_details']
        for case in fixture['text_limits']:
            with self.subTest(limit=case):
                raw = ''.join(ch * count for ch, count in case['pattern'])
                self.assertEqual(L.idea_text(raw) is not None, case['valid'])
        files = {path: text(lines) for path, lines in fixture['files'].items()}
        lay = L.from_files(files)
        self.assertEqual(lay.problems, [])
        self.assertEqual(L.idea_rows(lay, unix_time=True), fixture['expect']['items'])
        files['ideas/order.txt'] = text(fixture['invalid_order'])
        self.assertEqual(L.from_files(files).problems, [{'code': 'idea-order-line', 'path': 'ideas/order.txt'}])

    def test_整个项目的查法(self):
        fx = load('project.json')
        for c in fx['cases']:
            with self.subTest(why=c['why']):
                lay = project(fx, c['files'])
                self.assertEqual(sorted([p['code'], p['path']] for p in lay.problems), c['expect'], c['why'])
                if 'after' in c:
                    self.assertEqual({name: lay.steps[name]['after'] for name in c['after']}, c['after'])

    def test_步骤格候选记号和需求状态(self):
        fx = load('states.json')
        for c in fx['cases']:
            with self.subTest(why=c['why']):
                lay = project(fx, c.get('files'))
                got = L.states(lay, c['facts'], fx['main_repo'])
                steps = {k: list(got['steps'][k]) for k in c['expect']['steps']}
                self.assertEqual(steps, c['expect']['steps'], c['why'])
                want = c['expect'].get('reqs', {})
                self.assertEqual(pick(got['reqs'], want), want, c['why'])


if __name__ == '__main__':
    unittest.main()
