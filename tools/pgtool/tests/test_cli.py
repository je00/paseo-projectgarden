# -*- coding: utf-8 -*-
"""命令 pg 的离线实测：临时裸仓库当远端，假 HOME，pg 跑源码（见 harness.py）。"""
import json
import re
import os
from pathlib import Path
import unittest
from unittest.mock import patch

from harness import Project, SRC, plan_file, step_file


HAN = r'[\u3400-\u9fff]'


class Base(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)


class ProjectEnvironment(unittest.TestCase):
    def test_子进程不写字节码缓存(self):
        with patch.dict(os.environ, PYTHONPYCACHEPREFIX='bytecode', PYTHONDONTWRITEBYTECODE=''):
            project = Project()
        self.addCleanup(project.close)
        project.write('fixture.py', 'value = 1\n')

        project.py('import fixture', real='检查解释器启动时选择的字节码缓存目录', check=True)

        self.assertEqual(list(Path(project.tmp).rglob('*.pyc')), [])


class Help(Base):
    def test_init帮助不接入项目(self):
        p = self.p
        r = p.pg('init', '--help')
        self.assertFalse(Path(p.env['PASEO_HOME']).exists(), r.stdout)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('用法：pg init', r.stdout)

    def test_所有命令的帮助不改临时项目(self):
        p = self.p
        p.init_layout()
        # 即使退回执行命令，也不允许调用 Git 或 launchd。
        for name in ('git', 'launchctl'):
            p.stub_script(name, 'touch "$HOME/调用了外部命令"\nexit 1')

        result = p.py("""
import contextlib
import io
import json
import os
import stat
import sys
from pgtool.cli import command_help, main

def snapshot():
    # 包括本机列表、项目文件和两个仓库的 Git 引用。
    root = os.path.dirname(os.getcwd())
    files = {}
    for directory, _, names in os.walk(root):
        for name in names:
            path = os.path.join(directory, name)
            info = os.stat(path)
            if stat.S_ISREG(info.st_mode):
                with open(path, 'rb') as stream:
                    files[os.path.relpath(path, root)] = stream.read()
    return files

before = snapshot()
mutations = []

def record_writes(event, args):
    if event == 'open' and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC):
        mutations.append((event, str(args[0])))
    elif event in ('os.chmod', 'os.link', 'os.mkdir', 'os.remove', 'os.rename', 'os.rmdir', 'os.symlink', 'os.utime',
                   'subprocess.Popen', 'os.exec', 'os.system'):
        mutations.append((event, str(args[0])))

sys.addaudithook(record_writes)
results = []
for language in ('zh', 'en'):
    os.environ['PG_LANG'] = language
    for command in command_help():
        for flag in ('--help', '-h'):
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    main([*command.split(), flag])
                except SystemExit as e:
                    code = e.code or 0
                else:
                    code = 0
            results.append((language, command, flag, code, out.getvalue(), err.getvalue(), list(mutations)))
            mutations.clear()
after = snapshot()
print(json.dumps({'cases': results, 'changed': sorted(p for p in before.keys() | after.keys()
                                                    if before.get(p) != after.get(p))}))
""", check=True)
        report = json.loads(result.stdout)
        self.assertEqual(report['changed'], [])
        for language, command, flag, code, out, err, mutations in report['cases']:
            with self.subTest(language=language, command=command, flag=flag):
                self.assertEqual(code, 0, out + err)
                self.assertEqual(err, '')
                self.assertRegex(out, r'(?m)^(?:用法：|[Uu]sage: )? *pg ' + re.escape(command) + r'(?:[ \n]|$)')
                if language == 'en':
                    self.assertNotRegex(out, HAN)
                if command == 'step add':
                    self.assertIn('--evidence', out)
                    self.assertNotIn('--correction-only', out)
                if command == 'step triage':
                    self.assertIn('--suggest <promote|fix>', out)
                self.assertEqual(mutations, [])

    def test_帮助可以放在命令路径中间或无效参数旁边(self):
        p = self.p
        for args, snippet in (
            (('--help',), 'pg 是 Project Garden 的命令行'),
            (('-h', 'init', '--name'), 'pg init'),
            (('step', '-h', 'add'), 'pg step add'),
            (('deploy', '--help', 'mode', 'set', '--command'), 'pg deploy mode set'),
            (('--config', '不存在.json', 'deploy', 'mode', '-h', 'set'), 'pg deploy mode set'),
            (('models', 'show', '--project', '--help'), 'pg models show'),
            (('review', '--config', '-h'), 'pg review'),
            (('health', '--file', '-h'), 'pg health'),
            (('--version', '--help'), 'pg version'),
        ):
            with self.subTest(args=args):
                r = p.pg(*args, check=True)
                self.assertEqual(r.stderr, '')
                self.assertIn(snippet, r.stdout)

    def test_operational_commands_use_english(self):
        project = self.p
        project.init_layout({
            'PLAN.md': plan_file([]),
            'steps/feat-x.md': step_file('feat-x', 'Add example', scope=['x/']),
        }, name='Example', repos=[{'name': 'proj', 'path': '.', 'deploy': 'true'}])
        project.pg('take', 'feat-x', check=True)
        project.env['PG_LANG'] = 'en'
        for arguments, expected in (
            (('land', 'missing', '--dry-run'), 'No step found'),
            (('land', 'feat-x', '--dry-run'), 'Acquire merge lock'),
            (('deploy', '--dry-run'), 'deploy'),
            (('deploy', 'mode', 'show'), 'automatic'),
            (('reviewed',), 'No review record needed'),
            (('health', '--invalid'), '--invalid'),
            (('health', '--runs'), 'timing'),
        ):
            with self.subTest(arguments=arguments):
                result = project.pg(*arguments, check=False)
                output = result.stdout + result.stderr
                self.assertIn(expected, output)
                self.assertNotRegex(output, HAN)

        review = project.pg('review', '--steps', '--no-fetch', check=True)
        self.assertRegex(review.stdout, r'^# Step timing and rework for Example on ')

    def test_plan_commands_use_english(self):
        p = self.p
        p.init_layout({
            'PLAN.md': plan_file(['example']),
            'requirements/example.md': ('---\nname: example\ntitle: Example requirement\nfrom: owner\n---\n'
                                        '## Original\nExample.\n\n## Goal\nExample.\n\n## Non-Goals\nNone.\n'
                                        '\n## Acceptance Criteria\nWorks.\n\n## Approach\nImplement.\n'),
            'steps/fix-example.md': step_file('fix-example', 'Fix example', scope=['app/']),
        }, name='Example', language='en')
        for command, code, expected in (
            (('plan', 'status'), 0, 'Plan sync'),
            (('plan', 'check'), 0, 'Plan format'),
            (('plan', 'tidy', '--dry-run'), 0, 'No completed steps to archive'),
            (('plan', 'push', 'missing.md'), 2, 'Named path'),
            (('req', 'show', 'missing'), 2, 'No match'),
            (('req', 'list'), 0, 'Example requirement'),
            (('step', 'list'), 0, 'Fix example'),
            (('step', 'show', 'fix-example'), 0, 'Scope'),
            (('step', 'show', 'missing'), 2, 'No step'),
            (('step', 'scope', 'fix-example', '../outside'), 2, 'Invalid scope'),
            (('inbox', 'list'), 0, 'No inbox items'),
            (('words',), 0, 'Requirements'),
        ):
            with self.subTest(command=command):
                result = p.pg(*command, env={'PG_LANG': 'en'})
                output = result.stdout + result.stderr
                self.assertEqual(result.returncode, code, output)
                self.assertIn(expected, output)
                self.assertNotRegex(output, HAN)


