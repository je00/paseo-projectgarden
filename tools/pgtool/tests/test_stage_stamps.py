"""在临时仓库和裸远端运行 spec/fixtures/check-stage-credentials.json。"""
import json
import os
from pathlib import Path
import shlex
import sys
import unittest
from unittest.mock import patch

from harness import Project, SRC

sys.path.insert(0, SRC)
from pgtool import checks, stamps  # noqa: E402


FIXTURE = Path(__file__).resolve().parents[3] / 'spec/fixtures/check-stage-credentials.json'
STAGES = {'whole': None, 'server': ['server/'], 'web': ['web/']}
RESULTS = {'passed': '过（', 'red': '红（', 'skipped': '没碰到，跳过', 'reused': '查过了（'}


class StageFixtures:
    def run_fixtures(self, *, history=False):
        p = Project()
        self.addCleanup(p.close)
        if not history:
            p.init_layout()
        base = p.head()
        self.configured = None
        fixtures = json.loads(FIXTURE.read_text(encoding='utf-8'))
        for i, case in enumerate(fixtures, 1):
            if bool(case.get('history')) != history:
                continue
            with self.subTest(why=case['why']):
                self.reset(p, base, i, publish=not history)
                self.run_case(p, case)

    def reset(self, p, base, i, *, publish):
        """复用临时仓库，每个样例从独立的提交开始。"""
        p.git(p.root, 'checkout', '-qf', 'main')
        p.git(p.root, 'reset', '-q', '--hard', base)
        p.git(p.root, 'clean', '-qfd')
        branches = p.git(p.root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').stdout.splitlines()
        other = [b for b in branches if b != 'main']
        if other:
            p.git(p.root, 'branch', '-D', *other)
        p.git(p.root, 'commit', '-q', '--allow-empty', '-m', f'chore: 段凭证样例 {i}')
        if publish:
            p.git(p.root, 'push', '-q', '--force', '--no-verify', 'origin', 'HEAD:main')
        p.write('fail', '', root=p.tmp)

    def run_case(self, p, case):
        names = case.get('stages', ['server'])
        self.config(p, names, {})
        for op in case['ops']:
            if 'git' in op:
                p.git(p.root, *op['git'], env=op.get('env'))
            elif 'commit' in op:
                p.commit(p.root, op['commit'], '版本 1\n', 'feat: ' + op['commit'])
            elif 'config' in op:
                self.config(p, names, op['config'])
            elif 'fail' in op:
                p.write('fail', op['fail'] + '\n', root=p.tmp)
            elif 'write' in op:
                p.write(op['write'], '本机改动\n')
            elif 'forget_local' in op:
                for ref in self.stage_refs(p):
                    p.git(p.root, 'update-ref', '-d', ref)
            else:
                self.check(p, names, op)


class StageStamps(StageFixtures, unittest.TestCase):
    def config(self, p, names, overrides):
        stages = []
        for name in names:
            o = overrides.get(name, {})
            run = ("echo %s >> %s; ! grep -qx %s %s 2>/dev/null" %
                   (name, shlex.quote(p.tmp + '/runs'), name, shlex.quote(p.tmp + '/fail')))
            stages.append({'name': name, 'run': run + o.get('run_suffix', ''), 'paths': o.get('paths', STAGES[name])})
        if stages != self.configured:
            p.config(check=stages)
            self.configured = stages

    def stage_refs(self, p, remote=False):
        prefix = 'refs/checks/stages/'
        args = ('ls-remote', '--refs', 'origin', prefix + '*') if remote else (
            'for-each-ref', '--format=%(objectname)%09%(refname)', prefix)
        return {ref: oid for oid, ref in (line.split() for line in p.git(p.root, *args).stdout.splitlines())}

    def check(self, p, names, op):
        expected = op['check']
        will_run = [name for name in names if expected[name] in ('passed', 'red')]
        red = 'red' in expected.values()
        before = self.stage_refs(p) if 'saved' in op else {}
        runs = Path(p.tmp, 'runs')
        runs.write_text('', encoding='utf-8')
        r = p.pg('check', *op.get('args', []))
        output = r.stdout + r.stderr
        self.assertEqual(r.returncode, int(red), output)
        self.assertEqual(runs.read_text(encoding='utf-8').splitlines(), will_run, output)
        lines = [line for line in r.stdout.splitlines() if line.startswith('  ') and ' …… ' in line]
        self.assertEqual(len(lines), len(names), output)
        for line, name in zip(lines, names):
            self.assertTrue(line.startswith(f'  {name} …… {RESULTS[expected[name]]}'), output)
        if 'message' in op:
            self.assertIn(op['message'], output)
        if 'saved' in op:
            self.assert_saved(p, before, op['saved'], red, output)

    def assert_saved(self, p, before, count, red, output):
        new = {ref: oid for ref, oid in self.stage_refs(p).items() if before.get(ref) != oid}
        sha = p.head()
        self.assertEqual(len(new), count, output)
        if new:
            remote = self.stage_refs(p, remote=True)
            self.assertEqual(new, {ref: sha for ref in new}, output)
            published = {ref: oid for ref, oid in new.items() if remote.get(ref) == oid}
            self.assertEqual(published, {} if red else new, output)
        self.assertEqual(p.remote_has('refs/checks/' + sha), not red, output)

    def test_段凭证样例(self):
        self.run_fixtures()


class StageHistory(StageFixtures, unittest.TestCase):
    def config(self, p, names, overrides):
        self.configured = []
        for name in names:
            o = overrides.get(name, {})
            self.configured.append({'name': name, 'run': 'true' + o.get('run_suffix', ''),
                                    'paths': o.get('paths', STAGES[name])})

    def check(self, p, names, op):
        sha = p.head()
        scopes = {stage['name']: checks.specs(stage['paths'] or []) for stage in self.configured}
        with patch.dict(os.environ, p.env, clear=True):
            refs = stamps.stage_refs(p.root, sha, self.configured, scopes, '')
            matches = stamps.stage_matches(p.root, sha, refs, scopes)
        self.assertEqual({name: 'reused' if name in matches else 'passed' for name in names}, op['check'])
        for name in set(names) - matches.keys():
            p.git(p.root, 'update-ref', refs[name], sha)

    def test_段的定义和历史决定是否复用(self):
        self.run_fixtures(history=True)
