# -*- coding: utf-8 -*-
"""pg check 分段（spec「检查分段」）在临时项目里真跑：一个仓库三段，「格式」每次跑，「服务端测试」改到 server/ 才跑，
「网页测试」改到 web/ 才跑；各段的命令照 ctl/ 下的记号文件决定红不红。"""
import json
import os
from pathlib import Path
import unittest

from harness import Project

STAGE = 'n=0; while [ $n -lt %(lines)d ]; do echo "%(name)s 第 $n 行"; n=$((n+1)); done; [ -f %(ctl)s/%(name)s ] && { echo "%(name)s 没过"; exit 3; }; exit 0'


class Stages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p = cls.p = Project()
        cls.addClassCleanup(p.close)
        cls.ctl = os.path.join(p.tmp, 'ctl')
        os.makedirs(cls.ctl)
        p.init_layout()
        run = lambda name, lines=3: STAGE % {'name': name, 'lines': lines, 'ctl': cls.ctl}
        p.config(check=[{'name': '格式', 'run': run('格式')},
                        {'name': '服务端测试', 'run': run('服务端测试', 100), 'paths': ['server/']},
                        {'name': '网页测试', 'run': run('网页测试'), 'paths': ['web/']}])

    def branch(self, name, *files):
        p = self.p
        wt = os.path.join(p.tmp, 'wt-' + name)
        p.git(p.root, 'worktree', 'add', '-q', '-b', name, wt, 'origin/main')
        for f in files:
            p.commit(wt, f, '改\n', 'feat: 改 %s' % f)
        return wt

    def red(self, name):
        open(os.path.join(self.ctl, name), 'w').close()
        self.addCleanup(os.remove, os.path.join(self.ctl, name))

    def test_只改了网页的跑两段跳一段_最后一行汇总_留凭证(self):
        p = self.p
        wt = self.branch('web-only', 'web/app.js')
        r = p.pg('check', cwd=wt)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        lines = r.stdout.strip().split('\n')
        self.assertRegex(lines[1], r'^  格式 …… 过（[0-9.]+ 秒）$')
        self.assertRegex(lines[2], r'^  服务端测试 …… 没碰到，跳过（改到 server/ 才跑）$')
        self.assertRegex(lines[3], r'^  网页测试 …… 过')
        self.assertNotIn('第 0 行', r.stdout)                   # 过了的段不打输出
        self.assertRegex(lines[-1], r'^pg check：2 段过、0 段红、1 段跳过、0 段查过，共 [0-9.]+ 秒$')
        self.assertIn('留了凭证', r.stdout)
        self.assertTrue(p.git(p.root, 'rev-parse', '-q', '--verify', 'refs/checks/' + p.head(wt), check=False).stdout.strip())

    def test_红了接着跑完_只打红的段的末尾_说日志在哪_不留凭证(self):
        p = self.p
        wt = self.branch('both', 'server/main.go', 'web/app.js')
        self.red('服务端测试')
        r = p.pg('check', cwd=wt)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn('服务端测试 …… 红', r.stdout)
        self.assertIn('网页测试 …… 过', r.stdout)                # 红了后面的照跑
        self.assertIn('服务端测试 没过', r.stdout)
        self.assertIn('服务端测试 第 99 行', r.stdout)
        self.assertNotIn('服务端测试 第 10 行', r.stdout)       # 只留末尾 40 行
        log = next(l.split('：', 1)[1] for l in r.stdout.splitlines() if '完整输出：' in l)
        with open(log, encoding='utf-8') as f:
            self.assertIn('服务端测试 第 0 行', f.read())
        self.assertRegex(r.stderr.strip().split('\n')[-1], r'^pg check：2 段过、1 段红、0 段跳过、0 段查过，共 .*检查没过')
        self.assertNotEqual(p.git(p.root, 'rev-parse', '-q', '--verify', 'refs/checks/' + p.head(wt), check=False).returncode, 0)

    def test_没提交的新文件也算_all_全跑(self):
        p = self.p
        wt = self.branch('fresh')
        p.write('server/new.go', '新\n', root=wt)
        r = p.pg('check', '--force', cwd=wt, check=True)
        self.assertIn('服务端测试 …… 过', r.stdout)
        self.assertIn('网页测试 …… 没碰到', r.stdout)
        r = p.pg('check', '--all', '--force', cwd=wt, check=True)
        self.assertIn('网页测试 …… 过', r.stdout)
        self.assertIn('3 段过、0 段红、0 段跳过', r.stdout)

    def test_一段跑得久_每分钟打一行(self):
        p = self.p
        wt = self.branch('slow', 'web/slow.js')
        self.addCleanup(p.write_config, json.loads(Path(p.plan_path('config.json')).read_text()))
        p.config(check=[{'name': '慢的', 'run': 'echo 编译到第 7 个包; sleep 1'}])
        r = p.pg('check', '--force', cwd=wt, env={'PG_LAND_TICK_SECONDS': '0.3', 'PG_CONFIG': p.plan_path('config.json')})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r'  还在跑「慢的」：[0-9.]+ 分钟了，日志最新一行：编译到第 7 个包\n')
        self.assertRegex(r.stdout, r'\n  慢的 …… 过（[0-9.]+ 秒）\n')

    def test_land_deploy_check_的帮助说清几步_配置键_退出码(self):
        for cmd, words in (('land', ('merge_runs_check', 'depends_on', 'land_wait_minutes', 'review_paths')),
                           ('deploy', ('repos[].deploy', '--mark', '"with"')),
                           ('check', ('repos[].check', 'paths', '--force'))):
            r = self.p.pg(cmd, '--help')
            self.assertEqual(r.returncode, 0, r.stderr)
            for w in words + ('退出码', '1.', '2.'):
                self.assertIn(w, r.stdout, cmd)

    def test_写错了一段也不跑(self):
        p = self.p
        self.addCleanup(p.write_config, json.loads(Path(p.plan_path('config.json')).read_text()))
        p.config(check=[{'name': '格式', 'run': 'touch %s/ran' % self.ctl}, {'name': '格式', 'run': 'true', 'paths': ['../x']}])
        r = p.pg('check', '--force')
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('重名', r.stderr)
        self.assertIn("'../x'", r.stderr)
        self.assertFalse(os.path.exists(os.path.join(self.ctl, 'ran')))


if __name__ == '__main__':
    unittest.main()