class Init(Base):
    def test_接入写托管计划和钩子_再次运行保持原样(self):
        p = self.p
        p.stub_script('launchctl', 'touch "$HOME/调用了 launchctl"')
        p.fake_claude([])
        result = p.pg('init', '--name', 'Example project', '--hooks', '--language', 'en', check=True,
                      env={'PG_LANG': 'en'})
        self.assertIn('Registered "Example project"', result.stdout)
        self.assertNotRegex(result.stdout + result.stderr, HAN)
        headers = p.pg('init', '--help', check=True, env={'PG_LANG': '', 'LC_ALL': 'zh_CN.UTF-8'})
        self.assertIn('Usage: pg init', headers.stdout)
        paths = p.locations()
        self.assertEqual(Path(paths['plan']).read_text(encoding='utf-8'), plan_file())
        self.assertEqual(Path(paths['inbox']), Path(paths['dir'], 'inbox'))
        self.assertFalse(Path(p.home, '调用了 launchctl').exists())
        self.assertFalse(Path(p.home, 'Library', 'LaunchAgents').exists())
        self.assertFalse(Path(p.path('PLAN.md')).exists())
        self.assertTrue(Path(p.path('.git/hooks/commit-msg')).exists())
        self.assertTrue(Path(p.path('.git/hooks/pre-push')).exists())

        p.pg('init', '--name', '忽略新名字', check=True)
        self.assertEqual(p.locations(fresh=True), paths)
        groups = json.loads(p.pg('groups', '--layers', cwd=p.home, check=True).stdout)
        self.assertEqual([q['name'] for q in groups['projects']], ['Example project'])
        self.assertEqual(groups['projects'][0]['key'], paths['key'])
        models = json.loads(p.pg('models', 'show', '--project', 'Example-project', cwd=p.home, check=True).stdout)
        self.assertEqual(models['project'], 'Example-project')
        self.assertIn('Paseo 的「项目」页', p.pg('brief', check=True).stdout)


