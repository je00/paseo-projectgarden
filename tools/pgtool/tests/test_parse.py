# -*- coding: utf-8 -*-
"""Git 标题、会话名、秘密扫描和范围显示的纯文本认法。"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src'))
from pgtool import parse as P  # noqa: E402


class MergedBranch(unittest.TestCase):
    def test_认得出的合并标题(self):
        for subj, want in [
            ("Merge branch 'feat-x'", 'feat-x'),
            ("Merge branch 'feat-x' into main", 'feat-x'),
            ("Merge remote-tracking branch 'origin/feat-x'", 'feat-x'),
            ('Merge pull request #12 from someone/feat-x', 'feat-x'),
            ('Merge feat-x', 'feat-x'),                  # 旧 ship 写法，只为读历史
            ("Merge branch 'tag'", 'tag'),
            ('合并 `feat-x`：说明', 'feat-x'),             # 旧中文写法
        ]:
            self.assertEqual(P.merged_branch(subj), want, subj)

    def test_同步主干和普通提交不算(self):
        for subj in ["Merge branch 'main'", "Merge remote-tracking branch 'origin/main'", "Merge branch 'master'",
                     "Merge remote-tracking branch 'upstream/main'", "Merge tag 'v9'", "Merge commit 'abc'",
                     'Merge tags x and y', 'Merge commits x and y', 'Merge pull request', 'Merge remote-tracking',
                     'feat(x): 加个功能', 'Merged something']:
            self.assertIsNone(P.merged_branch(subj), subj)

    def test_自定义主干同步不算(self):
        for subj in ("Merge branch 'trunk'", "Merge remote-tracking branch 'partner/trunk'", 'Merge trunk'):
            self.assertIsNone(P.merged_branch(subj, mains=P.MAINS | {'trunk'}), subj)


class Lines(unittest.TestCase):
    def test_线名(self):
        self.assertEqual(P.line_key('登录线｜L3 修登录'), '登录')
        self.assertEqual(P.line_key('主线'), '主线')

    def test_会话名带项目名(self):
        # 会话名写「<项目> <线名>」：先去掉开头的项目名（写全，或项目名开头的一段），再去掉「线」
        for name, project, key in (('商城 登录线', '商城', '登录'), ('商城 登录线', '商城开发', '登录'), ('Shop 主线', 'shop', '主线'),
                                   ('商城 门户资源线｜在写', '商城开发', '门户资源'),
                                   ('商城 规划｜当面规划', ' 商城 ', '规划'), ('商城 部署', ' 商城', '部署'),
                                   ('Demo App Fix login', 'Demo App ', 'Fix login'),
                                   ('项目管理', '项目管理', '项目管理'), ('运维', '商城', '运维'),          # 全机只有一个的角色不带前缀
                                   ('调研 登录线', '商城', '调研 登录')):                                   # 别的开头不去
            self.assertEqual(P.line_key(name, project), key, name)
        self.assertEqual(P.line_key('商城 登录线'), '商城 登录')                               # 不给项目名照旧



class Secrets(unittest.TestCase):
    def test_计划新加的行里像秘密的(self):
        from pgtool import parse as P
        k = lambda *a: ''.join(a)                     # 拆开写：别让扫秘密的工具把测试当成秘密
        for line, hit in [(k('-----BEGIN OPENSSH ', 'PRIVATE KEY-----'), True), (k('Pass', 'word: ', 'hunter2hunter2'), True),
                          (k('api', '_key=', 'A' * 20), True), (k('gh', 'p_', 'a' * 36), True), (k('sk', '-ant-', 'b' * 40), True),
                          (k('0123abcd', '-0123-4567-89ab-', '0123456789ab'), True), (k('AK', 'IA', 'A' * 16), True),
                          ('登录页换新样式。分支 `login-ui`', False), ('令牌在密码管理器里', False), ('bypass=abcdefghijklmnop', False),
                          ('token 过期了重新登录', False)]:
            diff = '+++ b/steps/login.md\n@@ -3,0 +4,2 @@\n+第一行\n+%s\n' % line
            self.assertEqual(bool(P.secrets_added(diff)), hit, line)
        self.assertEqual(P.secrets_added('+++ b/steps/login.md\n@@ -3,0 +4,2 @@\n+第一行\n+%s\n' % k('to', 'ken=', 'abcd1234efgh5678')),
                         [('steps/login.md', 5, 'token=…')])
        # 挪动不扫：同一份 diff 里删掉的行原样有这段（收口挪进 done/）
        tok = k('to', 'ken=', 'abcd1234efgh5678')
        moved = ('--- a/steps/login.md\n+++ b/steps/login.md\n@@ -4 +3,0 @@\n-| A1 登录 | 用 %s 试 |  |\n'
                 '--- a/steps/done/login.md\n+++ b/steps/done/login.md\n@@ -0,0 +1 @@\n+| 1 | 登录 | 用 %s 试 |  | 2026-11-18 | A1 |\n' % (tok, tok))
        self.assertEqual(P.secrets_added(moved), [])
        self.assertTrue(P.secrets_added(moved.replace('+| 1 | 登录 | 用 %s' % tok, '+| 1 | 登录 | 用 %s' % tok.replace('abcd', 'zzzz'))))


if __name__ == '__main__':
    unittest.main()


class ScopeText(unittest.TestCase):
    def test_文件不加斜杠_目录加(self):
        t = lambda path, **kw: P.scope_text(('app', path), {'app': 'app', 'ops': '运维'}, 'app', **kw)
        self.assertEqual(t('README.md'), 'README.md')                      # 看着像文件（有扩展名）
        self.assertEqual(t('web/login/remember.ts'), 'web/login/remember.ts')
        self.assertEqual(t('web/login'), 'web/login/')
        self.assertEqual(t('.github'), '.github/')                          # 点开头的是目录名
        self.assertEqual(t('Makefile', is_file=lambda rp, p: True), 'Makefile')         # 仓库里查得到是文件的，照仓库
        self.assertEqual(t('v1.2', is_file=lambda rp, p: False), 'v1.2/')
        self.assertEqual(t(''), '（整个仓库）')
        self.assertEqual(P.scope_text(('ops', 'keys.txt'), {'ops': '运维'}, 'app'), '运维 keys.txt')
