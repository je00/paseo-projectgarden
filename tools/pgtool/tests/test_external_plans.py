# -*- coding: utf-8 -*-
"""真实 Git 才能验证 ref 隔离、并发和回滚。每个项目及其两个写入端都在临时目录。"""
import json
import os
from pathlib import Path
import shlex
import sys
import unittest

from harness import Project, plan_file, req_file, step_file, wait_for
from test_spec import load
from pgtool.core import project_slug
from pgtool.planstore import directory_name, remote_key


PLAN_REF = 'refs/pg/plan'
REQ_BODY = req_file('new', '新需求', confirmed=False).split('---\n', 2)[2]


class PlanProject(Project):
    def __init__(self, *, managed=False):
        super().__init__(managed=managed)
        self.fake_claude([])

    def plan_status(self, **kwargs):
        return json.loads(self.pg('plan', 'status', '--json', check=True, **kwargs).stdout)

    def add_req(self, name='new', **kwargs):
        title = '新需求' if name == 'new' else '需求 ' + name
        return self.pg('req', 'add', name, title, '--original', '测试原话', check=True, **kwargs)

    def change_config(self, **data):
        file = Path(self.locations()['config'])
        file.write_text(json.dumps(dict(json.loads(file.read_text()), **data), ensure_ascii=False), encoding='utf-8')
        self.pg('plan', 'push', check=True)

    def set_origin(self, **kwargs):
        self.pg('plan', 'sync', 'set', 'origin', '--confirm-private', check=True, **kwargs)

    def peer(self):
        cwd = os.path.join(self.tmp, 'peer')
        self.git(self.tmp, 'clone', '-q', self.remote, cwd)
        env = {'PASEO_HOME': os.path.join(self.tmp, 'peer-paseo')}
        self.pg('plan', 'init', cwd=cwd, env=env, check=True)
        self.set_origin(cwd=cwd, env=env)
        return {'cwd': cwd, 'env': env}

    def refs(self, *prefixes):
        return self.git(self.remote, 'for-each-ref', '--format=%(refname) %(objectname)', *prefixes).stdout