class Start(Base):
    def test_登记了才能开工(self):
        p = self.p
        p.init_layout()
        r = p.start('测试线', 'nope')
        self.assertEqual(r.returncode, 2)
        self.assertIn('还没登记', r.stderr)
        r = p.start('测试线', 'feat-x', check=True)
        wt = r.stdout.strip().splitlines()[-1]
        self.assertTrue(os.path.isdir(wt))
        self.assertTrue(wt.startswith(os.path.join(p.home, '.cache/projectgarden')))
        self.assertEqual(p.git(p.root, 'config', 'branch.feat-x.line').stdout.strip(), '测试线')
        self.assertEqual(p.start('测试线', 'feat-x', check=True).stdout.strip().splitlines()[-1], wt)   # 重跑给同一个路径

    def test_另一个仓库使用同名分支(self):
        p = self.p
        remote = os.path.join(p.tmp, 'app.git')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', remote)
        p.git(p.tmp, 'clone', '-q', remote, p.path('app'))
        p.commit(p.path('app'), 'README.md', 'app\n', 'chore: 起仓库')
        p.git(p.path('app'), 'push', '-q', 'origin', 'HEAD:main')
        p.write('.gitignore', '/app/\n')
        p.init_layout({'steps/external.md': step_file('external', '扩展', repos=['app'], scope=['app:src/'])},
                      repos=[{'name': 'proj', 'path': '.'}, {'name': 'app', 'path': 'app'}])
        result = p.start('扩展', 'external', '--repo', 'app', check=True)
        wt = result.stdout.strip().splitlines()[-1]
        self.assertTrue(os.path.isdir(wt))
        self.assertEqual(p.git(wt, 'branch', '--show-current').stdout.strip(), 'external')

    def test_线到上限就挡(self):
        p = self.p
        p.init_layout()
        p.config(line_limit=1)
        wt = p.start('测试线', 'feat-x', check=True).stdout.strip().splitlines()[-1]
        p.commit(wt, 'x.txt', 'x\n', 'feat: 改点东西')
        p.git(wt, 'push', '-q', 'origin', 'feat-x')
        r = p.start('别的线', 'feat-y')
        self.assertEqual(r.returncode, 2)
        self.assertIn('并行步骤上限已满（1/1 步', r.stderr)
        r = p.start('别的线', 'feat-y', '--over-limit', '现网故障', check=True)
        self.assertEqual(p.git(p.root, 'config', 'branch.feat-y.overlimit').stdout.strip(), '现网故障')


class WorktreeConfig(Base):
    """Git 工作副本共用托管配置和事件目录。"""
    def setUp(self):
        super().setUp()
        p = self.p
        p.init_layout()
        p.config(check='true')
        self.wt = p.path('.claude', 'worktrees', 'w')
        p.git(p.root, 'worktree', 'add', '-q', '-b', 'w', self.wt, 'origin/main')

    def test_工作副本里能检查_共用托管配置(self):
        p = self.p
        wt = p.start('测试线', 'feat-x', check=True).stdout.strip().splitlines()[-1]
        p.commit(wt, 'x.txt', 'x\n', 'feat: 改点东西')
        p.pg('check', cwd=wt, check=True)
        self.assertTrue(p.git(p.root, 'rev-parse', '-q', '--verify', 'refs/checks/' + p.head(wt), check=False).stdout.strip())
        p.commit(self.wt, 'y.txt', 'y\n', 'feat: 再改点')
        p.config(check='false')                                    # 更新托管配置后工作副本立即读到
        r = p.pg('check', cwd=self.wt)
        self.assertEqual(r.returncode, 1, r.stderr)
        self.assertIn('检查没过', r.stderr)

    def test_工作副本的会话事件写到本机状态(self):
        p = self.p
        p.pg('event', 'stop', '--agent', 'sample', '--session', 'from-worktree', '--text', '改好了',
             cwd=self.wt, check=True)
        event = Path(p.locations()['events'], 'sample-from-worktree.jsonl')
        data = json.loads(event.read_text(encoding='utf-8'))
        self.assertEqual((data['cwd'], data['kind'], data['text']), (self.wt, 'stop', '改好了'))


