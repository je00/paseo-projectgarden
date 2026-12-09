# -*- coding: utf-8 -*-
"""多仓库 Git 钩子和旧会话设置清理。"""
from contextlib import redirect_stderr
import errno
import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from harness import Project, SRC

sys.path.insert(0, SRC)
from pgtool import cli, hooks
from pgtool.i18n import using
from test_spec import load


FIXTURE = load('subrepo-hooks.json')
SETTINGS = '.claude/settings.json'
OLD = {'type': 'command', 'command': '"$HOME"/.local/bin/pg hook claude --config "$CLAUDE_PROJECT_DIR"/retired-config.json'}


class SubrepoHooks(unittest.TestCase):
    @unittest.skipIf(os.geteuid() == 0, 'root can read mode 000 files')
    def test_batch_install_skips_the_entire_repository_with_an_unreadable_hook(self):
        p = Project()
        self.addCleanup(p.close)
        repos = [Path(p.tmp, name) for name in ('unreadable', 'next-repo')]
        for repo in repos:
            p.git(p.tmp, 'init', '-q', repo)
        index = Path(p.env['PASEO_HOME'], 'plugin-data/projectgarden/projects.json')
        index.parent.mkdir(parents=True, exist_ok=True)
        index.write_text(json.dumps({'version': 1, 'projects': {}, 'hook_repos': [{'path': str(repo)} for repo in repos]}))
        broken, healthy = (repo / '.git/hooks' for repo in repos)
        broken.mkdir(exist_ok=True)
        target = broken / 'pre-commit'
        target.write_text('#!/bin/sh\nexit 0\n')
        target.chmod(0)
        try:
            result = p.pg('hooks', '--extras', env={'PG_LANG': 'en'})
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(f'{repos[0]} pre-commit: unreadable', result.stdout)
            self.assertFalse(any((broken / name).exists() for name in ('commit-msg', 'pre-push', 'pre-merge-commit')))
            self.assertTrue(all((healthy / name).is_file() for name in hooks.KINDS))
            checked = p.pg('hooks', '--check', '--extras', env={'PG_LANG': 'en'})
            self.assertEqual(checked.returncode, 1, checked.stderr)
            self.assertIn(f'{repos[0]} pre-commit: unreadable', checked.stdout)
        finally:
            target.chmod(0o600)

    def test_permission_error_only_suggests_plan_sandbox_for_plan_storage(self):
        with TemporaryDirectory() as root:
            store = Path(root, 'plugin-data', 'projectgarden')
            for path, in_store in ((store / 'plans/demo/PLAN.md', True), (Path(root, 'code/.git/hooks/pre-commit'), False)):
                with self.subTest(path=path), patch.object(cli.PS, 'base_path', return_value=store):
                    error = PermissionError(errno.EACCES, 'Permission denied', str(path))
                    stderr = io.StringIO()
                    with patch.object(cli, 'dispatch', side_effect=error), redirect_stderr(stderr), using('en'):
                        with self.assertRaises(SystemExit) as stopped:
                            cli.run(['plan', 'push'])
                    self.assertEqual(stopped.exception.code, 2)
                    self.assertIn('sandbox' if in_store else str(path), stderr.getvalue())
                    if not in_store:
                        self.assertNotIn('sandbox', stderr.getvalue())

    def test_安装只管理Git钩子和主仓库名单_清掉子仓库副本旧条目(self):
        p = Project()
        self.addCleanup(p.close)
        primary, secondary = FIXTURE['repositories']
        for repo in (primary, secondary):
            p.git(p.root, 'clone', '-q', p.remote, repo)
        p.write(primary + '/CLAUDE.local.md', '# Local rules\n')
        p.write('.git/info/exclude', ''.join('/%s/\n' % name for name in (primary, secondary)))
        p.init_layout({}, hooks=True, checkout=p.path(primary), project_dir='..',
                      repos=[{'name': primary, 'path': '.'}, {'name': secondary, 'path': '../' + secondary},
                             {'name': 'project', 'path': '..'}])
        for repo in (primary, secondary):
            top = Path(p.path(repo))
            self.assertEqual(p.locations(cwd=top, fresh=True), p.locations())
            self.assertFalse((top / SETTINGS).exists())
            for hook in FIXTURE['gitHooks']:
                self.assertTrue((top / '.git' / 'hooks' / hook).is_file(), hook)
        self.assertEqual(Path(p.path(primary, '.worktreeinclude')).read_text().splitlines(), FIXTURE['primaryInclude'])
        self.assertFalse(Path(p.path(secondary, '.worktreeinclude')).exists())

        checkout = Path(p.tmp, 'side space')
        p.git(p.path(secondary), 'worktree', 'add', '-qb', 'side', checkout)
        saved_include = '# local files\n.env.local'
        p.write(secondary + '/.worktreeinclude', saved_include)
        old = json.dumps({'hooks': {'SessionStart': [{'hooks': [OLD]}]}})
        for root in (p.root, p.path(primary), p.path(secondary), checkout):
            p.write(SETTINGS, old, root=root)
        r = p.pg('hooks', '--check', cwd=checkout, check=True)
        self.assertNotIn(SETTINGS, r.stdout + r.stderr)
        self.assertTrue((checkout / SETTINGS).is_file())
        install = p.pg('hooks', cwd=checkout, check=True)
        for root in (p.root, p.path(primary), p.path(secondary), checkout):
            self.assertFalse(Path(root, SETTINGS).exists(), f'{root}\n{install.stdout}')
        p.pg('hooks', '--all', '--check', check=True)
        self.assertEqual(Path(p.path(secondary, '.worktreeinclude')).read_text(), saved_include)


