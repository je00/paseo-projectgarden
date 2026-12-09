# -*- coding: utf-8 -*-
"""pg health 的离线实测：临时仓库定义指标和基线，跑命令核对输出和退出码（见 harness.py）。
比较、放宽、路径模式这些认法的逐条样例在 spec/fixtures/health-*.json（test_spec.py 跑），这里只测命令把它们接起来。"""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

from harness import Project
from test_spec import load, pick

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src'))
from pgtool import health_times as T  # noqa: E402

BIG = {'id': 'big', 'count': {'lines': {'files': ['**/*.py']}}, 'worse': 'bigger', 'new_max': 5, 'grow': 0.5}
RATIO = {'id': 'ratio', 'count': {'ratio': {'packages': ['pkg'], 'files': ['**/*.py'], 'tests': ['**/tests/**'],
                                         'exclude': ['**/ignored.py']}}, 'worse': 'bigger', 'grow': 0.1}
L = lambda n: ''.join('x = %d\n' % i for i in range(n))


class HealthContract(unittest.TestCase):
    def test_档位统一从策略读(self):
        example = load('health-outlet.json')
        p = Project()
        self.addCleanup(p.close)
        p.write('.health.json', json.dumps(example['config']))
        for rel, body in example['files'].items():
            p.write(rel, body)
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-qm', 'ci: 定义指标')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        for case in example['cases']:
            with self.subTest(policy=case['policy']):
                p.write('policy.json', json.dumps(case['policy']))
                result = p.pg('health', '--policy', 'policy.json', '--json', 'result.json', env={'PG_LANG': case.get('lang', 'zh')})
                self.assertEqual(result.returncode, case['code'], result.stderr)
                self.assertEqual(result.stdout.splitlines(), case['lines'])
                if 'json' in case:
                    with open(os.path.join(p.root, 'result.json'), encoding='utf-8') as f:
                        got = json.load(f)
                    self.assertEqual(pick(got, case['json']), case['json'])
                    self.assertFalse({'mode', 'gates'} & got.keys())
                    self.assertCountEqual(got['groups'][0], example['group_fields'])
                    self.assertFalse({'mode'} & got['groups'][0]['metrics'][0].keys())


class Base(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)

    def write_definition(self, metrics, **group):
        self.p.write('.health.json', json.dumps({'groups': [
            dict({'name': 'arch', 'baseline': 'tools/arch-baseline.json'}, metrics=metrics, **group)]}))

    def set_levels(self, levels):
        policy = {'arch': {'enabled': True, 'levels': levels}}
        self.p.write('health-policy.json', json.dumps(policy), root=self.p.tmp)

    def setup_health(self, metrics, baseline=None, files=None, push=True, levels=None):
        p = self.p
        self.write_definition(metrics)
        self.set_levels({m['id']: 'block' for m in metrics} if levels is None else levels)
        if baseline is not None:
            self.baseline(baseline)
        for rel, text in (files or {}).items():
            p.write(rel, text)
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', 'ci: 定义指标')
        if push:
            p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')

    def baseline(self, b):
        self.p.write('tools/arch-baseline.json', json.dumps(b, indent=1, sort_keys=True) + '\n')

    def commit(self, msg, files=None, baseline=None):
        p = self.p
        for rel, text in (files or {}).items():
            p.write(rel, text)
        if baseline is not None:
            self.baseline(baseline)
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', msg)

    def health(self, *args, **kw):
        return self.p.pg('health', '--policy', os.path.join(self.p.tmp, 'health-policy.json'), *args, **kw)

    def lines(self, r, prefix):
        return [l for l in r.stdout.splitlines() if l.startswith(prefix)]