class ExternalWorkflow(unittest.TestCase):
    def test_复盘记录为空提交并随计划同步(self):
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        p.set_origin()
        before, tree = p.git(p.plan_path(), 'rev-parse', 'HEAD', 'HEAD^{tree}').stdout.splitlines()
        p.pg('review', '--steps', '--no-fetch', check=True)
        self.assertEqual(p.head(p.plan_path()), before)

        for day in ('13', '14'):
            p.pg('review', '--mark', check=True, env={'GIT_COMMITTER_DATE': f'2026-02-{day}T18:00:00Z'})

        history = p.git(p.remote, 'log', '-2', '--format=%T %s', PLAN_REF).stdout.splitlines()
        self.assertEqual(history, [f'{tree} chore(plan): record project review'] * 2)
        peer = p.peer()
        p.pg('plan', 'pull', **peer, check=True)
        peer['env']['PG_TZ'] = 'Asia/Shanghai'
        self.assertEqual(json.loads(p.pg('project-data', **peer, check=True).stdout)['last_review_date'], '2026-02-15')

    def test_project_language_selects_templates(self):
        for language, command, args in (
            ('en', 'init', ('--language', 'en')),
            ('zh', 'plan init', ()),
        ):
            with self.subTest(language=language):
                p = PlanProject()
                self.addCleanup(p.close)
                locale = {'PG_LANG': 'C', 'LANG': 'en_US.UTF-8', 'LC_MESSAGES': 'zh_CN.UTF-8', 'LC_ALL': 'C.UTF-8'}
                p.pg(*command.split(), *args, env=locale, check=True)
                config = json.loads(Path(p.locations()['config']).read_text())
                self.assertEqual(config['language'], language)
                p.pg('inbox', 'add', 'verify', '--kind', 'todo', '--text', 'Check the sample',
                     env={'PG_LANG': 'zh' if language == 'en' else 'en'}, check=True)
                self.assertIn('## Request' if language == 'en' else '## 事项',
                              Path(p.locations()['inbox'], 'verify.md').read_text())
                p.add_req(env={'PG_LANG': 'zh' if language == 'en' else 'en'})
                body = Path(p.plan_path('requirements/new.md')).read_text()
                self.assertIn('## Original' if language == 'en' else '## 原始需求', body)
                self.assertEqual(len([line for line in body.splitlines() if line.startswith('## ')]), 5)
                p.pg('plan', 'check', check=True)

    def test_只认已接入的托管计划(self):
        p = PlanProject()
        self.addCleanup(p.close)
        p.write('retired-config.json', '{"name": "旧计划", "agents": []}\n')
        p.write('PLAN.md', plan_file())
        for args in ((), ('--config', p.path('retired-config.json'))):
            with self.subTest(args=args):
                self.assertNotEqual(p.pg('status', *args).returncode, 0)
        p.pg('init', '--name', '新项目', check=True)
        self.assertEqual(p.status()['project'], '新项目')
        self.assertNotEqual(p.locations()['plan'], p.path('PLAN.md'))

    def test_术语表跟代码一样要检查凭证(self):
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        p.config(check='true')
        p.write('.git/info/exclude', '/.worktreeinclude\n')
        p.install_push_hook()
        result = p.commit(p.root, 'GLOSSARY.md', '# 术语\n\n业务用语。\n', 'docs: 写术语')
        self.assertEqual(result.returncode, 0, result.stderr)
        result = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('要检查凭证', result.stderr)
        p.pg('check', check=True)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')

    def test_项目键约定(self):
        for case in load('external-plans.json'):
            with self.subTest(case['why']):
                self.assertEqual(remote_key(case['origin']), case['key'])

    def test_项目短名与计划仓目录(self):
        fixture = load('project-names.json')
        for case in fixture['cases']:
            name = case['name']
            with self.subTest(name=name):
                self.assertEqual(project_slug(name), case['slug'])
                self.assertEqual(directory_name(name, fixture['key']), case['dir'])

    def test_目录截断后去掉末尾分隔符(self):
        stem = 'a' * 242
        for suffix in ('.-b', '-.b'):
            self.assertEqual(directory_name(' -' + stem + suffix, 'key'), stem + '-2c70e12b7a')
        self.assertEqual(directory_name(' -' + 'a' * 245, 'key'), 'a' * 244 + '-2c70e12b7a')

    def test_从工作副本接入_推计划与正在检查的合并互不干扰(self):
        p = PlanProject()
        self.addCleanup(p.close)
        tree = os.path.join(p.tmp, 'plan-worktree')
        p.git(p.root, 'worktree', 'add', '-qb', 'scratch', tree, 'main')
        subdir = os.path.join(tree, 'sub')
        os.mkdir(subdir)
        start = p.head()
        p.add_req(cwd=subdir)
        paths = p.locations(cwd=subdir)
        self.assertEqual(p.locations(), paths)
        self.assertEqual(p.locations(cwd=p.tmp, env={'PG_CONFIG': paths['config']}), paths)
        self.assertEqual(json.loads(p.pg('--project', paths['key'], 'plan', 'path', '--json',
                                         cwd=p.tmp, check=True).stdout), paths)
        self.assertEqual(p.plan_status()['mode'], 'local')
        self.assertTrue(Path(paths['state']).is_dir())
        self.assertNotIn(paths['dir'], paths['local'])
        check = Path(p.tmp, 'hold-check')
        ready = Path(p.tmp, 'checking')
        go = Path(p.tmp, 'keep-checking')
        go.touch()
        check.write_text('touch %s\nwhile [ -f %s ]; do sleep 0.05; done\n' %
                         (shlex.quote(str(ready)), shlex.quote(str(go))), encoding='utf-8')
        p.write_plan('requirements/new.md', req_file('new', '新需求', original='测试原话'))
        p.write_plan('steps/change.md', step_file('change', '改代码', req='new', scope=['src/']))
        p.config(check='sh ' + shlex.quote(str(check)))
        p.write('.git/info/exclude', '/.worktreeinclude\n')
        p.install_push_hook()
        take = p.pg('take', 'change', check=True).stdout
        self.assertIn('方案页：' + str(Path(paths['steps'], 'change.md')), take)
        branch_tree = next(line.split('：', 1)[1] for line in take.splitlines() if line.startswith('工作副本（'))
        change = p.commit(branch_tree, 'src/change', '改好了\n', 'feat: 改代码\n\nStep: change')
        self.assertEqual(change.returncode, 0, change.stderr)
        self.assertEqual(p.head(), start)
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, '')
        p.set_origin()
        with open(Path(p.tmp, 'land.txt'), 'w+', encoding='utf-8') as log:
            land = p.spawn([sys.executable, '-m', 'pgtool', 'land'], cwd=branch_tree, stdout=log)
            try:
                wait_for(ready.exists, what='合并已开始跑检查')
                p.pg('plan', 'push', check=True)
                p.add_req('parallel')  # 合并锁还在持有，计划仓应能独立推送。
                self.assertEqual(p.head(), start)
            finally:
                go.unlink()
            land.wait(timeout=20)
            log.seek(0)
            self.assertEqual(land.returncode, 0, log.read())
        self.assertTrue(Path(paths['steps'], 'done', 'change.md').is_file())
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, '')
        self.assertEqual(p.git(p.root, 'log', '--format=%s', 'main', '--', 'PLAN.md',
                               'OWNER.md', 'retired-config.json', 'steps', 'requirements').stdout, '')
        self.assertEqual(p.git(p.root, 'config', '--get', 'pg.config', check=False).returncode, 1)

    def test_只经命令读写需求与步正文(self):
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        p.write_plan('PLAN.md', plan_file([('new', '新需求')]))
        p.write_plan('requirements/new.md', req_file('new', '新需求', original='测试原话'))
        p.write_plan('steps/note.md', step_file('note', '写说明', req='new', scope=['docs/'],
                                                difficulty='easy', types=['docs']))
        p.commit_plan()
        tree = Path(p.tmp, 'body-worktree')
        p.git(p.root, 'worktree', 'add', '-qb', 'body', str(tree), 'main')
        subdir = tree / 'sub'
        subdir.mkdir()
        req = p.pg('req', 'show', 'new', check=True).stdout
        self.assertIn('name: new', req)
        p.pg('req', 'body', 'new', cwd=subdir, input=REQ_BODY, check=True)
        before = p.pg('step', 'show', 'note', '--body', check=True).stdout.split('---\n', 2)
        textfile = Path(p.root, 'body.txt')
        textfile.write_text('改完的说明\n', encoding='utf-8')
        p.set_origin()
        p.pg('step', 'body', 'note', '--file', str(textfile), check=True)
        after = p.pg('step', 'show', 'note', '--body', check=True).stdout.split('---\n', 2)
        self.assertEqual(after, [*before[:2], '改完的说明\n'])
        self.assertEqual(p.git(p.remote, 'show', PLAN_REF + ':steps/note.md').stdout, '---\n'.join(after))
        self.assertTrue(p.git(p.remote, 'show', PLAN_REF + ':requirements/new.md').stdout.endswith(REQ_BODY))

    def test_只改计划的步合并后解锁后续步(self):
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        repo = json.loads(Path(p.locations()['config']).read_text())['repos'][0]
        p.write_plan('steps/note.md', step_file('note', '写计划', scope=['src/'], difficulty='easy'))
        p.write_plan('steps/next.md', step_file('next', '依计划实现', scope=['src/'], difficulty='easy', after=['note']))
        p.config(repos=[dict(repo, deploy='true')])
        take = p.pg('take', 'note', check=True).stdout
        tree = next(line.split('：', 1)[1] for line in take.splitlines() if line.startswith('工作副本（'))
        p.pg('step', 'body', 'note', cwd=tree, input='探路的结果写在计划里。\n', check=True)
        before = p.head()
        self.assertEqual(p.head(tree), before)
        self.assertIn('等「写计划」合并', p.pg('next', check=True).stdout)
        preview = p.pg('land', '--dry-run', cwd=tree, check=True).stdout
        self.assertIn('补一个空提交', preview)
        self.assertEqual(p.head(tree), before)
        p.pg('land', cwd=tree, check=True)
        shown = json.loads(p.pg('step', 'show', 'note', '--json', check=True).stdout)
        self.assertEqual((shown['state'], shown['no_deploy'], shown['in_done']), ('live', True, True))
        self.assertEqual(p.git(p.remote, 'log', '-1', '--format=%s', 'main').stdout.strip(), "Merge branch 'note'")
        self.assertIn('Step: note', p.git(p.remote, 'log', '-1', '--format=%B', 'main^2').stdout.splitlines())
        self.assertEqual(p.git(p.remote, 'diff', before, 'main').stdout, '')
        p.pg('take', 'next', check=True)

    def test_多仓库共用主仓同步与本机会话事件(self):
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        child = os.path.join(p.tmp, 'worker')
        p.git(p.tmp, 'init', '-qb', 'main', child)
        p.write_plan('PLAN.md', plan_file([('new', '新需求')]))
        p.write_plan('requirements/new.md', req_file('new', '新需求', confirmed=False, original='测试原话'))
        main = json.loads(Path(p.plan_path('config.json')).read_text())['repos'][0]
        p.config(repos=[main, {'name': 'worker', 'path': '../worker'}])
        paths = p.locations(fresh=True)
        self.assertEqual(p.locations(cwd=child), paths)
        p.pg('event', 'start', '--agent', 'codex', '--session', 'fixture', cwd=child, check=True)
        self.assertTrue(any(Path(paths['events']).iterdir()))
        p.set_origin(cwd=child)
        p.pg('plan', 'push', cwd=child, check=True)
        self.assertEqual(p.git(p.remote, 'ls-tree', '-r', '--name-only', PLAN_REF).stdout.splitlines(),
                         ['PLAN.md', 'config.json', 'requirements/new.md'])


