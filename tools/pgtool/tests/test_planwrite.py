# -*- coding: utf-8 -*-
"""写命令用临时 Git 项目验证提交、并发、收口和受保护的字段。"""
from contextlib import closing
import json
import os
from pathlib import Path
import sys
import unittest

from harness import Project, inbox_file, layout_files, plan_file, req_file, step_file
from test_attachments import PNG, check_named_push
from test_spec import load
from pgtool.planedit import idea_document


def show(project, path):
    return project.read_plan(path)


def add(project, name, title, *options, **kw):
    return project.pg('step', 'add', name, title, '--difficulty', 'medium', '--type', 'backend', '--hit', '0',
                      *options, **kw)


class _PlanWriteCase(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)

    def session_records_path(self):
        return Path(self.p.locations()['state']) / 'req-sessions.json'

    def session_records(self):
        registry = json.loads(self.session_records_path().read_text(encoding='utf-8'))
        self.assertEqual(registry['version'], 2)
        return registry['reqs']


class Write(_PlanWriteCase):
    def setUp(self):
        super().setUp()
        self.p.init_layout()

    def test_按提交中变化的需求页和步文件记会话_敲定后留着(self):
        p = self.p
        fixture = load('req-sessions.json')
        p.write_plan('requirements/done/archived.md', req_file('archived', '已归档的需求'))
        p.commit_plan()
        p.pg('take', 'feat-x', env={'PASEO_AGENT_ID': fixture['bound']}, check=True)
        self.session_records_path().write_text(json.dumps({'version': 1, 'reqs': fixture['stale']}), encoding='utf-8')
        for case in fixture['writes']:
            with self.subTest(command=case['args']):
                slug = case.get('body')
                body = req_file(slug, '样例需求', confirmed=False).split('---\n', 2)[2] if slug else case.get('input')
                for path in case.get('drafts', ()):
                    p.write_plan(path, p.read_plan(path) + '\n补充追问的回答。\n')
                p.pg(*case['args'], env={'PASEO_AGENT_ID': case.get('session', '')}, input=body, check=True)
                records = self.session_records()
                self.assertEqual({slug: sorted(sessions) for slug, sessions in records.items()}, case['expect'])
                created = sorted(sid for sessions in records.values() for sid, record in sessions.items()
                                 if record.get('created_only'))
                self.assertEqual(created, case.get('created_only', []))
                creators = [sid for sid, record in records['sample'].items() if record.get('created')]
                self.assertEqual(creators, [fixture['creator']])

    def test_并发写同一需求保留所有会话号(self):
        p = self.p
        draft = Path(p.plan_path('steps/editing.md'))
        p.write_plan('steps/editing.md', '编辑中的步\n')
        ids = ['parallel-a', 'parallel-b', 'parallel-c']
        procs = [p.spawn(['/usr/bin/env', f'PASEO_AGENT_ID={sid}', sys.executable, '-m', 'pgtool',
                          'req', 'rename', 'first', f'标题 {sid}']) for sid in ids]
        self.assertEqual([proc.wait(timeout=20) for proc in procs], [0] * len(ids))
        sessions = self.session_records()['first']
        self.assertEqual(sorted(sessions), ids)
        self.assertTrue(all(record['at'] > 0 and not record.get('created_only') for record in sessions.values()))
        self.assertEqual(draft.read_text(encoding='utf-8'), '编辑中的步\n')

    def test_需求会话记录格式错误时仍提交计划(self):
        self.session_records_path().write_text('{"version": 2, "reqs": {"sample": {"bad": {"at": 1, "created_only": 1}}}}', encoding='utf-8')
        p = self.p
        result = p.pg('req', 'add', 'sample', '样例需求', '--original', '请登记样例',
                      env={'PASEO_AGENT_ID': 'manual'}, check=True)
        self.assertIn('req-sessions.json', result.stderr)
        self.assertIn('title: 样例需求', p.read_plan('requirements/sample.md'))

    def test_登记需求即进排序表_候选能改归属_开工后锁定(self):
        p = self.p
        plan = p.locations()['dir']
        base = p.head(plan)
        p.pg('req', 'add', 'new', '新需求', '--from', 'session', '--original', '测试会话发现一件事', check=True)
        req = show(p, 'requirements/new.md')
        self.assertIn('from: session', req)
        self.assertIn('confirmed_with: session', req)
        self.assertEqual(p.git(plan, 'rev-list', '--count', base + '..HEAD').stdout.strip(), '1')
        self.assertEqual(p.git(plan, 'diff', '--name-only', base, 'HEAD').stdout.splitlines(), ['PLAN.md', 'requirements/new.md'])
        self.assertEqual(show(p, 'PLAN.md'), plan_file([('first', '第一项需求'), ('new', '新需求')]))
        p.pg('req', 'order', 'new', '--before', 'first', check=True)
        self.assertIn('1. `new` 新需求\n2. `first` 第一项需求', show(p, 'PLAN.md'))
        p.pg('req', 'order', 'new', check=True)
        self.assertIn('1. `first` 第一项需求\n2. `new` 新需求', show(p, 'PLAN.md'))

        add(p, 'change', '修改', '--candidate', '--scope', 'doc/', check=True)
        self.assertIn('kind: candidate', show(p, 'steps/change.md'))
        path = 'steps/change.md'
        draft = show(p, path).replace('\n---\n', '\ntriaged_on: 2026-11-29\ntriage_suggestion: fix\ntriage_reason: 小修补。\n---\n', 1)
        p.write_plan(path, draft)
        denied = p.pg('plan', 'push', path)
        self.assertEqual(denied.returncode, 2, denied.stdout + denied.stderr)
        self.assertIn('hand-triage', denied.stderr)
        p.git(plan, 'restore', '--', path)
        p.pg('step', 'move', 'change', '--fix', '--why', '可以单独修补。', check=True)
        p.pg('step', 'move', 'change', '--candidate', check=True)
        self.assertIn('kind: candidate', show(p, 'steps/change.md'))
        p.pg('step', 'move', 'change', '--req', 'new', '--why', '属于这个需求。', check=True)
        p.pg('step', 'detail', 'change', '--difficulty', 'easy', '--type', 'docs', '--hit', '0', check=True)
        self.assertIn('difficulty: easy', show(p, 'steps/change.md'))
        p.pg('take', 'change', check=True)
        for args in (
            ['step', 'detail', 'change', '--difficulty', 'hard', '--type', 'docs', '--hit', '3'],
            ['step', 'move', 'change', '--candidate'],
            ['step', 'rm', 'change', '--why', '删掉'],
        ):
            with self.subTest(args=args):
                res = p.pg(*args)
                self.assertEqual(res.returncode, 2, res.stdout + res.stderr)
                self.assertIn('开工', res.stderr)

        # A remote start is invisible to a local preview, but must stop a confirmed write.
        cmd = ('step', 'rm', 'A1')
        config = ('--config', p.plan_path('config.json'))
        path = 'inbox/shared.md'
        original = inbox_file('shared', 'Keep the sample?', ['first', 'feat-x'])
        p.write_plan(path, original)
        p.commit_plan()
        tip = p.head(plan)
        lock = p.state_path('plan.lock')
        lock.unlink(missing_ok=True)
        index = p.data_path('projects.json')
        before = index.read_bytes()
        p.git(p.remote, 'update-ref', 'refs/heads/feat-x', 'refs/heads/main')
        preview = p.pg(*config, *cmd, '--preview', '--json', cwd=p.tmp, check=True)
        info = json.loads(preview.stdout)
        self.assertTrue(info['ok'])
        self.assertEqual(info['step'], 'feat-x')
        self.assertEqual(info['inbox_unlink'][0]['blocks'], ['first'])
        remove = (*cmd, '--why', '取消', '--cascade', '--rev', info['rev'])
        p.write_plan(path, original + 'Local draft.\n')
        dry = p.pg(*remove, '--dry-run', *config, cwd=p.tmp)
        self.assertEqual(dry.returncode, 2, dry.stderr)
        self.assertIn(path, dry.stderr)
        self.assertIn('pg plan push', dry.stderr)
        self.assertFalse(lock.exists())
        self.assertEqual(index.read_bytes(), before)
        self.assertEqual(p.git(p.root, 'branch', '-r', '--list', 'origin/feat-x').stdout, '')
        started = p.pg(*remove)
        self.assertEqual(started.returncode, 2, started.stderr)
        self.assertIn('开工', started.stderr)
        blocked = p.pg(*cmd, '--preview', '--json', check=True)
        self.assertEqual(json.loads(blocked.stdout)['blockers'], [{'code': 'started', 'steps': []}])
        p.git(p.remote, 'update-ref', '-d', 'refs/heads/feat-x')
        refused = p.pg(*remove)
        self.assertEqual(refused.returncode, 2, refused.stderr)
        self.assertIn(path, refused.stderr)
        self.assertIn('pg plan push', refused.stderr)
        self.assertEqual(Path(plan, path).read_bytes(), (original + 'Local draft.\n').encode())
        self.assertEqual(p.head(plan), tip)
        p.commit_plan()
        tip = p.head(plan)
        stale = p.pg(*cmd, '--why', '取消', '--rev', info['rev'])
        self.assertEqual(stale.returncode, 2, stale.stderr)
        self.assertIn('刷新', stale.stderr)
        self.assertEqual(p.head(plan), tip)

    def test_确认记录和日期校验(self):
        p = self.p
        for configured, args, expected in [(None, [], 'pg-grill'), ('custom', [], 'custom'),
                                           ('custom', ['--skill', 'pg-grill'], 'pg-grill'),
                                           ('custom', ['--skill', 'auto'], 'auto')]:
            with self.subTest(configured=configured, args=args):
                if configured:
                    p.config(grill_skill=configured)
                p.pg('req', 'confirm', 'first', *args, '--on', '2026-11-25', check=True)
                self.assertIn('confirmed_with: ' + expected, show(p, 'requirements/first.md').splitlines())
        r = p.pg('req', 'confirm', 'first', '--on', '2026-02-30')
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)