class Outlet(Base):
    def test_过了退出码0(self):
        self.setup_health([BIG], {}, {'a.py': L(3)})
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.lines(r, 'red:'), [])
        self.assertIn('arch：通过', r.stdout)

    def test_新文件超上限红_退出码1(self):
        self.setup_health([BIG], {}, {'a.py': L(6), 'b.py': L(5)})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        red = self.lines(r, 'red:')
        self.assertEqual(len(red), 1, red)
        self.assertTrue(red[0].startswith('red: arch/big a.py 为 6'), red)
        self.assertIn('arch：拦截 1 处，提醒 0 条', r.stdout)

    def test_登记的项涨过比例红_变小提示能收紧(self):
        self.setup_health([BIG], {'big': {'a.py': 10, 'b.py': 10}}, {'a.py': L(16), 'b.py': L(8)})
        r = self.health()
        self.assertEqual(r.returncode, 1)
        self.assertTrue(self.lines(r, 'red:')[0].startswith('red: arch/big a.py 从 10 增至 16'), r.stdout)
        self.assertIn('note: can tighten: arch/big b.py 10 → 8', r.stdout)

    def test_红行带上配置的提示(self):
        self.setup_health([dict(BIG, hint='拆成几个文件')], {}, {'a.py': L(6)})
        self.assertIn('拆成几个文件', self.lines(self.health(), 'red:')[0])

    def test_比值和名单接得上(self):
        sleeps = {'id': 'sleeps', 'count': {'regex': {'pattern': r'time\.sleep\(', 'unless': '# wait: ', 'files': ['**/*.py']}},
                  'worse': 'longer'}
        self.setup_health([RATIO, sleeps], {'ratio': {'pkg': 1.0}, 'sleeps': 1},
                        {'pkg/m.py': L(10), 'pkg/tests/t.py': L(9) + 'time.sleep(1)\n',
                         'pkg/tests/u.py': 'time.sleep(2)\ntime.sleep(3)  # wait: 等子进程\n'})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout)
        red = self.lines(r, 'red:')
        self.assertEqual(len(red), 2, red)
        self.assertTrue(any(l.startswith('red: arch/ratio pkg 测试代码行数比 从 1.0 增至 1.2') for l in red), red)
        self.assertTrue(any(l.startswith('red: arch/sleeps 数量从 1 项增至 2 项') and 'pkg/tests/t.py:10' in l for l in red), red)

    def test_自定义比值按当前文件规则量分叉点(self):
        test = 'pkg/tests/test with space.py'
        code = 'pkg/m.py'
        self.setup_health([RATIO], {'ratio': {'pkg': 1.0}},
                          {code: L(20), test: L(20).rstrip('\n'), 'pkg/tests/ignored.py': L(100)})
        self.p.git(self.p.root, 'checkout', '-qb', 'feat')
        self.commit('refactor: 缩短代码和测试', {code: L(10), test: L(19)})
        result = self.health()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        draft = self.health('arch', '--draft')
        self.assertEqual(json.loads(draft.stdout), {'ratio': {'pkg': 1.9}})

        self.set_levels({'ratio': 'warn'})
        result = self.health('--base', 'missing-main')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('测试行 19，', self.lines(result, 'warn: arch/ratio')[0])

        self.set_levels({'ratio': 'block'})
        self.commit('test: 增加测试行', {test: L(21)})
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('测试行 20 → 21', result.stdout)


class Measured(Base):
    def test_提醒脚本失败和写错的键都不拦截(self):
        cmd = {'id': 'cycles', 'count': {'cmd': 'echo oops >&2; exit 3'}, 'worse': 'longer'}
        self.setup_health([BIG, cmd, dict(BIG, id='typo', files=[])], {}, {'a.py': L(3)},
                          levels={'big': 'block', 'cycles': 'warn', 'typo': 'warn'})
        result = self.health()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('oops', self.lines(result, 'warn: arch/cycles 没量到')[0])
        self.assertIn('不认的键 files', self.lines(result, 'warn: arch/typo 没量到')[0])
        self.set_levels({'cycles': 'block', 'typo': 'warn'})
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('oops', self.lines(result, 'red: arch/cycles 没量到')[0])

    def test_命令里写null的项打note(self):
        cmd = {'id': 'times', 'count': {'cmd': 'echo \'{"a": 1, "b": null}\''}, 'worse': 'bigger'}
        self.setup_health([cmd], {'times': {'a': 1, 'b': 1}})
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.lines(r, 'note: not measured:'), ['note: not measured: arch/times b'])


