"""Deployment and release facts shared by the board and the CLI."""
import unittest

from test_spec import load, schema, problems
from pgtool import delivery as D, githistory as G, words
from pgtool.i18n import using


class Delivery(unittest.TestCase):
    fixture = load('layout', 'release-stages.json')
    targets = fixture['targets']

    def test_modes(self):
        config = {'deploy_scope': 'shared', 'release': {'mode': 'auto', 'command': 'publish', 'targets': self.targets},
                  'repos': [{'name': 'app', 'path': '.', 'deploy_scope': 'local', 'release': {'mode': 'manual'}}]}
        root = schema('projectgarden')
        self.assertFalse(problems(dict(config, name='shop'), root, root))
        D.validate(config)
        repo = config['repos'][0]
        self.assertEqual(D.scope(config, repo), 'local')
        self.assertEqual(D.release(config, repo)['targets'][0]['tag_prefix'], 'v')
        self.assertEqual(D.release({}, {})['mode'], 'none')
        self.assertIsNone(D.scope({}, {}))
        for bad in [{'deploy_scope': 'remote'}, *({'release': r} for r in self.fixture['invalid'])]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                D.validate(bad)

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
