# -*- coding: utf-8 -*-
"""部署命令 pg deploy 在临时项目和临时远端上真跑（spec「部署」）：两个仓库照先后部署、打标记推上去、收口；--dry-run 不改东西；
没有新提交（只改计划的不算）说一句；部署命令没过不打标记不收口，前面上了的留着、重跑跳过、报全这一轮收走的步；跑着时每分钟一行；
补推上次没推上的标记；等锁超时；共用检出有没提交的改动不上；没配部署的不参与、一个都没配拒；--mark 给指定提交打标记；
不部署的仓库合并即完成；跟着别的仓库上；部署命令自己打了标记的认它的。部署命令是临时目录里的小脚本，照 ctl/mode-<仓库> 决定怎么回
（fail 没过、slow 慢、tag 自己打标记推上去）。"""
import datetime
import fcntl
import json
import os
import unittest

from harness import Project, plan_file, req_file, step_file

LAYOUT = {
    'PLAN.md': plan_file(['shop']),
    'requirements/shop.md': req_file('shop', '商城'),
    'steps/cart.md': step_file('cart', '购物车', req='shop', scope=['cart/'], aliases=['20']),
    'steps/fav.md': step_file('fav', '收藏夹', req='shop', scope=['fav/'], aliases=['21']),
    'steps/order.md': step_file('order', '下单', req='shop', repos=['proj', 'api'], scope=['order/', 'api:order/'], aliases=['40']),
}

DEPLOY = '''\
echo "$1 部署 $2"
echo "$2 $(git rev-parse HEAD)" >> %(ctl)s/ran-$1
case $(cat %(ctl)s/mode-$1 2>/dev/null) in
  fail) i=0; while [ $i -lt 60 ]; do echo "部署第 $i 行"; i=$((i+1)); done; echo "冒烟没过"; exit 1;;
  slow) echo "传到一半了"; sleep 1;;
  tag) git tag "deploy/tool-$1-$(git rev-parse --short "$2")" "$2" && git push -q origin "refs/tags/deploy/tool-$1-$(git rev-parse --short "$2")";;
esac
exit 0
'''


def read(path):
    if not os.path.exists(path):
        return ''
    with open(path, encoding='utf-8') as f:
        return f.read()


