# -*- coding: utf-8 -*-
"""Attachment assertions shared by the existing temporary plan workflows."""
import json
from pathlib import Path
import shutil


PNG = b'\x89PNG\r\n\x1a\n\x00\xff'
TRACKING = 'refs/remotes/sync/plan'


def write_attachment(project, path, data=PNG):
    target = Path(project.plan_path(path))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return target


def check_named_push(test, project):
    """Reuse the plan with a dirty independent step and staged code."""
    page = 'requirements/first.md'
    path = 'assets/requirements/first/linked.png'
    project.write_plan(page, project.read_plan(page) + f'\n![example]({path})\n')
    invalid = {
        'assets/steps/feat-x/no.zip': b'ZIP',
        'assets/steps/feat-x/not-image.png': b'text',
        'assets/requirements/first/large.txt': b'a' * (5 * 1024 * 1024 + 1),
        'assets/steps/missing/orphan.txt': b'orphan',
    }
    invalid_files = {target: write_attachment(project, target, data) for target, data in invalid.items()}
    check = project.pg('plan', 'check', '--json')
    test.assertEqual(check.returncode, 1, check.stderr)
    codes = [f['code'] for f in json.loads(check.stdout)['findings'] if f['code'].startswith('attachment-')]
    test.assertCountEqual(codes, ['attachment-type', 'attachment-type', 'attachment-size',
                                  'attachment-missing', 'attachment-orphan'])
    before = project.head(project.plan_path())
    test.assertEqual(project.pg('plan', 'push').returncode, 2)
    test.assertEqual(project.head(project.plan_path()), before)
    test.assertIn('attachment-missing', project.pg('plan', 'push', page).stderr)
    source = write_attachment(project, path)
    project.pg('plan', 'push', page, str(source), check=True)
    diff = project.git(project.plan_path(), 'diff', '--name-only', before, 'HEAD').stdout.splitlines()
    test.assertCountEqual(diff, [path, page])
    for target, file in invalid_files.items():
        test.assertEqual(file.read_bytes(), invalid[target])
    listing = json.loads(project.pg('attach', 'list', '--json', check=True).stdout)
    test.assertEqual(listing['total_bytes'], len(PNG))


def compaction_peer(project):
    """Make one peer before the removal, then copy its state at each sync point."""
    checkout = project.path('compaction-peer')
    project.git(project.root, 'clone', '-q', project.remote, checkout)
    peer = {'cwd': checkout, 'env': {'PASEO_HOME': project.path('behind-state')}}
    project.pg('plan', 'init', check=True, **peer)
    project.pg('plan', 'sync', 'set', 'origin', '--confirm-private', check=True, **peer)
    project.pg('plan', 'pull', check=True, **peer)
    return peer


def check_compaction(test, project, behind, retired_blob):
    """Replay the two published positions, each with and without a local commit."""
    states = {'behind': behind}
    relative = Path(project.locations(**behind)['dir']).relative_to(behind['env']['PASEO_HOME'])

    def copy(source, name):
        destination = project.path(name + '-state')
        shutil.copytree(source['env']['PASEO_HOME'], destination)
        return {'cwd': source['cwd'], 'env': {'PASEO_HOME': destination}}

    current = states['current'] = copy(behind, 'current')
    project.pg('plan', 'pull', check=True, **current)
    states.update({name + '-edited': copy(peer, name + '-edited') for name, peer in tuple(states.items())})
    offline = Path(project.remote + '.offline')
    Path(project.remote).rename(offline)
    try:
        for name in ('behind-edited', 'current-edited'):
            project.pg('idea', 'add', f'Unpublished {name}', check=True, **states[name])
    finally:
        offline.rename(project.remote)

    plan = project.plan_path()
    old_head = project.head(plan)
    history = project.git(plan, 'log', '--format=%aI %cI %B').stdout
    project.pg('attach', 'compact', '--dry-run', check=True)
    test.assertEqual(project.head(plan), old_head)
    project.pg('attach', 'compact', '--confirm', check=True)
    new_head = project.head(plan)
    test.assertNotEqual(new_head, old_head)
    test.assertIn(f'Compacted-From: {old_head}', project.git(plan, 'log', '-1', '--format=%B').stdout)
    test.assertEqual(project.git(plan, 'log', '--format=%aI %cI %B', 'HEAD^').stdout, history)
    for name, peer in states.items():
        with test.subTest(compaction_peer=name):
            project.pg('plan', 'pull', check=True, **peer)
            peer_plan = Path(peer['env']['PASEO_HOME']) / relative
            status = json.loads(project.pg('plan', 'status', '--json', check=True, **peer).stdout)
            pending = name.endswith('-edited')
            test.assertEqual(status['pending_commits'], int(pending))
            test.assertEqual(status['remote_head'], new_head)
            test.assertEqual(project.git(peer_plan, 'rev-parse', TRACKING).stdout.strip(), new_head)
            test.assertEqual('Unpublished ' + name in project.pg('idea', 'list', check=True, **peer).stdout, pending)
            test.assertNotEqual(project.git(peer_plan, 'cat-file', '-e', retired_blob, check=False).returncode, 0)
