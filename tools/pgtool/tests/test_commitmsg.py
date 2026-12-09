# -*- coding: utf-8 -*-
"""提交说明检查（pg hook commit-msg，技能 commit-style）。"""
import contextlib
import io
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src'))
from pgtool import commitmsg  # noqa: E402


def check(text, *flags):
    with tempfile.NamedTemporaryFile('w', suffix='.txt', delete=False, encoding='utf-8') as f:
        f.write(text)
    try:
        with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
            return commitmsg.main([f.name] + list(flags))
    finally:
        os.unlink(f.name)


class CommitMsg(unittest.TestCase):
    def test_提交说明的检查结果(self):
        for msg, flags, code in (
            ('feat(board): 看板认新的合并写法\n\n为什么改。\n\nStep: A1\nRequested-by: Owner「原话」\n', (), 0),
            ('refactor!: 改名\n\nBREAKING CHANGE: 旧名不认了\n', (), 0),
            ('改(x): 旧写法\n', (), 1),
            ('Feat: 大写类型\n', (), 1),
            ('feat：全角冒号\n', (), 1),
            ('feat(x): 标题\n正文没空行\n', (), 1),
            ('feat(x): ' + '长' * 80 + '\n', (), 1),
            ('feat(x): 好标题\n\nstep: A1\n', (), 1),
            ('改(x): 旧写法\n', ('--warn',), 0),
            ("Merge branch 'feat-x'\n", (), 0),
            ('Revert "feat(x): 某事"\n', (), 0),
            ('fixup! feat(x): 某事\n', (), 0),
            ('# 注释\nfix(x): 修好\n# ------------------------ >8 ------------------------\n乱写\n', (), 0),
        ):
            with self.subTest(message=msg, flags=flags):
                self.assertEqual(check(msg, *flags), code)


if __name__ == '__main__':
    unittest.main()