class Policy(Base):
    def test_没接入没有档位不读配置不运行数法(self):
        cmd = dict(BIG, count={'cmd': 'touch marker && printf "{}"'})
        self.setup_health([cmd], {}, levels={'big': 'off'})
        for result in (self.health(), self.p.pg('health')):
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, '', ''))
        self.assertFalse(os.path.exists(self.p.path('marker')))
        self.p.write('.health.json', '{')
        result = self.health()
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, '', ''))

    def test_整份定义读不了按是否有拦截档处理(self):
        self.setup_health([BIG], {})
        self.p.write('.health.json', '{')
        for level, code in [('warn', 0), ('block', 2)]:
            with self.subTest(level=level):
                self.set_levels({'big': level})
                r = self.health()
                self.assertEqual(r.returncode, code, r.stdout + r.stderr)
                self.assertIn('不是合法的 JSON', r.stdout + r.stderr)
                self.assertEqual(len(r.stdout.splitlines()), 0 if code else 1)

    def test_删指标按各自的档处理(self):
        mids = {'red': 'block', 'alert': 'warn', 'silent': 'off'}
        self.setup_health([dict(BIG, id=mid) for mid in mids], {}, levels=mids)
        self.p.git(self.p.root, 'checkout', '-qb', 'remove-metrics')
        self.write_definition([])
        self.commit('ci: 撤去指标定义')
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertTrue(self.lines(r, 'red: arch/red 已在项目设置中开启（拦截）'))
        self.assertTrue(self.lines(r, 'warn: arch/alert 已在项目设置中开启（提醒）'))
        self.assertNotIn('silent', r.stdout)

    def test_缺少定义文件时有档位才报告(self):
        self.set_levels({})
        r = self.health()
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, '', ''))
        self.set_levels({'big': 'block'})
        r = self.health()
        self.assertEqual(r.returncode, 1)
        self.assertIn('red: arch/big 已在项目设置中开启（拦截）', r.stdout)


