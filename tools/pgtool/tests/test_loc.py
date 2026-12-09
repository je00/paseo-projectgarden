import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from harness import SRC

sys.path.insert(0, SRC)
from pgtool import githistory as history  # noqa: E402


class LinesOfCode(unittest.TestCase):
    def test_language_and_test_paths(self):
        fixture = Path(__file__).resolve().parents[3] / 'spec/fixtures/loc-counts.json'
        paths = json.loads(fixture.read_text(encoding='utf-8'))
        rows = '\n'.join(f'HEAD:{path}:1' for group in paths.values() for path in group)
        with patch.object(history, 'git', return_value=rows):
            counts = history.loc_at('.', 'HEAD')
        self.assertEqual(counts, {kind: len(paths[kind]) for kind in ('code', 'test', 'doc')})

    def test_curve_recounts_old_cache_for_javascript_repository(self):
        sha = 'a' * 40
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory) / 'loc.json'
            cache.write_text(json.dumps({sha: {'doc': 0, 'code': 0, 'test': 0}}), encoding='utf-8')
            repos = {'app': {'dir': directory, 'main': 'main'}}
            # git log and git grep report a checkout with only one JavaScript line.
            with patch.object(history, 'git', side_effect=[f'{sha} 1000', f'{sha}:app.js:1', f'{sha} 1000']):
                self.assertEqual(history.loc_series(repos, 1001, str(cache))[-1]['code'], 1)
                self.assertEqual(history.loc_series(repos, 1001, str(cache))[-1]['code'], 1)
