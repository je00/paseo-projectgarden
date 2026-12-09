# -*- coding: utf-8 -*-
"""在临时 Git 项目里验证计划迁移、登记和开工。"""
import json
from pathlib import Path
import unittest

from harness import Project, layout_files, step_file
from test_attachments import PNG, check_compaction, compaction_peer, write_attachment
from test_layout import load, text

ROOT = Path(__file__).resolve().parents[3]
FIXTURES = ROOT / 'spec/fixtures/layout'


class LayoutCommands(unittest.TestCase):
    def test_需求和步的命令(self):
        idea = 'ideas/i20261202-034542.md'
        legacy_triage = next(case for case in load('files.json') if case['path'] == 'steps/retired-report.md')
        files = {idea: (FIXTURES / 'sample' / idea).read_text(encoding='utf-8'),
                 legacy_triage['path']: text(legacy_triage['lines'])}
        p = Project.with_layout(files, grill_skill='grilling', repos=[{'name': 'proj', 'path': '.', 'check': 'false'}])
        self.addCleanup(p.close)
        plan = p.plan_path()
        idea_id = ''
        cases = json.loads((FIXTURES / 'commands.json').read_text(encoding='utf-8'))
        for case in (case for case in cases if 'validation' not in case):
            with self.subTest(case['why']):
                args = [arg.replace('{idea_id}', idea_id) for arg in case['args']]
                unchanged = case['code'] or {'--preview', '--dry-run'}.intersection(args)
                tip = p.head(plan) if unchanged or 'changes' in case else None
                env = {'PG_LANG': case['language']} if 'language' in case else None
                result = p.pg(*args, input=case.get('stdin'), env=env)
                self.assertEqual(result.returncode, case['code'], result.stdout + result.stderr)
                for expected in case.get('stdout', []):
                    self.assertIn(expected, result.stdout)
                for expected in case.get('stderr', []):
                    self.assertIn(expected, result.stderr)
                for absent in case.get('not_stderr', []):
                    self.assertNotIn(absent, result.stderr)
                if unchanged:
                    status = p.git(plan, 'status', '--porcelain=v2', '--branch').stdout.splitlines()
                    self.assertEqual([row for row in status if not row.startswith('# branch.')], [])
                    self.assertIn(f'# branch.oid {tip}', status)
                if case.get('idea_id'):
                    idea_id = result.stdout.strip()
                    self.assertRegex(idea_id, r'^i[0-9]{8}-[0-9]{6}(?:-[0-9]+)?$')
                if case.get('file'):
                    actual = p.read_plan(case['file'].replace('{idea_id}', idea_id), case.get('revision', 'HEAD'))
                    for expected in case['has']:
                        self.assertIn(expected, actual)
                    for absent in case.get('lacks', []):
                        self.assertNotIn(absent, actual)
                if 'message' in case:
                    self.assertIn(case['message'], p.git(plan, 'log', '-1', '--format=%B').stdout)
                if 'changes' in case:
                    diff = p.git(plan, 'diff-tree', '-r', '--always', '--format=%P', '--name-status',
                                 '--no-renames', 'HEAD').stdout
                    parent, _, changes = diff.partition('\n\n')
                    self.assertEqual(parent.strip(), tip)
                    self.assertEqual(changes.splitlines(), [line.replace('{idea_id}', idea_id) for line in case['changes']])
                if 'json' in case:
                    self.assertEqual(json.loads(result.stdout), case['json'])

    def test_保存顺序和一起立项各是一个提交(self):
        ideas = load('layers.json')['idea_details']['files']
        p = Project.with_layout({path: text(lines) for path, lines in ideas.items()})
        self.addCleanup(p.close)
        plan = p.plan_path()
        order_path = 'ideas/order.txt'
        first, ninth, tenth, latest = (Path(path).stem for path in ideas if path.endswith('.md'))
        removed = 'i20261129-010203'
        original_tip = p.head(plan)
        supplied = text([latest, removed, first, latest])
        order = p.pg('idea', 'order', input=supplied, check=True)
        self.assertIn(removed, order.stderr)
        self.assertEqual(p.git(plan, 'diff', '--name-only', original_tip, 'HEAD').stdout, order_path + '\n')
        self.assertEqual(p.git(plan, 'rev-parse', 'HEAD^').stdout.strip(), original_tip)
        self.assertEqual(p.read_plan(order_path), text([tenth, ninth, latest, first]))
        tip = p.head(plan)
        same = p.pg('idea', 'order', input=text([tenth, removed, ninth, latest, first]), check=True)
        self.assertIn(removed, same.stderr)
        self.assertEqual(p.head(plan), tip)
        listed = json.loads(p.pg('idea', 'list', '--json', check=True).stdout)
        self.assertEqual([row['id'] for row in listed], [tenth, ninth, latest, first])
        listing = p.pg('idea', 'list', check=True).stdout
        first_line = next(line for line in listing.splitlines() if '改列表排序' in line)
        self.assertIn('\n' + ' ' * first_line.index('改列表排序') + '用原来的筛选条件', listing)

        add = ('req', 'add', 'filters', 'Filter options')
        bad = p.pg(*add, '--from-idea', first, '--from-idea', removed)
        self.assertEqual(bad.returncode, 2, bad.stderr)
        self.assertEqual(p.head(plan), tip)
        p.pg(*add, '--from-idea', tenth, '--from-idea', ninth, '--from-idea', first, '--from-idea', tenth, check=True)
        self.assertEqual(p.git(plan, 'rev-parse', 'HEAD^').stdout.strip(), tip)
        changes = p.git(plan, 'diff', '--name-status', '--no-renames', tip, 'HEAD').stdout.splitlines()
        self.assertEqual(changes, ['M\tPLAN.md', *[f'D\tideas/{id}.md' for id in [first, tenth, ninth]],
                                   'A\trequirements/filters.md'])
        doc = p.read_plan('requirements/filters.md')
        self.assertIn(f'from_idea: [{first}, {ninth}, {tenth}]\n', doc)
        self.assertIn('> 支持批量选择\n\n> 改列表排序\n> \n> 用原来的筛选条件\n\n> 增加已读筛选', doc)
        show = json.loads(p.pg('req', 'show', 'filters', '--json', check=True).stdout)
        listed, = json.loads(p.pg('req', 'list', '--json', check=True).stdout)
        self.assertEqual(show['from_idea'], [first, ninth, tenth])
        self.assertEqual(listed['from_idea'], show['from_idea'])


