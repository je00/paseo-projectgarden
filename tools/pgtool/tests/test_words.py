# -*- coding: utf-8 -*-
"""状态词表及命令输出。"""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
import sys
import unittest
from unittest.mock import patch
from pathlib import Path

from harness import SRC
sys.path.insert(0, SRC)
from pgtool import cli, words as W

FIXTURES = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout'


class Table(unittest.TestCase):
    def test_状态和记号的词表覆盖推状态样例(self):
        cases = json.loads((FIXTURES / 'states.json').read_text(encoding='utf-8'))['cases']
        cells = {cell for c in cases for cell, _ in c['expect']['steps'].values()}
        marks = {mark for c in cases for _, mark in c['expect']['steps'].values() if mark}
        states = {s for c in cases for s in c['expect'].get('reqs', {}).values()}
        for group, keys in (('step', cells), ('mark', marks), ('req', states)):
            self.assertEqual(set(W.of(group)), keys)
        self.assertEqual(set(W.STEP_CELLS), cells - {'candidate'})
        self.assertEqual(len(W.STEP_CELLS), 6)
        self.assertEqual(len(W.step_cells(no_deploy=True)), 4)
        self.assertEqual(len(W.PROGRESS_MARKS), 8)
        self.assertEqual(len(W.REQ_STATES), 4)

    def test_pg_words打出两层(self):
        for language, headings in (
            ('en', ('Board terminology', 'Agent-facing terminology',
                    'Registered (', 'Detailed (', 'Started (', 'Merged (', 'Deployed (', 'Released (', 'Completed', 'Session idle (')),
            ('zh', ('看板展示用语', '给代理看',
                    '已登记（', '已细化（', '已开工（', '已合并（', '已部署（', '已发布（', '已完成', '会话空闲（',
                    *(w for _, _, _, w in W.rows()))),
        ):
            with self.subTest(language=language):
                output = StringIO()
                with patch.dict(os.environ, PG_LANG=language), redirect_stdout(output), self.assertRaises(SystemExit) as exit_status:
                    cli.main(['words'])
                self.assertIn(exit_status.exception.code, (None, 0))
                for heading in headings:
                    self.assertIn(heading, output.getvalue())
                if language == 'en':
                    self.assertNotRegex(output.getvalue(), r'[\u3400-\u9fff]')


if __name__ == '__main__':
    unittest.main()