class CheckAndPush(Base):
    def setUp(self):
        super().setUp()
        self.p.init_layout()

    def gate(self, check):
        p = self.p
        p.config(check=check)
        result = p.commit(p.root, 'code.txt', '改动\n', 'feat: 修改代码')
        self.assertEqual(result.returncode, 0, result.stderr)
        p.install_push_hook()
        self.assertTrue(os.path.exists(p.path('.git/hooks/pre-push')))

    def test_推main要凭证_推分支不用(self):
        p = self.p
        self.gate('true')
        r = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('要检查凭证', r.stderr)
        english = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False, env={'PG_LANG': 'en'})
        self.assertNotEqual(english.returncode, 0)
        self.assertIn('requires a check stamp', english.stderr)
        self.assertNotRegex(english.stderr, HAN)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:refs/heads/side')                # 分支随便推
        r = p.pg('check', check=True)
        self.assertIn('留了凭证', r.stdout)
        sha = p.head()
        self.assertTrue(p.remote_has('refs/checks/' + sha))
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        listing = Path(p.tmp) / 'sensitive-list'
        listing.write_text('EXAMPLE_PRIVATE_TERM\n', encoding='utf-8')
        p.config(check='true', repos=[{'name': 'proj', 'path': '.', 'real_info': str(listing)}])
        p.commit(p.root, 'document.txt', 'EXAMPLE_PRIVATE_TERM\n', 'docs: add document')
        for lang, fragment in (('en', 'sensitive-information list'), ('zh', '真实信息清单')):
            with self.subTest(lang=lang):
                result = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False, env={'PG_LANG': lang})
                self.assertNotEqual(result.returncode, 0, result.stderr)
                self.assertIn(fragment, result.stderr)
                if lang == 'en':
                    self.assertNotRegex(result.stderr, HAN)

    def test_别的机器查过的远端凭证也认(self):
        p = self.p
        self.gate('true')
        result = p.pg('check', check=True, env={'PG_LANG': 'en'})
        self.assertIn('Checks passed', result.stdout)
        self.assertNotRegex(result.stdout + result.stderr, HAN)
        sha = p.head()
        p.git(p.root, 'update-ref', '-d', 'refs/checks/' + sha)                       # 本机没有，只有远端
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')

    def test_检查没过不留凭证(self):
        p = self.p
        self.gate('false')
        r = p.pg('check')
        self.assertEqual(r.returncode, 1)
        self.assertNotEqual(p.git(p.root, 'rev-parse', '-q', '--verify', 'refs/checks/' + p.head(), check=False).returncode, 0)

    def test_有没提交的改动不查(self):
        p = self.p
        p.config(check='true')
        p.write('README.md', '改了没提交\n')
        r = p.pg('check')
        self.assertEqual(r.returncode, 2)
        self.assertIn('没提交的改动', r.stderr)

    def counted(self):
        """检查命令每跑一趟记一行：看 pg check 跑没跑。"""
        runs = os.path.join(self.p.tmp, 'runs')
        self.p.config(check='echo x >> %s' % runs)
        self.p.install_push_hook()
        def runs_so_far():
            if not os.path.exists(runs):
                return 0
            with open(runs, encoding='utf-8') as f:
                return f.read().count('x')
        return runs_so_far

    def side(self, msg, rel):
        p = self.p
        p.git(p.root, 'checkout', '-q', '-b', 'b')
        p.commit(p.root, rel, rel + '\n', msg)

    def test_分支上查过_并进最新主干再合_推主干不用再跑(self):
        p = self.p
        runs = self.counted()
        self.side('feat: 分支上改的', 'b.txt')
        p.git(p.root, 'checkout', '-q', 'main')
        p.commit(p.root, 'm.txt', 'm\n', 'docs: 主干往前走')                 # 别人推的
        p.pg('check', check=True)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        p.git(p.root, 'checkout', '-q', 'b')
        p.git(p.root, 'merge', '-q', '--no-edit', 'main')                     # 先把最新主干并进分支
        p.pg('check', check=True)
        checked = p.head()
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-edit', 'b')
        n = runs()
        r = p.pg('check', check=True)
        self.assertIn('检查 …… 查过了（%s）' % checked[:8], r.stdout)
        self.assertEqual(runs(), n)
        self.assertTrue(p.remote_has('refs/checks/' + p.head()))             # 挑中的段都有凭证，给合并提交留一条
        p.git(p.root, 'update-ref', '-d', 'refs/checks/' + checked)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        self.assertEqual(runs(), n)
        p.pg('check', '--force', check=True)                                  # --force 照跑
        self.assertEqual(runs(), n + 1)

    def test_树一样历史里没有_或树不一样_都拒(self):
        p = self.p
        self.counted()
        base = p.head()
        self.side('feat: 分支上改的', 'b.txt')
        p.pg('check', check=True)
        p.git(p.root, 'checkout', '-q', 'main')
        p.git(p.root, 'merge', '-q', '--squash', 'b')
        p.git(p.root, 'commit', '-q', '-m', 'feat: 压成一个')                 # 树跟查过的一样，历史里没有它
        r = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('要检查凭证', r.stderr)
        self.assertIn('检查 …… 过（', p.pg('check', check=True).stdout)       # pg check 也照跑
        p.git(p.root, 'reset', '-q', '--hard', base)
        p.commit(p.root, 'm.txt', 'm\n', 'docs: 主干往前走')
        p.git(p.root, 'merge', '-q', '--no-ff', '--no-edit', 'b')            # 查完主干又动了：树不一样
        r = p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('要检查凭证', r.stderr)

    def test_写理由硬推_远端记下(self):
        p = self.p
        self.gate('false')
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', env={'PG_PUSH_REASON': '现网故障'})
        self.assertTrue(p.remote_has('refs/unchecked/' + p.head()))


class RealInfoScan(Base):
    def test_整仓扫真实信息(self):
        """pg real-info <清单>：整仓检查（scripts/check）扫已跟踪文件用的，认法跟主干推送同一处（spec「真实信息」）。"""
        p = self.p
        lst = os.path.join(p.tmp, 'real-info.txt')
        with open(lst, 'w', encoding='utf-8') as f:
            f.write('# 假词\nquuxcorp\n')
        self.assertEqual(p.pg('real-info', lst).returncode, 0)
        p.write('docs/说明.md', '第一行\n这里写了 QuuxCorp\n')
        p.write('没跟踪.txt', 'quuxcorp\n')
        with open(p.path('bin.dat'), 'wb') as f:
            f.write(b'\x00quuxcorp\n')
        with open(p.path('latin.txt'), 'wb') as f:
            f.write(b'caf\xe9 quuxcorp\n')
        p.git(p.root, 'add', 'docs/说明.md', 'bin.dat', 'latin.txt')
        r = p.pg('real-info', lst)
        self.assertEqual(r.returncode, 1)
        self.assertEqual([l for l in r.stdout.splitlines() if '「' in l],     # 带 NUL 的、没跟踪的不扫；不是 UTF-8 的照扫
                         ['docs/说明.md:2：「quuxcorp」', 'latin.txt:1：「quuxcorp」'])
        r = p.pg('real-info', lst + '.不在')
        self.assertEqual(r.returncode, 2)
        self.assertIn('读不到', r.stderr)
        with open(lst, 'w', encoding='utf-8') as f:
            f.write('# 只有注释\n')
        r = p.pg('real-info', lst)
        self.assertEqual(r.returncode, 2)
        self.assertIn('一个词也没有', r.stderr)

