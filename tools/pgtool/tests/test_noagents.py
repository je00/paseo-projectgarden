# -*- coding: utf-8 -*-
"""测试不调真的代理命令：临时项目默认 agents: []，读数据时不去找代理；PATH 最前面（harness 的替身目录）放一个调用就记下、报错的
假 claude，哪个测试调了它，close() 报错。要测代理那段的，用 Project.fake_claude 换成吐给定会话的假命令。"""
import json
import os
import unittest

from harness import Project


def files_named(top, name):
    return [os.path.join(d, name) for d, _, fs in os.walk(top) if name in fs]


class NoAgents(unittest.TestCase):
    def test_取分组数据_临时目录里没有_claude_json(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        with open(p.plan_path('config.json'), encoding='utf-8') as f:
            self.assertEqual(json.load(f).get('agents'), [])                                   # 临时项目默认不接代理
        p.pg('groups', '--layers', check=True)
        self.assertEqual(files_named(p.tmp, '.claude.json'), [])
        self.assertEqual(p.stub_calls(), [])

    def test_调了假_claude_close_报错(self):
        p = Project()
        r = p.run(['claude', 'agents', '--json'])
        self.assertNotEqual(r.returncode, 0)                                                   # 假的：一调就报错
        self.assertEqual(p.stub_calls(), [['claude', 'agents', '--json']])
        with self.assertRaises(AssertionError) as e:
            p.close()
        self.assertIn('claude agents --json', str(e.exception))
        self.assertFalse(os.path.exists(p.tmp))                                                 # 报错之前目录照样删

    def test_接了代理没装假命令_也是假_claude_读不到(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        p.config(agents=['claude'])
        code = ('import json\nfrom pgtool import core as C, agents as A\nimport time\nC.load_config(%r)\n'
                'print(json.dumps(A.sessions(C.CFG["agents"], time.time(), C.ROOT)))') % p.plan_path('config.json')
        self.assertEqual(json.loads(p.py(code, check=True).stdout), [[], ['claude']])
        p.allow_stub('claude')                                                                   # 这个测试就是要它被调

    def test_代理那段用假命令(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout()
        p.config(agents=['claude'])
        p.fake_claude([{'sessionId': 's1', 'name': '测试项目 测试线', 'status': 'busy', 'cwd': p.root},
                       {'sessionId': 's2', 'name': '别的项目', 'status': 'idle', 'cwd': p.tmp + '/elsewhere'}])
        code = ('import json\nfrom pgtool import core as C, agents as A\nimport time\nC.load_config(%r)\n'
                'got, missing = A.sessions(C.CFG["agents"], time.time(), C.ROOT)\n'
                'print(json.dumps([[r["name"], r["busy"]] for r in got] + [missing], ensure_ascii=False))') % p.plan_path('config.json')
        self.assertEqual(json.loads(p.py(code, check=True).stdout), [['测试项目 测试线', True], []])
        self.assertEqual(files_named(p.tmp, '.claude.json'), [])


if __name__ == '__main__':
    unittest.main()
