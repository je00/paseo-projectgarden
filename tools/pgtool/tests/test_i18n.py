import ast
from pathlib import Path
import re
from string import Formatter
import sys
import unittest

from harness import SRC

sys.path.insert(0, SRC)
from pgtool import bigfiles, hooks, quota  # noqa: E402
from pgtool.i18n import resolve, using  # noqa: E402


HAN = r'[\u3400-\u9fff]'


class LanguageResolution(unittest.TestCase):
    def test_precedence_and_fallback(self):
        for project, variables, expected in (
            ('en', {'PG_LANG': 'zh-CN', 'LC_ALL': 'en_US.UTF-8'}, 'zh'),
            ('zh', {'PG_LANG': 'C', 'LC_ALL': 'en_US.UTF-8'}, 'zh'),
            (None, {'LC_ALL': 'en', 'LC_MESSAGES': 'zh', 'LANG': 'zh'}, 'en'),
            (None, {'LC_ALL': 'POSIX', 'LC_MESSAGES': 'zh_TW.UTF-8', 'LANG': 'en'}, 'zh'),
            (None, {'LANG': 'ZH_cn.utf8'}, 'zh'),
            (None, {'LANG': 'ja_JP.UTF-8'}, 'en'),
            (None, {}, 'en'),
        ):
            with self.subTest(project=project, variables=variables):
                self.assertEqual(resolve(project, variables), expected)


class PublicMessages(unittest.TestCase):
    def test_quota_usage_in_both_languages(self):
        for language, prefix in (('en', 'Usage:'), ('zh', '用法：')):
            with self.subTest(language=language), using(language):
                with self.assertRaisesRegex(ValueError, '^' + prefix):
                    quota.main(['unexpected'])

    def test_file_and_hook_lists_use_terminal_punctuation(self):
        for language, separator in (('en', ', '), ('zh', '、')):
            with self.subTest(language=language), using(language):
                pair = separator.join(['first.png', 'second.png'])
                self.assertIn(pair, bigfiles.warn_text(['first.png', 'second.png']))
                self.assertIn(pair, hooks.describe(('sample', '.worktreeinclude', 'missing', ['first.png', 'second.png'])))


# These strings recognize existing records or define their on-disk representation.
FORMAT = {
    'inbox': {'事项', '答复'},
    'health_command': {'docs(plan): 登记主干代码健康提醒'},
    'health_reporting': {
        r' used | 超了预算| 换算后超了预算| exceeded budget| 用了 | reached | 耗时已达| exceeded its time limit'
        r'| 超过时长上限| 尚无当前版本| 没有这棵树| 没量到| has no .*? record for this version'
        r'| 尚未设置时长上限| has no time limit| 没定预算| did not record per-class CPU time| 适配器没量到单类 CPU 时长'
        r'| (?:test-to-code ratio |Count |Value )?(?:is |changed from |rose from |fell from |was removed)'
        r'| (?:测试代码行数比\s*|数量|数值)?(?:为 |从 |已移除)',
        r'(baseline (?:was relaxed without a reason:|loosened in)|metric definition changed (?:without a reason:|in)'
        r'|基线放宽没写理由：|指标定义改了没写理由：|在提交)\s*([0-9a-f]{10})',
        r'(?= → |[（(]新项|[（(]新出现| \(new entry)',
        r'^(?:Count|Value|数量|数值)$',
        r'\s+(?=[-+]?\d|[（(])',
        ' 单跑',
        '指标定义',
        '」改了指标定义。',
    },
    'cost': {r'审查|\breview'},
    'effort': {
        '方案未定', '高风险变更', '跨仓库或协议变更', '并发与时序', '规划或审查',
        '做法没定', '错了难收拾', '跨仓库或改约定', '有并发时序', '审查或负责人',
        r'(?:命中)?第\s*([1-5](?:\s*[、,，和]\s*[1-5])*)\s*问', '全否', '五问全否', '线',
    },
    'landfacts': {'上线', '打上线标记'},
    'reviewpatch': {
        'object %s\ntype commit\ntag review-%s\ntagger %s\n\n审查过：%s%s\n\npatch %s\nbranch %s\nfiles %s\nat %d\n',
    },
    'seats': {'线'},
    'layout': {
        '原始需求',
        '需求目标',
        '不做范围',
        '验收标准',
        '技术路线',
        '参考资料',
        '边界',
        '(?:待确认事项|Questions for Owner)[：:]?',
        '^(?:\\*\\*)?(?:待确认事项|Questions for Owner)(?:\\*\\*)?[：:](?:\\*\\*)?[ \\t]*(.*)$',
        '^(机器|machine)[:：]',
        '机器',
    },
    'parse': {
        '^合并\\s*`?([A-Za-z0-9._/-]+)',
        '规划',
        '当面规划',
        '复盘',
        '上线',
        '项目管理',
        '立项', '归类立项', '澄清', '细化', '分流', '消化', '同步冲突',
        '配上线方式', '配测试健康', '部署', '发布', '配部署方式', '配发布方式',
        '上线前查什么', '怎么上',
        '线',
    },
    'steps': {
        '探路：',
        '探路:',
        '前提全对、做法没变',
        r'^(?:(?:\*\*)?(?:探路结论|结论|总结)(?:\*\*)?[：:](?:\*\*)?)?',
        '验收标准',
        '(照|按|根据)[^。；\\n]{0,10}审查|审查[^。；\\n]{0,6}(补|改|点名|查出)|\\b(first|second|third|fourth|fifth)\\s+review\\b',
        '第\\s*([0-9]+|[一二三四五六七八九十]+)\\s*轮',
        '一二三四五六七八九十',
        '十',
        '审查',
    },
}


