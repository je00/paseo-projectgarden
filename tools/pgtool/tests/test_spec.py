# -*- coding: utf-8 -*-
"""仓库根 spec/ 的约定和样例：pgtool 逐条照做（下游的实现也该照这些跑）。"""
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from harness import _git_dir
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'src'))
from pgtool import bigfiles as B, commitmsg, core as C, health_config as HC, health_count as HN, health_compare as HP, health_own as O, health_times as T, layout as L, parse as P  # noqa: E402
from test_commitmsg import check as check_msg  # noqa: E402

SPEC = os.path.normpath(os.path.join(HERE, '..', '..', '..', 'spec'))
FIX = os.path.join(SPEC, 'fixtures')


REVIEW_PATHS = ['pay/']       # review-records.json 的安全路径


def load(*p):
    with open(os.path.join(FIX, *p), encoding='utf-8') as f:
        return json.load(f) if p[-1].endswith('.json') else f.read()


def schema(name):
    with open(os.path.join(SPEC, '%s.schema.json' % name), encoding='utf-8') as f:
        return json.load(f)


def problems(value, sch, root, at='$'):
    """够用的 JSON Schema 校验：type、enum、pattern、properties、required、additionalProperties、min/maxProperties、items、minItems、
    minimum、exclusiveMinimum、$ref（#/$defs/…）、anyOf、allOf。
    返回不合的地方。标准库没有 jsonschema，下游可以用正经的库。"""
    if '$ref' in sch:
        sch = root['$defs'][sch['$ref'].split('/')[-1]]
    out = [issue for part in sch.get('allOf', []) for issue in problems(value, part, root, at)]
    if 'not' in sch and not problems(value, sch['not'], root, at):
        out.append('%s matches a forbidden schema' % at)
    if 'anyOf' in sch and all(problems(value, x, root, at) for x in sch['anyOf']):
        out.append('%s 哪种写法都不合' % at)
    t = sch.get('type')
    kinds = {'object': dict, 'array': list, 'string': str, 'integer': int, 'number': (int, float), 'boolean': bool}
    if t and not (isinstance(value, kinds[t]) and not (t in ('integer', 'number') and isinstance(value, bool))):
        return ['%s 应该是 %s' % (at, t)]
    if 'enum' in sch and value not in sch['enum']:
        out.append('%s 只能是 %s' % (at, sch['enum']))
    if 'pattern' in sch and not re.search(sch['pattern'], value):
        out.append('%s 不合 %s' % (at, sch['pattern']))
    if 'minimum' in sch and value < sch['minimum']:
        out.append('%s 至少 %s' % (at, sch['minimum']))
    if 'exclusiveMinimum' in sch and value <= sch['exclusiveMinimum']:
        out.append('%s 要大于 %s' % (at, sch['exclusiveMinimum']))
    if 'minItems' in sch and isinstance(value, list) and len(value) < sch['minItems']:
        out.append('%s 至少 %d 项' % (at, sch['minItems']))
    if isinstance(value, dict):
        if len(value) < sch.get('minProperties', 0) or len(value) > sch.get('maxProperties', len(value)):
            out.append('%s 的键数不对' % at)
        props = sch.get('properties', {})
        required = list(sch.get('required', []))
        for key, deps in sch.get('dependentRequired', {}).items():
            if key in value:
                required.extend(deps)
        out += ['%s 缺 %s' % (at, k) for k in required if k not in value]
        for k, v in value.items():
            if k in props:
                out += problems(v, props[k], root, '%s.%s' % (at, k))
            elif sch.get('additionalProperties') is False:
                out.append('%s 不认 %s' % (at, k))
            elif isinstance(sch.get('additionalProperties'), dict):
                out += problems(v, sch['additionalProperties'], root, '%s.%s' % (at, k))
    if isinstance(value, list) and 'items' in sch:
        for i, v in enumerate(value):
            out += problems(v, sch['items'], root, '%s[%d]' % (at, i))
    return out