class Reasons(Base):
    def branch(self):
        self.p.git(self.p.root, 'checkout', '-q', '-b', 'feat')

    def test_提醒指标放宽不拦同组的拦截档(self):
        levels = {'big': 'block', 'slow': 'warn'}
        self.setup_health([BIG, dict(BIG, id='slow')], {'big': {'a.py': 8}, 'slow': {'a.py': 8}},
                          {'a.py': L(8)}, levels=levels)
        self.branch()
        self.commit('ci: 放宽提醒的基线', baseline={'big': {'a.py': 8}, 'slow': {'a.py': 9}})
        for levels in (levels, {'slow': 'warn'}):
            self.set_levels(levels)
            result = self.health()
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertTrue(self.lines(result, 'warn: arch/slow 在提交'))

    def test_改拦截指标的定义需要在当次提交写理由(self):
        self.setup_health([BIG], {})
        self.branch()
        self.write_definition([dict(BIG, title='大小', hint='拆文件')], title='架构')
        self.commit('docs: 改显示词')
        self.assertEqual(self.health().returncode, 0)
        self.write_definition([dict(BIG, new_max=12)])
        self.commit('ci: 改文件上限')
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertTrue(self.lines(result, 'red: arch/big 在提交'))
        self.p.git(self.p.root, 'commit', '-q', '--amend', '--no-verify',
                   '-m', 'ci: 改文件上限\n\narch-baseline: 统一文件界限')
        self.assertEqual(self.health().returncode, 0)

    def test_组基线路径和上游也需要理由(self):
        self.setup_health([BIG], {})
        self.branch()
        self.write_definition([BIG], baseline='other.json')
        self.p.write('other.json', '{}')
        self.commit('ci: 挪基线')
        self.p.git(self.p.root, 'tag', 'v1.0', 'origin/main')
        with open(self.p.path('.health.json'), encoding='utf-8') as f:
            definition = json.load(f)
        self.commit('ci: 改上游', {'.health.json': json.dumps(dict(definition, upstream={'tags': 'v*'}))})
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertEqual(len(self.lines(result, 'red: arch/big 在提交')), 2)

    def test_删掉没有新项上限的基线登记需要理由(self):
        metric = dict(BIG)
        metric.pop('new_max')
        self.setup_health([metric], {'big': {'a.py': 8}}, {'a.py': L(8)})
        self.branch()
        self.commit('ci: 撤去登记', baseline={})
        result = self.health()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('a.py 删除基线条目', result.stdout)

    def test_放宽基线的提交要写理由(self):
        self.setup_health([BIG], {'big': {'a.py': 10}}, {'a.py': L(10)})
        self.branch()
        self.commit('feat: 加长 a', {'a.py': L(20)}, {'big': {'a.py': 20}})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout)
        red = self.lines(r, 'red:')
        self.assertEqual(len(red), 1, red)
        self.assertIn('feat: 加长 a', red[0])
        self.assertIn('a.py 10 → 20', red[0])
        self.p.git(self.p.root, 'commit', '-q', '--amend', '--no-verify', '-m', 'feat: 加长 a\n\narch-baseline: 先放宽，下一步拆')
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_旧测试行字段的增改删不算放宽(self):
        base = {'ratio': {'pkg': 1.0}}
        self.setup_health([RATIO], base,
                        {'pkg/a.py': L(10), 'pkg/tests/t.py': L(10)})
        self.branch()
        for subject, baseline in (
            ('ci: 添加旧字段', {**base, 'ratio:tests': {'pkg': 10}}),
            ('ci: 改旧字段', {**base, 'ratio:tests': {'pkg': 30}}),
            ('ci: 改旧字段形状', {**base, 'ratio:tests': ['unused']}),
            ('ci: 删除旧字段', base),
        ):
            with self.subTest(subject=subject):
                self.commit(subject, baseline=baseline)
                result = self.health()
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.commit('ci: 调高比值', baseline={'ratio': {'pkg': 1.2}})
        self.commit('ci: 删除比值', baseline={})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout)
        red = self.lines(r, 'red:')
        self.assertEqual(len(red), 2, red)
        self.assertTrue(any('ci: 调高比值' in line and 'pkg 1.0 → 1.2' in line for line in red), red)
        self.assertTrue(any('ci: 删除比值' in line and 'pkg 删除基线条目' in line for line in red), red)

    def test_收紧不用写理由(self):
        self.setup_health([BIG], {'big': {'a.py': 10}}, {'a.py': L(10)})
        self.branch()
        self.commit('refactor: 缩短 a', {'a.py': L(8)}, {'big': {'a.py': 8}})
        self.assertEqual(self.health().returncode, 0)

    def test_合并提交按每个父版本比(self):
        p = self.p
        self.setup_health([BIG], {'big': {'a.py': 10}}, {'a.py': L(10)})
        self.branch()
        self.commit('feat: 加长 a\n\narch-baseline: 理由甲', {'a.py': L(15)}, {'big': {'a.py': 15}})
        p.git(p.root, 'checkout', '-q', '-b', 'side', 'origin/main')
        self.commit('feat: 加 b\n\narch-baseline: 理由乙', {'b.py': L(12)}, {'big': {'a.py': 10, 'b.py': 12}})
        p.git(p.root, 'checkout', '-q', 'feat')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-commit', 'side', check=False)
        self.baseline({'big': {'a.py': 15, 'b.py': 12}})
        p.write('a.py', L(15))
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '--no-verify', '-m', "Merge branch 'side'")     # 合并说明没写理由：每一项都有一边已经有了
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_在主干上没分叉不查(self):
        self.setup_health([BIG], {'big': {'a.py': 10}}, {'a.py': L(10)})
        self.commit('chore: 直接放宽', {'a.py': L(20)}, {'big': {'a.py': 20}})
        self.p.git(self.p.root, 'push', '-q', 'origin', 'HEAD:main')
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertFalse(self.lines(r, 'note: not compared'), r.stdout)

    def test_主干引用不存在打note不当红(self):
        self.setup_health([BIG], {'big': {'a.py': 10}}, {'a.py': L(10)})
        self.branch()
        self.commit('feat: 加长 a', {'a.py': L(20)}, {'big': {'a.py': 20}})
        r = self.health('--base', 'nope/main')
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertTrue(self.lines(r, 'note: not compared:'), r.stdout)
        self.assertFalse(self.lines(r, 'note: not measured'), r.stdout)

    def test_看板的副本只有main也认(self):
        """看板在镜像的副本里跑：没有 origin/main，只有 main，HEAD 就在 main 上。"""
        p = self.p
        self.setup_health([BIG], {'big': {'a.py': 10}}, {'a.py': L(10)})
        p.git(p.root, 'checkout', '-q', '--detach')
        p.git(p.root, 'update-ref', '-d', 'refs/remotes/origin/main')
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertFalse(self.lines(r, 'note: not compared'), r.stdout)


