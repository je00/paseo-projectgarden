# -*- coding: utf-8 -*-
"""测试时长历史的回填、幂等更新和自然日序列。"""
import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from test_spec import load


class TestDuration(unittest.TestCase):
    def test_只保存合格实测_已有比例保留_重叠点撤回(self):
        from pgtool import testduration as T
        c = load('test-duration.json')['import']
        actual = T.merge_points(c['previous'], c['repo'], c['main'], c['runs'], c['ratios'])
        self.assertEqual(actual, c['expect'])
        self.assertEqual(T.merge_points(actual, c['repo'], c['main'], c['runs'], c['ratios']), actual)

    def test_当前套按本地日期取最后一个主干点并填空白天(self):
        from pgtool import testduration as T
        c = load('test-duration.json')['series']
        zone = ZoneInfo(c['zone'])
        date_of = lambda ts: datetime.fromtimestamp(ts, zone).date()  # noqa: E731
        self.assertEqual(T.daily_series(c['points'], c['suites'], c['now'], date_of), c['expect'])
