"""Toolchain protocol and ownership checks, with an isolated home for every case."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from harness import Project, SRC
from test_spec import load

sys.path.insert(0, SRC)
from pgtool import cli

FIXTURE = load('toolchain.json')
SKILLS = FIXTURE['skills']


def skill_source(root, name, skills=SKILLS):
    source = root / name
    for skill in [*skills, 'extra-skill']:
        folder = source / skill
        folder.mkdir(parents=True)
        (folder / 'SKILL.md').write_text(name, encoding='utf-8')
    return source


def json_pg(*args, code=0):
    output = io.StringIO()
    with redirect_stdout(output), redirect_stderr(io.StringIO()):
        try:
            cli.main([*map(str, args), '--json'])
        except SystemExit as error:
            if (error.code or 0) != code:
                raise AssertionError(output.getvalue() or f'Unexpected exit {error.code}') from error
    return json.loads(output.getvalue())


class Footprint(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.home = self.root / 'home with spaces'
        self.paseo = self.root / 'paseo'
        self.data = self.paseo / 'plugin-data' / 'projectgarden'
        self.runtime = self.data / 'runtime'
        self.launcher = self.home / '.local/bin/pg'
        self.shared = self.home / '.agents/skills'
        self.home.mkdir()
        environment = patch.dict(os.environ, HOME=str(self.home), USERPROFILE=str(self.home), PASEO_HOME=str(self.paseo),
                                 PATH=os.defpath, PG_LANG='en')
        environment.start()
        self.addCleanup(environment.stop)
        previous = os.getcwd()
        os.chdir(self.home)
        self.addCleanup(os.chdir, previous)

    def status(self):
        status = json_pg('toolchain', 'status')
        self.assertLessEqual(set(FIXTURE['status_keys']), status.keys())
        return status

    def test_preview_and_refresh_without_consent_are_read_only(self):
        status = self.status()
        self.assertEqual((status['state'], status['relay']['state'], status['pg']['state']),
                         ('absent', 'missing', 'missing'))
        self.assertEqual(status['runtime']['path'], str(self.runtime))
        self.assertEqual(status['skills'][0]['path'], str(self.shared))
        self.assertEqual([x['name'] for x in status['skills'][0]['skills']], SKILLS)
        json_pg('toolchain', 'refresh', '--skills', self.root / 'missing')
        with patch('pgtool.quota.default_limit', return_value=4):
            json_pg('quota')
        preview = json_pg('uninstall', '--dry-run')
        self.assertLessEqual(set(FIXTURE['preview_keys']), preview.keys())
        self.assertEqual(preview['keep'], [])
        self.assertFalse(self.paseo.exists())
        self.assertEqual(list(self.home.iterdir()), [])
        worktrees = self.home / '.cache/projectgarden'
        worktrees.mkdir(parents=True)
        self.assertEqual([entry['path'] for entry in json_pg('uninstall', '--dry-run')['keep']],
                         [str(worktrees)])

    def test_external_requires_every_skill_in_one_directory_and_external_pg(self):
        self.launcher.parent.mkdir(parents=True)
        self.launcher.symlink_to(self.root / 'external pg')
        for name in SKILLS:
            (self.shared / name).mkdir(parents=True)
            self.assertEqual(self.status()['state'], 'external' if name == SKILLS[-1] else 'absent')
        self.launcher.unlink()
        self.assertEqual(self.status()['state'], 'absent')

    def test_refresh_upgrades_old_install_and_preserves_opt_out_and_external_entries(self):
        original = SKILLS[:3]
        old = skill_source(self.root, 'original', original)
        fresh = skill_source(self.root, 'replacement')
        claude = self.home / '.claude/skills'
        codex = self.home / '.codex/skills'
        gemini = self.home / '.gemini/config/skills'
        (self.shared / SKILLS[0]).mkdir(parents=True)
        (self.shared / SKILLS[0] / 'SKILL.md').write_text('external')
        claude.parent.mkdir()
        self.launcher.parent.mkdir(parents=True)
        self.launcher.symlink_to(self.root / 'missing external executable')
        with patch('pgtool.toolchain.SKILLS', original):
            status = json_pg('toolchain', 'install', '--skills', old, '--dir', self.shared)
            json_pg('toolchain', 'dir', claude, 'off')
        self.assertFalse(claude.exists())
        self.assertEqual(status['pg']['state'], 'external')
        self.assertEqual(status['skills'][0]['skills'][0]['state'], 'external')
        link = self.shared / SKILLS[1]
        self.assertEqual(link.readlink(), self.runtime / 'skills' / SKILLS[1])
        self.assertEqual({item.name for item in self.shared.iterdir()}, set(original))
        self.assertEqual(self.status()['state'], 'needs-repair')
        link_inode = link.lstat().st_ino
        shutil.rmtree(old)
        self.assertEqual(self.status()['state'], 'needs-repair')
        codex.parent.mkdir()
        gemini.mkdir(parents=True)
        external = gemini / 'write-docs' / 'SKILL.md'
        external.parent.mkdir()
        external.write_text('user docs')
        status = json_pg('toolchain', 'refresh', '--skills', fresh)
        self.assertEqual(status['state'], 'installed')
        self.assertEqual(link.lstat().st_ino, link_inode)
        self.assertEqual((link / 'SKILL.md').read_text(), 'replacement')
        self.assertFalse(claude.exists())
        for directory in (self.shared, codex, gemini, gemini.parent.parent / 'skills'):
            self.assertEqual({item.name for item in directory.iterdir()}, set(SKILLS))
            for skill in SKILLS:
                if directory / skill not in (self.shared / SKILLS[0], external.parent):
                    self.assertEqual((directory / skill / 'SKILL.md').read_text(), 'replacement')
        json_pg('uninstall', '--yes')
        self.assertTrue(self.launcher.is_symlink())
        self.assertEqual((self.shared / SKILLS[0] / 'SKILL.md').read_text(), 'external')
        self.assertEqual(list(self.shared.iterdir()), [self.shared / SKILLS[0]])
        self.assertFalse(codex.exists())
        self.assertEqual(list(gemini.iterdir()), [external.parent])
        self.assertEqual(external.read_text(), 'user docs')

    def test_windows_copies_without_attempting_links_and_removes_both_launchers(self):
        old = skill_source(self.root, 'original')
        fresh = skill_source(self.root, 'replacement')
        command = self.launcher.with_suffix('.cmd')
        with patch.object(sys, 'platform', 'win32'):
            with patch('os.symlink', side_effect=AssertionError('Windows should never attempt a symlink')):
                status = json_pg('toolchain', 'install', '--skills', old)
                self.assertEqual(status['state'], 'installed')
                self.assertEqual([(s['name'], s['state']) for s in status['skills'][0]['skills']],
                                 [(name, 'managed-copy') for name in SKILLS])
                self.assertTrue((self.shared / SKILLS[0] / '.installed-by-projectgarden').is_file())
                batch = command.read_text(encoding='utf-8')
                self.assertIn('managed pg launcher', batch.splitlines()[1])
                for part in ('WindowsApps', '$PATH:python.exe', '$PATH:py.exe', '(3, 9)', ' -3 -I '):
                    self.assertIn(part, batch)
                shell = self.launcher.read_bytes()
                self.assertNotIn(b'\r', shell)
                self.assertIn(b'*/windowsapps/python.exe) continue', shell)
                self.assertIn(b'py=$(find_python py.exe -3)', shell)
                self.assertIn(b'exec "$python" -X utf8 -I "$entry" "$@"', shell)
                self.assertIn(b'exec "$py" -3 -X utf8 -I "$entry" "$@"', shell)
                shutil.rmtree(old)
                self.assertEqual(self.status()['state'], 'needs-repair')
                json_pg('toolchain', 'refresh', '--skills', fresh)
            self.assertEqual((self.shared / SKILLS[0] / 'SKILL.md').read_text(), 'replacement')
            external = self.home / '.codex' / 'skills' / SKILLS[0]
            external.mkdir(parents=True)
            (external / 'SKILL.md').write_text('external', encoding='utf-8')
            json_pg('uninstall', '--yes')
            self.assertFalse(self.shared.exists())
            self.assertFalse(command.exists())
            self.assertFalse(self.launcher.exists())
            self.assertEqual((external / 'SKILL.md').read_text(encoding='utf-8'), 'external')

    def test_paseo_confirmation_requires_a_successful_unfiltered_list(self):
        from pgtool import toolchain

        for name, content in FIXTURE['paseo_manifests'].items():
            folder = self.root / name
            folder.mkdir()
            (folder / 'paseo-plugin.json').write_text(content, encoding='utf-8')
        for example in FIXTURE['paseo_list']:
            with self.subTest(example=example):
                stdout = example.get('stdout')
                if 'rows' in example:
                    stdout = json.dumps([dict(row, path=str(self.root / row['path'])) for row in example['rows']])
                run = Mock(return_value=subprocess.CompletedProcess([], example['exit'], stdout))
                self.assertEqual(toolchain.plugin_removed(which=lambda _: '/fake/paseo', run=run), example['removed'])
                self.assertEqual(run.call_args.args[0], ['/fake/paseo', 'plugin', 'ls', '--json'])
                self.assertEqual(run.call_args.kwargs['timeout'], 2)
        with patch.object(toolchain.A, 'paseo_command', return_value=None):
            self.assertFalse(toolchain.plugin_removed())
        self.assertFalse(toolchain.plugin_removed(which=lambda _: '/fake/paseo',
                                                  run=Mock(side_effect=subprocess.TimeoutExpired('paseo', 2))))


class HookRows(unittest.TestCase):
    """Pure parts of the hook inventory, fed from the spec fixture."""

    def test_project_groups_keep_identifiers_even_if_config_is_unreadable(self):
        from pgtool import toolchain

        for case in FIXTURE['hook_groups']:
            project = Mock(key=case['key'], root=case['root'], repos={})
            config = {'name': case['config_name'], 'repos': [{'name': 'main', 'path': '.'}]}
            result = ValueError('unreadable') if config['name'] is None else (config, project.root)
            with self.subTest(case=case), patch.object(toolchain.C, 'read_config', side_effect=[result]), \
                    patch.object(toolchain, 'repository', return_value={'name': 'main'}):
                [group], _, errors = toolchain.repositories([project], extras=False)
                self.assertEqual(bool(errors), config['name'] is None)
                self.assertEqual({k: group.get(k) for k in case['expect']}, case['expect'])

    def test_rows_follow_commit_mode_and_pre_push_exemption(self):
        from pgtool import toolchain

        for case in FIXTURE['hook_rows']:
            with self.subTest(case=case):
                path = '/repo/.git/hooks/' + case['kind']
                row = toolchain.hook_row(case['kind'], path, case['state'], off=case['off'], spare=case['spare'])
                self.assertEqual(row, case['row'] and {'name': case['kind'], 'path': path, **case['row']})

    def test_standalone_entries_skip_project_repositories_and_duplicates(self):
        from pgtool import hooks

        case = FIXTURE['standalone']
        common = {entry['path']: entry['common'] for entry in case['entries']}
        kept = hooks.standalone_repos(case['entries'], owned=set(case['owned']), common=common.get)
        self.assertEqual([entry['path'] for entry in kept], case['kept'])

    def test_windows_hooks_preserve_shell_arguments_and_repair_old_line_endings(self):
        from pgtool import hooks

        with TemporaryDirectory() as temp, patch.object(hooks.OS, 'WINDOWS', True):
            directory = Path(temp) / "a space and an '"
            directory.mkdir()
            launcher = directory / 'pg'
            expected = {
                'commit-msg': 'commit-msg "$1"',
                'pre-commit': 'pre-commit --managed',
                'pre-merge-commit': 'pre-commit --merge --managed',
                'pre-push': 'git-pre-push --managed "$@"',
            }
            with patch.object(hooks.C, 'pg_argv', return_value=[str(launcher).replace('/', '\\')]):
                for kind in FIXTURE['git_hooks']:
                    with self.subTest(kind=kind):
                        path = directory / kind
                        text = hooks.body(kind, mode='block', managed=True)
                        guard, command = text.splitlines()[2:]
                        self.assertEqual(shlex.split(guard), ['[', '-f', launcher.as_posix(), ']', '||', 'exit', '0'])
                        self.assertEqual(command, f'exec /bin/bash {shlex.quote(launcher.as_posix())} hook {expected[kind]}')
                        path.write_bytes(text.replace('\n', '\r\n').encode())
                        self.assertEqual(hooks.file_state(path, text), 'outdated')
                        hooks._write_atomic(path, text, 0o600)
                        self.assertEqual(hooks.file_state(path, text), 'ok')
                        self.assertNotIn(b'\r', path.read_bytes())

    def test_windows_hook_converts_native_executable_and_source_paths(self):
        from pgtool import hooks

        for path, expected in [(r"C:\Tools\some 'name\python.exe", "C:/Tools/some 'name/python.exe"),
                               (r'\\server\share\Python\python.exe', '//server/share/Python/python.exe')]:
            with self.subTest(path=path), patch.object(hooks.OS, 'WINDOWS', True), \
                    patch.object(hooks.C, 'pg_argv', return_value=[path, r'C:\project garden\__main__.py']):
                body = hooks.body('commit-msg')
                self.assertIn(f'[ -f {shlex.quote(expected)} ] || exit 0', body)
                self.assertIn("[ -f 'C:/project garden/__main__.py' ] || exit 0", body)


class ToolchainRepositories(unittest.TestCase):
    def project(self):
        project = Project()
        self.addCleanup(project.close)
        project.env['PG_LANG'] = 'en'
        return project

    def test_standalone_launcher_uninstalls_after_plugin_directory_disappears(self):
        p = self.project()
        source = skill_source(Path(p.tmp), 'plugin')
        p.init_layout(hooks=False)
        launcher = Path(p.home, '.local/bin/pg')
        p.pg('toolchain', 'install', '--skills', str(source), check=True)
        p.pg('hooks', check=True)
        runtime = Path(p.env['PASEO_HOME'], 'plugin-data/projectgarden/runtime')
        hooks = Path(p.path('.git/hooks'))
        for name in FIXTURE['git_hooks']:
            self.assertIn('[ -x ', (hooks / name).read_text())
        p.pg('hooks', '--remove', '--json', check=True)
        self.assertFalse((hooks / 'pre-commit').exists())
        p.pg('hooks', check=True)
        p.write('.worktreeinclude', '.env.local\n')
        p.write('.git/hooks/post-checkout', '#!/bin/sh\nexit 0\n')
        other = Path(p.tmp, 'independent')
        p.git(p.tmp, 'init', '-q', other)
        index = runtime.parent / 'projects.json'
        contents = json.loads(index.read_text())
        contents['hook_repos'] = [{'path': str(other), 'commit_msg': 'block'}]
        index.write_text(json.dumps(contents))
        p.pg('hooks', '--all', check=True)
        # Recreate the legacy entry: normal hook installation also cleans it.
        p.write('.claude/settings.json', json.dumps({'hooks': {
            'Stop': [{'hooks': [{'type': 'command', 'command': 'pg hook claude'},
                               {'type': 'command', 'command': 'user-hook'}]}]},
            'permissions': {'allow': ['Read']}}))
        preview = json.loads(p.pg('uninstall', '--keep-hooks', '--json', check=True).stdout)
        self.assertFalse(preview['edit'])
        self.assertFalse(any(item['kind'] == 'git-hook' for item in preview['remove']))
        footprint = json.loads(p.pg('toolchain', 'status', '--json', check=True).stdout)
        self.assertEqual(footprint['legacy'], [p.path('.claude/settings.json')])
        self.assertEqual(footprint['hook_repos'][0]['path'], str(other))
        shutil.rmtree(source)
        p.env.update(PYTHONPATH='', PYTHONPYCACHEPREFIX=Path(p.tmp, 'python-cache').as_posix())
        p.stub_script('paseo', 'exit 1')
        unavailable = p.run([str(hooks / 'pre-commit')], check=True)
        self.assertTrue((hooks / 'commit-msg').exists(), unavailable.stderr)
        p.run([str(launcher), 'hook', 'pre-commit'], env={'PATH': p.stub}, check=True)
        # Under load the successful stub can miss the production deadline.
        # Project.run bounds this call. The production deadline is tested separately.
        installed = runtime / 'pgtool'
        payload = json.loads((installed / 'current.json').read_text(encoding='utf-8'))['directory']
        with (installed / payload / 'pgtool/toolchain.py').open('a', encoding='utf-8') as module:
            module.write('\nPASEO_PLUGIN_LIST_TIMEOUT = None\n')
        p.stub_script('paseo', 'test "$*" = "plugin ls --json" || exit 6\nprintf "[]\\n"')
        hook = p.run([str(hooks / 'pre-commit')], check=True)
        self.assertIn('pg uninstall --yes', hook.stderr)
        self.assertFalse((hooks / 'commit-msg').exists())
        self.assertTrue((hooks / 'post-checkout').exists())
        self.assertTrue((other / '.git/hooks/commit-msg').exists())
        self.assertTrue(launcher.exists())
        skills = Path(p.home, '.agents/skills')
        self.assertEqual({path.name for path in skills.iterdir() if path.is_symlink()}, set(SKILLS))
        # Save a generated hook to check shell startup after the launcher is removed.
        saved_hook = Path(p.tmp, 'saved-hook')
        shutil.copy2(other / '.git/hooks/commit-msg', saved_hook)
        output = json.loads(p.run([str(launcher), 'uninstall', '--yes', '--json'], check=True).stdout)
        self.assertLessEqual(set(FIXTURE['uninstall_keys']), output.keys())
        self.assertEqual(output['failed'], [])
        self.assertFalse(launcher.exists())
        self.assertFalse(runtime.exists())
        self.assertFalse((other / '.git/hooks/commit-msg').exists())
        self.assertFalse(any((skills / skill).is_symlink() for skill in SKILLS))
        self.assertTrue(index.is_file())
        self.assertTrue(Path(p.path('.worktreeinclude')).exists())
        settings = json.loads(Path(p.path('.claude/settings.json')).read_text())
        self.assertEqual(settings['hooks']['Stop'][0]['hooks'], [{'type': 'command', 'command': 'user-hook'}])
        self.assertEqual(settings['permissions'], {'allow': ['Read']})
        p.run([str(saved_hook), str(saved_hook)], check=True)

    def test_standalone_entries_follow_projects_modes_and_bypass(self):
        p = self.project()
        p.init_layout(hooks=False)
        p.config(commit_msg='block')
        other, tree, link = (Path(p.tmp, name) for name in ('independent', 'tree', 'project link'))
        p.git(p.tmp, 'init', '-q', other)
        p.git(p.root, 'worktree', 'add', '-q', '--detach', str(tree))
        link.symlink_to(p.root)
        index = Path(p.env['PASEO_HOME'], 'plugin-data/projectgarden/projects.json')
        contents = json.loads(index.read_text())
        contents['hook_repos'] = [{'path': str(link), 'commit_msg': 'warn'}, {'path': str(tree)},
                                  {'path': str(other), 'commit_msg': 'off'}, {'path': str(other / '.git' / '..')}]
        index.write_text(json.dumps(contents))
        hooks, theirs = Path(p.path('.git/hooks')), other / '.git/hooks'
        theirs.mkdir(exist_ok=True)
        for name, text in (('commit-msg', '# projectgarden：old\n'), ('pre-push', 'git lfs pre-push "$@"\n')):
            (theirs / name).write_text('#!/bin/sh\n' + text)
            (theirs / name).chmod(0o755)
        status = lambda: json.loads(p.pg('toolchain', 'status', '--json', check=True).stdout)
        rows = lambda repo: [(row['name'], row['state'], row.get('exempt', False)) for row in repo['hooks']]
        [before] = status()['hook_repos']
        self.assertEqual((before['path'], rows(before)[0]), (str(other), ('commit-msg', 'outdated', False)))
        p.pg('hooks', '--extras', check=True)
        self.assertFalse((theirs / 'commit-msg').exists())
        self.assertFalse(any(hooks.glob('pre-*')))
        p.pg('hooks', '--all', check=True)
        current = status()
        self.assertEqual({row['state'] for row in current['hooks'][0]['repositories'][0]['hooks']}, {'ok'})
        self.assertEqual(rows(current['hook_repos'][0]), [
            ('pre-commit', 'ok', False), ('pre-merge-commit', 'ok', False), ('pre-push', 'foreign', True)])
        self.assertNotIn('bypassed', current['hook_repos'][0])
        p.git(other, 'config', 'core.hooksPath', '.husky')
        moved = status()['hook_repos'][0]
        self.assertEqual((moved.get('bypassed'), moved['hooks_path']), (True, str(other / '.husky')))
        preview = json.loads(p.pg('uninstall', '--dry-run', '--json', check=True).stdout)
        self.assertIn(str(theirs / 'pre-commit'), {row['path'] for row in preview['remove']})
        self.assertEqual(p.pg('hooks', '--remove', '--all', '--extras').returncode, 2)
        self.assertEqual(p.pg('hooks', '--all', '--extras').returncode, 2)
        p.pg('hooks', '--remove', '--extras', '--json', check=True)
        self.assertEqual([path.name for path in sorted(theirs.iterdir())], ['pre-push'])
        self.assertTrue((hooks / 'pre-commit').exists())

    def test_purge_uses_git_removal_and_preserves_dirty_and_unrelated_data(self):
        p = self.project()
        p.init_layout()
        custom = Path(p.tmp, 'custom worktrees')
        dep = Path(p.tmp, 'dep')
        p.git(p.tmp, 'clone', '-q', p.remote, str(dep))
        p.config(worktrees=str(custom), name='sample', repos=[
            {'name': 'proj', 'path': '.', 'depends_on': 'lib'},
            {'name': 'dep', 'label': 'lib', 'path': '../dep'}])
        paths = {
            'clean': custom / 'sample/proj-clean',
            'dirty': custom / 'sample/proj-dirty',
            'locked': custom / 'sample/proj-locked',
            'other': custom / 'outside/proj-other',
            'unclaimed': custom / 'sample/proj-unclaimed'
        }
        for branch, path in paths.items():
            p.git(p.root, 'worktree', 'add', '-qb', branch, str(path))
            if branch in ('clean', 'dirty', 'locked'):
                p.git(p.root, 'config', f'branch.{branch}.line', branch)
        detached = custom / 'sample/proj-clean--dep-main'
        p.git(dep, 'worktree', 'add', '-q', '--detach', str(detached), 'main')
        paths['dirty'].joinpath('new.txt').write_text('keep my edits')
        p.git(p.root, 'worktree', 'lock', paths['locked'])
        default = Path(p.home, '.cache/projectgarden')
        unrelated = default / 'user-file'
        unrelated.parent.mkdir(parents=True)
        unrelated.write_text('keep')
        options = ('uninstall', '--purge-data', '--yes', '--json')
        preview = json.loads(p.pg(*options, '--dry-run', check=True).stdout)
        self.assertIn(str(paths['clean']), {item['path'] for item in preview['remove']})
        self.assertTrue(paths['clean'].exists())
        result = json.loads(p.pg(*options, check=True).stdout)
        self.assertEqual(result['failed'], [])
        self.assertLessEqual({str(paths['clean']), str(detached)}, {item['path'] for item in result['removed']})
        self.assertLessEqual({str(paths['dirty']), str(paths['locked']), str(paths['unclaimed'])},
                             {item['path'] for item in result['kept']})
        self.assertTrue(all(path.exists() for path in (unrelated, paths['other'], paths['dirty'], paths['locked'])))
        self.assertFalse(Path(p.env['PASEO_HOME'], 'plugin-data/projectgarden').exists())
        remaining = p.git(p.root, 'worktree', 'list', '--porcelain').stdout
        self.assertNotIn(str(paths['clean']), remaining)
        self.assertIn(str(paths['dirty']), remaining)