class PublishedPlan(unittest.TestCase):
    def published_plan(self, *requirements):
        """先造好远端已有的需求，测试操作从同步开始。"""
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        for name in requirements:
            p.write_plan(f'requirements/{name}.md', req_file(name, f'需求 {name}', confirmed=False))
        if requirements:
            p.commit_plan()
        p.set_origin()
        p.pg('plan', 'push', check=True)
        return p


class ExternalSync(PublishedPlan):
    def test_点名的文件单独提交并推送_保留别人的草稿和暂存(self):
        p = self.published_plan('new', 'other')
        peer = p.peer()
        p.pg('plan', 'pull', check=True, **peer)
        p.add_req('peer', **peer)
        plan = p.locations()['dir']
        base = p.git(p.remote, 'rev-parse', PLAN_REF).stdout.strip()
        case = load('plan-push-paths.json')
        for edits, stage in ((case['staged'], True), (case['edits'], False)):
            for path, suffix in edits.items():
                full = Path(plan, path)
                p.write(path, (full.read_text(encoding='utf-8') if full.exists() else '') + suffix, root=plan)
            if stage:
                p.git(plan, 'add', '--', *edits)
        staged = p.git(plan, 'diff', '--cached').stdout
        working = {path: Path(plan, path).read_bytes() for path in case['edits']}
        p.pg('plan', 'push', *(path.format(plan=plan) for path in case['paths']), check=True)
        self.assertEqual(p.git(p.remote, 'diff', '--name-only', base, PLAN_REF).stdout.splitlines(), case['committed'])
        self.assertEqual(p.git(p.remote, 'rev-parse', PLAN_REF).stdout.strip(), p.head(plan))
        self.assertTrue(Path(plan, 'requirements/peer.md').is_file())
        self.assertEqual(p.git(plan, 'status', '--porcelain').stdout.splitlines(), case['remaining'])
        self.assertEqual(p.git(plan, 'diff', '--cached').stdout, staged)
        self.assertEqual({path: Path(plan, path).read_bytes() for path in working}, working)

        for paths in (('requirements/broken.md',), ()):
            result = p.pg('plan', 'push', *paths)
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            self.assertIn('requirements/broken.md', result.stderr)

    def test_隐藏引用拉取还原_服务端拒收有退路(self):
        p = PlanProject()
        self.addCleanup(p.close)
        before = p.refs('refs/heads', 'refs/tags')
        p.add_req()
        p.set_origin()
        p.pg('plan', 'push', check=True)
        self.assertEqual(p.refs('refs/heads', 'refs/tags'), before)
        self.assertTrue(p.remote_has(PLAN_REF))
        peer = p.peer()
        p.pg('plan', 'pull', check=True, **peer)
        self.assertEqual(p.pg('req', 'show', 'new', check=True, **peer).stdout,
                         p.pg('req', 'show', 'new', check=True).stdout)
        self.assertEqual(p.head(p.locations(**peer)['dir']), p.head(p.locations()['dir']))
        hook = Path(p.remote, 'hooks/pre-receive')
        hook.parent.mkdir(exist_ok=True)
        hook.write_text('#!/bin/sh\necho "custom refs disabled" >&2\nexit 1\n', encoding='utf-8')
        hook.chmod(0o755)
        p.pg('plan', 'sync', 'set', 'local', check=True)
        p.add_req('kept')
        p.set_origin()
        result = p.pg('plan', 'push')
        self.assertEqual(result.returncode, 3, result.stdout + result.stderr)
        self.assertIn('custom refs disabled', result.stderr)
        self.assertIn('仅本机', result.stderr)
        self.assertIn('自定义私有远端', result.stderr)
        self.assertIn('name: kept', p.pg('req', 'show', 'kept', check=True).stdout)

    def test_离线提交由后台补推_看板读状态(self):
        p = self.published_plan()
        offline = p.remote + '.offline'
        os.rename(p.remote, offline)
        result = p.add_req()
        self.assertIn('待同步', result.stderr)
        self.assertEqual(p.plan_status()['pending_commits'], 1)
        projects = json.loads(p.pg('groups', '--layers', check=True).stdout)['overview']
        row = (projects['projects'] + projects['other_projects'])[0]
        self.assertEqual(row['root'], p.root)
        self.assertEqual(row['key'], p.locations()['key'])
        self.assertEqual(row['plan_sync']['pending_commits'], 1)
        self.assertEqual(row['plan_sync']['visibility'], 'unknown')
        run = p.pg('plan', 'push')
        self.assertEqual(run.returncode, 3, run.stdout + run.stderr)
        os.rename(offline, p.remote)
        p.pg('refresh', check=True)
        status = p.plan_status()
        self.assertEqual(status['pending_commits'], 0)
        self.assertIsNone(status['last_error'])
        self.assertEqual(p.git(p.remote, 'show', PLAN_REF + ':requirements/new.md').stdout,
                         p.pg('req', 'show', 'new', check=True).stdout)