class RealInfo(unittest.TestCase):
    def test_真实信息(self):
        for c in load('real-info.json'):
            words = P.real_info_words('\n'.join(c['list']) + '\n')
            if 'line' in c:
                self.assertEqual(P.real_info_hits(c['line'], words), c['hits'], c['why'])
            else:
                self.assertEqual([list(h) for h in P.real_info_added('\n'.join(c['diff']) + '\n', words)], c['added'], c['why'])

class BigFiles(unittest.TestCase):
    def test_大文件的上限和允许名单(self):
        for c in load('big-files.json'):
            if 'limit' in c:
                self.assertEqual(B.parse_limit(c['limit']), c['bytes'], c['why'])
            else:
                self.assertEqual(B.allowed(c['path'], c['allow']), c['match'], c['why'])


class Attachments(unittest.TestCase):
    def test_attachment_contract(self):
        from pgtool import attachments as A

        fixture = load('attachments.json')
        for c in fixture['paths']:
            with self.subTest(path=c['path']):
                self.assertEqual(list(A.parse_path(c['path']) or ()) or None, c['expect'])
        for c in fixture['markdown']:
            with self.subTest(markdown=c['input']):
                self.assertEqual([link.path for link in A.links(c['input'])], c['refs'])
                if 'remove' in c:
                    self.assertEqual(A.placeholders(c['input'], c['remove']), c['output'])
        for c in fixture['contents']:
            with self.subTest(content=c):
                data = bytes.fromhex(c['hex']) if 'hex' in c else b'a' * c['size']
                self.assertEqual(A.content_problem('assets/steps/account/a' + c['ext'], data), c['error'])
        graph = fixture['graph']
        layout = L.from_files(graph['files'])
        index = {p: A.Blob('0' * 40, size) for p, size in graph['index'].items()}
        self.assertCountEqual(A.problems(layout, index), graph['errors'])
        self.assertEqual(A.removal(layout, index, graph['delete']), graph['preview'])


class Merges(unittest.TestCase):
    def test_合并标题(self):
        for c in load('merge-subjects.json'):
            self.assertEqual(P.merged_branch(c['subject'], mains=P.MAINS | set(c.get('mains', []))), c['branch'], c['why'])


class CommitMessages(unittest.TestCase):
    def test_提交说明(self):
        for c in load('commit-messages.json'):
            self.assertEqual(check_msg(c['message']) == 0, c['ok'], c['why'])


def pick(got, want):
    """got 只留 want 里写了的键（列表逐项对）：样例只写它要钉的东西，老样例不用跟着补新键。"""
    if isinstance(want, list):
        return [pick(g, w) for g, w in zip(got, want)] + got[len(want):]
    if isinstance(want, dict):
        return {k: pick(got.get(k), w) for k, w in want.items()}
    return got


class HealthSuiteTrees(unittest.TestCase):
    def test_树条目和规范化定义决定各套指纹(self):
        from pgtool import health_runner as R

        case = load('health-suite-trees.json')

        def trees(suites, entries):
            raw = ''.join(f'{mode} {kind} {oid}\t{path}\0' for mode, kind, oid, path in entries)
            return R.suite_trees(suites, raw.encode())

        original = trees(case['suites'], case['entries'])
        self.assertRegex(original['unit'], r'^[0-9a-f]{64}$')
        reordered = [dict(reversed(list(suite.items()))) for suite in case['suites']]
        self.assertEqual(trees(reordered, case['entries']), original)
        for edit in case['edits']:
            with self.subTest(edit=edit):
                suites = [dict(suite, run=edit['run']) if suite['name'] == edit.get('suite') else suite for suite in case['suites']]
                entries = [[edit.get('mode', mode), kind, edit.get('oid', oid), edit.get('new_path', path)]
                           if path == edit.get('path') else [mode, kind, oid, path]
                           for mode, kind, oid, path in case['entries']]
                updated = trees(suites, entries)
                self.assertEqual([name for name in original if original[name] != updated[name]], edit['changed'])

    def test_匹配只看同套干净记录且祖先优先(self):
        from pgtool import health_standard as S

        case = load('health-suite-trees.json')
        rows = S.recorded(case['records'], 'unit', 'match')
        self.assertEqual([row['id'] for row in rows], case['match'])


