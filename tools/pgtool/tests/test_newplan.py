# -*- coding: utf-8 -*-
"""pg init 从新布局开始。"""
import os
import unittest

from harness import Project


class NewPlan(unittest.TestCase):
    def test_起空计划并登记步(self):
        p = Project()
        self.addCleanup(p.close)
        p.pg('init', '--name', '测试项目', '--hooks', check=True)
        p.config(agents=[])
        self.assertTrue(os.path.isfile(p.plan_path('PLAN.md')))
        self.assertFalse(os.path.exists(p.plan_path('inbox')))
        self.assertFalse(os.path.exists(p.path('规划.md')))
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, '')
        p.pg('plan', 'check', check=True)
        p.pg('step', 'add', 'typo', '修错字', '--fix', '--difficulty', 'easy', '--type', 'docs', '--hit', '0',
             '--scope', 'README.md', check=True)
        self.assertTrue(os.path.isfile(p.plan_path('steps/typo.md')))