class Base(unittest.TestCase):
    """一份临时项目，两个仓库 proj、api（DEPLOYS 是它们的 repos[].deploy，{sh} 换成部署脚本，None 是不写）；
    other、other-api 是别人的检出（往主干合分支用）。"""
    DEFAULT = None
    DEPLOYS = {'proj': 'sh {sh} proj {commit}', 'api': 'sh {sh} api {commit}'}

    @classmethod
    def setUpClass(cls):
        p = cls.p = Project()
        cls.addClassCleanup(p.close)
        cls.ctl = os.path.join(p.tmp, 'ctl')
        os.makedirs(cls.ctl)
        p.init_layout(LAYOUT)
        api = os.path.join(p.tmp, 'api.git')
        p.git(p.tmp, 'init', '-q', '--bare', '-b', 'main', api)
        p.git(p.tmp, 'clone', '-q', api, p.path('api'))
        p.commit(p.path('api'), 'README.md', '接口\n', 'chore: 起仓库')
        p.git(p.path('api'), 'push', '-q', 'origin', 'HEAD:main')
        sh = os.path.join(p.tmp, 'deploy.sh')
        p.write(sh, DEPLOY % {'ctl': cls.ctl})
        p.write('.gitignore', '/api/\n')
        repos = [{'name': 'proj', 'path': '.'}, {'name': 'api', 'path': 'api', 'label': 'api'}]
        for r in repos:
            v = cls.DEPLOYS.get(r['name'])
            if v is not None:
                r['deploy'] = v.replace('{sh}', sh) if isinstance(v, str) else v
        p.config(repos=repos, **({'deploy': cls.DEFAULT} if cls.DEFAULT is not None else {}))
        p.git(p.root, 'add', '-A')
        p.git(p.root, 'commit', '-q', '-m', 'chore: 配部署命令')
        p.git(p.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        p.pg('hooks', check=True)
        cls.others = {'proj': os.path.join(p.tmp, 'other'), 'api': os.path.join(p.tmp, 'other-api')}
        p.git(p.tmp, 'clone', '-q', p.remote, cls.others['proj'])
        p.git(p.tmp, 'clone', '-q', api, cls.others['api'])

    def merge(self, repo, b):
        """别人把分支 b 合进 repo 的主干（合并提交 Merge branch 'b'）。-> 主干头。"""
        p, d = self.p, self.others[repo]
        p.git(d, 'fetch', '-q', 'origin')
        p.git(d, 'checkout', '-q', '-B', b, 'origin/main')
        p.commit(d, '%s/%s.txt' % (b, repo), '%s\n' % b, 'feat(%s): 加 %s' % (b, b))
        p.git(d, 'checkout', '-q', '-B', 'main', 'origin/main')
        p.git(d, 'merge', '-q', '--no-ff', '--no-verify', '-m', "Merge branch '%s'" % b, b)
        p.git(d, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')
        return p.head(d)

    def deploy(self, *args, code=0, env=None):
        r = self.p.pg('deploy', *args, env=env)
        self.assertEqual(r.returncode, code, r.stdout + r.stderr)
        return r.stdout + r.stderr

    def mode(self, repo, m):
        with open(os.path.join(self.ctl, 'mode-' + repo), 'w') as f:
            f.write(m)

    def tags(self, repo='proj'):
        """远端的部署标记 {名字: 提交}。"""
        d = self.p.root if repo == 'proj' else self.p.path('api')
        out = self.p.git(d, 'ls-remote', 'origin', 'refs/tags/deploy/*').stdout.split('\n')
        return {l.split()[1][len('refs/tags/'):]: l.split()[0] for l in out if l.strip()}

    def main_of(self, repo='proj'):
        d = self.p.root if repo == 'proj' else self.p.path('api')
        return self.p.git(d, 'ls-remote', 'origin', 'refs/heads/main').stdout.split()[0]


class Deploy(Base):
    def test_两个仓库照先后部署_打标记_收口_再跑没有新提交(self):
        p = self.p
        self.merge('proj', 'cart')
        self.merge('proj', 'order')
        top_api = self.merge('api', 'order')
        top = self.main_of()

        out = self.deploy('--dry-run')
        for word in ('proj', 'api', '「购物车」', '「下单」', '部署命令', top[:8], top_api[:8]):
            self.assertIn(word, out)
        self.assertEqual((self.tags(), self.tags('api')), ({}, {}))           # 什么都没改
        self.assertEqual(read(os.path.join(self.ctl, 'ran-proj')), '')

        out = self.deploy()
        (name, sha), = self.tags().items()
        self.assertEqual(sha, top)
        self.assertRegex(name, r'^deploy/\d{8}-\d{4}Z$')
        self.assertEqual(list(self.tags('api').values()), [top_api])
        self.assertEqual(read(os.path.join(self.ctl, 'ran-proj')), '%s %s\n' % (top, top))    # 共用检出先快进到要部署的提交
        self.assertIn(name, out)
        self.assertIn('这次部署的步：「购物车」、「下单」', out)
        self.assertIn('收口', out)
        self.assertIn('购物车', p.read_plan('steps/done/cart.md'))  # 收口

        out = self.deploy()                                     # 收口的提交只改计划：不算新提交
        self.assertIn('没有新提交可部署', out)
        self.assertEqual(len(read(os.path.join(self.ctl, 'ran-proj')).splitlines()), 1)
        self.assertNotIn('（20）', out)

        r = p.commit(p.root, '安排/steps/deploy-config.json', '{}', 'chore: 步目录里的运行配置')
        self.assertEqual(r.returncode, 0, r.stderr)
        p.git(p.root, 'push', '-q', 'origin', 'HEAD:main')
        self.assertIn(p.head()[:8], self.deploy('--dry-run'))  # 布局里的非 Markdown 文件照常算新提交


class Stops(Base):
    def test_后面的仓库部署命令没过_前面的标记留着_重跑跳过它(self):
        p = self.p
        top = self.merge('proj', 'fav')
        self.merge('api', 'order')
        self.mode('api', 'fail')
        out = self.deploy(code=1)
        self.assertEqual(list(self.tags().values()), [top])            # proj 上了，标记留着
        self.assertEqual(self.tags('api'), {})
        self.assertEqual(out.count('冒烟没过'), 1, out)               # 日志末尾只贴一遍
        self.assertNotIn('部署第 0 行', out)
        for word in ('部署命令没过', '没打标记', '下一步', '重跑 pg deploy', '回退', '.log'):
            self.assertIn(word, out)
        self.assertNotIn('收口（pg plan tidy）', out)

        self.mode('api', 'slow')
        out = self.deploy(env={'PG_LAND_TICK_SECONDS': '0.3'})
        self.assertIn('还在跑部署命令', out)
        self.assertIn('传到一半了', out)
        self.assertRegex(out, r'proj：没有新提交，跳过')
        self.assertEqual(len(self.tags()), 1)
        self.assertEqual(list(self.tags('api').values()), [self.main_of('api')])
        self.assertEqual(len(read(os.path.join(self.ctl, 'ran-proj')).splitlines()), 1)    # proj 没再上
        self.assertIn('这次部署的步：「收藏夹」\n', out)          # 前一回上了的 proj 合进来的步，收口这回收走，也报
        self.assertIn('这次部署、步还没收的分支：api order', out)       # 下单在 proj 的分支还没合


class Edges(Base):
    def test_补推没推上的标记_等锁超时_共用检出不干净不上(self):
        p = self.p
        top = self.merge('proj', 'cart')
        p.git(p.root, 'fetch', '-q', 'origin')
        p.git(p.root, 'tag', 'deploy/20200101-0000', top)       # 上次部署了，标记没推上去
        out = self.deploy()
        self.assertIn('补推', out)
        self.assertEqual(self.tags().get('deploy/20200101-0000'), top)
        self.assertEqual(read(os.path.join(self.ctl, 'ran-proj')), '')            # 已经上过的不再上

        lock = p.state_path('land-api.lock')
        os.makedirs(os.path.dirname(lock), exist_ok=True)
        with open(lock, 'a+') as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            f.write('「搜索」（23）的分支 search')
            f.flush()
            p.config(land_wait_minutes=0.01)
            try:
                out = self.deploy(code=1)
            finally:
                p.config(land_wait_minutes=30)
                fcntl.flock(f, fcntl.LOCK_UN)
        self.assertIn('在等', out)
        self.assertIn('占着', out)

        self.merge('proj', 'order')
        p.write('README.md', '别人正在改\n')
        try:
            out = self.deploy(code=2)
        finally:
            p.git(p.root, 'checkout', 'README.md')
        self.assertIn('有没提交的改动', out)
        self.assertEqual(len(self.tags()), 1)


class NoDeploy(Base):
    """proj 没配部署，api 写了 false：一个都不参与，pg deploy 拒；手工部署的用 --mark。"""
    DEPLOYS = {'api': False}

    def test_一个都没配拒_mark_给指定提交打标记收口(self):
        p = self.p
        first = self.merge('proj', 'cart')
        fav = self.merge('proj', 'fav')                         # 手工部署中途主干又动了
        p.git(p.root, 'fetch', '-q', 'origin')
        self.assertEqual(p.step_state('cart'), 'merged')
        rows = json.loads(p.pg('groups', check=True).stdout)['rows']
        self.assertEqual([(r['stage'], r['status_code']) for r in rows], [(None, 'waiting'), ('develop', 'ready')])
        self.assertEqual(rows[0]['action']['id'], 'configure')
        for args in ((), ('--dry-run',)):
            out = self.deploy(*args, code=2)
            for word in ('proj：没选部署方式', 'api：没选部署方式', '没有可自动部署的仓库'):
                self.assertIn(word, out)
        self.assertEqual(self.tags(), {})

        out = self.deploy('--mark', first[:8], '--dry-run')
        self.assertIn('会打部署标记', out)
        self.assertEqual(self.tags(), {})
        out = self.deploy('--mark', first[:8])
        (name, sha), = self.tags().items()
        self.assertEqual(sha, first)                            # 打在指定的提交上，不是主干头
        self.assertIn(name, out)
        self.assertIn('这次部署的步：「购物车」\n', out)       # 收藏夹合在它后面，没部署、不收
        self.assertIn('收藏夹', p.read_plan('steps/fav.md'))
        self.assertIn('已经有部署标记', self.deploy('--mark', first))
        self.assertEqual(len(self.tags()), 1)

        d = self.others['proj']                                 # 推了没合的分支上的提交：不打
        p.git(d, 'checkout', '-q', '-B', 'side', first)
        side = p.commit(d, 'side.txt', '旁支\n', 'feat: 旁支') and p.head(d)
        p.git(d, 'push', '-q', 'origin', 'side')
        self.assertIn('不在 proj 的 origin/main 上', self.deploy('--mark', side, code=2))
        self.assertIn('认不出提交', self.deploy('--mark', side, '--repo', 'api', code=2))
        api_top = self.main_of('api')
        self.deploy('--mark', api_top, '--repo', 'api')         # 没配部署的仓库也能打
        self.assertEqual(list(self.tags('api').values()), [api_top])
        self.assertIn('用法', self.deploy('--repo', 'api', code=2))

        # 补部署说明后按手工认，旧写法 false 的仓库也照认。
        note = ('# 手工部署\n\n## 部署前查什么\n检查版本。\n\n## 怎么部署\n换成新版本。'
                '\n\n## 怎么验证\n看运行版本。\n\n## 怎么回退\n恢复原版本。\n')
        p.write('DEPLOY.md', note)
        p.write('api/DEPLOY.md', note)
        rows = json.loads(p.pg('groups', check=True).stdout)['rows']
        self.assertEqual([(r['stage'], r['status_code']) for r in rows], [('develop', 'ready'), ('deploy', 'waiting')])
        self.assertEqual(rows[1]['action']['id'], 'deploy')
        out = self.deploy(code=2)
        self.assertIn('照 DEPLOY.md 手工部署', out)
        self.assertNotIn(fav, self.tags().values())
        self.deploy('--mark', fav)
        self.assertEqual(p.step_state('fav'), 'live')


class MixedModes(Base):
    """proj 继承不部署，api 单独选自动。"""
    DEFAULT = True
    DEPLOYS = {'api': 'sh {sh} api {commit}'}

    def test_只改不部署仓库的步直接完成_跨仓库的步等自动仓库部署(self):
        p = self.p
        cart = self.merge('proj', 'cart')
        p.git(p.root, 'fetch', '-q', 'origin')
        self.assertEqual(p.step_state('cart'), 'live')
        shown = p.pg('step', 'show', 'cart', check=True).stdout
        self.assertIn('状态  已完成', shown)
        rows = json.loads(p.pg('groups', check=True).stdout)['rows']
        self.assertFalse(any((r['action'] or {}).get('id') == 'deploy' for r in rows))
        self.assertIn('proj 不部署', self.deploy('--mark', cart))
        self.assertEqual(self.tags(), {})

        top = self.merge('api', 'order')
        p.git(p.path('api'), 'fetch', '-q', 'origin')
        self.assertEqual(p.step_state('order'), 'in-progress')
        rows = json.loads(p.pg('groups', check=True).stdout)['rows']
        self.assertTrue(any((r['action'] or {}).get('id') == 'deploy' for r in rows))

        self.merge('proj', 'order')
        p.git(p.root, 'fetch', '-q', 'origin')
        self.assertEqual(p.step_state('order'), 'merged')
        preview = self.deploy('--dry-run')
        self.assertIn('要部署的步：「下单」', preview)
        self.assertEqual((self.tags(), self.tags('api')), ({}, {}))

        self.deploy()
        self.assertEqual((self.tags(), list(self.tags('api').values())), ({}, [top]))
        self.assertEqual(p.step_state('order'), 'live')
        self.assertEqual(read(os.path.join(self.ctl, 'ran-proj')), '')
        for branch in ('cart', 'order'):
            self.assertIn('name: ' + branch, p.read_plan('steps/done/%s.md' % branch))


class MergeOnly(unittest.TestCase):
    def test_全不部署_合并后显示已完成_按合并日期收口(self):
        p = Project()
        self.addCleanup(p.close)
        p.init_layout({'steps/fix-one.md': step_file('fix-one', '修文档', scope=['README.md'])}, hooks=True, deploy=True)
        p.pg('take', 'fix-one', check=True)
        wt = os.path.join(p.home, '.cache/projectgarden/测试项目/proj-fix-one')
        self.assertEqual(p.commit(wt, 'README.md', '更新说明\n', 'docs: 更新说明').returncode, 0)
        p.pg('timezone', 'set', 'Asia/Shanghai', check=True)
        p.env['TZ'] = 'America/Chicago'
        tz = datetime.timezone(datetime.timedelta(hours=8))
        at = (datetime.datetime.now(tz) - datetime.timedelta(days=1)).replace(hour=0, minute=30)
        preview = p.pg('land', '--dry-run', cwd=wt, check=True)
        self.assertNotIn('收口（pg plan tidy）：', preview.stdout)
        # 合并提交用昨天的时间，区别于查询和收口执行的时间。
        landed = p.pg('land', cwd=wt, env={'GIT_COMMITTER_DATE': at.isoformat()}, check=True)
        self.assertIn('现在：已完成', landed.stdout)
        done = p.read_plan('steps/done/fix-one.md')
        self.assertIn('done: %s' % at.date().isoformat(), done)
        self.assertEqual(p.step_state('fix-one'), 'live')
        board = json.loads(p.pg('groups', '--layers', check=True).stdout)
        self.assertEqual([(r['status_code'], r['completed']) for r in board['rows']], [('completed', at.date().isoformat())])
        for override, zone in (({}, tz), ({'PG_TZ': 'UTC'}, datetime.timezone.utc)):
            data = json.loads(p.pg('project-data', env=override, check=True).stdout)
            day, = [d['date'] for d in data['days'] if d['step_merges']]
            self.assertEqual(day, at.astimezone(zone).date().isoformat())
            step = json.loads(p.pg('step-data', 'fix-one', env=override, check=True).stdout)
            self.assertEqual(step['merged_on'], day)
            self.assertEqual(step['completed_on'], at.date().isoformat())

        for args in ((), ('--dry-run',), ('--mark', 'HEAD')):
            self.assertEqual(p.pg('deploy', *args, check=True).stdout, '这个项目不部署\n')
        self.assertFalse(p.remote_has('refs/tags/deploy/*'))


class Follow(Base):
    """api 继承项目默认，跟着 proj 部署。proj 的部署命令按 mode 自己打标记。"""
    DEFAULT = {'with': 'proj'}
    DEPLOYS = {'proj': 'sh {sh} proj {commit}'}

    def test_跟着别的仓库上_命令只跑一遍_只有跟着的有新提交也真跑_命令自己打的标记认它的(self):
        ran = os.path.join(self.ctl, 'ran-proj')
        top = self.merge('proj', 'cart')
        top_api = self.merge('api', 'order')
        out = self.deploy('--dry-run')
        self.assertIn('proj（带 api）', out)
        out = self.deploy()
        self.assertEqual(len(read(ran).splitlines()), 1, out)      # 两边都有新提交：命令只跑一遍
        self.assertEqual(list(self.tags().values()), [top])
        self.assertEqual(list(self.tags('api').values()), [top_api])
        self.assertIn('跟着 proj 的部署命令上', out)

        top_api = self.merge('api', 'order2')                    # 只有跟着的 api 有新提交：照跑 proj 的命令
        out = self.deploy()
        self.assertEqual(len(read(ran).splitlines()), 2, out)
        self.assertIn('proj 没有新提交，跟着它上的 api 有', out)
        self.assertEqual(len(self.tags()), 1)                    # proj 没新提交，不再打
        self.assertIn(top_api, self.tags('api').values())

        self.mode('proj', 'tag')                                # 部署命令自己打标记推上去：认它的，不重复打
        top = self.merge('proj', 'fav')
        out = self.deploy()
        mine = [n for n, s in self.tags().items() if s == top]
        self.assertEqual(len(mine), 1, out)
        self.assertTrue(mine[0].startswith('deploy/tool-proj-'), mine)
        self.assertIn('认它，不再打', out)


if __name__ == '__main__':
    unittest.main()