class OnlyChanged(Base):
    def test_只看这次改到的项(self):
        p = self.p
        m = dict(BIG, only_changed=True)
        self.setup_health([m], {'big': {'a.py': 6, 'b.py': 6}}, {'a.py': L(10), 'b.py': L(10)})
        r = self.health()
        self.assertEqual(r.returncode, 0, r.stdout)                          # 在主干上：不比
        self.assertTrue(self.lines(r, 'note: not compared: arch/big'), r.stdout)
        self.assertFalse(self.lines(r, 'note: not measured'), r.stdout)
        p.git(p.root, 'checkout', '-q', '-b', 'feat')
        self.commit('feat: 改 a', {'a.py': L(11)})
        r = self.health()
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertEqual([l.split()[2] for l in self.lines(r, 'red:')], ['a.py'])


class Options(Base):
    def test_json(self):
        self.setup_health([BIG], {'big': {'b.py': 10}}, {'a.py': L(6), 'b.py': L(8)})
        out = os.path.join(self.p.tmp, 'result.json')
        r = self.health('--json', out)
        self.assertEqual(r.returncode, 1)
        with open(out, encoding='utf-8') as f:
            d = json.load(f)
        self.assertEqual(d['exit'], 1)
        g = d['groups'][0]
        self.assertEqual(g['name'], 'arch')
        self.assertEqual(len(g['red']), 1)
        self.assertEqual(g['tighten'], ['arch/big b.py 10 → 8'])
        self.assertEqual(g['metrics'][0]['now'], {'a.py': 6, 'b.py': 8})

    def test_基线草稿只打印不写(self):
        self.setup_health([BIG], {'big': {'b.py': 10, 'gone.py': 9}}, {'a.py': L(6), 'b.py': L(3), 'c.py': L(2)})
        def read():
            with open(self.p.path('tools/arch-baseline.json'), 'rb') as f:
                return f.read()
        before = read()
        r = self.health('--draft')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {'big': {'a.py': 6, 'b.py': 3}})   # 超上限的新项进来，登记过的照现在，没了的拿掉
        self.assertEqual(read(), before)
        self.p.write('tools/arch-baseline.json', '')                 # `--draft > 基线`：shell 先清空了它，当没有
        r = self.health('--draft')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {'big': {'a.py': 6}})

    def test_草稿写了_register_all_现有的项都登记(self):
        """比值这类项不多、每项都该照 grow 管的：界限以内的也登记进去。"""
        self.setup_health([dict(BIG, register='all')], {}, {'a.py': L(6), 'b.py': L(3)})
        r = self.health('--draft')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {'big': {'a.py': 6, 'b.py': 3}})

    def test_参数或旧配置键报错(self):
        self.setup_health([BIG], {}, {'a.py': L(3)})
        for flag in ('--nope', '--base', '--watch'):
            self.assertEqual(self.health(flag).returncode, 2)
        self.assertEqual(self.health('nosuch', '--draft').returncode, 2)
        for key in ('mode', 'promote', 'kind'):
            with self.subTest(key=key):
                self.write_definition([dict(BIG, **{key: 'x'})])
                r = self.health()
                self.assertEqual(r.returncode, 1)
                self.assertIn('不认的键 ' + key, r.stdout)
        d = tempfile.mkdtemp(dir=self.p.tmp)
        self.assertEqual(self.p.pg('health', cwd=d).returncode, 2)

    def test_自定义时长数法和提交参数都已撤掉(self):
        method = 'times'
        self.setup_health([dict(BIG, count={method: {'group': 'classes'}})], {})
        with self.subTest(entry='config'):
            r = self.health()
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            self.assertIn('arch/big 的 count 从 lines、ratio、regex、cmd 里选一种', r.stdout)
        with self.subTest(entry='option'):
            option = f'--{method}'
            r = self.health(option, 'timing.json')
            self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
            self.assertIn(f'不认的选项 {option}', r.stderr)

    def test_引擎跑不了时退出码2(self):
        self.setup_health([BIG], {}, {'a.py': L(3)})
        path = os.path.join(self.p.tmp, 'health-policy.json')
        code = f"""
from pgtool import health
def boom(*a, **kw):
    raise RuntimeError('坏了')
health.tracked = boom
raise SystemExit(health.main(['--policy', {path!r}]))
"""
        r = self.p.py(code)
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn('坏了', r.stderr)