class Hooks(Base):
    def test_查出没装的_装上以后都对(self):
        p = self.p
        p.init_layout(hooks=True)
        p.config(check='true')
        os.remove(p.path('.git/hooks/pre-commit'))                                    # 放计划的仓库的提交前检查
        os.remove(p.path('.git/hooks/pre-merge-commit'))                              # git merge 造合并提交时也查
        os.remove(p.path('.git/hooks/pre-push'))                                      # 推主干拦大文件、要凭证
        r = p.pg('hooks', '--check', '--json')
        self.assertEqual(r.returncode, 1)
        self.assertIn({'where': 'proj', 'kind': 'pre-push', 'state': 'missing'}, json.loads(r.stdout))
        self.assertIn({'where': 'proj', 'kind': 'pre-commit', 'state': 'missing'}, json.loads(r.stdout))
        self.assertIn({'where': 'proj', 'kind': 'pre-merge-commit', 'state': 'missing'}, json.loads(r.stdout))
        p.pg('hooks', check=True)
        r = p.pg('hooks', '--check', '--json', check=True)
        self.assertEqual(json.loads(r.stdout), [])

    def test_别的工具的钩子不动(self):
        p = self.p
        p.write('.git/hooks/commit-msg', '#!/bin/sh\necho 别的工具\n')
        p.pg('init', '--hooks', check=True)
        p.pg('hooks', check=True)
        self.assertEqual(p.git(p.root, 'status', '--porcelain').stdout, '')
        with open(p.path('.git/hooks/commit-msg')) as f:
            self.assertIn('别的工具', f.read())
        r = p.pg('hooks', '--check', '--json')
        self.assertIn({'where': 'main', 'kind': 'commit-msg', 'state': 'foreign'}, json.loads(r.stdout))

    def test_钩子被core_hooksPath顶掉要报(self):
        # 上游带的钩子工具（husky 这类）装依赖时把 core.hooksPath 指到自己的目录，git 就不跑 .git/hooks 里 pg 的钩子
        p = self.p
        p.init_layout(hooks=True)
        p.config(check='true')
        p.git(p.root, 'config', 'core.hooksPath', '.husky/_')
        r = p.pg('hooks')                                                              # 照常装，不偷偷取消，给两种修法
        self.assertTrue(os.path.exists(p.path('.git/hooks/pre-push')))
        self.assertEqual(p.git(p.root, 'config', 'core.hooksPath').stdout.strip(), '.husky/_')
        self.assertIn('.husky/_', r.stdout)
        self.assertIn('--unset core.hooksPath', r.stdout)
        self.assertIn('HUSKY=0', r.stdout)
        self.assertIn('hook commit-msg "$1"', r.stdout)
        r = p.pg('hooks', '--check', '--json')
        self.assertEqual(r.returncode, 1)                                              # 照旧算没装好
        self.assertEqual(json.loads(r.stdout), [{'where': 'proj', 'kind': 'core.hooksPath', 'state': 'bypassed', 'path': '.husky/_'}])
        self.assertIn('照上面的修法', p.pg('hooks', '--check').stdout)                  # 不叫人重跑 pg hooks（修不好）
        self.assertTrue(any('core.hooksPath' in s and '.husky/_' in s for s in p.stale()))   # 看板对账标出来
        p.git(p.root, 'config', 'core.hooksPath', '.git/hooks')                        # 指的就是自己的 hooks 目录：不算
        self.assertEqual(json.loads(p.pg('hooks', '--check', '--json', check=True).stdout), [])
        p.git(p.root, 'config', '--unset', 'core.hooksPath')
        self.assertEqual(json.loads(p.pg('hooks', '--check', '--json', check=True).stdout), [])
        other = os.path.join(p.tmp, 'other')                                           # 项目外的仓库（hook_repos）也查
        p.git(p.tmp, 'init', '-q', other)
        p.git(other, 'config', 'core.hooksPath', '.lefthook')
        p.machine_config(hook_repos=[{'path': other}])
        p.pg('hooks', '--all', check=True)
        r = p.pg('hooks', '--all', '--check')
        self.assertEqual(r.returncode, 1)
        self.assertIn('.lefthook', r.stdout)

    def test_提交说明_提醒和拦(self):
        p = self.p
        p.init_layout(hooks=True)
        r = p.commit(p.root, 'a.txt', '1\n', '改(x): 旧写法')
        self.assertEqual(r.returncode, 0)                                              # 默认只提醒
        self.assertIn('commit-style', r.stderr)
        p.config(commit_msg='block')
        p.pg('hooks', check=True)
        p.write('a.txt', '2\n')
        p.git(p.root, 'add', 'a.txt')
        for lang, fragment in (('en', 'Commit message rejected'), ('zh', '提交说明没过')):
            result = p.git(p.root, 'commit', '-m', 'invalid subject', check=False, env={'PG_LANG': lang})
            self.assertNotEqual(result.returncode, 0, result.stderr)
            self.assertIn(fragment, result.stderr)
            if lang == 'en':
                self.assertNotRegex(result.stderr, HAN)
        r = p.commit(p.root, 'a.txt', '2\n', 'fix(x): 新写法')
        self.assertEqual(r.returncode, 0)
        self.assertNotIn('计划', r.stderr)                                              # 没碰计划：提交前检查不说话
        p.git(p.plan_path(), 'update-ref', '-d', 'refs/pg/validated')
        r = p.commit(p.root, 'a.txt', '3\n', 'fix(x): 配置坏了也能提交')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('这次放行', r.stderr)

    def test_worktreeinclude_查缺项并只追加本机规矩(self):
        p = self.p
        p.write('CLAUDE.local.md', '# Local rules\n')
        p.init_layout(hooks=True)
        include = Path(p.path('.worktreeinclude'))
        original = b'# other local files\n.env.local'
        include.write_bytes(original)
        missing = p.pg('hooks', '--check')
        self.assertEqual(missing.returncode, 1, missing.stdout + missing.stderr)
        self.assertIn('CLAUDE.local.md', missing.stdout)
        self.assertEqual(include.read_bytes(), original)
        for _ in range(2):
            p.pg('hooks', check=True)
            self.assertEqual(include.read_bytes(), original + b'\nCLAUDE.local.md\n')
        p.pg('hooks', '--check', check=True)

    def test_旧会话钩子和未知钩子只在标准错误说一行(self):
        p = self.p
        for hook, message in (('claude', 'pg hooks'), ('other', 'other')):
            with self.subTest(hook=hook):
                r = p.pg('hook', hook, cwd=p.tmp, env={'PG_LANG': 'en'}, input='{}')
                self.assertEqual((r.returncode, r.stdout), (2, ''))
                self.assertEqual(len(r.stderr.splitlines()), 1)
                self.assertIn(message, r.stderr)
        self.assertNotIn('claude', p.pg('hook', '--help', check=True).stdout)