def syntax(path):
    return ast.parse(path.read_text(encoding='utf-8'), filename=str(path))


def strings(tree):
    docstrings = {id(node.body[0].value) for node in ast.walk(tree)
                  if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
                  and ast.get_docstring(node, clean=False) is not None}
    return [node.value for node in ast.walk(tree) if isinstance(node, ast.Constant)
            and isinstance(node.value, str) and id(node) not in docstrings]


class CatalogStructure(unittest.TestCase):
    def test_pending_runtime_literals(self):
        package = Path(SRC) / 'pgtool'
        remaining = {}
        for path in package.glob('*.py'):
            count = sum(bool(re.search(HAN, value)) and value not in FORMAT.get(path.stem, ())
                        for value in strings(syntax(path)))
            if count:
                remaining[path.stem] = count
        self.assertEqual(remaining, {})

    def test_catalogs_match_source_and_placeholders(self):
        package = Path(SRC) / 'pgtool'
        for path in sorted((package / 'locale_zh').glob('*.py')):
            if path.stem == '__init__':
                continue
            source = syntax(package / (path.stem + '.py'))
            literals = set(strings(source))
            if path.stem == 'cli':
                literals.update(strings(syntax(package / 'i18n' / 'help.py')))
            dictionary = next(node.value for node in syntax(path).body if isinstance(node, ast.Assign))
            keys = [ast.literal_eval(key) for key in dictionary.keys]
            translations = ast.literal_eval(dictionary)
            with self.subTest(module=path.stem):
                self.assertCountEqual(keys, translations.keys())
                self.assertFalse(translations.keys() - literals)
                for node in ast.walk(source):
                    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name) or not node.args:
                        continue
                    operands = node.args[1:3] if node.func.id == 'tn' else node.args[:1] if node.func.id in ('t', 'legacy') else ()
                    for operand in operands:
                        if isinstance(operand, ast.Constant) and isinstance(operand.value, str):
                            self.assertIn(operand.value, translations)
                for key, value in translations.items():
                    fields = lambda text: {field for _, field, _, _ in Formatter().parse(text) if field is not None and field.isascii() and field.isidentifier()}
                    self.assertEqual(fields(key), fields(value), key)