class Scopes(unittest.TestCase):
    def test_范围和重叠(self):
        examples = load('scopes.json')
        defaults = examples['defaults']
        def scope(items):
            return L.scope_items(items, defaults['labels'], defaults['primary'])
        for c in examples['parse']:
            with self.subTest(c['why']):
                self.assertEqual([list(x) for x in scope(c['items'])], c['scope'])
        for c in examples['overlap']:
            with self.subTest(c['why']):
                left, right = scope(c['a']), scope(c['b'])
                got = [[list(item) for item in pair] for pair in P.scope_overlaps(left, right)]
                self.assertEqual(got, [c['overlap']] if c['overlap'] else [])
                self.assertEqual(bool(list(P.scope_overlaps(right, left))), bool(got))


class Histories(unittest.TestCase):
    def setUp(self):
        git_dir = _git_dir()
        if git_dir:
            path = git_dir + os.pathsep + os.environ.get('PATH', '')
            env = patch.dict(os.environ, PATH=path)
            env.start()
            self.addCleanup(env.stop)

    def build(self, ops):
        d = tempfile.mkdtemp(prefix='pgspec-')
        self.addCleanup(lambda: subprocess.run(['rm', '-rf', d]))
        env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid', GIT_COMMITTER_NAME='t',
                   GIT_COMMITTER_EMAIL='t@example.invalid', GIT_CONFIG_NOSYSTEM='1', HOME=d)
        g = lambda *a: subprocess.run(['git', '-C', d] + list(a), check=True, capture_output=True, text=True, env=env)
        g('init', '-q', '-b', 'main')
        self.checked, self.reviewed = {}, {}
        for i, o in enumerate(ops):
            if o['op'] == 'commit':
                if not o.get('empty'):
                    os.makedirs(os.path.dirname(os.path.join(d, o.get('file', 'f.txt'))), exist_ok=True)
                    with open(os.path.join(d, o.get('file', 'f.txt')), 'a') as f:
                        f.write('%d\n' % i)
                g('add', '-A')
                g('commit', '-q', '--no-verify', '--allow-empty', '-m', o['msg'])
            elif o['op'] == 'squash':
                g('merge', '-q', '--squash', o['branch'])
                g('commit', '-q', '--no-verify', '-m', o['msg'])
            elif o['op'] == 'revert':
                g('revert', '--no-edit', 'HEAD')
                g('commit', '-q', '--amend', '--no-verify', '-m', o['msg'])
            elif o['op'] == 'check':
                self.checked[g('rev-parse', 'HEAD').stdout.strip()] = o['name']
            elif o['op'] == 'branch':
                g('checkout', '-q', '-b', o['name'])
            elif o['op'] == 'checkout':
                g('checkout', '-q', o['name'])
            elif o['op'] == 'merge':
                g('merge', '-q', '--ff-only', o['branch']) if o.get('ff') else \
                    g('merge', '-q', '--no-ff', '--no-verify', '-m', o['subject'], o['branch'])
            elif o['op'] == 'tag':
                g('tag', o['name'])
            elif o['op'] == 'rebase':
                g('rebase', '-q', o['onto'])
            elif o['op'] == 'review':
                from pgtool import reviews as R
                self.reviewed[R.branch_patch(d, 'refs/heads/main', REVIEW_PATHS)['patch']] = o['name']
            else:
                raise AssertionError('样例里有不认的操作 %s' % o['op'])
        return d

    def test_分支状态(self):
        for f in sorted(os.listdir(os.path.join(FIX, 'histories'))):
            h = load('histories', f)
            d = self.build(h['ops'])
            main = 'refs/heads/main'
            dsha, _ = C.deploy_commit(d, 'refs/heads/')
            rp = {'merge_of': C.merge_map(d, main),
                  'deployed': set(C.git(d, 'rev-list', '--first-parent', dsha).split()) if dsha else set(),
                  'open_names': {b['name'] for b in C.open_branches(d, 'refs/heads/', main)}, 'local': set()}
            got = {b: C.branch_state(rp, b) for b in h['expect']}
            self.assertEqual(got, h['expect'], '%s：%s' % (f, h['why']))

    def test_凭证按树认(self):
        from pgtool import stamps as S
        for c in load('check-credentials.json'):
            with self.subTest(why=c['why']):
                d = self.build(c['ops'])
                sha = C.git(d, 'rev-parse', c['push']).strip()
                got = S.credited(sha, lambda x: x in self.checked, cwd=d)
                self.assertEqual(self.checked.get(got), c['expect'], c['why'])

    def test_审查记录跟补丁走(self):
        from pgtool import reviews as R
        for c in load('review-records.json'):
            with self.subTest(why=c['why']):
                d = self.build(c['ops'])
                old, new = (C.git(d, 'rev-parse', c['push'][k]).strip() for k in ('from', 'to'))
                v = R.push_verdict(d, old, new, REVIEW_PATHS, lambda pids: set(pids) & set(self.reviewed))
                self.assertEqual(v['ok'], c['ok'], '%s：%s' % (c['why'], v))
                self.assertEqual(bool(v['files']), c.get('touched', True), c['why'])

    def test_安全路径怎么认(self):
        from pgtool import reviews as R
        for c in load('review-paths.json'):
            with self.subTest(why=c['why']):
                if 'bad' in c:
                    self.assertEqual(R.bad_paths(c['patterns']), c['bad'])
                    continue
                self.assertEqual(R.bad_paths(c['patterns']), [])
                d = self.build([{'op': 'commit', 'msg': 'chore: 起仓库', 'file': 'seed.txt'}, {'op': 'tag', 'name': 'old'}]
                               + [{'op': 'commit', 'msg': 'feat: 改', 'file': f} for f in c['changed']])
                self.assertEqual(R.touched(d, 'old', 'HEAD', c['patterns']), c['expect'])

    def test_检查分段(self):
        from pgtool import checks as K
        for c in load('check-stages.json'):
            with self.subTest(why=c['why']):
                stages, bad = K.parse(c['check'])
                if 'bad' in c:
                    self.assertEqual(len(bad), c['bad'], bad)
                    continue
                self.assertEqual(bad, [])
                d = self.build([{'op': 'commit', 'msg': 'chore: 起仓库', 'file': f} for f in ['seed.txt'] + c.get('base', [])]
                               + [{'op': 'tag', 'name': 'old'}]
                               + [{'op': 'commit', 'msg': 'feat: 改', 'file': f} for f in c.get('changed', [])])
                for f in c.get('deleted', []):
                    subprocess.run(['git', '-C', d, 'rm', '-q', f], check=True)
                    subprocess.run(['git', '-C', d, 'commit', '-q', '--no-verify', '-m', 'chore: 删'], check=True, capture_output=True,
                                   env=dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid',
                                            GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@example.invalid'))
                for f in c.get('untracked', []):
                    os.makedirs(os.path.dirname(os.path.join(d, f)) or d, exist_ok=True)
                    with open(os.path.join(d, f), 'w') as fh:
                        fh.write('新\n')
                got = K.pick(d, 'old', stages, everything=c.get('all', False))
                self.assertEqual([s['name'] for s, run in got if run], c['run'])
                self.assertEqual([s['name'] for s, run in got if not run], c['skip'])

    def test_凭证不认替身和冒名引用(self):
        """info/grafts 把 squash 出来的提交接到查过的分支上、叫 refs/checks/<提交> 的标签，都不算。"""
        from pgtool import stamps as S
        squash = next(c for c in load('check-credentials.json') if any(o['op'] == 'squash' for o in c['ops']))
        d = self.build(squash['ops'])
        (b,) = self.checked
        p = C.git(d, 'rev-parse', 'main').strip()
        with open(os.path.join(d, '.git', 'info', 'grafts'), 'w') as f:
            f.write('%s %s\n' % (p, b))
        self.assertEqual(S.credited(p, lambda x: x in self.checked, cwd=d), '')
        subprocess.run(['git', '-C', d, 'tag', 'refs/checks/' + p, p], check=True, capture_output=True)
        self.assertEqual(S.local_checks([p], cwd=d), set())
        subprocess.run(['git', '-C', d, 'update-ref', 'refs/checks/' + p, p], check=True)
        self.assertEqual(S.local_checks([p], cwd=d), {p})


class ModelTable(unittest.TestCase):
    def test_模型表样例(self):
        from pathlib import Path
        from pgtool import models as M

        fixture = load('layout', 'models.json')
        for case in fixture['cases']:
            with self.subTest(case['why']), tempfile.TemporaryDirectory() as temp:
                for k, path in (('default', 'models.json'), ('project', 'models.sample.json')):
                    doc = case.get(k, fixture[k])
                    if doc is not None:
                        (Path(temp) / path).write_text(json.dumps(doc), encoding='utf-8')
                if 'list' in case:
                    (Path(temp) / 'model-list.json').write_text(json.dumps(case['list']), encoding='utf-8')
                rows = M.load('sample', directory=temp)
                self.assertEqual(M.lookup(rows, case['type'], case.get('difficulty')), case['expect'])
                if 'cell' in case:
                    shown = M.read('sample', directory=temp)
                    self.assertEqual(shown['cells'][case['type']], case['cell'])

    def test_同步提供方可用状态样例(self):
        from pathlib import Path
        from pgtool import effort as F, models as M

        fixture = load('layout', 'model-list-set.json')['availability']
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            files = {'model-list.json': fixture['list'], **fixture['tables']}
            for name, doc in files.items():
                (path / name).write_text(json.dumps(doc), encoding='utf-8')
            tables = {name: (path / name).read_bytes() for name in fixture['tables']}
            expected = fixture['list']['providers'].copy()
            step = {'types': ['backend'], 'difficulty': 'hard'}
            for ts, case in enumerate(fixture['cases'], 2):
                with self.subTest(case['why']), patch.object(M.time, 'time', return_value=ts):
                    M.set_list(case['input'], directory=temp, snapshot=case.get('snapshot', False))
                    expected.update(case['cache_changes'])
                    self.assertEqual(json.loads((path / 'model-list.json').read_bytes()), {'providers': expected})
                    names = M.full_model_names(M.read_list(temp))
                    old = {'provider': 'claude', 'model': 'historical-opus', 'effort': 'high'}
                    self.assertEqual(F.flags(dict(old, suggested=dict(old, model='sample-opus-1')),
                                             model_names=names), [])
                    if 'suggestions' in case:
                        rows = M.load('sample', directory=temp)
                        self.assertEqual(M.recommend(rows, step), case['suggestions'])
                        shown = M.read('sample', directory=temp)
                        self.assertEqual(shown['rows'], fixture['tables']['models.sample.json']['rows'])
                        self.assertEqual(shown['cells']['review/hard']['used'], case['suggestions']['review'])
                    self.assertEqual({p.name: p.read_bytes() for p in path.glob('models*.json*')}, tables)

            before = (path / 'model-list.json').read_bytes()
            for case in fixture['invalid']:
                with self.subTest(case['why']):
                    with self.assertRaises(ValueError):
                        M.set_list(case['input'], directory=temp, snapshot=True)
                    self.assertEqual((path / 'model-list.json').read_bytes(), before)
                    self.assertEqual({p.name: p.read_bytes() for p in path.glob('models*.json*')}, tables)

    def test_只有不可用提供方也算有名单(self):
        from pathlib import Path
        from pgtool import models as M

        with tempfile.TemporaryDirectory() as temp:
            fallback = {'provider': 'uncached', 'model': 'sample-model'}
            (Path(temp) / 'models.json').write_text(json.dumps({'rows': {'fallback': fallback}}), encoding='utf-8')
            self.assertEqual(M.load(None, directory=temp)['fallback'], fallback)
            M.set_list({'pending': None}, directory=temp)
            self.assertFalse((Path(temp) / 'model-list.json').exists())
            M.set_list({'new-provider': {'available': False}}, directory=temp)
            self.assertIsNone(M.load(None, directory=temp)['fallback'])

    def test_开工模型比较样例(self):
        from pathlib import Path
        from pgtool import effort as F
        from pgtool import models as M

        fixture = load('layout', 'start-records.json')
        setting = {'provider': 'claude', 'effort': 'high'}
        for case in fixture['model_flags']:
            with self.subTest(case['why']), tempfile.TemporaryDirectory() as temp:
                doc = case.get('model_list', fixture['model_list'])
                if doc is not None:
                    (Path(temp) / 'model-list.json').write_text(json.dumps(doc), encoding='utf-8')
                names = M.full_model_names(M.read_list(temp))
                actual = dict(setting, model=case['actual'], suggested=dict(setting, model=case['suggested']))
                self.assertEqual(F.flags(actual, model_names=names), case['expect'])


class Configs(unittest.TestCase):
    def test_默认常驻角色与规定一致(self):
        self.assertEqual(P.roles({}), schema('projectgarden')['properties']['roles']['default'])

    def test_standing_roles(self):
        for case in load('standing-roles.json'):
            with self.subTest(config=case['config']):
                self.assertEqual(P.roles(case['config']), case['roles'])

    def test_配置样例(self):
        for c in load('configs.json'):
            name = c['schema']
            root = schema('projectgarden' if name in ('plan_projects', 'plan_local') else name)
            s = root.get('$defs', {}).get(name, root)
            issues = problems(c['config'], s, root)
            self.assertEqual(not issues, c['valid'], '%s：%s' % (c['why'], issues))

    def test_pgtool_读的键都在_schema_里(self):
        """源码里读的配置键（CFG 的、仓库的）都要写进 schema，不然配置一写就被当成拼错。"""
        src = ''
        for f in os.listdir(C.__file__.rsplit('/', 1)[0]):
            if f.endswith('.py'):
                with open(os.path.join(C.__file__.rsplit('/', 1)[0], f), encoding='utf-8') as fh:
                    src += fh.read()
        s = schema('projectgarden')
        top = set(re.findall(r"CFG(?:\.get\(|\[)'([a-z_]+)'", src))
        local = set(s['$defs']['plan_local']['allOf'][1]['properties'])
        self.assertFalse(top - set(s['properties']) - local, '顶层')
        repo = set(re.findall(r"repo_cfg\([^)]*\)\.get\('([a-z_]+)'", src)) | {'label', 'path', 'name'}
        self.assertFalse(repo - set(s['$defs']['repo']['properties']) - local, '仓库')

    def test_代码健康配置和_schema_的键一致(self):
        schema_health = schema('health')
        defs = schema_health['$defs']
        properties = {'top': set(schema_health['properties']),
                      **{name: set(defs[name]['properties']) for name in ('group', 'metric', 'suite', 'upstream')},
                      **{name: set(defs['count']['properties'][name]['properties'])
                         for name in ('lines', 'ratio', 'regex')}}
        self.assertEqual(HC.SCHEMA_KEYS, properties)


class Deploys(unittest.TestCase):
    def test_部署标记(self):
        from pgtool import deploy as D
        f = load('deploy-tags.json')
        for c in f['name']:
            self.assertEqual(D.tag_name(c['now'], set(c['taken'])), c['tag'], c['why'])
        for c in f['time']:
            got = C.deploy_minute(c['tag'])
            self.assertEqual(int(got.timestamp()) if got else None, c['at'], c['why'])
        for c in f['latest']:
            self.assertEqual(max(c['tags'], key=lambda n: C.deploy_key(n, 0)), c['latest'], c['why'])

    def test_哪些仓库怎么部署(self):
        for c in load('deploy-roles.json')['cases']:
            with self.subTest(why=c['why']):
                got = P.deploy_roles(c['repos'], c.get('deploy'), c.get('manuals', {}))
                self.assertEqual(len(got['bad']), c.get('bad', 0), got['bad'])
                self.assertIs(got['auto'], c['auto'])
                for key in ('roles', 'groups', 'no_deploy'):
                    if key in c:
                        self.assertEqual(got[key], c[key])

    def test_会话种类(self):
        f = load('session-kinds.json')
        for c in f['cases']:
            with self.subTest(c['why']):
                self.assertEqual(P.session_kind(c['session'], c.get('project', f['project'])), c['kind'])
                if 'task' in c:
                    self.assertEqual(P.session_task(c['session']), c['task'])

    def test_常驻规划标题(self):
        f = load('session-kinds.json')
        for c in f['cases']:
            if 'resident' in c:
                with self.subTest(c['why']):
                    self.assertIs(P.resident_planning(c['session'], c.get('project', f['project'])), c['resident'])


class Health(unittest.TestCase):
    """代码健康的认法，照 spec/fixtures/health-*.json。"""

    def test_路径模式(self):
        for c in load('health-globs.json'):
            with self.subTest(pattern=c['pattern'], path=c['path']):
                self.assertEqual(HN.glob_match(c['pattern'], c['path']), c['match'], c['why'])

    def test_数法(self):
        for c in load('health-counts.json'):
            with self.subTest(why=c['why']):
                d = tempfile.mkdtemp(prefix='pgspec-health-')
                self.addCleanup(lambda d=d: subprocess.run(['rm', '-rf', d]))
                env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid', GIT_COMMITTER_NAME='t',
                           GIT_COMMITTER_EMAIL='t@example.invalid', GIT_CONFIG_NOSYSTEM='1', HOME=d)
                g = lambda *a: subprocess.run(['git', '-C', d] + list(a), check=True, capture_output=True, text=True, env=env)
                g('init', '-q', '-b', 'main')
                for group in ('files', 'untracked'):
                    for rel, text in c.get(group, {}).items():
                        os.makedirs(os.path.dirname(os.path.join(d, rel)) or d, exist_ok=True)
                        with open(os.path.join(d, rel), 'w', encoding='utf-8') as f:
                            f.write(text)
                    if group == 'files':
                        g('add', '-A')
                        g('commit', '-q', '--no-verify', '-m', 'x')
                got = HN.measure(d, c['count'])
                if c['expect'].get('unmeasured'):
                    self.assertTrue(got['unmeasured'], c['why'])
                    continue
                self.assertFalse(got['unmeasured'], c['why'])
                self.assertEqual(got['values'], c['expect']['values'], c['why'])
                if 'tests' in c['expect']:
                    self.assertEqual(got['tests'], c['expect']['tests'], c['why'])

    def test_自家的行(self):
        for c in load('health-own.json'):
            with self.subTest(why=c['why']):
                d = tempfile.mkdtemp(prefix='pgspec-health-')
                self.addCleanup(lambda d=d: subprocess.run(['rm', '-rf', d]))
                env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid', GIT_COMMITTER_NAME='t',
                           GIT_COMMITTER_EMAIL='t@example.invalid', GIT_CONFIG_NOSYSTEM='1', HOME=d)
                g = lambda *a: subprocess.run(['git', '-C', d] + list(a), check=True, capture_output=True, text=True, env=env)

                def put(files):
                    for rel, text in files.items():
                        path = os.path.join(d, rel)
                        if text is None:
                            os.remove(path)
                            continue
                        os.makedirs(os.path.dirname(path), exist_ok=True)
                        with open(path, 'w', encoding='utf-8') as f:
                            f.write(text)
                g('init', '-q', '-b', 'main')
                put(c['upstream'])
                g('add', '-A')
                g('commit', '-q', '--no-verify', '-m', '上游')
                g('tag', 'v1.0')
                put(c['head'])
                g('add', '-A')
                g('commit', '-q', '--no-verify', '--allow-empty', '-m', '自家')
                put(c.get('dirty', {}))
                got = O.find(d, {'tags': 'v[0-9]*'})
                self.assertEqual(got.lines, c['expect'], c['why'])

    def test_比较(self):
        for c in load('health-compare.json'):
            with self.subTest(why=c['why']):
                now = {'values': c['now'], 'tests': c.get('tests')}
                got = HP.compare(c['metric'], c['baseline'], now, c.get('changed'), fork_tests=c.get('fork_tests'))
                want = c['expect']
                self.assertEqual([i for i, _ in got['red']], want['red'], c['why'])
                self.assertEqual([i for i, _ in got['tighten']], want['tighten'], c['why'])
                self.assertEqual([i for i, _ in got['unmeasured']], want['unmeasured'], c['why'])
                self.assertEqual(bool(got['not_compared']), want.get('not_compared', False), c['why'])
                if 'test_detail' in want:
                    self.assertIn(want['test_detail'], got['red'][0][1], c['why'])

    def test_放宽(self):
        for c in load('health-loosens.json'):
            with self.subTest(why=c['why']):
                got = HP.loosened(c['metrics'], c['parents'], c['new'])
                self.assertEqual([[m, i] for m, i, _ in got], c['loosened'], c['why'])

    def test_交来的时长(self):
        for c in load('health-times-input.json'):
            with self.subTest(why=c['why']):
                texts = [x if isinstance(x, str) else json.dumps(x) for x in c.get('inputs') or [c['input']]]
                if c.get('invalid'):
                    self.assertRaises(ValueError, T.read_all, texts)
                    continue
                got = T.read_all(texts)
                for k, v in c['expect'].items():
                    self.assertEqual(got[k], v, '%s：%s' % (c['why'], k))
                for t in texts:                          # JSON 写的都合 times.schema.json（引擎认的跟 schema 一样）
                    if not t.startswith('<'):
                        self.assertEqual(problems(json.loads(t), schema('times'), schema('times')), [], c['why'])