class StepGuards(unittest.TestCase):
    def test_req_rm_checks_fresh_branch_facts_and_lists_all_blockers(self):
        fixture = load('req-rm.json')
        p = Project.with_layout({path: text(lines) for path, lines in fixture['files'].items()})
        self.addCleanup(p.close)
        plan = p.plan_path()
        tip = p.head(plan)
        cmd = ('req', 'rm', 'editor')
        preview = (*cmd, '--preview', '--json')
        remove = (*cmd, '--why', 'Withdraw the request', '--cascade')
        lock = p.state_path('plan.lock')
        lock.unlink(missing_ok=True)
        p.git(p.remote, 'update-ref', 'refs/heads/part-one', 'refs/heads/main')
        result = p.pg(*preview, '--config', p.plan_path('config.json'), cwd=p.tmp, env={'PG_LANG': 'en'}, check=True)
        self.assertEqual(json.loads(result.stdout), fixture['cases'][0]['expect'])
        self.assertFalse(lock.exists())
        self.assertEqual(p.git(p.root, 'branch', '-r', '--list', 'origin/part-one').stdout, '')
        self.assertEqual(p.head(plan), tip)

        result = p.pg(*remove, env={'PG_LANG': 'en'})
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn('Editor form (part-one)', result.stderr)
        self.assertEqual(p.head(plan), tip)
        p.git(p.remote, 'update-ref', '-d', 'refs/heads/part-one')
        p.git(p.root, 'checkout', '-qb', 'part-two')
        p.commit(p.root, 'editor.txt', 'Editor preview.\n', 'feat: Add editor preview')
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'part-two')
        p.git(p.root, 'branch', '-d', 'part-two')
        p.git(p.root, 'fetch', '-q', '--prune', 'origin')

        blocked = fixture['cases'][2]
        for path, lines in blocked['files'].items():
            p.write_plan(path, text(lines))
        p.commit_plan()
        tip = p.head(plan)
        self.assertEqual(json.loads(p.pg(*preview, check=True).stdout), blocked['expect'])
        result = p.pg(*remove, '--rev', 'stale', env={'PG_LANG': 'en'})
        self.assertEqual(result.returncode, 2, result.stderr)
        for word in ('part-two', 'old-note', 'ext-done', 'ext-live', 'part-one'):
            self.assertIn(word, result.stderr)
        result = p.pg('req', 'rm', 'retired', '--why', 'Withdraw the request', '--cascade', env={'PG_LANG': 'en'})
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn('Retired requirement', result.stderr)
        self.assertIn('archived', result.stderr)
        self.assertEqual(p.head(plan), tip)

    def test_req_rm_reads_pauses_without_writing(self):
        p = Project.with_layout()
        self.addCleanup(p.close)
        subrepo = Project()
        self.addCleanup(subrepo.close)
        p.config(repos=[{'name': 'proj', 'path': '.'}, {'name': 'subrepo', 'path': subrepo.root}])
        index = p.data_path('projects.json')
        original = index.read_bytes()
        paused = p.state_path('paused.json')
        paused.write_text(json.dumps({
            'proj:feat-x': {'head': p.head(), 'at': 101, 'why': 'Pause the work'},
        }), encoding='utf-8')
        saved_pause = paused.read_bytes()
        result = p.pg('--config', p.plan_path('config.json'), 'req', 'rm', 'first',
                      '--preview', '--json', cwd=p.tmp, check=True)
        self.assertEqual(json.loads(result.stdout)['blockers'], [
            {'code': 'started-steps', 'steps': [{'step': 'feat-x', 'name': '做一件事'}]},
        ])
        self.assertEqual(index.read_bytes(), original)
        self.assertEqual(paused.read_bytes(), saved_pause)

    def test_req_rm_preserves_drafts_and_unlinks_only_the_blocks_property(self):
        p = Project(managed=True)
        self.addCleanup(p.close)
        fixture = load('req-rm.json')
        write = fixture['write']
        files = {path: text(lines) for path, lines in fixture['files'].items()}
        files[write['crlf']] = files[write['crlf']].replace('\n', '\r\n')
        gone = 'assets/requirements/editor/obsolete.png'
        shared = 'assets/steps/part-one/shared.png'
        archived = 'requirements/done/retired.md'
        consumer = 'requirements/charts.md'
        files[archived] += f'\n![Old]({gone})\n'
        files[consumer] += f'\n[Shared]({shared})\n'
        write_attachment(p, gone)
        write_attachment(p, shared, PNG + b' shared image')
        p.seed_layout(files, pristine=True)
        p.pg('plan', 'sync', 'set', 'origin', '--confirm-private', check=True)
        p.pg('plan', 'push', check=True)
        behind = compaction_peer(p)
        sessions = p.state_path('req-sessions.json')
        sessions.write_text(json.dumps(write['sessions']), encoding='utf-8')
        plan = p.plan_path()
        tip, retired = p.git(plan, 'rev-parse', 'HEAD', 'HEAD:' + gone).stdout.splitlines()
        cmd = ('req', 'rm', 'editor')
        shown = p.pg(*cmd, '--preview', check=True).stdout
        preview = json.loads(p.pg(*cmd, '--preview', '--json', check=True).stdout)
        self.assertEqual(preview['attachments'], {
            'removed': [gone], 'kept': [{'path': shared, 'referenced_by': [consumer]}], 'placeholders': [archived],
        })
        result = p.pg(*cmd, '--why', 'Withdraw the request')
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(shown, result.stderr)
        self.assertIn('shared-resolved', shown)
        self.assertIn('--cascade', result.stderr)
        for path in [*write['drafts'], write['unrelated_draft']]:
            Path(plan, path).write_bytes((files[path] + 'Local draft.\n').encode())
        rev = preview['rev']
        remove = (*cmd, '--why', 'Withdraw the request', '--cascade', '--rev', rev)
        for options in (('--dry-run',), ()):
            with self.subTest(options=options):
                result = p.pg(*remove, *options)
                self.assertEqual(result.returncode, 2, result.stderr)
                for path in write['drafts']:
                    self.assertIn(path, result.stderr)
                    self.assertEqual(Path(plan, path).read_bytes(), (files[path] + 'Local draft.\n').encode())
                self.assertEqual(p.head(plan), tip)
        for path in write['drafts']:
            Path(plan, path).write_bytes(files[path].encode())
        p.pg(*remove, check=True)
        self.assertEqual(p.git(plan, 'rev-parse', 'HEAD^').stdout.strip(), tip)
        self.assertEqual(p.git(p.remote, 'rev-parse', 'refs/pg/plan').stdout.strip(), p.head(plan))
        changes = p.git(plan, 'diff', '--name-status', '--no-renames', tip, 'HEAD').stdout.splitlines()
        expected = [*write['changes'], 'D\t' + gone, 'M\t' + archived]
        self.assertEqual(changes, sorted(expected, key=lambda row: row.split('\t')[1]))
        self.assertIn(f'[Old](#attachment-removed "{gone}")', p.read_plan(archived))
        self.assertTrue(Path(plan, shared).is_file())
        for path, (before, after) in write['unlink'].items():
            self.assertEqual(Path(plan, path).read_bytes(), files[path].replace(before, after, 1).encode())
        draft = write['unrelated_draft']
        self.assertEqual(Path(plan, draft).read_bytes(), (files[draft] + 'Local draft.\n').encode())
        remaining = json.loads(sessions.read_text(encoding='utf-8'))['reqs']
        self.assertEqual(remaining, {'charts': write['sessions']['reqs']['charts']})
        p.pg('plan', 'check', check=True)
        Path(plan, draft).write_bytes(files[draft].encode())
        check_compaction(self, p, behind, retired)
        self.assertEqual(p.pg('attach', 'rm', shared, '--dry-run').returncode, 2)
        p.pg('attach', 'rm', shared, '--clean-refs', check=True)
        self.assertIn(f'[Shared](#attachment-removed "{shared}")', p.read_plan(consumer))

    def test_前置步读写和开工保护(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(dict(layout_files(), **{
            'steps/done/seed.md': step_file('seed', '初稿', done='2026-11-28'),
        }))
        p.pg('step', 'add', 'follow-up', '补前置步之后的功能', '--fix', '--difficulty', 'medium', '--type', 'backend',
             '--hit', '0', '--scope', 'later/', '--after', 'A3, A1', '--after', 'seed', check=True)
        path = 'steps/follow-up.md'
        original = p.read_plan(path)
        self.assertIn('after: [feat-y, feat-x, seed]\n', original)
        tip = p.head()
        cases = [
            (('after', 'feat-x', 'follow-up'), ('after-cycle', 'steps/feat-x.md', path)),
            (('after', 'follow-up', 'missing-step'), ('after-missing',)),
            (('after', 'feat-x', 'A1'), ('after-self',)),
            (('rm', 'feat-y', '--why', '重复登记'), ('follow-up', '补前置步之后的功能', 'pg step after')),
        ]
        for args, words in cases:
            with self.subTest(args=args):
                result = p.pg('step', *args)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(p.head(), tip)
                for word in words:
                    self.assertIn(word, result.stderr)

        p.pg('take', 'feat-x', check=True)
        result = p.pg('step', 'after', 'feat-x', 'seed')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('已经开工', result.stderr)
        changed = step_file('feat-x', '做一件事', req='first', scope=['x/'], aliases=['A1'], after=['seed'])
        p.write_plan('steps/feat-x.md', changed)
        result = p.pg('plan', 'push')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('started-after', result.stderr)
        p.git(p.plan_path(), 'restore', '--', 'steps/feat-x.md')

        p.pg('step', 'after', 'follow-up', 'seed', 'A3', check=True)
        self.assertIn('after: [seed, feat-y]\n', p.read_plan(path))
        p.pg('step', 'after', 'follow-up', '--clear', check=True)
        self.assertNotIn('after:', p.read_plan(path))
        source = Path(p.tmp, 'preview.png')
        source.write_bytes(PNG)
        p.pg('attach', 'add', '--step', 'feat-y', str(source), check=True)
        p.pg('step', 'rm', 'feat-y', '--why', '重复登记', check=True)
        self.assertFalse(Path(p.plan_path('assets/steps/feat-y/preview.png')).exists())

    def test_手改不能重用已合短名或挪掉开工分支(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        p.git(p.root, 'checkout', '-qb', 'reused')
        p.commit(p.root, 'history.txt', '旧改动。\n', 'feat: 做过了')
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'reused')
        p.git(p.root, 'branch', '-d', 'reused')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        p.write_plan('steps/reused.md', step_file('reused', '另一个新步', scope=['new/']))
        old = p.pg('plan', 'push')
        self.assertNotEqual(old.returncode, 0)
        self.assertIn('branch-name-taken', old.stderr)
        Path(p.plan_path('steps/reused.md')).unlink()

        other = Project()
        self.addCleanup(other.close)
        p.config(repos=[{'name': 'proj', 'path': '.'}, {'name': 'aux', 'path': other.root}])
        p.pg('take', 'feat-x', check=True)
        changed = step_file('feat-x', '做一件事', req='first', scope=['x/'], aliases=['A1'], repos=['aux'])
        p.write_plan('steps/feat-x.md', changed)
        result = p.pg('plan', 'push')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('started-branches', result.stderr)