class ExternalConflicts(PublishedPlan):
    def test_并发不同文件合入_同处冲突保留两边(self):
        p = self.published_plan('new', 'other')
        peer = p.peer()
        p.pg('plan', 'pull', check=True, **peer)
        local_dir, peer_dir = p.plan_path(), p.locations(**peer)['dir']
        offline = p.remote + '.offline'
        pdf = b'%PDF-1.7\nfirst\nunchanged\nunchanged\nlast\n'
        # Both peers edit a page and attach a PDF before seeing the other commit.
        versions = {}
        for req, directory, kwargs in (('new', local_dir, {}), ('other', peer_dir, peer)):
            document = f'requirements/{req}.md'
            attachment = f'assets/requirements/{req}/example.pdf'
            versions[document] = Path(directory, document).read_bytes().replace('做这个。'.encode(), req.encode())
            versions[attachment] = pdf
            for path in (document, attachment):
                full = Path(directory, path)
                full.parent.mkdir(parents=True, exist_ok=True)
                full.write_bytes(versions[path])
            if not kwargs:
                os.rename(p.remote, offline)
            try:
                pending = p.pg('plan', 'push', document, attachment, check=bool(kwargs), **kwargs)
                if not kwargs:
                    self.assertEqual(pending.returncode, 3, pending.stdout + pending.stderr)
                    self.assertIn('待同步', pending.stderr)
            finally:
                if not kwargs:
                    os.rename(offline, p.remote)
        p.pg('plan', 'push', check=True)
        p.pg('plan', 'pull', check=True, **peer)
        self.assertEqual(p.plan_status()['pending_commits'], 0)
        for directory in (local_dir, peer_dir):
            self.assertEqual({path: Path(directory, path).read_bytes() for path in versions}, versions)

        upload = Path(p.tmp, 'example.pdf')

        def save(path, payload, **kwargs):
            if path.endswith('.pdf'):
                upload.write_bytes(payload)
                return p.pg('attach', 'add', '--req', 'new', str(upload), '--replace', check=True, **kwargs)
            body = payload.decode().split('---\n', 2)[2]
            return p.pg('req', 'body', 'new', input=body, check=True, **kwargs)

        document = versions['requirements/new.md']
        # The PDF edits touch separate lines, which Git would merge with its text driver.
        for path, local_bytes, remote_bytes in (
            ('assets/requirements/new/example.pdf', pdf.replace(b'first', b'local'), pdf.replace(b'last', b'remote')),
            ('requirements/new.md', document.replace(b'\nnew\n', b'\nlocal\n'),
             document.replace(b'\nnew\n', b'\nremote\n')),
        ):
            with self.subTest(path=path):
                os.rename(p.remote, offline)
                try:
                    self.assertIn('待同步', save(path, local_bytes).stderr)
                finally:
                    os.rename(offline, p.remote)
                tip = p.head(local_dir)
                save(path, remote_bytes, **peer)
                remote = p.refs(PLAN_REF)
                result = p.pg('plan', 'push')
                self.assertEqual(result.returncode, 3, result.stdout + result.stderr)
                status = p.plan_status()
                self.assertEqual(status['conflict_files'], [path])
                self.assertTrue(status['conflict'])
                self.assertEqual(p.head(local_dir), tip)
                self.assertEqual(p.refs(PLAN_REF), remote)
                self.assertEqual(Path(local_dir, path).read_bytes(), local_bytes)
                self.assertFalse(Path(local_dir, '.git', 'rebase-merge').exists())
                self.assertFalse(Path(local_dir, '.git', 'rebase-apply').exists())
                self.assertEqual(p.git(local_dir, 'status', '--porcelain').stdout, '')
                p.pg('plan', 'pull', '--use-remote', check=True)
                self.assertEqual(Path(local_dir, path).read_bytes(), remote_bytes)
                self.assertEqual(p.git(local_dir, 'show', f'refs/pg/backup/{tip}:{path}').stdout.encode(), local_bytes)
        self.assertEqual(p.git(p.root, 'ls-tree', '-r', 'HEAD', '--', 'assets').stdout, '')

    def test_两份独立计划只在指定远端提交时替换(self):
        p = self.published_plan('new')
        original = p.plan_status()['remote_head']
        peer = p.peer()
        p.pg('plan', 'sync', 'set', 'local', check=True, **peer)
        p.add_req('other', **peer)
        p.set_origin(**peer)
        result = p.pg('plan', 'push', **peer)
        self.assertEqual(result.returncode, 3, result.stdout + result.stderr)
        self.assertTrue(p.plan_status(**peer)['conflict'])
        wrong = p.pg('plan', 'push', '--replace-remote', '0' * len(original), **peer)
        self.assertEqual(wrong.returncode, 3, wrong.stdout + wrong.stderr)
        self.assertEqual(p.git(p.remote, 'rev-parse', PLAN_REF).stdout.strip(), original)
        p.pg('plan', 'push', '--replace-remote', original, check=True, **peer)
        self.assertEqual(p.git(p.locations(**peer)['dir'], 'rev-parse',
                               'refs/pg/backup/' + original).stdout.strip(), original)
        self.assertIn('name: other', p.git(p.remote, 'show', PLAN_REF + ':requirements/other.md').stdout)