class Costs(unittest.TestCase):
    """复盘的「花费」：钱怎么算、会话归哪类、调用归哪类、修补怎么认（spec「花费」）。"""

    def test_钱怎么算(self):
        from pgtool import cost as K
        fx = load('costs.json')['prices']
        for c in fx['cases']:
            with self.subTest(why=c['why']):
                got = K.price(c['model'], c['usage'], K.merge_prices(fx['table'], c.get('override')))
                want = c['expect']
                if want.get('skip'):
                    self.assertIsNone(got)
                    continue
                usd, tokens = got
                if 'usd' in want:
                    self.assertAlmostEqual(usd, want['usd'], places=9)
                else:
                    self.assertIsNone(usd)
                    self.assertEqual(tokens, want['unpriced'])

    def test_工具包带的价目表合约定(self):
        from pgtool import cost as K
        root = schema('projectgarden')
        self.assertTrue(K.PRICES)
        self.assertEqual(problems(K.PRICES, root['properties']['prices'], root), [])

    def test_会话归哪类(self):
        from pgtool import cost as K
        fx = load('costs.json')['sessions']
        for c in fx['cases']:
            self.assertEqual(K.session_kind(c['cwd'], c['commands'], fx['dirs']['project'], fx['dirs']['worktrees']), c['expect'], c['why'])

    def test_调用归哪类(self):
        from pgtool import cost as K
        for c in load('costs.json')['calls']['cases']:
            self.assertEqual(K.call_kind(c['tools'], c.get('prev'), c.get('review', False)), c['expect'], c['why'])

    def test_修补怎么认(self):
        from pgtool import cost as K
        fx = load('costs.json')['fixes']
        for c in fx['cases']:
            self.assertEqual(K.count_fixes(c['landed'], fx['steps']), c['expect'], c['why'])


if __name__ == '__main__':
    unittest.main()
