"""The local parallel step limit controls future claims and stays outside the plan."""
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from harness import Project, SRC, step_file

sys.path.insert(0, SRC)
from pgtool import plancommand as commands, planstore as store


FIXTURE = json.loads((Path(__file__).resolve().parents[3] / 'spec/fixtures/parallel-limit.json').read_text())


class LimitValues(unittest.TestCase):
    def test_effective_limit(self):
        for case in FIXTURE['resolution']:
            with self.subTest(case=case):
                index = {} if case['default'] is None else {'line_limit': case['default']}
                local = {} if case['override'] is None else {'line_limit': case['override']}
                with patch.object(store, 'read_index', return_value=index):
                    self.assertEqual(store.effective_line_limit(local), case['effective'])

    def test_set_values(self):
        for text, expected in FIXTURE['set_values'].items():
            with self.subTest(text=text):
                if expected is False:
                    with self.assertRaises(ValueError):
                        commands.parse_line_limit(text)
                else:
                    self.assertEqual(commands.parse_line_limit(text), expected)

    def test_invalid_persisted_values_are_errors(self):
        with TemporaryDirectory() as home, patch.dict(os.environ, PASEO_HOME=home):
            base = store.base_path()
            base.mkdir(parents=True)
            project = SimpleNamespace(local=base / 'local.json')
            for value in (0, -1, 1.5, '2', True, None):
                with self.subTest(value=value):
                    data = json.dumps({'version': 1, 'projects': {}, 'line_limit': value})
                    (base / 'projects.json').write_text(data)
                    project.local.write_text(data)
                    for read in (store.read_index, lambda: store.read_local(project)):
                        with self.assertRaisesRegex(ValueError, 'line_limit'):
                            read()


class LimitCommands(unittest.TestCase):
    def test_local_settings_drive_claims_without_editing_plans(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({f'steps/{step}.md': step_file(step, step, scope=[step + '/'])
                       for step in ('alpha', 'beta', 'gamma')}, name='sample')
        sample = p.locations()
        follow_dir = p.path('follow-checkout')
        p.git(p.tmp, 'clone', '-q', p.remote, follow_dir)
        p.pg('plan', 'init', '--name', 'follow', cwd=follow_dir, check=True)
        follow = p.locations(cwd=follow_dir)
        p.fake_claude([])
        plans = [a['dir'] for a in (sample, follow)]
        before = [p.git(plan, 'for-each-ref').stdout for plan in plans]
        index = Path(p.env['PASEO_HOME'], 'plugin-data/projectgarden/projects.json')
        local = Path(sample['local'])

        def show(*args):
            return json.loads(p.pg('limit', 'show', '--json', *args, cwd=p.tmp, check=True).stdout)

        def set_limit(value, *args):
            result = p.pg('limit', 'set', value, *args, cwd=p.tmp, check=True)
            self.assertEqual(len(result.stdout.splitlines()), 1)

        selected = ('--project', 'sample')
        self.assertEqual(show()['default'], 4)
        for step in ('alpha', 'beta'):
            p.pg('take', step, check=True)
        worktrees = p.git(p.root, 'worktree', 'list', '--porcelain').stdout
        set_limit('6')
        # Simulate a claim that loaded its configuration before a local settings write.
        staged = p.py(
            'from pgtool import core, plancommand, planstore, take\n'
            'core.load_config(planstore.find_project().config)\n'
            'plancommand.limit_main(["set", "1", "--project", "sample"])\n'
            'take.take(["gamma"])',
        )
        self.assertEqual(staged.returncode, 2, staged.stdout + staged.stderr)
        self.assertEqual(len(staged.stdout.splitlines()), 1)
        self.assertIn('并行步骤上限已满', staged.stderr)
        expected = FIXTURE['show']
        rows = [dict(row, key=locations['key']) for row, locations in zip(expected['projects'], (sample, follow))]
        self.assertEqual(show(), dict(expected, projects=rows))
        self.assertEqual(show(*selected), dict(expected, projects=rows[:1]))
        english = p.pg('limit', 'show', '--json', *selected, env={'PG_LANG': 'en'}, check=True)
        self.assertEqual(json.loads(english.stdout), dict(expected, projects=rows[:1]))
        human = p.pg('limit', 'show', *selected, check=True).stdout
        self.assertIn('并行步骤上限', human)
        self.assertNotIn('follow', human)

        self.assertEqual(p.git(p.root, 'worktree', 'list', '--porcelain').stdout, worktrees)
        blocker = {'code': 'full', 'used': 2, 'limit': 1}
        queue = json.loads(p.pg('next', '--json', check=True).stdout)
        self.assertEqual((queue['used'], queue['limit'], queue['queue'][0]['why']), (2, 1, [blocker]))
        detail = json.loads(p.pg('step-data', 'gamma', check=True).stdout)
        self.assertEqual(detail['blockers'], [blocker])
        self.assertEqual(p.status()['steps_next'][0]['blockers'], [blocker])
        review = p.pg('review', '--no-fetch', check=True).stdout
        self.assertIn('并行步骤上限 1', review)
        refuse = p.pg('take', 'gamma')
        self.assertEqual(refuse.returncode, 2)
        self.assertIn('并行步骤上限已满', refuse.stderr)
        self.assertEqual(p.git(p.root, 'worktree', 'list', '--porcelain').stdout, worktrees)

        for args in (('set', '-1'), ('set', '03', *selected), ('show', '--project', 'ghost'),
                     ('set', '2', '--project', 'ghost')):
            with self.subTest(args=args):
                contents = index.read_bytes(), local.read_bytes()
                result = p.pg('limit', *args, cwd=p.tmp)
                self.assertEqual(result.returncode, 2)
                self.assertFalse(result.stdout)
                self.assertEqual(len(result.stderr.splitlines()), 1)
                self.assertEqual((index.read_bytes(), local.read_bytes()), contents)

        set_limit('default', *selected)
        self.assertEqual(show(*selected)['projects'], [dict(rows[0], override=None, effective=6)])
        self.assertNotIn('line_limit', json.loads(local.read_text()))
        set_limit('default')
        self.assertEqual(show(*selected), dict(expected, default=4, projects=[dict(rows[0], override=None, effective=4)]))
        self.assertNotIn('line_limit', json.loads(index.read_text()))
        self.assertEqual([p.git(plan, 'for-each-ref').stdout for plan in plans], before)
        self.assertEqual([p.git(plan, 'status', '--porcelain').stdout for plan in plans], ['', ''])

        Path(follow['local']).write_text('{"line_limit":"bad"}')
        healthy, unreadable = show()['projects']
        self.assertEqual(healthy['id'], 'sample')
        self.assertEqual(set(unreadable), {'id', 'name', 'error'})
        self.assertIn('line_limit', unreadable['error'])
        self.assertEqual(show('--project', unreadable['id'])['projects'], [unreadable])

    def test_plan_rejects_a_valid_integer_in_the_wrong_file(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        before = p.head(p.plan_path())
        cfg = json.loads(p.read_plan('config.json'))
        p.write_plan('config.json', json.dumps(dict(cfg, line_limit=3)))
        result = p.pg('plan', 'push', 'config.json', cwd=p.root)
        self.assertEqual(result.returncode, 2)
        self.assertIn('line_limit', result.stderr)
        self.assertEqual(p.head(p.plan_path()), before)