class TimesLocal(unittest.TestCase):
    """不起临时项目、进程里直接调的。"""

    def test_判忙默认按性能核数_读不到用全部核数_写了环境变量照它(self):
        with mock.patch.dict(os.environ):
            os.environ.pop('PG_HEALTH_CPUS', None)
            self.assertEqual(T.cpus_now(perf=lambda: 4), 4)
            self.assertEqual(T.cpus_now(perf=lambda: None), os.cpu_count())
            os.environ['PG_HEALTH_CPUS'] = '7'
            self.assertEqual(T.cpus_now(perf=lambda: 4), 7)
        n = T.perf_cores()                   # 这台机器上读得到就是正数，读不到（不是大小核的芯片）是 None
        self.assertTrue(n is None or n > 0, n)

    def test_CPU_计数器回绕照算(self):
        modulus = 2 ** 32
        for before, after in (((0, 0), (2000, 3000)), ((modulus - 1000, 0), (1000, 3000))):
            self.assertEqual(T.cpu_between((before, modulus, 100), (after, modulus, 100)), 50)
        counters = T.cpu_counters()
        self.assertTrue(counters is None or (counters[0] and counters[1] > 0 and counters[2] > 0), counters)

    def test_交叠的实测两边都标成重叠(self):
        project = Project()
        self.addCleanup(project.close)
        history = T.History(project.root, project.head(), top=os.path.join(project.tmp, 'health-times'))
        for start, end in ((100, 200), (150, 250), (300, 400)):
            history.store(T.from_json({'version': 2, 'times': {}, 'start': start, 'end': end,
                                       'cpus': 4, 'others': 0, 'cpu_totals': {'unit': 1}}),
                          dirty=False, suite_tree={'unit': 'tree'})
        runs = [history.read(name) for name in history.names()]
        self.assertEqual(sorted((run['start'], run['overlap']) for run in runs),
                         [(100, True), (150, True), (300, False)])

    def test_各套保留上限独立_淘汰最旧的实测和旧格式(self):
        project = Project()
        self.addCleanup(project.close)
        history = T.History(project.root, project.head(), top=os.path.join(project.tmp, 'health-times'))
        os.makedirs(history.dir)
        for i in range(T.KEEP + 1):
            # Git SHA order within the same second differs from measurement order.
            name = '20000101-%04d.json' % (T.KEEP - i)
            T.write_json(os.path.join(history.dir, name), dict(version=2, suite_tree={'unit': 'tree'},
                         cpu_totals={'unit': i}, at=i, id=str(i), commit=history.head))
        T.write_json(os.path.join(history.dir, 'legacy.json'), {'version': 2, 'cpu_totals': {'web': 1}})
        for name in ('web', 'unit'):
            history.store(T.from_json(dict(version=2, times={}, cpu_totals={name: 1}, cpus=1, others=0)),
                          dirty=False, suite_tree={name: 'tree'})
        rows = history.standard_runs()
        self.assertEqual(len(history.names()), T.KEEP + 1)
        self.assertEqual(len(rows), T.KEEP + 1)
        self.assertEqual(sum('web' in row['cpu_totals'] for row in rows), 1)
        self.assertFalse({'0', '1'} & {row['id'] for row in rows})


