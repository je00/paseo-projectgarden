"""Offline CLI acceptance tests. Every Git repository and index is temporary."""
import json
from pathlib import Path
import unittest

from harness import Project


def new_project(test):
    project = Project()
    test.addCleanup(project.close)
    project.env['PG_LANG'] = 'en'
    project.fake_claude([])
    return project


def folder(project, name):
    path = Path(project.tmp, name)
    path.mkdir()
    return path


def run_json(project, *args, **kwargs):
    return json.loads(project.pg(*args, '--json', check=True, **kwargs).stdout)


def init_git(project, path, branch='main'):
    project.git(path, 'init', '-q', '-b', branch)


class LocalOnboarding(unittest.TestCase):
    def test_project_settings_from_a_folder_with_a_leading_space(self):
        p = new_project(self)
        path = folder(p, ' Demo App')
        p.pg('plan', 'init', '--root', str(path), '--init-git', '--name', ' -Sample App. ', check=True)
        locations = p.locations(cwd=path)
        plan = Path(locations['dir'])
        self.assertEqual(json.loads(Path(locations['config']).read_text())['name'], '-Sample App.')
        self.assertRegex(plan.name, r'^Demo-App-[0-9a-f]{10}$')

        # Simulate an index written before leading hyphens were stripped.
        index = p.data_path('projects.json')
        data = json.loads(index.read_text())
        legacy = '-' + plan.name
        for directory in (plan, Path(locations['state'])):
            directory.rename(directory.with_name(legacy))
        data['projects'][locations['key']]['dir'] = legacy
        index.write_text(json.dumps(data))

        [group] = json.loads(p.pg('groups', '--layers', check=True).stdout)['projects']
        self.assertEqual(group['id'], 'Sample-App')
        selected = ('--project', group['id'])
        self.assertEqual(json.loads(p.pg('models', 'show', *selected, check=True).stdout)['project'], group['id'])
        [row] = run_json(p, 'limit', 'show', *selected)['projects']
        self.assertEqual(row['key'], locations['key'])
        self.assertEqual(Path(p.locations(cwd=path, fresh=True)['dir']).name, legacy)

    def test_blank_project_name_uses_trimmed_folder_or_default(self):
        p = new_project(self)
        for base, expected in [(' sample', 'sample'), ('   ', 'project')]:
            path = folder(p, base)
            p.pg('plan', 'init', '--name', '  ', '--init-git', cwd=path, check=True)
            self.assertEqual(json.loads(Path(p.locations(cwd=path)['config']).read_text())['name'], expected)

    def test_non_git_directory_requires_explicit_opt_in(self):
        p = new_project(self)
        path = folder(p, 'unregistered')
        (path / 'existing.txt').write_text('keep my file')

        result = p.pg('plan', 'init', '--root', str(path))

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((path / '.git').exists())
        self.assertFalse(p.data_path('projects.json').exists())
        self.assertIn('--init-git', result.stderr)

    def test_explicit_nested_folder_does_not_register_the_parent(self):
        p = new_project(self)
        nested = Path(p.root, 'nested')
        nested.mkdir()
        parent_config = Path(p.path('.git/config')).read_bytes()

        result = p.pg('plan', 'init', '--root', str(nested))

        self.assertNotEqual(result.returncode, 0)
        self.assertIn('--init-git', result.stderr)
        self.assertFalse((nested / '.git').exists())
        self.assertFalse(p.data_path('projects.json').exists())

        p.pg('plan', 'init', '--root', str(nested), '--init-git', check=True)

        self.assertEqual(p.git(nested, 'rev-parse', '--show-toplevel').stdout.strip(), str(nested))
        self.assertEqual(Path(p.path('.git/config')).read_bytes(), parent_config)

    def test_explicit_git_init_creates_an_empty_commit_in_an_empty_folder(self):
        p = new_project(self)
        path = folder(p, 'empty')
        (path / '.DS_Store').touch()

        p.pg('init', '--init-git', cwd=path, check=True)

        self.assertEqual(p.git(path, 'symbolic-ref', '--short', 'HEAD').stdout.strip(), 'main')
        self.assertEqual(p.git(path, 'rev-list', '--count', 'HEAD').stdout.strip(), '1')
        self.assertEqual(p.git(path, 'ls-tree', 'HEAD').stdout, '')
        self.assertEqual(p.git(path, 'status', '--porcelain').stdout, '?? .DS_Store\n')

    def test_explicit_git_init_never_stages_existing_files(self):
        p = new_project(self)
        path = folder(p, 'with files')
        (path / 'existing.txt').write_text('local content')

        p.pg('plan', 'init', '--root', str(path), '--init-git', check=True)

        self.assertEqual(p.git(path, 'symbolic-ref', '--short', 'HEAD').stdout.strip(), 'main')
        self.assertNotEqual(p.git(path, 'rev-parse', '--verify', 'HEAD', check=False).returncode, 0)
        self.assertEqual(p.git(path, 'ls-files', '--stage').stdout, '')
        self.assertEqual(p.git(path, 'status', '--porcelain').stdout, '?? existing.txt\n')
        self.assertEqual((path / 'existing.txt').read_text(), 'local content')

    def test_git_init_does_not_require_a_commit_identity(self):
        p = new_project(self)
        path = folder(p, 'no-identity')
        for key in ('GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL'):
            p.env.pop(key)
        p.git(path, 'config', '--global', 'user.useConfigOnly', 'true')

        p.pg('plan', 'init', '--root', str(path), '--init-git', check=True)

        self.assertNotEqual(p.git(path, 'rev-parse', '--verify', 'HEAD', check=False).returncode, 0)
        self.assertTrue(Path(p.locations(cwd=path)['config']).is_file())

    def test_existing_unborn_repo_remains_unborn_and_skips_health_prompt(self):
        p = new_project(self)
        path = folder(p, 'unborn')
        init_git(p, path, 'trunk')

        result = p.pg('init', '--init-git', cwd=path, check=True)

        self.assertNotIn('pg health init', result.stdout)
        self.assertEqual(p.git(path, 'symbolic-ref', '--short', 'HEAD').stdout.strip(), 'trunk')
        self.assertNotEqual(p.git(path, 'rev-parse', '--verify', 'HEAD', check=False).returncode, 0)
        groups = json.loads(p.pg('groups', '--layers', cwd=path, check=True).stdout)
        self.assertIs(groups['projects'][0]['zero_commit'], True)
        data = json.loads(p.pg('project-data', cwd=path, check=True).stdout)
        self.assertEqual(data['test_health'], 'off')
        self.assertIsNone(data['test_duration'])

    def test_default_branch_is_written_to_the_validated_plan(self):
        p = new_project(self)
        for command, from_origin in ((('init',), False), (('plan', 'init'), True)):
            with self.subTest(command=command):
                path = folder(p, 'from-origin' if from_origin else 'local')
                init_git(p, path, 'topic' if from_origin else 'trunk')
                p.git(path, 'commit', '-q', '--allow-empty', '-m', 'Initial')
                if from_origin:
                    p.git(path, 'remote', 'add', 'origin', p.remote)
                    p.git(path, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD')
                    p.git(path, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')

                p.pg(*command, cwd=path, check=True)

                plan = p.locations(cwd=path)['dir']
                config = json.loads(p.git(plan, 'show', 'refs/pg/validated:config.json').stdout)
                self.assertEqual(config.get('gated'), ['trunk'])


class DetachAndIgnore(unittest.TestCase):
    def test_detach_previews_then_keeps_plan_state_and_external_hooks(self):
        p = new_project(self)
        p.pg('plan', 'init', check=True)
        locations = p.locations()
        p.write('local-note', 'keep code file')
        p.write('.git/hooks/pre-push', '#!/bin/sh\n# third-party hook\n')
        p.pg('hooks', check=True)
        other = folder(p, 'other')
        init_git(p, other)
        p.pg('plan', 'init', cwd=other, check=True)
        p.pg('hooks', cwd=other, check=True)
        state_note = Path(locations['state'], 'keep.json')
        state_note.write_text('true\n')
        index = p.data_path('projects.json')
        before = index.read_bytes()
        code_status = p.git(p.root, 'status', '--porcelain').stdout
        owned_hook = Path(p.path('.git/hooks/pre-commit'))
        external_hook = Path(p.path('.git/hooks/pre-push'))
        external_body = external_hook.read_bytes()
        local_id = p.git(p.root, 'config', '--local', 'pg.projectid').stdout

        preview = run_json(p, 'plan', 'detach', '--dry-run')

        self.assertIn(str(owned_hook), {item['path'] for item in preview['remove']})
        self.assertIn(str(external_hook), {item['path'] for item in preview['keep']})
        self.assertEqual({item['kind'] for item in preview['edit']}, {'project-index'})
        self.assertEqual(index.read_bytes(), before)
        self.assertTrue(owned_hook.exists())

        result = run_json(p, 'detach')

        self.assertEqual(result['failed'], [])
        self.assertTrue(any(item['kind'] == 'project-index' for item in result['edited']))
        self.assertFalse(owned_hook.exists())
        self.assertEqual(external_hook.read_bytes(), external_body)
        self.assertTrue((other / '.git/hooks/pre-commit').is_file())
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, code_status)
        self.assertEqual(p.git(p.root, 'config', '--local', 'pg.projectid').stdout, local_id)
        self.assertTrue(Path(locations['config']).is_file())
        self.assertEqual(state_note.read_text(), 'true\n')
        saved = json.loads(index.read_text())
        self.assertNotIn(locations['key'], saved['projects'])
        self.assertEqual(saved['ignored_projects'], [{'root': p.root, 'dir': Path(locations['dir']).name}])

    def test_purge_removes_owned_data_and_clean_worktree_preserves_dirty_or_unowned(self):
        p = new_project(self)
        p.pg('plan', 'init', '--name', 'sample', check=True)
        locations = p.locations()
        source = Path(p.tmp, 'draft.txt')
        source.write_text('draft attachment\n')
        p.pg('attach', 'draft', 'add', '--req', 'new', str(source), check=True)
        draft = p.state_path('draft-attachments', 'requirements', 'new', source.name)
        cache = p.cache_path()
        cache.mkdir(parents=True)
        (cache / 'cached.txt').touch()
        unrelated = cache.parent / 'unrelated'
        unrelated.mkdir()
        trees = Path(p.home, '.cache/projectgarden/sample')
        trees.mkdir(parents=True)
        checkouts = {branch: trees / ('main-' + branch) for branch in ('clean', 'dirty', 'locked', 'unowned', 'current')}
        for branch, tree in checkouts.items():
            p.git(p.root, 'worktree', 'add', '-qb', branch, str(tree))
            if branch != 'unowned':
                p.git(p.root, 'config', f'branch.{branch}.line', branch)
        (checkouts['dirty'] / 'draft.txt').write_text('preserve')
        p.git(p.root, 'worktree', 'lock', checkouts['locked'])

        preview = run_json(p, 'detach', '--purge-data', '--dry-run')

        purge = {locations['dir'], locations['state'], str(cache), str(checkouts['clean'])}
        self.assertLessEqual(purge, {row['path'] for row in preview['remove']})
        self.assertTrue(all(Path(path).exists() for path in purge))
        self.assertEqual(draft.read_text(), 'draft attachment\n')

        result = run_json(p, 'plan', 'detach', '--purge-data', cwd=checkouts['current'])

        self.assertEqual(result['failed'], [])
        self.assertLessEqual(purge, {row['path'] for row in result['removed']})
        self.assertTrue(all(not Path(path).exists() for path in purge))
        self.assertFalse(draft.exists())
        kept = {row['path']: row['reason'] for row in result['kept']}
        for name in ('dirty', 'locked', 'unowned', 'current'):
            self.assertTrue(kept[str(checkouts[name])])
            self.assertTrue(checkouts[name].is_dir())
        self.assertEqual((checkouts['dirty'] / 'draft.txt').read_text(), 'preserve')
        self.assertTrue(unrelated.is_dir())
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, '')
        self.assertEqual(run_json(p, 'plan', 'ignored'), {'ignored_projects': [{'root': p.root}]})

    def test_purge_preflight_rejects_symlink_without_detaching_or_removing_hooks(self):
        p = new_project(self)
        p.pg('init', '--hooks', check=True)
        other = folder(p, 'external')
        (other / 'note.txt').write_text('outside data')
        cache = p.cache_path()
        cache.parent.mkdir(parents=True)
        cache.symlink_to(other, target_is_directory=True)
        index = p.data_path('projects.json')
        before = index.read_bytes()

        result = p.pg('detach', '--purge-data', '--json')

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)['failed'][0]['path'], str(cache))
        self.assertEqual(index.read_bytes(), before)
        self.assertTrue(Path(p.path('.git/hooks/pre-commit')).is_file())
        self.assertEqual((other / 'note.txt').read_text(), 'outside data')

    def test_purge_preflight_protects_external_code_worktrees_inside_local_data(self):
        p = new_project(self)
        p.pg('plan', 'init', check=True)
        cache = p.cache_path()
        cache.mkdir(parents=True, exist_ok=True)
        worktree = cache / 'manual-worktree'
        p.git(p.root, 'worktree', 'add', '-qb', 'outside-pg', worktree)
        (worktree / 'draft.txt').write_text('keep my work')
        index = p.data_path('projects.json')
        before = index.read_bytes()

        result = p.pg('detach', '--purge-data', '--json')

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)['failed'][0]['path'], str(cache))
        self.assertEqual(index.read_bytes(), before)
        self.assertEqual((worktree / 'draft.txt').read_text(), 'keep my work')

    def test_reonboard_after_remote_change_and_restore_keeps_the_original_plan(self):
        p = new_project(self)
        p.git(p.root, 'remote', 'set-url', 'origin', 'https://previous.example.invalid/team/code.git')
        p.pg('plan', 'init', check=True)
        before = p.locations()
        p.pg('detach', check=True)
        p.git(p.root, 'remote', 'set-url', 'origin', 'https://current.example.invalid/team/code.git')
        p.pg('plan', 'restore', p.root, check=True)
        self.assertEqual(run_json(p, 'plan', 'ignored')['ignored_projects'], [])
        p.pg('plan', 'init', check=True)
        self.assertEqual(p.locations(fresh=True), dict(before, key='remote:current.example.invalid/team/code'))

    def test_purge_failure_leaves_surviving_plan_and_state_reattachable(self):
        p = new_project(self)
        p.git(p.root, 'remote', 'remove', 'origin')
        p.pg('plan', 'init', check=True)
        before = p.locations()
        Path(before['state'], 'note.json').write_text('true\n')

        result = p.py('''
from pgtool import cli, uninstall
remove = uninstall.remove_tree
def reject_plan(path):
    if path.parent.name == 'plans':
        raise OSError('simulated plan removal failure')
    return remove(path)
uninstall.remove_tree = reject_plan
cli.main(['detach', '--purge-data', '--json'])
''')

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)['failed'][0]['path'], before['dir'])
        ignored = run_json(p, 'plan', 'ignored')['ignored_projects']
        self.assertEqual(ignored, [{'root': p.root, 'dir': Path(before['dir']).name}])
        p.git(p.root, 'remote', 'add', 'origin', 'https://example.invalid/org/new-repo')
        p.pg('plan', 'init', check=True)
        self.assertEqual(p.locations(fresh=True), dict(before, key='remote:example.invalid/org/new-repo'))
        self.assertEqual(Path(before['state'], 'note.json').read_text(), 'true\n')

    def test_reattach_restores_retained_directory_after_adding_origin(self):
        p = new_project(self)
        p.git(p.root, 'remote', 'remove', 'origin')
        p.pg('plan', 'init', '--name', 'sample', check=True)
        before = p.locations()
        local_id = p.git(p.root, 'config', '--local', 'pg.projectid').stdout
        plan_head = p.head(before['dir'])
        Path(before['state'], 'note.json').write_text('true\n')
        p.pg('detach', check=True)
        p.git(p.root, 'remote', 'add', 'origin', 'https://example.invalid/org/new-repo.git')

        p.pg('plan', 'init', check=True)

        after = p.locations(fresh=True)
        self.assertTrue(before['key'].startswith('local:'))
        self.assertEqual(after, dict(before, key='remote:example.invalid/org/new-repo'))
        self.assertEqual(p.head(after['dir']), plan_head)
        self.assertEqual(Path(after['state'], 'note.json').read_text(), 'true\n')
        self.assertEqual(p.git(p.root, 'config', '--local', 'pg.projectid').stdout, local_id)
        self.assertEqual(run_json(p, 'plan', 'ignored'), {'ignored_projects': []})

    def test_next_index_write_upgrades_remote_key_in_place(self):
        p = new_project(self)
        p.git(p.root, 'remote', 'remove', 'origin')
        p.pg('plan', 'init', check=True)
        before = p.locations()
        other = folder(p, 'other')
        init_git(p, other)
        p.pg('plan', 'init', cwd=other, check=True)
        other_key = p.locations(cwd=other)['key']
        local_id = p.git(p.root, 'config', '--local', 'pg.projectid').stdout
        p.git(p.root, 'remote', 'add', 'origin', 'https://example.invalid/org/new-repo')

        p.pg('plan', 'auto-adopt', 'on', check=True)

        saved = json.loads(p.data_path('projects.json').read_text())
        self.assertNotIn(before['key'], saved['projects'])
        row = saved['projects']['remote:example.invalid/org/new-repo']
        self.assertEqual(list(saved['projects']), ['remote:example.invalid/org/new-repo', other_key])
        self.assertEqual(row['dir'], Path(before['dir']).name)
        self.assertEqual(p.git(p.root, 'config', '--local', 'pg.projectid').stdout, local_id)

    def test_ignore_and_restore_match_real_paths_and_remote_keys(self):
        p = new_project(self)
        plain = folder(p, 'plain')
        alias = Path(p.tmp, 'alias')
        alias.symlink_to(plain, target_is_directory=True)
        key = 'remote:example.invalid/org/shared'
        copy = folder(p, 'copy')
        init_git(p, copy)
        for path in (p.root, copy):
            p.git(path, 'config', 'remote.origin.url', 'https://example.invalid/org/shared.git')

        for path in (alias, plain, p.root, copy):
            p.pg('plan', 'ignore', str(path), check=True)

        self.assertEqual(run_json(p, 'plan', 'ignored')['ignored_projects'],
                         [{'root': str(plain)}, {'root': p.root, 'key': key}])
        p.pg('plan', 'restore', str(alias), check=True)
        p.pg('plan', 'restore', str(copy), check=True)
        self.assertEqual(run_json(p, 'plan', 'ignored'), {'ignored_projects': []})

    def test_auto_adopt_defaults_off_and_persists_on_and_off(self):
        p = new_project(self)
        self.assertEqual(run_json(p, 'plan', 'auto-adopt'), {'auto_adopt_git': False})
        self.assertFalse(p.data_path('projects.json').exists())
        for value, enabled in (('on', True), ('off', False)):
            with self.subTest(value=value):
                self.assertEqual(run_json(p, 'plan', 'auto-adopt', value), {'auto_adopt_git': enabled})
                self.assertEqual(run_json(p, 'plan', 'auto-adopt'), {'auto_adopt_git': enabled})
                self.assertIs(json.loads(p.data_path('projects.json').read_text())['auto_adopt_git'], enabled)