class GuardWrite(_PlanWriteCase):
    def test_结构化写命令只提交自己的路径(self):
        p = self.p
        p.init_layout()
        for slug in ('other', 'notes'):
            p.write_plan(f'requirements/{slug}.md', req_file(slug, f'需求 {slug}', confirmed=False))
        fields = {}
        for key, name, created_at, text in (
            ('idea', 'i20261202-033200', '2026-12-02T03:32:00Z', '要立项的想法'),
            ('spare', 'i20261202-034600', '2026-12-02T03:46:00Z', '要修改的想法'),
        ):
            p.write_plan(f'ideas/{name}.md', f'---\nname: {name}\ncreated_at: {created_at}\n---\n\n{text}\n')
            fields[key] = name
        p.commit_plan()
        plan = p.plan_path()
        body = req_file('mine', '样例').split('---\n', 2)[2]
        fields['req_body'] = body.replace('做这个。', '补上目标。')
        fixture = load('plan-write-drafts.json')
        for group in ('staged', 'edits'):
            for path, suffix in fixture[group].items():
                full = Path(plan, path)
                p.write_plan(path, (full.read_text(encoding='utf-8') if full.exists() else '') + suffix)
            if group == 'staged':
                p.git(plan, 'add', '--', *fixture[group])
        staged = p.git(plan, 'diff', '--cached').stdout
        drafts = {path: Path(plan, path).read_bytes() for path in fixture['edits']}
        base = p.head(plan)
        expected = []
        for case in fixture['commands']:
            args = [arg.format(**fields) for arg in case['args']]
            with self.subTest(command=args):
                result = p.pg(*args, input=case.get('input', '').format(**fields),
                              env={'PASEO_AGENT_ID': 'structured-writer'}, check=True)
                fields['output'] = result.stdout.strip()
                if args[:2] == ['idea', 'add']:
                    fields['added'] = fields['output']
                expected.append(sorted(path.format(**fields) for path in case['committed']))
        p.pg('plan', 'sync', 'set', 'origin', '--confirm-private', check=True)
        p.pg('refresh', check=True)
        ref = 'refs/pg/plan'
        history = p.git(p.remote, 'log', '--reverse', '--format=%x00%H', '--name-only',
                        '--no-renames', base + '..' + ref).stdout
        committed = [[path for path in part.splitlines()[1:] if path] for part in history.split('\0')[1:]]
        self.assertEqual(committed, expected)
        self.assertEqual(p.git(p.remote, 'rev-parse', ref).stdout.strip(), p.head(plan))
        self.assertEqual(p.git(plan, 'status', '--porcelain').stdout.splitlines(), fixture['remaining'])
        self.assertEqual(p.git(plan, 'diff', '--cached').stdout, staged)
        self.assertEqual({path: Path(plan, path).read_bytes() for path in drafts}, drafts)
        sessions = self.session_records()
        self.assertEqual({slug: set(writers) for slug, writers in sessions.items()},
                         {'mine': {'structured-writer'}, 'promoted': {'structured-writer'}})

        ignored = 'steps/ignored.md'
        p.write('.git/info/exclude', ignored + '\n', root=plan)
        p.write_plan(ignored, '被忽略的草稿\n')
        drafts[ignored] = Path(plan, ignored).read_bytes()
        tip = p.head(plan)
        for case in fixture['blocked']:
            with self.subTest(blocked=case['path']):
                result = p.pg(*case['args'])
                self.assertEqual(result.returncode, 2)
                self.assertIn(case['path'], result.stderr)
                self.assertIn('pg plan push <文件>', result.stderr)
        self.assertEqual(p.head(plan), tip)
        self.assertEqual({path: Path(plan, path).read_bytes() for path in drafts}, drafts)
        self.assertEqual(p.git(plan, 'diff', '--cached').stdout, staged)

    def test_只提交这次改的文件(self):
        p = self.p
        p.init_layout()
        p.write('README.md', '有人在改\n')
        p.write('staged.txt', '有人暂存了\n')
        p.git(p.root, 'add', 'staged.txt')
        status = p.git(p.root, 'status', '--porcelain').stdout
        preview = add(p, 'typo', '修错字', '--fix', '--dry-run', check=True)
        self.assertIn('steps/typo.md', preview.stdout)
        add(p, 'typo', '修错字', '--fix', check=True)
        self.assertIn('name: typo', show(p, 'steps/typo.md'))
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, status)

        text = show(p, 'steps/feat-x.md')
        p.write_plan('steps/feat-x.md', text + '\n改了一半\n')
        tip = p.head(p.plan_path())
        saved = p.pg('step', 'rename', 'A1', '换个名字')
        self.assertEqual(saved.returncode, 2, saved.stdout + saved.stderr)
        self.assertIn('steps/feat-x.md', saved.stderr)
        self.assertIn('pg plan push <文件>', saved.stderr)
        self.assertEqual(p.head(p.plan_path()), tip)
        self.assertEqual(Path(p.plan_path('steps/feat-x.md')).read_text(encoding='utf-8'), text + '\n改了一半\n')
        check_named_push(self, p)

    def test_无路径推送拒绝半暂存和提交前新改动(self):
        p = self.p
        p.init_layout()
        plan = p.plan_path()
        path = 'requirements/first.md'
        p.write_plan(path, p.read_plan(path) + '\n先写一行。\n')
        p.git(plan, 'add', '--', path)
        p.write_plan(path, p.read_plan(path) + '\n补充一行。\n')
        result = p.pg('plan', 'push')
        self.assertEqual(result.returncode, 2)
        self.assertIn('部分暂存', result.stderr)
        p.git(plan, 'reset', '-q', '--', path)
        tip = p.head(plan)
        result = p.py("""\
import sys
from pgtool import cli, planfiles

workspace = planfiles.workspace

def edit_after_reading(project):
    files = workspace(project)
    path = 'requirements/first.md'
    if files[path].endswith('补充一行。\\n'):
        (project.plan / path).write_text(files[path] + '又补充一行。\\n', encoding='utf-8')
    return files

planfiles.workspace = edit_after_reading
sys.argv = ['pg', 'plan', 'push']
cli.main()
""")
        self.assertEqual(result.returncode, 2)
        self.assertIn('计划工作区刚变了', result.stderr)
        self.assertEqual(p.head(plan), tip)
        self.assertTrue(Path(plan, path).read_text().endswith('又补充一行。\n'))

    def test_不覆盖挡住目标路径的文件和目录(self):
        p = self.p
        p.init_layout()
        plan, draft = p.plan_path(), '手写草稿\n'
        p.write('.git/info/exclude', 'inbox\n', root=plan)
        p.write_plan('inbox', draft)
        Path(plan, 'steps/empty.md').mkdir()
        p.write_plan('steps/Alias.md', draft)
        tip = p.head(plan)
        result = p.pg('inbox', 'add', 'verify', '--kind', 'todo', '--text', '验收')
        self.assertEqual(result.returncode, 2)
        self.assertIn('（inbox）', result.stderr)
        self.assertEqual(Path(plan, 'inbox').read_text(), draft)
        for name in ('empty', 'alias'):
            target = Path(plan, f'steps/{name}.md')
            if target.exists():  # A case alias obstructs the path on a case-insensitive filesystem.
                result = add(p, name, '修一个问题', '--fix')
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn(f'steps/{name}.md', result.stderr)
        self.assertEqual(Path(plan, 'steps/Alias.md').read_text(), draft)
        self.assertTrue(Path(plan, 'steps/empty.md').is_dir())
        self.assertEqual(p.head(plan), tip)

    def test_逐个扫描推上主干的代码提交(self):
        p = self.p
        listing = os.path.join(p.home, 'real-info.txt')
        Path(listing).write_text('quuxcorp\n', encoding='utf-8')
        p.init_layout(hooks=True, repos=[{'name': 'proj', 'path': '.', 'check': 'false', 'real_info': listing}])
        tip = p.head()
        p.commit(p.root, 'readme.txt', '临时记个 quuxcorp。\n', 'docs: 改说明')
        p.commit(p.root, 'readme.txt', '另补一句。\n', 'docs: 修正说明')
        r = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False)
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn('真实信息', r.stderr)
        self.assertEqual(p.git(p.root, 'rev-parse', 'origin/main').stdout.strip(), tip)


