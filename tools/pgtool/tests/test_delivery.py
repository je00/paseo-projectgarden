"""Deployment and release facts shared by the board and the CLI."""
import unittest
from unittest.mock import patch

from test_spec import load, schema, problems
from pgtool import delivery as D, deploymode, githistory as G, release, words
from pgtool.i18n import using


class Delivery(unittest.TestCase):
    fixture = load('layout', 'release-stages.json')
    targets = fixture['targets']

    def test_modes(self):
        config = {'deploy_scope': 'shared', 'release': {'mode': 'auto', 'command': 'publish', 'targets': self.targets},
                  'repos': [{'name': 'app', 'path': '.', 'deploy_scope': 'local', 'release': {'mode': 'manual'}}]}
        root = schema('projectgarden')
        self.assertFalse(problems(dict(config, name='shop', read_first={'release': ['RELEASE.md']}), root, root))
        D.validate(config)
        repo = config['repos'][0]
        self.assertEqual(D.scope(config, repo), 'local')
        self.assertEqual(D.release(config, repo)['targets'][0]['tag_prefix'], 'v')
        self.assertEqual(D.release({}, {})['mode'], 'none')
        self.assertIsNone(D.scope({}, {}))
        for bad in [{'deploy_scope': 'remote'}, *({'release': r} for r in self.fixture['invalid'])]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                D.validate(bad)

    def test_legacy_repo_preserves_tag_format(self):
        config = {'name': 'shop', 'agents': [], 'repos': [{'name': 'app', 'path': '.', 'deploy': 'old'}]}
        args = deploymode.mode_parser()[0].parse_args(['set', 'auto', '--command', 'new'])
        with patch.object(deploymode.C, 'ROOT', '.'):
            deploymode._mode_change(args, config)
        self.assertIsNone(D.scope(config, config['repos'][0]))

    def test_release_commands_do_not_change_inherited_targets(self):
        config = {'repos': [{'name': 'app', 'path': '.'}, {'name': 'docs', 'path': 'docs'}]}

        def apply(group, *command):
            args = release.parser(group)[0].parse_args(command)
            args.group = group
            release.change(config, args)

        apply('mode', 'set', 'auto', '--command', 'publish')
        apply('target', 'set', 'api', '--prefix', 'api-v', '--path', 'src/', '--path', '!src/doc/')
        apply('target', 'rm', 'api', '--repo', 'docs')
        app, docs = config['repos']
        self.assertEqual(D.release(config, docs)['targets'][0]['name'], 'default')
        self.assertEqual(D.release(config, app)['targets'][0]['paths'], ['src/', '!src/doc/'])
        apply('mode', 'set', 'none', '--repo', 'docs')
        self.assertNotIn('command', docs['release'])
        self.assertEqual(D.release_flags(config), dict(no_release=False, release_auto=True))
        with self.assertRaises(ValueError):
            apply('mode', 'set', 'auto')

    def test_summary_waits_for_all_steps_and_uses_main_order(self):
        old = dict(repo='app', target='cli', primary=True, version='v1', tag='cli-v1', at=20)
        new = dict(old, version='v2', tag='cli-v2', at=10)
        repo = {'app': dict(versions=[old, new])}
        steps = [dict(state='live', releases=[v]) for v in (new, old)]
        self.assertEqual(D.summary(steps, repo)['version'], 'v2')
        steps.append(dict(state='in-progress'))
        self.assertIsNone(D.summary(steps, repo)['released_on'])

    def test_release_guide(self):
        from pgtool import parse
        for case in load('release-guide.json'):
            with self.subTest(case=case), using('en'):
                self.assertEqual(parse.release_problems(case['text']), case['problems'])

    def test_inventory(self):
        from pgtool import releasefacts as F
        fixture = load('layout', 'release-status.json')
        links = {s['step']: s for s in fixture['steps']}
        for case in fixture['cases']:
            with self.subTest(case['why']):
                entries = []
                for i, msg in enumerate(case['messages']):
                    subject, _, body = msg.partition('\n')
                    entries.append(F.entry(str(i), subject, body, body.partition('Step: ')[2], links))
                result = F.summary(case['current'], case.get('changed', bool(entries)), entries)
                self.assertEqual(result['commits'], len(entries))
                for key, default in [('untyped', 0), ('breaking', []), ('bump', None), ('next', None)]:
                    self.assertEqual(result[key], case.get(key, default))
                if 'draft' in case:
                    self.assertEqual(result['draft'], case['draft'])
        remote = fixture['remote']
        self.assertEqual(F.remote_tags(remote['lines'], D.release({}, {})['targets']), remote['tags'])

    def test_repository_selection(self):
        from pgtool import releaserun as run
        repos = [dict(name='app', label='client', release=dict(mode='auto', command='publish')),
                 dict(name='library', release=dict(mode='manual')), dict(name='disabled')]
        with patch.object(run.C, 'REPOS', [(r['name'], '.') for r in repos]), patch.object(run.C, 'CFG', dict(repos=repos)):
            for case in load('layout', 'release-status.json')['selection']:
                with self.subTest(case=case):
                    args = run.run_parser().parse_args(case['args'])
                    if 'repo' in case:
                        self.assertEqual(run.select(args)['repo'], case['repo'])
                    else:
                        with self.assertRaises(run.L.Stop) as caught:
                            run.select(args)
                        self.assertEqual(caught.exception.code, case['code'])
                        self.assertIn(case['hint'], str(caught.exception))

    def test_stable_tags(self):
        for tag, expected in self.fixture['tags']:
            self.assertEqual(next((v for t in self.targets if (v := D.version(tag, t['tag_prefix']))), None), expected)

    def test_step_stages(self):
        for case in self.fixture['cases']:
            with self.subTest(case=case), using('en'):
                affected = {t['name']: {'m'} if t['name'] in case['hit'] else set() for t in self.targets}
                tags = [(tag, 'later', 30) for tag in case['tags']] + [('cli-v0', 'before', 20)]
                index = D.release_index('app', self.targets, affected, tags, {'before': 0, 'm': 1, 'later': 2})
                repo = dict(deploy_role='run' if case['deploy'] else 'none', merge_of={'step': 'm'},
                            deployed={'m'} if case.get('installed') else set(), release_by_merge=index, targets=self.targets)
                state = G.branch_state(repo, 'step')
                cell = 'live' if state == 'done' else state
                self.assertEqual(cell, case['state'])
                fields = D.step_fields([('app', 'step')], {'app': repo}, cell, plan_only=False)
                self.assertEqual(fields['awaiting'], case['awaiting'])
                flags = (not case['deploy'], fields['no_release'])
                self.assertEqual(len(words.step_cells(*flags)), case['cells'])
                self.assertEqual(words.word('step', 'live', *flags), case['end'])
                if cell == 'live' and case['hit']:
                    self.assertEqual(G.completion_time(repo, 'step'), 30)
                    self.assertEqual(D.summary([fields], {'app': repo})['version'], case['version'])