class Status(Base):
    def test_步的状态由git推出(self):
        p = self.p
        p.init_layout()
        self.assertEqual(p.step_state('feat-x'), 'ready')
        wt = p.start('测试线', 'feat-x', check=True).stdout.strip().splitlines()[-1]
        p.commit(wt, 'x.txt', 'x\n', 'feat: 改点东西\n\nStep: A1')
        p.git(wt, 'push', '-q', 'origin', 'feat-x')
        self.assertEqual(p.step_state('feat-x'), 'in-progress')
        p.git(p.root, 'fetch', '-q')
        p.git(p.root, 'merge', '-q', '--no-ff', 'origin/feat-x', '-m', "Merge branch 'feat-x'")
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        p.git(p.root, 'fetch', '-q')
        self.assertEqual(p.step_state('feat-x'), 'merged')
        p.git(p.root, 'tag', 'deploy/20260101-0000')
        p.git(p.root, 'push', '-q', 'origin', 'deploy/20260101-0000')
        p.git(p.root, 'fetch', '-q', '--tags')
        self.assertEqual(p.step_state('feat-x'), 'live')
        st = p.status()
        self.assertEqual(st['project'], '测试项目')
        a1 = st['requirements'][0]['steps'][0]
        self.assertEqual(a1['branches'], [{'repo': 'proj', 'branch': 'feat-x'}])

    def test_开工和续做_按难度和实际模型复盘(self):
        p = self.p
        p.init_layout()
        p.write('models.json',
                '{"rows":{"backend/medium":{"provider":"antigravity","model":"sample-model","effort":"high"}}}', root=p.data_path('config'))
        p.write('models-log.jsonl', '{"ts": 1, "row": "backend/medium", "from": null, "to": null}\n', root=p.data_path('machine'))
        result = p.start('测试线', 'feat-x', '--provider', 'antigravity', '--model', 'sample-model', effort='high', check=True)
        self.assertIn('难度', result.stdout)
        self.assertIn('主会话建议', result.stdout)
        wt = result.stdout.strip().splitlines()[-1]
        self.assertEqual(p.start('测试线', 'feat-x', effort=None, check=True).stdout.strip().splitlines()[-1], wt)
        p.py('from pgtool import core as C, effort as F\nC.load_config(%r)\n'
             'F.add(C.MANAGED.state, {"repo": C.primary(), "branch": "feat-y", "effort": "max", "kind": "start"})'
             % p.plan_path('config.json'), check=True)
        history = p.state_path('effort.jsonl')
        before = history.read_text(encoding='utf-8')
        self.assertEqual(len(before.splitlines()), 2)  # 对同一副本重跑 start 没记第二笔
        for branch, path, alias in [('feat-x', wt, 'A1'), ('feat-y', p.path('..', 'wt-y'), 'A3')]:
            if branch == 'feat-y':
                p.git(p.root, 'worktree', 'add', '-q', '-b', branch, path, 'origin/main')
            p.commit(path, branch + '.txt', 'x\n', 'feat: 改点东西\n\nStep: ' + alias)
            p.git(path, 'push', '-q', 'origin', branch)
            p.git(p.root, 'fetch', '-q')
            p.git(p.root, 'merge', '-q', '--no-ff', 'origin/' + branch, '-m', "Merge branch '%s'" % branch)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        rv = p.pg('review', '--no-fetch', check=True).stdout
        self.assertIn('按难度和实用模型比', rv)
        self.assertIn('| 第 1 版（01-01 08:00 起） | medium | antigravity / sample-model | high | 1 |', rv)   # 开工当时是第几版表
        self.assertIn('| 第 1 版（01-01 08:00 起） | hard | 不明 | max | 1 |', rv)
        self.assertIn('数据不够', rv)
        self.assertEqual(history.read_text(encoding='utf-8'), before)

    def test_旧开工记录按规范名称显示且原文保留(self):
        p = self.p
        p.init_layout()
        cases = [
            ('feat-x', {'hit': '第 2 问（碰真号）、第 4 问（锁）'}, ['高风险变更', '并发与时序'], '碰真号；锁', [2, 4]),
            ('feat-y', {'hits': ['做法没定', '错了难收拾', '跨仓库或改约定', '有并发时序']},
             ['方案未定', '高风险变更', '跨仓库或协议变更', '并发与时序'], '', [1, 2, 3, 4]),
        ]
        path = p.state_path('effort.jsonl')
        before = ''.join(json.dumps(dict(record, repo='proj', branch=branch, effort='high', kind='start'), ensure_ascii=False) + '\n'
                         for branch, record, *_ in cases)
        p.write(str(path), before)
        status = p.status()
        steps = status['standalone_steps'] + [s for r in status['requirements'] for s in r['steps']]
        by_step = {s['step']: s['efforts'] for s in steps}
        for branch, _, names, why, ids in cases:
            with self.subTest(branch=branch):
                record, = by_step[branch]
                self.assertNotIn('hits', record)
                self.assertEqual(record['hit_ids'], ids)
                out = p.pg('step', 'show', branch, check=True).stdout
                self.assertIn('档位  high · ' + '、'.join(names), out)
                if why:
                    self.assertIn('为什么：' + why, out)
                js = json.loads(p.pg('step', 'show', branch, '--json', check=True).stdout)
                self.assertEqual((js['effort'], js['effort_hits'], js['why'], js['changes']), ('high', names, why, []))
        self.assertEqual(path.read_bytes(), before.encode('utf-8'))