INTERRUPT_INSTALL = """\
import json, os, sys
from pgtool import cli, planfiles

git = planfiles.git

def interrupt(project, *args, **kwargs):
    if args[:3] != ('read-tree', '-m', '-u'):
        return git(project, *args, **kwargs)
    if os.environ['INTERRUPT_AT'] == 'after':
        git(project, *args, **kwargs)
    if os.environ['INTERRUPT_AT'] == 'partial':
        for path in ('PLAN.md', 'requirements/interrupted.md'):
            (project.plan / path).write_bytes(git(project, 'show', args[-1] + ':' + path, text=False))
        (project.plan / 'ideas' / (os.environ['PROMOTED_IDEA'] + '.md')).unlink()
    raise SystemExit(71)

planfiles.git = interrupt
sys.argv = ['pg', *json.loads(os.environ['PG_TEST_ARGS'])]
cli.main()
"""


class PlanMaintenance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.idea, cls.second = 'i20261201-120000', 'i20261201-120001'
        cls.idea_files = {
            f'ideas/{name}.md': idea_document(name, stamp, title)
            for name, stamp, title in (
                (cls.idea, '2026-12-01T12:00:00Z', '要立项的想法'),
                (cls.second, '2026-12-01T12:00:01Z', '尚未删掉的想法'),
            )
        }

    def test_中断的落盘补完并保留草稿(self):
        for point in ('before', 'partial', 'after', 'draft', 'index'):
            partial = point == 'partial'
            source = [self.idea, self.second] if partial else [self.idea]
            files = {**layout_files(), **{path: doc for path, doc in self.idea_files.items() if Path(path).stem in source}}
            with self.subTest(point=point), closing(Project(layout=files)) as p:
                plan = p.plan_path()
                local = Path(p.locations()['local'])
                args = ['req', 'add', 'interrupted', '中断的写入', '--from-idea', self.idea]
                if partial:
                    args += ['--from-idea', self.second]
                tip = p.head(plan)
                stopped = p.py(INTERRUPT_INSTALL, env={'INTERRUPT_AT': {'draft': 'before', 'index': 'after'}.get(point, point),
                                                       'PROMOTED_IDEA': self.idea, 'PG_TEST_ARGS': json.dumps(args)})
                self.assertEqual(stopped.returncode, 71, stopped.stderr)
                journal = json.loads(local.read_text())['pending_install']
                draft_path = 'steps/feat-x.md'
                draft = p.read_plan(draft_path) + '\n保留草稿。\n'
                p.write_plan(draft_path, draft)
                if point == 'draft':
                    p.write_plan('PLAN.md', p.read_plan('PLAN.md') + '\n有人续写。\n')
                    result = p.pg('plan', 'push', 'PLAN.md')
                    self.assertEqual(result.returncode, 2)
                    self.assertIn('PLAN.md', result.stderr)
                    self.assertIn('移到计划仓外', result.stderr)
                    self.assertEqual(p.head(plan), tip)
                    self.assertIn('pending_install', json.loads(local.read_text()))
                    self.assertTrue(Path(plan, 'PLAN.md').read_text().endswith('有人续写。\n'))
                    p.git(plan, 'checkout', '--', 'PLAN.md')
                if point == 'index':
                    p.git(plan, 'add', '--', draft_path)
                    result = p.pg('review', '--mark')
                    self.assertEqual(result.returncode, 2)
                    self.assertIn('暂存区有新改动', result.stderr)
                    self.assertIn('pending_install', json.loads(local.read_text()))
                    p.git(plan, 'reset', '-q', '--', draft_path)
                p.pg('review', '--mark', check=True)
                self.assertNotIn('pending_install', json.loads(local.read_text()))
                self.assertEqual(p.git(plan, 'rev-parse', 'HEAD^').stdout.strip(), journal['new'])
                self.assertIn('name: interrupted', p.read_plan('requirements/interrupted.md'))
                self.assertFalse(Path(plan, 'ideas', self.idea + '.md').exists())
                self.assertEqual(Path(plan, draft_path).read_text(encoding='utf-8'), draft)
                self.assertEqual(p.git(plan, 'status', '--porcelain').stdout.splitlines(), [' M ' + draft_path])

    def test_恢复中断的远端同步(self):
        with closing(Project(layout=True)) as p:
            plan = p.plan_path()
            p.pg('plan', 'sync', 'set', 'origin', '--confirm-private', check=True)
            p.pg('plan', 'push', check=True)
            base = p.head(plan)
            p.pg('req', 'add', 'incoming', '远端需求', '--original', '测试原话', check=True)
            remote = p.head(plan)
            draft_path, draft = 'steps/draft.md', '草稿\n'
            for point in ('before', 'after'):
                with self.subTest(point=point):
                    p.git(plan, 'reset', '--hard', base)
                    p.git(plan, 'update-ref', 'refs/pg/validated', base)
                    p.write_plan(draft_path, draft)
                    command = p.py(INTERRUPT_INSTALL, env={'INTERRUPT_AT': point, 'PG_TEST_ARGS': '["plan", "pull"]'})
                    self.assertEqual(command.returncode, 71, command.stderr)
                    self.assertEqual(p.head(plan), base)
                    p.pg('refresh', check=True)
                    self.assertEqual(p.head(plan), remote)
                    self.assertEqual(Path(plan, draft_path).read_text(), draft)
                    self.assertEqual(p.git(plan, 'status', '--porcelain').stdout.splitlines(), ['?? ' + draft_path])

    def test_收全上了的步和需求_补需求再回来(self):
        p = Project()
        self.addCleanup(p.close)
        image = '![Preview](assets/requirements/first/preview.png)'
        p.init_layout({
            'PLAN.md': plan_file(['first']),
            'inbox/account.md': inbox_file('account', '开账号', ['first', 'feat-a']),
            'requirements/first.md': req_file('first', '第一项需求', original=image),
            'steps/feat-a.md': step_file('feat-a', '做一件事', req='first', scope=['app/'], aliases=['3']),
            'steps/feat-b.md': step_file('feat-b', '做另一件事', req='first', scope=['web/']),
        }, workdocs=['work'])
        source = Path(p.tmp, 'preview.png')
        source.write_bytes(PNG)
        p.pg('attach', 'add', '--req', 'first', str(source), check=True)
        p.pg('plan', 'sync', 'set', 'origin', '--confirm-private', check=True)
        p.pg('plan', 'push', check=True)
        draft = '步骤草稿\n'
        p.write_plan('steps/draft.md', draft)
        p.commit(p.root, 'work/feat-a-工作记录.md', '# 工作记录\n', 'docs: 工作记录')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        for branch, ts in (('feat-a', '1000'), ('feat-b', '1100')):
            p.git(p.root, 'checkout', '-qb', branch)
            p.commit(p.root, branch + '.txt', '改一下\n', 'feat: 完成')
            p.git(p.root, 'checkout', '-q', 'main')
            p.git(p.root, 'merge', '-q', '--no-ff', branch)
            tag = 'deploy/20261127-' + ts
            p.git(p.root, 'tag', tag)
            p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', branch, tag)
            preview = p.pg('plan', 'tidy', '--dry-run', check=True)
            self.assertIn('steps/done/' + branch + '.md', preview.stdout)
            p.pg('plan', 'tidy', check=True)
            self.assertIn('done: 2026-11-27', show(p, 'steps/done/' + branch + '.md'))
            self.assertFalse(os.path.isfile(p.plan_path('steps/' + branch + '.md')))
            self.assertFalse(p.remote_has('refs/heads/' + branch))
        self.assertEqual(p.git(p.remote, 'rev-parse', 'refs/pg/plan').stdout.strip(), p.head(p.plan_path()))
        self.assertEqual(Path(p.plan_path('steps/draft.md')).read_text(encoding='utf-8'), draft)
        self.assertIn('name: first', show(p, 'requirements/done/first.md'))
        self.assertIn(image, show(p, 'requirements/done/first.md'))
        self.assertNotIn('`first`', show(p, 'PLAN.md'))
        self.assertIn('blocks: [first, feat-a]', show(p, 'inbox/account.md'))
        self.assertTrue(os.path.isfile(p.path('work/feat-a-工作记录.md')))
        add(p, 'feat-c', '补一件事', '--req', 'first', check=True)
        self.assertIn('name: first', show(p, 'requirements/first.md'))
        self.assertFalse(os.path.isfile(p.plan_path('requirements/done/first.md')))
        self.assertEqual(show(p, 'PLAN.md'), plan_file([('first', '第一项需求')]))

    def test_历史上合过的短名不能重用(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({})
        p.git(p.root, 'checkout', '-qb', 'retired')
        p.commit(p.root, 'old.txt', '老改动\n', 'feat: 改一下')
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', 'retired',
              env={'GIT_AUTHOR_DATE': '2020-01-01T00:00:00Z', 'GIT_COMMITTER_DATE': '2020-01-01T00:00:00Z'})
        p.git(p.root, 'branch', '-D', 'retired')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        r = add(p, 'retired', '重新登记', '--fix')
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('合并', r.stderr)
