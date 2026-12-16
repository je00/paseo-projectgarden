"""Pin the dependency graph protocol and its read-only CLI entry points."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import DEFAULT, Mock, patch

from harness import SRC
from test_layout import load, text

sys.path.insert(0, SRC)
from pgtool import cli, core, graph, layout, stepstate
from pgtool.i18n import using


def collect_fixture(case):
    lay = layout.from_files({path: text(lines) for path, lines in case['files'].items()})
    facts = {name: {'claimed': False} for name in lay.steps}
    facts.update(case.get('facts', {}))
    states = layout.states(lay, facts, core.primary(), labels=core.LABELS)
    states['steps'].update({name: tuple(cell) for name, cell in case.get('steps', {}).items()})
    return dict(layout=lay, facts=facts, states=states, line_limit=case.get('line_limit', 4))


@patch.multiple(core, REPOS=[('main', None), ('ops', None)], LABELS={'main': 'main', 'ops': 'ops'})
class GraphSpec(unittest.TestCase):
    def test_full_and_filtered_graphs_match_the_shared_fixture(self):
        fixture = load('step-graph.json')
        data = collect_fixture(fixture)
        self.assertEqual(data['layout'].problems, [])
        for req, expected in {None: fixture['expect'], **fixture['filtered']}.items():
            with self.subTest(req=req):
                self.assertEqual(graph.build(data, req), expected)

    def test_cycles_and_their_dependents_are_listed_separately(self):
        fixture = load('step-graph.json')['cycles']
        data = collect_fixture(fixture)
        result = graph.build(data)
        self.assertEqual({key: result[key] for key in fixture['expect']}, fixture['expect'])
        self.assertEqual([node['step'] for node in result['nodes'] if node['wave'] is None], result['cycle'])
        with using('en'):
            output = graph.render(result, stepstate.evaluate(data)[1])
        self.assertIn('pg plan check', output)
        self.assertIn('[trapped]', output)

    def test_text_lists_each_overlap_and_caps_scope_paths(self):
        data = collect_fixture(load('step-graph.json'))
        with using('en'):
            output = graph.render(graph.build(data), stepstate.evaluate(data)[1])
        for text_fragment in ('Same-wave overlap', 'Active overlap', 'Potential cross-wave overlap',
                              '4 scope items in total', 'needs confirmation', 'Candidate', 'Action needed'):
            with self.subTest(text_fragment=text_fragment):
                self.assertIn(text_fragment, output)
        self.assertNotIn('build-box', output)


    def test_cli_resolves_filters_and_localizes_the_graph(self):
        fixture = load('step-graph.json')
        data = collect_fixture(fixture)
        cfg = '/plans/sample/config.json'
        patches = ExitStack()
        self.addCleanup(patches.close)
        project = SimpleNamespace(config='/plans/current/config.json')
        patches.enter_context(patch.object(cli.PS, 'find_project', return_value=project))
        mocks = patches.enter_context(patch.multiple(
            core, layouts=Mock(return_value=data['layout']), collect=Mock(return_value=data), load_config=DEFAULT))

        def pg(*args, lang='en', status=0):
            out, err = StringIO(), StringIO()
            with patch.dict(os.environ, PG_LANG=lang), redirect_stdout(out), redirect_stderr(err):
                try:
                    cli.main(args)
                except SystemExit as exit:
                    self.assertEqual(exit.code or 0, status, err.getvalue())
                else:
                    self.assertEqual(status, 0)
            return out.getvalue() if status == 0 else err.getvalue()

        for lang in ('en', 'zh'):
            self.assertEqual(json.loads(pg('graph', '--json', lang=lang)), fixture['expect'])
            mocks['load_config'].assert_called_with(project.config)
        for ref in ('foundation', 'Foundation', 'Base Work'):
            with self.subTest(ref=ref):
                filtered = pg('graph', '--req', ref, '--json', '--config', cfg)
                self.assertEqual(json.loads(filtered), fixture['filtered']['foundation'])
                mocks['load_config'].assert_called_with(cfg)
        for lang, phrases in (
            ('en', ('Dependency graph', 'Parallel steps', 'Independent steps', 'Wave 2', 'Prerequisite', 'Detailed')),
            ('zh', ('步骤依赖图', '并行步骤上限', '独立步骤', '第 2 波', '前置', '已细化')),
        ):
            with self.subTest(language=lang):
                output = pg('graph', lang=lang)
                self.assertTrue(all(phrase in output for phrase in phrases), output)
                self.assertIn('pg graph', pg('--help', lang=lang))
                self.assertIn('--req', pg('graph', '--help', lang=lang))
        filtered_text = pg('graph', '--req', 'Foundation', lang='zh')
        self.assertIn('筛选', filtered_text)
        self.assertNotIn('[publish]', filtered_text)
        self.assertIn('possible slugs: foundation', pg('graph', '--req', 'found', status=2))
        self.assertIn('--req', pg('graph', '--req', status=2))


if __name__ == '__main__':
    unittest.main()