class StatusReadOnly(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = Project()
        cls.addClassCleanup(cls.p.close)
        cls.p.init_layout()

    def test_文字版也能跑(self):
        r = self.p.pg('status', check=True)
        self.assertIn('做一件事：已细化', r.stdout)
        english = self.p.pg('status', check=True, env={'PG_LANG': 'en'}).stdout
        self.assertIn('Detailed', english)
        self.assertNotIn('已细化', english)
        for command in ('status', 'next'):
            with self.subTest(command=command):
                before = self.p.pg(command, '--json', check=True).stdout
                after = self.p.pg(command, '--json', check=True, env={'PG_LANG': 'en'}).stdout
                self.assertEqual(json.loads(before), json.loads(after))

    def test_会话名带项目名也认得出线(self):
        # 会话名「<项目> <线名>」（项目名可以只写开头一段）：计划里点了名的线对得上；没点名的，带了项目名也算一条线；
        # 既没点名也没带项目名的，不算线
        p = self.p
        fake = [{'agent': 'claude', 'id': 's1', 'name': '测试 测试线', 'busy': True},
                {'agent': 'claude', 'id': 's2', 'name': '测试项目 看板线', 'busy': False},
                {'agent': 'claude', 'id': 's3', 'name': '随便问问', 'busy': False}]
        out = p.py('import json\nfrom pgtool import core as C, agents as A, seats as ST\nC.load_config(%r)\n'
                   'A.sessions = lambda names, now, root, worktrees, codex_ids: ([dict(s, cwd=root) for s in %r], [])\n'
                   'd = C.collect()\n'
                   'print(json.dumps({"lines": [[l["key"], l["busy"], [s["id"] for s in l["sessions"]]] for l in d["lines"]],'
                   ' "others": [s["id"] for s in d["others"]], "brief": ST.brief(d, None, "s1")}, ensure_ascii=False))'
                   % (p.plan_path('config.json'), fake), check=True).stdout
        d = json.loads(out)
        self.assertEqual(d['lines'], [['测试', True, ['s1']], ['看板', False, ['s2']]])
        self.assertEqual(d['others'], ['s3'])
        self.assertIn('还没对上哪一步', d['brief'])                                     # 开工提示按步出：线名对不上哪一步
        self.assertIn('## 占着的步', d['brief'])


class Reconcile(Base):
    """看板对账：推不出来、要人补的，一句一条。"""
    def has(self, words):
        stale = self.p.stale()
        return any(all(w in s for w in words) for s in stale), stale

    def test_推了没登记的分支(self):
        p = self.p
        p.init_layout(hooks=True)
        p.git(p.root, 'checkout', '-q', '-b', 'stray')
        p.commit(p.root, 's.txt', 's\n', 'feat: 没登记的活')
        p.git(p.root, 'push', '-q', 'origin', 'stray')
        ok, stale = self.has(['`stray`', '没登记'])
        self.assertTrue(ok, stale)

    def test_缺钩子(self):
        p = self.p
        p.init_layout(hooks=True)
        os.remove(p.path('.git/hooks/commit-msg'))
        ok, stale = self.has(['钩子', 'commit-msg', '没装'])
        self.assertTrue(ok, stale)

    def test_写理由硬推main(self):
        p = self.p
        p.init_layout(hooks=True)
        p.config(check='false')
        p.pg('hooks', check=True)
        self.assertEqual(p.commit(p.root, 'code.txt', '改动\n', 'feat: 修改代码').returncode, 0)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main', env={'PG_PUSH_REASON': '现网故障'})
        ok, stale = self.has(['没过检查就推了', '现网故障'])
        self.assertTrue(ok, stale)

    def test_都对时不报这几样(self):
        p = self.p
        p.init_layout(hooks=True)
        stale = p.stale()
        self.assertFalse([s for s in stale if '钩子' in s or '没写它' in s or '没过检查' in s], stale)


if __name__ == '__main__':
    unittest.main()


class SameBranchTwoRepos(Base):
    """两个仓库各开一个同名分支，pg status 和 pg step show 带仓库标签分得清，主仓库的不带。"""
    def setUp(self):
        super().setUp()
        p = self.p
        app_remote = os.path.join(p.tmp, 'app.git')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', app_remote)
        p.git(p.tmp, 'clone', '-q', app_remote, p.path('app'))
        p.commit(p.path('app'), 'README.md', 'app\n', 'chore: 起仓库')
        p.git(p.path('app'), 'push', '-q', 'origin', 'HEAD:main')
        p.write('.gitignore', '/app/\n')
        p.init_layout({'steps/same.md': step_file('same', '做一件事', repos=['proj', 'app'], scope=['x/', 'app:x/'], aliases=['A1'])},
                      repos=[{'name': 'proj', 'path': '.'}, {'name': 'app', 'path': 'app', 'label': 'app'}])
        p.start('测试线', 'same', check=True)
        p.start('测试线', 'same', '--repo', 'app', effort='high', check=True)

    def test_占着的步和status带仓库标签(self):
        p = self.p
        out = p.pg('status', check=True).stdout
        self.assertIn('「做一件事」', out)
        self.assertNotIn('A1', out)
        js = p.status()
        self.assertEqual([t['branches'] for t in js['steps_taken']], [[['', 'same'], ['app', 'same']]])
        got = js['standalone_steps'][0]['branches']
        self.assertEqual(sorted((b['repo'], b['branch']) for b in got), [('app', 'same'), ('proj', 'same')])
    def test_实用档按仓库分开(self):
        p = self.p
        js = json.loads(p.pg('step', 'show', 'A1', '--json', check=True).stdout)
        names = sorted(x['name'] for x in js['efforts'])
        self.assertEqual(names, ['app same', 'same'])
        app = next(x for x in js['efforts'] if x['repo'] == 'app')
        self.assertEqual((app['hits'], app['effort']), ([], 'high'))
        out = p.pg('step', 'show', 'A1', check=True).stdout
        self.assertIn('same：实际使用', out)
        self.assertIn('app same：实际使用', out)


class HitWhy(unittest.TestCase):
    """读取开工记录时保留判定项和原因。"""
    def test_开工记录保留判定项和原因(self):
        import sys
        sys.path.insert(0, SRC)
        from pgtool import effort as F

        fixture = Path(__file__).resolve().parents[3] / 'spec/fixtures/layout/effort-hit-ids.json'
        for case in json.loads(fixture.read_text(encoding='utf-8')):
            with self.subTest(hits=case['hits']):
                self.assertEqual(F.hit_ids(case['hits']), case['expect'])

        reason = '错了难收拾：碰真号（生产）'
        expected = (['高风险变更'], '碰真号（生产）')
        aliases = ['做法没定', '错了难收拾', '跨仓库或改约定', '有并发时序']
        names = ['方案未定', '高风险变更', '跨仓库或协议变更', '并发与时序']
        for parse, value, wanted in (
            (F.legacy, reason, expected),
            (F.fields, {'hit': reason}, expected),
            (F.legacy, '、'.join(aliases), (names, '')),
            (F.fields, {'hits': aliases}, (names, '')),
            (F.fields, {'hits': ['审查或负责人']}, (['规划或审查'], '')),
            (F.legacy, '第 5 问', (['规划或审查'], '')),
        ):
            with self.subTest(parser=parse.__name__, value=value):
                self.assertEqual(parse(value), wanted)
        start = {'branch': 'sample', 'kind': 'start', 'effort': 'medium', 'hits': []}
        change = dict(start, kind='change', effort='high', hits=aliases)
        self.assertEqual(F.by_branch([start, change])[('', 'sample')]['hits'], names)