class ProjectHealth(Base):
    def test_托管档位和主干引用按仓库生效(self):
        p = self.p
        p.init_layout(gated=['trunk'], repos=[{'name': 'proj', 'path': '.', 'health': {
            'arch': {'enabled': True, 'levels': {'big': 'warn'}}}}])
        self.setup_health([BIG], {}, {'a.py': L(6)}, push=False)
        p.git(p.root, 'update-ref', 'refs/remotes/origin/trunk', p.head())
        result = p.pg('health', '--json', 'result.json')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(self.lines(result, 'warn: arch/big'))
        with open(p.path('result.json'), encoding='utf-8') as f:
            self.assertEqual(json.load(f)['base'], 'origin/trunk')
        p.git(p.root, 'update-ref', '-d', 'refs/remotes/origin/trunk')
        p.git(p.root, 'branch', 'trunk')
        p.config(repos=[{'name': 'proj', 'path': '.', 'health': {'arch': {'enabled': False}}}])
        p.pg('health', '--json', 'result.json', check=True)
        with open(p.path('result.json'), encoding='utf-8') as f:
            self.assertEqual(json.load(f)['base'], 'trunk')

    def test_项目数据认没量到(self):
        """项目数据和复盘给出没有测到的指标。"""
        p = self.p
        p.init_layout()
        cmd = {'id': 'cycles', 'count': {'cmd': 'echo \'{"a": null}\''}, 'worse': 'bigger'}     # 这里量不了的项写 null
        self.setup_health([BIG, cmd], {}, {'a.py': L(3)})
        p.config(repos=[{'name': 'proj', 'path': '.', 'health': {
            'arch': {'enabled': True, 'levels': {'big': 'block', 'cycles': 'warn'}}}}])
        p.pg('refresh', check=True)
        group, = json.loads(p.pg('project-data', check=True).stdout)['health']
        rec = group['latest']
        self.assertEqual(rec['status'], 'unmeasured')
        self.assertEqual(rec['red'], [])
        self.assertEqual(len(rec['unmeasured']), 1, rec)
        self.assertTrue(rec['unmeasured'][0].startswith('arch/cycles'), rec)
        self.assertEqual(group['warn'], [])
        r = p.pg('review', '--config', p.plan_path('config.json'), '--no-fetch', check=True)    # 复盘也列出来
        self.assertIn('**没量到**：arch/cycles', r.stdout)

if __name__ == '__main__':
    unittest.main()