class LegacySettings(unittest.TestCase):
    def test_只删旧命令及由此留空的分组_保留用户设置(self):
        keep = [
            {'type': 'command', 'command': 'other-tool hook claude'},
            {'type': 'command', 'command': 'echo "pg hook claude"'},
            {'type': 'command', 'command': 'pg hook claude; keep-running'},
            {'type': 'prompt', 'prompt': 'review the result'},
        ]
        user = {'permissions': {'allow': ['Read']}, 'hooks': {'Stop': [{'matcher': 'x', 'hooks': keep}]}}
        obsolete = [
            OLD,
            {'type': 'command', 'command': '"/future path/python3" -m pgtool hook claude'},
            {'type': 'command', 'command': 'command -v pg >/dev/null 2>&1 && pg hook claude || true'},
        ]
        settings = {'permissions': user['permissions'], 'hooks': {
            'Stop': [{'matcher': 'x', 'hooks': [*obsolete, *keep]}, {'hooks': obsolete}],
            'SessionStart': [{'hooks': obsolete}],
        }}
        with TemporaryDirectory() as root:
            path = Path(root, SETTINGS)
            path.parent.mkdir()
            path.write_text(json.dumps(settings))
            self.assertTrue(hooks.clean_legacy_session_settings(root))
            self.assertEqual(json.loads(path.read_text()), user)
            before = path.read_bytes()
            self.assertIsNone(hooks.clean_legacy_session_settings(root))
            self.assertEqual(path.read_bytes(), before)

    def test_缺文件不创建_无效文件保留并报告(self):
        with TemporaryDirectory() as root:
            path = Path(root, SETTINGS)
            self.assertIsNone(hooks.clean_legacy_session_settings(root))
            self.assertFalse(path.parent.exists())
            path.parent.mkdir()
            for invalid in (b'{', b'{"hooks":[]}', b'{"hooks":{"Stop":[null]}}', b'{"hooks":{},"hooks":{}}'):
                with self.subTest(invalid=invalid):
                    path.write_bytes(invalid)
                    self.assertIn(str(path), hooks.clean_legacy_session_settings(root))
                    self.assertEqual(path.read_bytes(), invalid)
