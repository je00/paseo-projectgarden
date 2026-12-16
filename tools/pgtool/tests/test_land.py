# -*- coding: utf-8 -*-
"""合并命令 pg land 在临时项目和临时远端上真跑（spec「合并」）：默认做法一路合上、清掉工作副本和分支、不动共用检出的工作区；
两个进程同时合排队、等锁超时；冲突、检查红、缺审查记录停下，修好重跑；推被拒重来；配了合并命令的仓库；两个仓库照先后合、重跑只做没做完的；
--dry-run 不改东西。检查命令、合并命令是临时目录里的小脚本，照 ctl/ 下的记号文件决定怎么回（hold 卡住、red 红、race 半路别人推主干，
mode 是合并命令的 ok、fail、lie）。几个类各起一份临时项目（setUpClass），类里的测试共用，各用各的步。"""
import json
import os
import shutil
import sys
import unittest
from pathlib import Path

from harness import Project, plan_file, req_file, step_file, wait_for
from test_spec import load

STEPS = (('cart', '购物车', 'cart/'), ('fav', '收藏夹', 'fav/'), ('orders', '订单列表', 'orders/'),
         ('search', '搜索', 'search/'), ('price', '价格', 'price/'), ('coupon', '优惠券', 'coupon/'),
         ('paying', '付款', 'pay/'), ('ship', '发货', 'ship/'), ('rate', '评价', 'rate/'),
         ('refund', '退货', 'refund/'), ('follow', '同步检出', 'follow/'))


def plan_files(two_repos):
    req = 'shop'
    files = {'PLAN.md': plan_file([(req, '商城')]), 'requirements/shop.md': req_file(req, '商城')}
    for i, (name, title, scope) in enumerate(STEPS, 20):
        files[f'steps/{name}.md'] = step_file(name, title, req=req, scope=[scope], aliases=[str(i)])
    if two_repos:
        files['steps/order.md'] = step_file('order', '下单', req=req, repos=['proj', 'api'],
                                           scope=['order/', 'api:order/'], aliases=['40'])
    return files


CHECK = '''\
d=%(ctl)s
[ -f $d/red ] && { echo "第 3 条测试没过：购物车总价算错"; exit 1; }
[ -f $d/slow ] && { echo "跑到一半了"; sleep 1; }
while [ -f $d/hold ]; do sleep 0.05; done
if [ -f $d/race ]; then
  rm $d/race
  cd %(other)s && git pull -q --no-rebase origin main && echo x >> race.txt && git add race.txt &&
  git commit -q -m "chore: 别人先合了" && git push -q --no-verify origin HEAD:main
fi
exit 0
'''

MERGE = '''\
case $(cat %(ctl)s/mode) in
  fail) i=0; while [ $i -lt 60 ]; do echo "合并工具第 $i 行"; i=$((i+1)); done; echo "全量检查没过"; exit 1;;
  lie) echo "合好了"; exit 0;;
esac
cd %(tool)s && git fetch -q origin && git checkout -q -B main origin/main &&
git merge -q --no-ff -m "Merge branch '$1'" "origin/$1" && git commit -q --allow-empty -m "chore: 发版" &&
git push -q origin main && git push -q origin --delete "$1"
'''


def read(path):
    if not os.path.exists(path):
        return ''
    with open(path, encoding='utf-8') as f:
        return f.read()


