# -*- coding: utf-8 -*-
"""合并事件的跨仓归属、去重和时间窗口。"""
from datetime import datetime, timezone
import unittest

from test_spec import load
from pgtool import githistory as G


class MergeEvents(unittest.TestCase):
    def test_跨仓齐合与最新非空合并(self):
        case = load('merge-events.json')
        repos = {name: [G.Merge(short=m['sha'], **m) for m in rows] for name, rows in case['repos'].items()}
        steps = [(name, [tuple(b) for b in branches]) for name, branches in case['steps']]
        events = G.merge_events(repos, steps)
        self.assertCountEqual([list(m) for m in events], case['expect']['steps'])
        date_of = lambda ts: datetime.fromtimestamp(ts, timezone.utc).date()  # noqa: E731
        self.assertEqual([list(day) for day in G.merge_days(events, case['now'], date_of)], case['expect']['days'])
        weeks = G.merge_weeks(events, case['now'])
        self.assertEqual({k: len(w.steps) for k, w in weeks.items()}, case['expect']['weeks'])