class ExternalGuards(PublishedPlan):
    def plan_with_requirement(self):
        p = PlanProject(managed=True)
        self.addCleanup(p.close)
        p.write_plan('PLAN.md', plan_file([('new', '新需求')]))
        p.write_plan('requirements/new.md', req_file('new', '新需求', confirmed=False, original='测试原话'))
        p.commit_plan()
        return p

    def test_远端碰到本机草稿时先待同步_点名推后合入(self):
        p = self.published_plan('new')
        peer = p.peer()
        p.pg('plan', 'pull', check=True, **peer)
        draft_path = 'requirements/new.md'
        draft = p.read_plan(draft_path) + '\n本机草稿。\n'
        p.write_plan(draft_path, draft)
        marker = Path(p.plan_path('.git', 'MERGE_HEAD'))
        marker.write_text(p.head(p.plan_path()) + '\n')
        for args in (('plan', 'pull'), ('idea', 'add', '未结束合并时的想法')):
            result = p.pg(*args)
            self.assertEqual(result.returncode, 2)
            self.assertIn('未结束的 Git 操作', result.stderr)
        marker.unlink()
        for action, name in [(('plan', 'pull'), 'pulled'), (('refresh',), 'refreshed')]:
            p.add_req(name, **peer)
            p.pg(*action, check=True)
            self.assertIn(f'name: {name}', p.read_plan(f'requirements/{name}.md'))
        self.assertEqual(Path(p.plan_path(draft_path)).read_text(encoding='utf-8'), draft)
        result = p.pg('plan', 'pull', '--use-remote')
        self.assertEqual(result.returncode, 2, result.stderr)

        body = REQ_BODY.replace('做这个。', '远端改动。')
        p.pg('req', 'body', 'new', input=body, check=True, **peer)
        remote = p.refs(PLAN_REF)
        result = p.add_req('local')
        for run, code in [(result, 0), (p.pg('plan', 'pull'), 3),
                          (p.pg('plan', 'push', 'requirements/pulled.md'), 3)]:
            self.assertEqual(run.returncode, code, run.stdout + run.stderr)
            self.assertIn('待同步', run.stderr)
            self.assertIn(draft_path, run.stderr)
        status = p.plan_status()
        self.assertEqual(status['pending_commits'], 1)
        self.assertEqual(status['conflict_files'], [])
        self.assertFalse(status['conflict'])
        self.assertEqual(p.refs(PLAN_REF), remote)
        self.assertIn('name: local', p.read_plan('requirements/local.md'))
        self.assertEqual(Path(p.plan_path(draft_path)).read_text(encoding='utf-8'), draft)

        p.pg('plan', 'push', draft_path, check=True)
        status = p.plan_status()
        self.assertEqual(status['pending_commits'], 0)
        self.assertIsNone(status['last_error'])
        self.assertTrue(p.git(p.remote, 'show', PLAN_REF + ':' + draft_path).stdout.endswith(body + '\n本机草稿。\n'))

    def test_本仓拦真实信息_私有目标只扫秘密且逐提交(self):
        p = self.plan_with_requirement()
        paths = p.locations()
        repo = json.loads(Path(paths['config']).read_text(encoding='utf-8'))['repos'][0]['name']
        listing = Path(p.tmp, 'real-info.txt')
        listing.write_text('quuxcorp\n', encoding='utf-8')
        local_path = Path(paths['local'])
        local = json.loads(local_path.read_text())
        local_path.write_text(json.dumps(dict(local, real_info={repo: str(listing)})), encoding='utf-8')
        p.set_origin()
        body = REQ_BODY.replace('做这个。', '提到了 QUUXCORP。')
        result = p.pg('req', 'body', 'new', input=body, env={'PG_PUSH_REASON': '测试'})
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('真实信息', result.stderr)
        self.assertNotIn('QUUXCORP', p.read_plan('requirements/new.md'))
        self.assertFalse(p.remote_has(PLAN_REF))
        attachment = Path(p.tmp, 'example.pdf')
        raw = b'%PDF-1.7\nQUUXCORP\n%%EOF\n'
        attachment.write_bytes(raw)
        p.pg('attach', 'add', '--req', 'new', str(attachment), check=True)
        self.assertEqual(p.git(p.remote, 'show', PLAN_REF + ':assets/requirements/new/example.pdf').stdout.encode(), raw)
        before = p.head(paths['dir'])
        attachment = Path(p.tmp, 'example.svg')
        attachment.write_bytes(b'<svg>QUUXCORP</svg>\n')
        result = p.pg('attach', 'add', '--req', 'new', str(attachment))
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('真实信息', result.stderr)
        self.assertIn('example.svg', result.stderr)
        self.assertEqual(p.head(paths['dir']), before)
        self.assertEqual(p.git(p.remote, 'rev-parse', PLAN_REF).stdout.strip(), before)
        custom = os.path.join(p.tmp, 'private.git')
        p.git(p.tmp, 'init', '-q', '--bare', custom)
        ref = 'refs/heads/plan'
        p.pg('plan', 'sync', 'set', custom, '--ref', ref, check=True)
        p.pg('req', 'body', 'new', input=body, check=True)
        self.assertIn('QUUXCORP', p.git(custom, 'show', ref + ':requirements/new.md').stdout)
        self.assertNotIn(str(listing), p.git(custom, 'show', ref + ':config.json').stdout)
        file = str(Path(paths['requirements'], 'new.md').relative_to(paths['dir']))
        previous = p.git(custom, 'rev-parse', ref).stdout
        good = p.read_plan(file)
        secret = 'tok' + 'en=' + 'abcd1234efgh5678'
        for text in (good + secret + '\n', good):
            result = p.commit(paths['dir'], file, text, 'docs: 编辑正文')
            self.assertEqual(result.returncode, 0, result.stderr)
        result = p.pg('plan', 'push')
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('像有秘密', result.stderr)
        self.assertNotIn(secret, result.stderr)
        self.assertEqual(p.git(custom, 'rev-parse', ref).stdout, previous)
        p.pg('plan', 'push', '--why', '确认是测试样例', check=True)
        self.assertNotEqual(p.git(custom, 'rev-parse', ref).stdout, previous)

    def test_受保护字段不能手改或先手工提交(self):
        p = self.plan_with_requirement()
        paths = p.locations()
        file = 'requirements/new.md'
        text = req_file('new', '新需求')
        p.write(file, text, root=paths['dir'])
        for committed in (False, True):
            if committed:
                p.git(paths['dir'], 'add', file)
                p.git(paths['dir'], 'commit', '-qm', 'docs: 手改确认')
            result = p.pg('plan', 'push')
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            self.assertIn('hand-confirm', result.stderr)
            self.assertEqual(Path(paths['dir'], file).read_text(encoding='utf-8'), text)

    def test_公开仓必须有清单且不能把同一个仓库设成另一个私有远端(self):
        p = self.plan_with_requirement()
        # 用 Git 裸仓验证推送，只替换 HTTP 可见性探测的结果。
        code = ("from pgtool import cli, plansync; plansync.anonymous_visibility = lambda url: 'public'; "
                "cli.main(['plan', 'sync', 'set', 'origin', '--confirm-private'])")
        p.py(code, check=True)
        self.assertEqual(p.plan_status()['visibility'], 'public')
        blocked = p.pg('plan', 'push')
        self.assertEqual(blocked.returncode, 2, blocked.stdout + blocked.stderr)
        self.assertIn('真实信息清单', blocked.stderr)
        self.assertFalse(p.remote_has(PLAN_REF))
        alias = p.pg('plan', 'sync', 'set', Path(p.remote).as_uri())
        self.assertEqual(alias.returncode, 2, alias.stdout + alias.stderr)
        self.assertIn('须与代码仓不同', alias.stderr)

    def test_全局选项只为确认私有的项目默认开启同步(self):
        p = PlanProject()
        self.addCleanup(p.close)
        p.pg('plan', 'sync', 'default', 'on', cwd=p.tmp, check=True)
        code = ("from pgtool import cli, plansync; plansync.anonymous_visibility = lambda url: 'auth_required'; "
                "cli.main(['plan', 'init'])")
        p.py(code, check=True)
        status = p.plan_status()
        self.assertEqual((status['mode'], status['visibility'], status['private_default']), ('origin', 'private', True))
        self.assertFalse(p.remote_has(PLAN_REF))
        p.add_req()
        self.assertTrue(p.remote_has(PLAN_REF))

    @unittest.skipIf(os.geteuid() == 0, 'root 不受测试目录的写权限限制')
    def test_状态目录拒写时正文保持原样(self):
        p = self.plan_with_requirement()
        paths = p.locations()
        tip = p.head(paths['dir'])
        state = Path(paths['state'])
        state.chmod(0o500)
        try:
            result = p.pg('req', 'body', 'new', input=REQ_BODY)
        finally:
            state.chmod(0o700)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertRegex(result.stderr, '写不了.*申请在沙盒外重跑这条命令.*可写目录')
        self.assertEqual(p.head(paths['dir']), tip)
        self.assertEqual(p.git(paths['dir'], 'status', '--porcelain').stdout, '')

    @unittest.skipIf(os.geteuid() == 0, 'root 不受测试文件的读权限限制')
    def test_只读命令被拒时报读不了(self):
        p = self.plan_with_requirement()
        paths = p.locations()
        for path, args in (
            (Path(paths['dir']).parents[1] / 'projects.json', ('plan', 'path')),
            (Path(paths['local']), ('--project', paths['key'], 'plan', 'status')),
            (Path(paths['requirements'], 'new.md'), ('req', 'show', 'new')),
        ):
            with self.subTest(args=args):
                mode = path.stat().st_mode
                path.chmod(0)
                try:
                    result = p.pg(*args)
                finally:
                    path.chmod(mode)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertRegex(result.stderr, '读不了.*申请在沙盒外重跑这条命令.*可写目录')
                self.assertNotIn('写不了', result.stderr)