class Base(unittest.TestCase):
    """一份临时项目：计划开好、各分支记好档；检查命令是 ctl 控制的脚本；other 是别人的一份检出（往主干推东西用）。"""
    two_repos = False

    @classmethod
    def setUpClass(cls):
        p = cls.p = Project(managed=True)
        cls.addClassCleanup(p.close)
        cls.ctl, cls.other = os.path.join(p.tmp, 'ctl'), os.path.join(p.tmp, 'other')
        os.makedirs(cls.ctl)
        sh = os.path.join(p.tmp, 'check.sh')
        p.write(sh, CHECK % {'ctl': cls.ctl, 'other': cls.other})
        repos = [{'name': 'proj', 'path': '.', 'check': 'sh %s' % sh, 'review_paths': ['pay/']}]
        if cls.two_repos:
            api = os.path.join(p.tmp, 'api.git')
            p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', api)
            p.git(p.tmp, 'clone', '-q', api, p.path('api'))
            p.commit(p.path('api'), 'README.md', '接口\n', 'chore: 起仓库')
            p.git(p.path('api'), 'push', '-q', 'origin', 'HEAD:main')
            p.git(p.tmp, 'clone', '-q', api, os.path.join(p.tmp, 'tool'))
            p.write(os.path.join(p.tmp, 'merge.sh'), MERGE % {'ctl': cls.ctl, 'tool': os.path.join(p.tmp, 'tool')})
            repos.append({'name': 'api', 'path': 'api', 'label': 'api', 'merge': 'sh %s {branch}' % os.path.join(p.tmp, 'merge.sh'),
                          'check': 'echo 不该跑; exit 1', 'merge_runs_check': True})     # 合并命令自己带检查：pg land 不先跑 pg check
            p.write('.gitignore', '/api/\n')
        p.seed_layout(plan_files(cls.two_repos), pristine=not cls.two_repos, hooks=True, repos=repos, line_limit=10)
        p.remove_commit_hooks()
        p.git(p.tmp, 'clone', '-q', p.remote, cls.other)

    def mark(self, name, text=''):
        with open(os.path.join(self.ctl, name), 'w', encoding='utf-8') as f:
            f.write(text)

    def unmark(self, name):
        os.remove(os.path.join(self.ctl, name))

    def wt(self, b, repo='proj'):
        return os.path.join(self.p.home, '.cache/projectgarden/测试项目/%s-%s' % (repo, b))

    def take(self, step, b, files, env=None):
        """领一步，在各仓库的工作副本里提交 files {仓库: 文件}。"""
        self.p.pg('take', step, env=env, check=True)
        for repo, f in files.items():
            r = self.p.commit(self.wt(b, repo), f, '%s 的改动\n' % b, 'feat(%s): 加 %s' % (b, f), verify=False)
            self.assertEqual(r.returncode, 0, r.stderr)

    def land(self, *args, cwd=None, code=0, env=None):
        r = self.p.pg('land', *args, cwd=cwd, env=env)
        self.assertEqual(r.returncode, code, r.stdout + r.stderr)
        return r.stdout + r.stderr

    def failure(self, branch, the_repo='proj'):
        return json.loads(read(self.p.state_path('land-failed.json')) or '{}').get('%s:%s' % (the_repo, branch))

    def push_main(self, rel, text):
        """别人往主干推一个提交（不经钩子）。"""
        p = self.p
        p.git(self.other, 'pull', '-q', '--no-rebase', 'origin', 'main')
        p.commit(self.other, rel, text, 'chore: 别人改了 %s' % rel)
        p.git(self.other, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        return p.head(self.other)

    def main_of(self, repo_dir=None):
        d = repo_dir or self.p.root
        self.p.git(d, 'fetch', '-q', 'origin')
        return self.p.git(d, 'rev-parse', 'origin/main').stdout.strip()

    def landed(self, b, repo_dir=None, repo='proj'):
        """b 合进了远端主干（合并提交的标题照认），工作副本、本地分支、远端分支都清掉了。-> 合并提交。"""
        p, d = self.p, repo_dir or self.p.root
        top = self.main_of(d)
        log = p.git(d, 'log', '--first-parent', '--format=%H %s', top).stdout
        merge = next((l.split()[0] for l in log.splitlines() if l.endswith("Merge branch '%s'" % b)), None)
        self.assertTrue(merge, '主干上没有合 %s 的提交：\n%s' % (b, log))
        self.assertFalse(os.path.exists(self.wt(b, repo)))
        self.assertEqual(p.git(d, 'branch', '--list', b).stdout.strip(), '')
        self.assertEqual(p.git(d, 'ls-remote', 'origin', 'refs/heads/' + b).stdout.strip(), '')
        return merge


class Land(Base):
    def test_默认做法一路合上_共用检出有别人的改动也不动(self):
        p = self.p
        self.take('cart', 'cart', {'proj': 'cart/a.txt'}, env={'CLAUDE_CODE_SESSION_ID': 'sample-land'})
        key = 'branch.cart.claudesession'
        self.assertEqual(p.git(p.root, 'config', '--get', key, check=False).stdout.strip(), 'sample-land')
        p.git(self.wt('cart'), 'push', '-q', 'origin', 'cart')          # 推过的分支：合上以后远端的也删
        head = p.head(self.wt('cart'))
        before = p.head()
        p.write('README.md', '别人正在改\n')
        try:
            out = self.land(cwd=self.wt('cart'))               # 在工作副本里跑，不写步
            merge = self.landed('cart')
            self.assertEqual(p.git(p.root, 'config', '--get', key, check=False).returncode, 1)
            self.assertEqual(p.git(p.root, 'log', '-1', '--format=%P', merge).stdout.split(), [before, head])
            self.assertIn(merge[:8], out)
            self.assertIn('已合并', out)
            self.assertIn('工作副本删了', out)
            self.assertIn('没跟上', out)                       # 共用检出不干净：不动它
            self.assertEqual(p.head(), before)
            with open(p.path('README.md'), encoding='utf-8') as f:
                self.assertEqual(f.read(), '别人正在改\n')
        finally:
            p.git(p.root, 'checkout', 'README.md')

    def test_dry_run_什么都不改_再真合_共用检出跟上主干(self):
        p = self.p
        self.take('fav', 'fav', {'proj': 'fav/a.txt'})
        snap = lambda: [p.git(p.root, 'for-each-ref').stdout, p.git(p.root, 'ls-remote', 'origin').stdout,
                        p.git(p.root, 'worktree', 'list').stdout, p.git(p.root, 'status', '--porcelain').stdout,
                        p.git(self.wt('fav'), 'status', '--porcelain').stdout, p.head(self.wt('fav'))]
        was = snap()
        out = self.land('21', '--dry-run')
        self.assertEqual(snap(), was)
        for word in ('并进分支', '跑检查', "Merge branch 'fav'", self.wt('fav')):
            self.assertIn(word, out)
        self.land('fav')
        merge = self.landed('fav')
        self.assertEqual(p.head(), merge)                     # 共用检出干净：快进到合并提交

    def test_另一个_fetch_写入多条候选时共用检出仍快进(self):
        p = self.p
        self.take('follow', 'follow', {'proj': 'follow/a.txt'})
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:refs/heads/side')
        # 推完主干后插入另一次真正的 fetch。旧 pull 自己取完远端时再插入一次，
        # 固定在它读取 FETCH_HEAD 前，避免用睡眠碰运气。
        p.stub_script('git', """\
"$PG_TEST_GIT" "$@" || exit $?
case "$3 $4 $5" in
  'push origin '*:refs/heads/main)
    "$PG_TEST_GIT" -C "$PG_TEST_SHARED" fetch -q origin main side ;;
esac
if [ "$1 $2" = "fetch --update-head-ok" ]; then
    "$PG_TEST_GIT" fetch -q origin main side
fi
""")
        try:
            out = self.land('follow', env={'GIT_EXEC_PATH': p.stub, 'PG_TEST_GIT': shutil.which('git'),
                                           'PG_TEST_SHARED': p.root})
        finally:
            os.remove(os.path.join(p.stub, 'git'))
        entries = read(p.path('.git/FETCH_HEAD')).splitlines()
        self.assertEqual(sum('\t\t' in entry for entry in entries), 2)
        self.assertNotIn('没跟上主干', out)
        self.assertEqual(p.head(), self.landed('follow'))

    def test_推被拒_重新并入再来(self):
        p = self.p
        self.take('ship', 'ship', {'proj': 'ship/a.txt'})
        self.mark('race')                                       # 检查跑到一半，别人往主干推了一个提交
        out = self.land('ship')
        self.assertIn('主干又动了', out)
        merge = self.landed('ship')
        first = p.git(p.root, 'rev-parse', merge + '^1').stdout.strip()
        self.assertEqual(p.git(p.root, 'log', '-1', '--format=%s', first).stdout.strip(), 'chore: 别人先合了')


class Guards(Base):
    def test_合并结果的域文档格式不合格不推(self):
        p = self.p
        self.take('rate', 'rate', {'proj': 'rate/a.txt'})
        wt, rel = self.wt('rate'), 'GLOSSARY.md'
        p.write(rel, '缺少标题。\n', root=wt)
        p.git(wt, 'add', rel)
        p.git(wt, 'commit', '-q', '--no-verify', '-m', 'docs: 改术语')
        before = self.main_of()
        out = self.land('rate', code=1)
        self.assertIn('域文档格式不合格', out)
        self.assertIn('doc-format', out)
        self.assertEqual(self.failure('rate')['why'], 'format')
        self.assertEqual(self.main_of(), before)
        p.commit(wt, rel, '# 术语\n\n业务用语。\n', 'docs: 补齐术语表')
        self.land('rate')
        self.landed('rate')

    def test_跑检查时每分钟打一行(self):
        self.take('refund', 'refund', {'proj': 'refund/a.txt'})
        self.mark('slow')
        try:
            out = self.land('refund', env={'PG_LAND_TICK_SECONDS': '0.3'})
        finally:
            self.unmark('slow')
        self.assertRegex(out, r'  还在跑检查：[0-9.]+ 分钟了，在跑「检查」（这段 [0-9.]+ 分钟），这段最新一行：跑到一半了\n')
        self.assertNotIn('最新一行：还在跑', out)                    # 不套 pg check 自己的进度行
        self.landed('refund')


class Queue(Base):
    def test_同时合两步_后到的等_等锁超时说谁占着(self):
        p = self.p
        self.take('orders', 'orders', {'proj': 'orders/a.txt'})
        self.take('search', 'search', {'proj': 'search/a.txt'})
        self.mark('hold')                                       # 订单列表卡在检查里，拿着锁
        logs = [os.path.join(p.tmp, n) for n in ('a.log', 'b.log')]
        cmd = [sys.executable, '-m', 'pgtool', 'land']
        with open(logs[0], 'w') as f:
            a = p.spawn(cmd + ['orders'], stdout=f)
        wait_for(lambda: '跑检查' in read(logs[0]), 20, '订单列表跑到检查')

        p.config(land_wait_minutes=0.01)                        # 等不到一秒
        out = self.land('search', code=1)
        self.assertIn('订单列表', out)
        self.assertIn('占着', out)
        p.config(land_wait_minutes=30)

        with open(logs[1], 'w') as f:
            b = p.spawn(cmd + ['search'], stdout=f)
        wait_for(lambda: '在等' in read(logs[1]), 20, '搜索排队')
        self.assertIn('订单列表', read(logs[1]))
        self.unmark('hold')
        self.assertEqual([a.wait(60), b.wait(60)], [0, 0], read(logs[0]) + read(logs[1]))
        first, second = self.landed('orders'), self.landed('search')
        self.assertEqual(p.git(p.root, 'rev-parse', second + '^1').stdout.strip(), first)


class Stops(Base):
    def test_冲突停_解完重跑合上(self):
        p = self.p
        self.take('price', 'price', {'proj': 'price/p.txt'})
        self.push_main('price/p.txt', '主干上的价格\n')
        out = self.land('price', code=1)
        self.assertIn('price/p.txt', out)
        self.assertIn('解完提交后重跑 pg land', out)
        self.assertEqual(self.failure('price')['why'], 'conflict')
        wt = self.wt('price')
        self.assertIn('有没提交的改动', self.land('price', code=2))      # 没解完：拒，说哪个文件
        p.write('price/p.txt', '解好的价格\n', root=wt)
        p.git(wt, 'add', 'price/p.txt')
        p.git(wt, 'commit', '-q', '--no-edit')
        self.land('price')
        self.landed('price')

    def test_检查红停_暂停接手后修好合上(self):
        p = self.p
        self.take('coupon', 'coupon', {'proj': 'coupon/a.txt'})
        p.write('coupon/draft.txt', '草稿\n', root=self.wt('coupon'))
        self.assertIn('coupon/draft.txt', self.land('coupon', code=2))
        os.remove(os.path.join(self.wt('coupon'), 'coupon/draft.txt'))
        wt = self.wt('coupon')
        p.git(wt, 'push', '-q', 'origin', 'coupon')
        self.mark('red')
        out = self.land('coupon', code=1)
        head = p.head(wt)
        self.assertEqual(self.failure('coupon')['head'], head)
        self.assertEqual(self.failure('coupon')['why'], 'check')

        def detail():
            return json.loads(p.pg('step-data', 'coupon', check=True).stdout)

        self.assertEqual([w['action']['id'] for w in detail()['waiting']], ['reassign'])
        p.pg('pause', 'coupon', '--why', '等检查修好', check=True)
        self.assertFalse(os.path.exists(wt))
        self.assertTrue(p.remote_has('refs/heads/coupon'))
        self.assertIsNone(self.failure('coupon'))
        state = p.state_path()
        pause_file = os.path.join(state, 'paused.json')
        pause = json.loads(read(pause_file))['proj:coupon']
        self.assertEqual((pause['head'], pause['why']), (head, '等检查修好'))
        self.assertTrue(os.path.isfile(os.path.join(state, 'paused.lock')))
        paused = detail()
        self.assertEqual((paused['mark'], paused['paused_at'], paused['waiting']), ('paused', pause['at'], []))

        p.start('优惠券', 'coupon', check=True)
        self.assertEqual(json.loads(read(pause_file)), {})
        self.land('coupon', code=1)
        self.assertEqual([w['action']['id'] for w in detail()['waiting']], ['reassign'])

        def mark():
            status = p.status()
            return next(r['mark'] for st in status['requirements'] for r in st['steps'] if r['step'] == 'coupon')
        self.assertEqual(mark(), 'merge-failed')
        p.commit(self.wt('coupon'), 'coupon/a.txt', '修好券的合计。\n', 'fix: 修好优惠券')
        self.assertEqual(mark(), 'paused')
        self.assertIsNone(self.failure('coupon'))
        self.assertEqual(out.count('购物车总价算错'), 1, out)       # 红的输出只贴一遍
        for word in ('.log', '重跑 pg land', 'pg step add', 'pg pause coupon --why', '不绕过检查'):
            self.assertIn(word, out)
        self.unmark('red')
        self.land('coupon')
        self.assertIsNone(self.failure('coupon'))
        self.landed('coupon')

    def test_缺审查记录停_补上重跑合上(self):
        p = self.p
        p.write('models.json',
                '{"rows":{"review/medium":{"provider":"claude","model":"sample-review","effort":"high"}}}', root=p.data_path('config'))
        got = p.pg('take', 'paying', check=True).stdout                  # 范围 pay/ 碰了安全路径：领到时就提示
        self.assertIn('碰了安全路径', got)
        self.assertIn('审查子代理建议 claude · sample-review · 档 high', got)
        p.commit(self.wt('paying'), 'pay/key.txt', '钥匙\n', 'feat(pay): 加钥匙')
        out = self.land('paying', '--dry-run')
        self.assertIn('还没有记录，会停', out)
        self.assertIn('pg reviewed', out)
        out = self.land('paying', code=1)
        self.assertEqual(self.failure('paying')['why'], 'review')
        self.assertIn('pay/key.txt', out)
        self.assertIn('pg reviewed', out)
        p.pg('reviewed', '--by', '审查子代理', cwd=self.wt('paying'), check=True)
        self.land('paying')
        self.landed('paying')


class TwoRepos(Base):
    two_repos = True

    def test_照先后合_合并命令没合上和失败停_重跑只做没做完的(self):
        p = self.p
        api = p.path('api')
        self.take('order', 'order', {'proj': 'order/a.txt', 'api': 'order/b.txt'})
        self.mark('mode', 'lie')
        out = self.land('order', code=1)
        first = self.landed('order')                            # 主仓库排在前面，先合上了
        self.assertIn('合并命令说成功了，但分支不在主干里', out)
        self.assertTrue(os.path.isdir(self.wt('order', 'api')))

        self.mark('mode', 'fail')
        out = self.land('order', code=1)
        self.assertIn('已经合上', out)
        self.assertIn('合并命令自己带检查', out)
        self.assertNotIn('不该跑', out)
        self.assertEqual(out.count('全量检查没过'), 1, out)
        self.assertIn('pg pause order --why', out)
        self.assertNotIn('合并工具第 0 行', out)               # 只打末尾 40 行
        self.assertIn('.log', out)

        self.mark('mode', 'ok')
        out = self.land('order')
        merge = self.landed('order', api, 'api')
        self.assertEqual(self.main_of(), first)
        self.assertEqual(p.git(api, 'log', '-1', '--format=%s', 'origin/main').stdout.strip(), 'chore: 发版')
        self.assertIn(merge[:8], out)


class LandTidy(unittest.TestCase):
    def test_按项目部署方式在合并成功后收口(self):
        for case in load('land-tidy.json')['cases']:
            with self.subTest(case['why']):
                p = Project()
                try:
                    self.land_case(p, case)
                finally:
                    p.close()

    def land_case(self, p, case):
        config = case['config']
        for repo in config['repos'][1:]:
            remote = os.path.join(p.tmp, repo['name'] + '.git')
            p.git(p.tmp, 'clone', '-q', '--bare', p.remote, remote)
            p.git(p.tmp, 'clone', '-q', remote, p.path(repo['path']))
            p.write('.gitignore', '/%s/\n' % repo['path'])
        step = 'steps/cart.md'
        repo_map = {repo['name']: repo['path'] for repo in config['repos']}
        repos = case['step_repos']
        scope = ['cart/' if name == 'proj' else name + ':cart/' for name in repos]
        body = step_file('cart', '购物车', scope=scope, repos=repos)
        p.init_layout({step: body}, **config)
        # 收口用例直接开副本，领步行为由 test_take 单独验证。
        for name in repos:
            wt = os.path.join(p.home, '.cache/projectgarden/测试项目/%s-cart' % name)
            p.git(p.path(repo_map[name]), 'worktree', 'add', '-qb', 'cart', wt, 'origin/main')
            if name not in case.get('empty_repos', []):
                self.assertEqual(p.commit(wt, 'cart/a.txt', '改动\n', 'feat: 改购物车').returncode, 0)
        result = p.pg('land', 'cart', check=True)
        self.assertIn('现在：' + ('已完成' if case['done'] else '已合并'), result.stdout)
        self.assertEqual(result.stdout.count('收口（pg plan tidy）：'), case['tidy_runs'], result.stdout + result.stderr)
        for name in repos:
            log = p.git(p.path(repo_map[name]), 'log', '--first-parent', '--format=%s', 'origin/main').stdout
            self.assertIn("Merge branch 'cart'", log.splitlines())
        self.assertIn('name: cart', p.read_plan('steps/done/cart.md' if case['done'] else step))
        if tag := case.get('release_after'):
            p.git(p.remote, 'tag', tag, 'main')
            p.pg('deploy', '--dry-run', check=True)
            self.assertIn('name: cart', p.read_plan(step))
            p.pg('deploy', check=True)
            self.assertIn('name: cart', p.read_plan('steps/done/cart.md'))
            self.assertFalse(p.remote_has('refs/tags/deploy/*'))


class WorktreeLand(unittest.TestCase):
    def test_Windows_占用已摘掉的空副本仍收口并可清理(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(deploy=True)
        p.pg('take', 'feat-x', check=True)
        wt = Path(p.home, '.cache/projectgarden/测试项目/proj-feat-x')
        self.assertEqual(p.commit(wt, 'x/example.txt', '改动\n', 'fix: 完成样例').returncode, 0)
        p.git(wt, 'push', '-q', 'origin', 'feat-x')

        # 模拟 Git 摘掉副本后，Windows 因调用方还在这个目录而无法删除空目录。
        simulate = '''
import os
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import Mock
from pgtool import cli, land

real_git = land.git
def git(cwd, *args, **kwargs):
    if args[:2] == ('worktree', 'remove') and os.environ.get('KEEP_REGISTERED'):
        return CompletedProcess(args, 255, '', 'error: failed to delete: Permission denied')
    result = real_git(cwd, *args, **kwargs)
    if args[:2] == ('worktree', 'remove'):
        result.check_returncode()
        Path(args[-1]).mkdir()
        return CompletedProcess(result.args, 255, '', 'error: failed to delete: Permission denied')
    return result

land.OS = Mock(wraps=land.OS, WINDOWS=True)
land.git = git
cli.run(['land'])
'''
        still_registered = p.py(simulate, cwd=wt, env={'KEEP_REGISTERED': '1'})
        self.assertEqual(still_registered.returncode, 3, still_registered.stdout + still_registered.stderr)
        self.assertTrue((wt / '.git').is_file())

        result = p.py(simulate, cwd=wt)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('离开这个目录后可删', result.stdout)
        self.assertNotIn('工作副本删了', result.stdout)
        self.assertEqual(list(wt.iterdir()), [])
        self.assertEqual(p.git(p.root, 'log', '-1', '--format=%s', 'origin/main').stdout.strip(), "Merge branch 'feat-x'")
        self.assertFalse(p.remote_has('refs/heads/feat-x'))
        self.assertFalse(p.git(p.root, 'branch', '--list', 'feat-x').stdout.strip())
        self.assertIn('name: feat-x', p.read_plan('steps/done/feat-x.md'))

        options = ('uninstall', '--purge-data', '--dry-run', '--json')
        preview = json.loads(p.pg(*options, check=True).stdout)
        removable = {Path(row['path']) for row in preview['remove']}
        self.assertTrue({wt, wt.parent, wt.parent.parent} <= removable)
        self.assertTrue(wt.is_dir())
        p.pg('take', 'feat-y', check=True)
        self.assertFalse(wt.exists())

        other = wt.with_name('proj-feat-y')
        p.py(simulate, cwd=other, check=True)
        p.pg('uninstall', '--purge-data', '--yes', '--json', check=True)
        self.assertFalse(wt.parent.parent.exists())

    def test_外开副本合完保留_移除副本后收口才清本地分支(self):
        for case, state in (({}, 'merged'), ({'deploy': True}, 'live')):
            with self.subTest(state):
                p = Project()
                try:
                    self.land_and_tidy(p, case, state)
                finally:
                    p.close()

    def land_and_tidy(self, p, config, state):
        p.init_layout(**config)
        wt = os.path.join(p.tmp, 'external-worktree')
        p.git(p.root, 'worktree', 'add', '-qb', 'feat-x', wt, 'origin/main')
        p.start('做一件事', 'feat-x', cwd=wt, check=True)
        p.git(p.root, 'config', 'branch.feat-x.overlimit', '紧急')
        edit = p.commit(wt, 'x/a.txt', '改动\n', 'feat: 做一件事')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.git(wt, 'push', '-qu', 'origin', 'feat-x')
        p.git(p.root, 'branch', 'feat-y', 'origin/main')
        p.git(p.root, 'branch', 'other', 'origin/main')

        result = p.pg('land', cwd=wt, check=True)
        self.assertIn('归档它的工作区时删', result.stdout)
        self.assertNotIn('工作副本删了', result.stdout)
        self.assertTrue(os.path.isdir(wt))
        self.assertEqual(p.step_state('feat-x'), state)
        self.assertEqual(json.loads(p.pg('next', '--json', check=True).stdout)['used'], 0)
        self.assertFalse(p.remote_has('refs/heads/feat-x'))
        self.assertFalse([x for x in p.stale() if 'feat-x' in x])
        review = p.pg('review', '--config', p.plan_path('config.json'), '--no-fetch', check=True).stdout
        self.assertNotIn('feat-x', review.split('## 1. 对不上', 1)[1].split('## 5.', 1)[0])

        p.git(p.root, 'worktree', 'remove', wt)
        p.pg('plan', 'tidy', '--dry-run', check=True)
        self.assertTrue(p.git(p.root, 'branch', '--list', 'feat-x').stdout.strip())
        p.pg('plan', 'tidy', check=True)
        self.assertEqual(p.git(p.root, 'branch', '--list', 'feat-x').stdout.strip(), '')
        for branch in ('feat-y', 'other'):
            self.assertTrue(p.git(p.root, 'branch', '--list', branch).stdout.strip())


class PostMergeGuard(unittest.TestCase):
    def test_只清理可重跑_已合分支的新提交与已收口步骤都拒绝(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout(repos=[{'name': 'proj', 'path': '.', 'deploy': ':'}])
        wt = os.path.join(p.tmp, 'external-worktree')
        p.git(p.root, 'worktree', 'add', '-qb', 'feat-x', wt, 'origin/main')
        p.pg('take', 'feat-x', cwd=wt, check=True)
        edit = p.commit(wt, 'x/example.txt', '新内容\n', 'feat: 完成样例')
        self.assertEqual(edit.returncode, 0, edit.stderr)
        p.pg('land', cwd=wt, check=True)
        merged = p.head()
        self.assertIn('只清理', p.pg('land', cwd=wt, check=True).stdout)

        other = os.path.join(p.tmp, 'other')
        p.git(p.tmp, 'clone', '-q', p.remote, other)
        p.git(other, 'switch', '-qc', 'feat-x', 'HEAD^2')
        p.git(other, 'commit', '-q', '--allow-empty', '-m', 'fix: 远端新提交')
        p.git(other, 'push', '-q', 'origin', 'feat-x')
        ref = 'refs/heads/feat-x'
        remote_head = p.head(other)
        self.assert_refused(p, wt, merged)
        self.assertEqual(p.git(p.root, 'ls-remote', 'origin', ref).stdout.split()[0], remote_head)

        p.git(other, 'push', '-q', 'origin', '--delete', 'feat-x')
        p.git(wt, 'commit', '-q', '--allow-empty', '-m', 'fix: 本地新提交')
        self.assert_refused(p, wt, merged)
        p.pg('deploy', '--mark', merged, check=True)
        self.assertIn('name: feat-x', p.read_plan('steps/done/feat-x.md'))
        self.assert_refused(p, wt, merged, reason='已收口')

    def assert_refused(self, p, wt, merged, reason='已合并'):
        local = p.head(wt)
        out = p.pg('land', cwd=wt)
        self.assertEqual(out.returncode, 2, out.stdout + out.stderr)
        for expected in (reason, merged[:8], 'pg step add', '--fix', 'pg take', 'git cherry-pick'):
            self.assertIn(expected, out.stderr)
        self.assertEqual(p.git(p.root, 'ls-remote', 'origin', 'refs/heads/main').stdout.split()[0], merged)
        self.assertEqual(p.head(wt), local)


if __name__ == '__main__':
    unittest.main()
