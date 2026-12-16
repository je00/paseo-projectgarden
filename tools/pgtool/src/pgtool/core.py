# -*- coding: utf-8 -*-
"""Project Garden 的数据读取和状态推算，供 pg 使用。规矩见 projectgarden-rules 技能。

托管计划仓的 config.json 提供项目级配置，projects.json 与 local.json 提供本机设置。
字段见 spec/projectgarden.schema.json，项目级默认值见 defaults()。

- repos[].check：推 main 之前要过的检查（shell 命令，在仓库根跑，{root} 换成项目根）；`pg check` 跑它，过了留凭证
  refs/checks/<提交>（本机一份、推远端一份，别的机器推也认；按树认，stamps.py），推 main 本机和远端都没凭证 pre-push 钩子挡。没写就不挡这个仓库。
  写理由硬推的记成远端 refs/unchecked/<提交>；刷新镜像时清远端两周前的这两种记录。gated：哪些分支要凭证，默认 ["main"]。
  repos[].check_stamps：项目自己的合并脚本留已过印记的目录（可以几个，文件名是树哈希；只给跑过不弱于 check 的检查留），钩子也认，合并脚本推 main 不用另跑 pg check。
  repos[].real_info：真实信息清单的路径（认 ~ 和 {root}，清单不进仓库），只给会公开的仓库配；推 main 时 pre-push 在认凭证之前
  逐个提交扫这次推的新加的行，命中或读不到清单就拒（spec「真实信息」）。要配了 check 才生效。
- commit_msg：warn（默认，只提醒）、block（拦）、off；每个仓库装 commit-msg 钩子查提交说明（技能 commit-style），repos[] 里可单独写。
  `pg hooks` 装和查仓库 Git 钩子（hooks.py），看板对账缺了或过时的。
- line_limit: this project's effective local parallel step limit, resolved by planstore.
- repos 第一个是主仓库（「合了没部署」「现网」以它为准）；label 是需求和步文件认的仓库标签。
- 远端镜像每 2 分钟 fetch，不碰共用目录。

状态从三层来（SKILL.md「状态从哪来」）：git（分支、合并、部署标记 deploy/* tag、工作副本、branch.<分支>.line），
代理运行时（agents.py 的适配），事件收件箱（agents.py）。这里给 layout.states 取事实。
"""
from contextlib import contextmanager, ExitStack
import datetime
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import time

from . import oscompat as OS
from . import agents as A
from . import clock
from . import data_paths as D
from . import docrefs as DR
from . import inbox
from . import effort as F
from . import delivery as DV
from . import gitrefs as B
from . import landfacts as LF
from . import health as H
from . import health_runner as HR, health_standard as HS
from . import health_times as HT
from . import layout as L
from . import layoutgit as LG
from . import models as M
from . import planstore as PS
from . import reviewpatch as RV
from . import stamps as S
from . import testduration as TD
from . import parse as P
from . import words as W
from .githistory import (branch_no_deploy, branch_state, completion_time, deploy_commit, deploy_key, deploy_minute, deploy_tags,
                         git, merge_events, merge_facts, merge_map, merged_branch_commits, open_branches,
                         ref_facts, step_history, temporary_checkout, unchecked_pushes, update_mirror)
from .githistory import loc_series as git_loc_series
from .parse import MAINS, cells, merged_branch, short  # noqa: F401
from .i18n import translator


t = translator(__name__)

CFG, LABELS, REPOS = {}, {}, []
CONFIG = ROOT = PLAN = PLAN_DIR = SHIPLOG = EVENTS = WTROOT = SLUG = None
MANAGED = None


def defaults(cfg, root):
    """补项目名和代理的默认值。"""
    cfg = dict(cfg)
    cfg.setdefault('name', os.path.basename(os.path.normpath(root)))
    if 'agents' not in cfg:
        cfg['agents'] = [a for a in ('claude', 'codex') if A.which(a)]
    return cfg


def read_config(project, *, plan_config=None):
    """读已验证的托管配置和本机设置，返回 (配置, 项目根)。"""
    raw, root = PS.read_managed_config(project, plan_config=plan_config)
    DV.validate(raw)
    return defaults(raw, root), root


def project_slug(name):
    return re.sub(r'[^\w.-]+', '-', name).strip('.-') or 'project'


def portfolio(*, include_plan_config=False):
    """List project names and slugs without changing the active project."""
    projects = []
    for project in PS.projects():
        row = {'config': None, 'name': os.path.basename(project.root), 'slug': ''}
        try:
            row['config'] = str(project.config)
            raw, root = PS.read_plan_config(project)
            name = raw.get('name', os.path.basename(root))
            row.update(name=name, slug=project_slug(name))
            PS.read_local(project)
            if include_plan_config:
                row['plan_config'] = raw, root
        except (OSError, ValueError) as error:
            row['error'] = str(error)
        projects.append(row)
    return projects


def load_config(path, *, read_only=False, plan_config=None):
    """读项目配置，设好下面用的全局量（字典和列表原地改，别的模块 import 进去的也跟着变）。"""
    global CONFIG, ROOT, PLAN, PLAN_DIR, SHIPLOG, EVENTS, WTROOT, SLUG, MANAGED
    project = PS.project_for_config(path)
    if not project:
        raise ValueError(t('This is not a registered managed project configuration: {path}', path=path))
    CONFIG = str(project.config)
    cfg, ROOT = read_config(project, plan_config=plan_config)
    MANAGED = project if read_only else PS.register_repos(project, cfg['repos'], ROOT)
    CFG.clear()
    CFG.update(cfg)
    at = lambda p: os.path.normpath(os.path.join(ROOT, os.path.expanduser(p))) if p else None   # 仓库就是项目根时 path 是 "."，不规范化会多出 /.
    REPOS[:] = [(r['name'], at(r['path'])) for r in CFG['repos']]
    PLAN_DIR = str(MANAGED.plan)
    PLAN, SHIPLOG = os.path.join(PLAN_DIR, 'PLAN.md'), at(CFG.get('shiplog'))
    LABELS.clear()
    LABELS.update({r['name']: r.get('label', r['name']) for r in CFG['repos']})
    slug = SLUG = project_slug(CFG['name'])
    EVENTS = str(MANAGED.events)
    WTROOT = D.worktrees(slug, CFG.get('worktrees'))


def pg_argv(*, hook=False):
    """子进程跑当前代码，Git 钩子优先用跨升级的固定入口。"""
    stable = D.pg_launcher()
    if hook and stable.is_file():
        return [str(stable)]
    return [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), '__main__.py')]


FETCH_EVERY = 120
MAINTENANCE_EVERY = 45


def primary():
    return REPOS[0][0] if REPOS else ''


def tag(repo):
    """非主仓库的分支前面带上它的标签，主仓库不带。"""
    return '' if repo == primary() else LABELS.get(repo, repo) + ' '


def mirror(name):
    return str(D.checked_path(MANAGED.cache, D.mirror(name)))


def main_branch_names():
    return MAINS.union(CFG.get('gated') or ())


def source(name, shared, use_mirror=True):
    """返回 (目录, 分支前缀, 主干引用)。共用检出跟踪远端主干时才用镜像。"""
    branch = B.gated_branches(CFG)[0]
    ref, m = B.main_ref(shared, branch), mirror(name)
    if use_mirror and ref.startswith(B.ORIGIN_HEADS) and os.path.isdir(m) and B.has_ref(m, B.LOCAL_HEADS + branch):
        return m, B.LOCAL_HEADS, B.LOCAL_HEADS + branch
    return shared, ref[:-len(branch)], ref


def ssh_fallback():
    """直连 git 远端不通时走的 ssh 命令：项目本机状态的 ssh_fallback 优先，没写用本机 projects.json 的。
    跳板是机器的事（这台机器从哪绕），不进项目仓库。"""
    if CFG.get('ssh_fallback'):
        return CFG['ssh_fallback']
    return PS.read_index()['ssh_fallback']


def refresh_path():
    return str(D.checked_path(MANAGED.state, D.REFRESH))


def refresh_state():
    try:
        with open(refresh_path(), encoding='utf-8') as f:
            value = json.load(f)
            return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def save_refresh_json(path, value):
    """刷新锁内写入，读者不用等锁。"""
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(value, f, ensure_ascii=False)
    OS.replace(path + '.tmp', path)


@contextmanager
def refresh_lock():
    """同一个项目的后台写入共用锁，进程退出时内核释放，锁文件留在原处。"""
    directory = MANAGED.state
    os.makedirs(directory, exist_ok=True)
    with OS.open_lock(D.checked_path(directory, D.REFRESH_LOCK)) as lock:
        try:
            OS.lock_file(lock, blocking=False)
        except BlockingIOError:
            yield False
        else:
            yield True


def fetch_once(state=None, *, every=0):
    """在刷新锁内更新到点的镜像。复盘不设间隔，失败的仓库下一轮就重试。"""
    state = refresh_state() if state is None else state
    os.makedirs(MANAGED.cache, exist_ok=True)
    os.makedirs(MANAGED.state, exist_ok=True)
    fetch = state.setdefault('fetch', {})
    errors, fetched = [], False
    for name, shared in REPOS:
        url = B.origin_url(shared) if shared and os.path.isdir(shared) else ''
        if not url:
            continue
        last = fetch.get(name, {})
        directory = mirror(name)
        if not last.get('err') and os.path.isdir(directory) and time.time() - last.get('ok', 0) < every:
            continue
        try:
            result = update_mirror(directory, shared, url, ssh_fallback())
        except (OSError, subprocess.TimeoutExpired) as e:
            result = {'err': str(e)[-200:]}
        fetch[name] = {**last, 'prune_err': '', **result, 'at': time.time()}
        save_refresh_json(refresh_path(), state)
        fetched |= bool(result.get('ok'))
        if result.get('err'):
            errors.append(t('{repo}: fetch failed: {error}', repo=name, error=result['err']))
        if result.get('prune_err'):
            errors.append(t('{repo}: removing old remote refs failed: {error}', repo=name, error=result['prune_err']))
    return errors, fetched


# ---------- 代码健康 ----------

HEALTH_KEEP = 60
HEALTH_WORDING = 1


def health_path():
    return str(D.checked_path(MANAGED.state, D.HEALTH))


def health_state():
    try:
        with open(health_path(), encoding='utf-8') as f:
            state = json.load(f)
    except (OSError, ValueError):
        state = {}
    return state if isinstance(state, dict) else {}


def health_groups():
    """按托管配置列代码健康的组。"""
    return [{'repo': repo['name'], 'name': name, 'enabled': setting.get('enabled') is True}
            for repo in CFG['repos'] for name, setting in repo.get('health', {}).items()]


def health_once(offline=(), eligible=None):
    """在镜像主干副本取指标。离线镜像仍供本机显示，候选步只使用可用主干。"""
    state = health_state()
    errors = []
    for repo, shared in REPOS:
        try:
            dependency = dependency_of(repo)
            if refresh_health_repo(state, repo, shared, dependency):
                save_refresh_json(health_path(), state)
            if eligible is not None and repo not in offline and (not dependency or dependency[0] not in offline):
                eligible.add(repo)
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            errors.append('%s：%s' % (repo, e))
    if errors:
        raise ValueError('；'.join(errors))


def refresh_health_repo(state, repo, shared, dependency=None):
    mirror_dir, _, main = source(repo, shared)
    if mirror_dir != mirror(repo):
        return False
    head = git(mirror_dir, 'rev-parse', '--verify', main).strip()
    if not head:
        return False
    policy = repo_cfg(repo).get('health', {})
    runs = state.setdefault('repos', {})
    has_config = bool(git(mirror_dir, 'ls-tree', head, '--', H.CONFIG).strip())
    if not policy and not has_config:
        return False
    run = {'version': 2, 'wording': HEALTH_WORDING, 'commit': head, 'policy': policy}
    if dependency and any(H.active_levels(setting) for setting in policy.values()):
        dep_dir, _, dep_ref = source(*dependency)
        dep_sha = git(dep_dir, 'rev-parse', '--verify', dep_ref).strip()
        if not dep_sha:
            raise ValueError(t('Cannot read main for dependency repository {repo}', repo=dependency[0]))
        run['dependency'] = dep_sha
    group = None
    if has_config and any(setting.get('enabled') is True for setting in policy.values()):
        try:
            group = H.standard_at(mirror_dir, head)
        except (H.Usage, ValueError):
            pass
        if group and (setting := policy.get(group['name'], {})).get('enabled') is True:
            history = HT.History(mirror_dir, head)
            observed = history.standard_runs()
            levels = H.active_levels(setting).keys()
            trees = HR.trees_at(mirror_dir, head, group['suites']) if observed else {}
            if levels & HS.RUNTIME:
                run['timings'] = [r['id'] for r in observed if not r.get('dirty') and
                                  (r.get('flaky') or any(r['suite_tree'].get(name) == tree for name, tree in trees.items()))]
            if observed or levels & HS.TIMING_MARGIN.keys():
                machine = HS.Machine(shared, setting.get('budget', {}), history=history).status(group['suites'])
                if levels & HS.TIMING_MARGIN.keys():
                    run['machine'] = machine
                TD.refresh(MANAGED.state, LABELS.get(repo, repo), mirror_dir, head, observed, machine, head_trees=trees)
    if runs.get(repo) == run:
        return False
    wt = str(D.checked_path(MANAGED.cache, D.health_checkout(repo)))
    if not os.path.isdir(wt):
        git(mirror_dir, 'worktree', 'prune', '--expire', 'now')
        subprocess.run(['git', '-C', mirror_dir, 'worktree', 'add', '-q', '--detach', wt, head],
                       capture_output=True, text=True, check=True, timeout=60)
    groups = state.setdefault('groups', {})
    prefix = repo + '/'
    seed = {}
    with ExitStack() as stack:
        env = None
        if 'dependency' in run:
            checkout = stack.enter_context(temporary_checkout(dep_dir, dep_sha))
            env = dict(os.environ, **{dependency_env(dependency[0]): checkout})
        if has_config and policy and not any(key.startswith(prefix) for key in groups):
            for back in range(7, 0, -1):
                old = git(mirror_dir, 'rev-list', '-1', '--first-parent', '--before=%d' % int(time.time() - back * 86400), main).strip()
                if old and old != head and git(mirror_dir, 'ls-tree', old, '--', H.CONFIG).strip():
                    stamp = int(git(mirror_dir, 'log', '-1', '--format=%ct', old).strip() or 0)
                    seed = {name: dict(row, ts=stamp) for name, row in health_at(wt, old, main, policy, env, shared).items()}
                    break
        for name, row in health_at(wt, head, main, policy, env, shared).items():
            initial = [seed[name]] if name in seed else []
            hist = groups.setdefault(prefix + name, initial)
            hist.append(row)
            del hist[:-HEALTH_KEEP]
    runs[repo] = run
    return True


def health_at(wt, commit, main, policy, env, shared):
    """在指定提交上跑一次 pg health，只读第 2 版 JSON 结果。"""
    subprocess.run(['git', '-C', wt, 'checkout', '-q', '--detach', commit], capture_output=True, text=True, check=True, timeout=60)
    with tempfile.TemporaryDirectory(prefix=D.HEALTH_TEMP, dir=MANAGED.cache) as temp:
        settings, output = (os.path.join(temp, leaf) for leaf in ('policy.json', 'result.json'))
        with open(settings, 'w', encoding='utf-8') as f:
            json.dump(policy, f)
        argv = [*pg_argv(), 'health', '--policy', settings, '--base', main, '--json', output,
                '--fingerprint-root', shared]
        result = subprocess.run(argv, cwd=wt, env=env, capture_output=True, text=True, timeout=600)
        try:
            with open(output, encoding='utf-8') as f:
                data = json.load(f)
        except (OSError, ValueError) as e:
            raise ValueError(result.stderr.strip() or str(e)) from e
        if data.get('version') != 2 or data.get('commit') != commit or data.get('exit') != result.returncode:
            raise ValueError(t('pg health returned an unexpected result version, commit, or exit code'))
    now = time.time()
    return {group['name']: HS.health_record(commit, group, now) for group in data['groups']}


def refresh_once(eligible=None):
    """跑一轮项目后台工作。返回错误列表，已经有一轮在跑时返回 None。"""
    with refresh_lock() as acquired:
        if not acquired:
            return None
        state = refresh_state()
        try:
            errors, fetched = fetch_once(state, every=FETCH_EVERY)
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            errors, fetched = [t('Fetch failed: {error}', error=e)], False
        offline = {name for name, result in state.get('fetch', {}).items() if result.get('err')}
        for stamp, label, action in ((None, t('Check code health'), lambda: health_once(offline, eligible)),
                                     ('loc_at', t('Update code size cache'), refresh_loc),
                                     ('cleanup_at', t('Clean up completed items, merge failures, and pauses'), refresh_cleanup)):
            if stamp and not fetched and time.time() - state.get(stamp, 0) < MAINTENANCE_EVERY:
                continue
            try:
                action()
            except (OSError, ValueError, subprocess.SubprocessError) as e:
                errors.append(t('{action} failed: {error}', action=label, error=e))
            else:
                if stamp:
                    state[stamp] = time.time()
        state['last'] = {'at': time.time(), 'errors': errors}
        save_refresh_json(refresh_path(), state)
        return errors


def week_ago(hist, now):
    """一周前（或能找到的最早）那次记录。"""
    old = [h for h in hist if h['ts'] <= now - 7 * 86400]
    return old[-1] if old else (hist[0] if hist else None)


def ago(ts, now):
    s = int(now - ts)
    if s < 90:
        return t('just now')
    if s < 3600:
        return t('{minutes} min ago', minutes=s // 60)
    if s < 86400 * 2:
        return t('{hours:.1f} h ago', hours=s / 3600.0)
    return t('{days} d ago', days=s // 86400)


def read(p, default=''):
    try:
        with open(p, encoding='utf-8') as f:
            return f.read()
    except (OSError, UnicodeError):
        return default


def loc_series(repos, now, *, write_cache=True):
    return git_loc_series(repos, now, str(D.checked_path(MANAGED.state, D.LOC)), write_cache=write_cache)


def refresh_loc():
    repos = {}
    for name, shared in REPOS:
        directory, _, main = source(name, shared)
        repos[name] = {'dir': directory, 'main': main}
    loc_series(repos, time.time())


def orphan_docs(lay, groups, done_groups):
    """布局里没引用的工作文件，按登记的分支名挂上；已完成的步名下的工作文件提示收走。"""
    bst = {}
    for g in groups + done_groups:
        for r in g['rows']:
            for _, b in r['branches']:
                bst.setdefault(b, []).append(r['state'])
    live_text, done_text = [], []
    for r in list(lay.reqs.values()) + list(lay.steps.values()):
        (done_text if r['in_done'] else live_text).append(r.get('body', ''))
    for path in CFG.get('doc_refs', []):
        path = os.path.join(ROOT, path)
        if os.path.isdir(path):
            for base, _, names in os.walk(path):
                live_text.extend(read(os.path.join(base, n)) for n in names if n.endswith('.md')
                                 and not L.kind_of(os.path.relpath(os.path.join(base, n), PLAN_DIR)))
        elif not L.kind_of(os.path.relpath(path, PLAN_DIR)):
            live_text.append(read(path))
    text, done_refs = '\n'.join(live_text), '\n'.join(done_text)
    out, done = [], []
    for d in CFG.get('workdocs', []):
        base = os.path.join(ROOT, d)
        for f in sorted(os.listdir(base)) if os.path.isdir(base) else []:
            path = os.path.relpath(os.path.join(base, f), PLAN_DIR)
            if not f.endswith('.md') or L.kind_of(path) or f in text or f[:-3] in text:
                continue
            b = P.owner_branch(f, bst)
            if f in done_refs or (b is not None and all(x == 'live' for x in bst[b])):
                done.append(f)
            elif b is None:
                out.append(f)
    return out, done


def merged_left(repos, now):
    """合进主干超过 2 天的远端分支还没删。"""
    mains = main_branch_names()
    for name, r in repos.items():
        if not r['remote']:
            continue
        old = [branch for branch, ts in r['merged_refs'].items()
               if branch not in mains and ts is not None and now - ts > 2 * 86400]
        if old:
            yield LABELS.get(name, name), old


# ---------- 计划里的步和分支 ----------

def repo_name(label):
    return L.repo_name(label, LABELS)


def layout_primary():
    return LABELS.get(primary(), primary())


def layout_branches(step):
    """把布局里的仓库标签换成配置的仓库名；没配置的留原字报告。"""
    return L.branches(step, primary(), LABELS)


def layout_scope(step):
    return L.scope_items(step['scope'], LABELS, primary())


def scope_path_types(items, repos=None):
    items = tuple(items)
    needed = {repo for repo, path in items if path}
    if repos is None:
        sources = ((repo, shared, source(repo, shared, False)[2]) for repo, shared in REPOS if shared and repo in needed)
    else:
        sources = ((repo, facts['dir'], facts['main']) for repo, facts in repos.items() if repo in needed)
    return LG.scope_path_types(items, sources)


def declared_branches(row):
    """投影里已把登记的仓库标签换成了配置仓库名。"""
    return row['branches']


def lookup(entities, ref, by_title=False):
    key = ref.strip().casefold()
    if not key:
        return None, []
    if key in entities:
        return entities[key], []
    aliases = lambda x: {a.casefold() for a in x['aliases']}
    title = lambda x: (x.get('title') or '').casefold()
    exact = [x for x in entities.values() if key in aliases(x) or (by_title and key == title(x))]
    if len(exact) == 1:
        return exact[0], []
    return None, exact or [x for x in entities.values() if key in title(x) or key in x['name']]


def lookup_step(lay, ref):
    return lookup(lay.steps, ref)


def lookup_req(lay, ref):
    return lookup(lay.reqs, ref, by_title=True)


def step_refs(step):
    """提交里的 Step 只认短名和已存的别名。"""
    return (step.get('step') or step['name'], *step['aliases'])


def req_order(lay):
    """Order listed requirements first, then unlisted and archived ones by slug."""
    listed = [n for n in lay.plan['open'] if n in lay.reqs and not lay.reqs[n]['in_done']]
    active = sorted(n for n, r in lay.reqs.items() if not r['in_done'])
    archived = sorted(n for n, r in lay.reqs.items() if r['in_done'])
    return list(dict.fromkeys(listed + active + archived))


def layouts():
    return L.load(PLAN_DIR)


def refresh_cleanup():
    now = time.time()
    lay = layouts()
    directory = MANAGED.state
    if LF.failures(directory) or LF.paused(directory):
        wts = worktrees()
        layout_facts(lay, git_repos(wts=wts, plan_only=True), wts, now=now, claims={}, local_only=True)


def layout_path(rel):
    path = os.path.join(PLAN_DIR, rel)
    return path


def step_commits(repos, days=14, detail=None, *, step_names=None):
    """带 Step trailer 的提交，主干和各分支去重：{写的值: {提交: 时刻}}。
    days=None 取全历史，step_names 可限定短名、别名。detail 给了就另外记 {提交: (时刻, 标题, 仓库)}。"""
    seen, out = set(), {}
    since = ['--since=%d days ago' % days] if days is not None else []
    for name, r in repos.items():
        refs = ['--branches', '--remotes=origin'] if r['prefix'] == B.ORIGIN_HEADS else ['--branches']
        log = git(r['dir'], 'log', *refs, *since,
                  '--format=%H%x1f%ct%x1f%(trailers:key=Step,valueonly,separator=%x2C)%x1f%s')
        for line in log.splitlines():
            h, ts, steps, subj = (line.split('\x1f') + ['', '', ''])[:4]
            if h in seen or not steps.strip():
                continue
            names = {x.strip() for x in steps.split(',') if x.strip()}
            if step_names is not None:
                names.intersection_update(step_names)
            if not names:
                continue
            seen.add(h)
            if detail is not None:
                detail[h] = (int(ts), subj, name)
            for sid in names:
                out.setdefault(sid, {})[h] = int(ts)
    return out


def line_claims():
    """git config 上给分支记下的占位人，暂停时清除。"""
    return {(name, branch): value for name, shared in REPOS if os.path.isdir(shared)
            for branch, value in PS.code_config(shared).branches('line') if value}


def active_session(title, trees, sessions, events, now, paseo_available=False):
    return A.active_session(title, trees, sessions, events, now, CFG.get('name', ''), L.WAITING_HOURS, paseo_available)


def checked_review(rp, head, name, *, local_only=False):
    """检查过但还缺安全路径审查才会挂记号；读本机和远端的凭证。"""
    paths = repo_cfg(name).get('review_paths') or []
    if isinstance(paths, str):
        paths = [paths]
    if not paths or RV.bad_paths(paths):
        return {}
    directory = rp['dir']
    pid = RV.branch_patch(directory, rp['main'], paths, head)['patch']
    if not pid:
        return {}
    cached = mirror(name) if local_only else directory
    dirs = [directory, cached] if cached != directory and os.path.isdir(cached) else [directory]
    if any(RV.local([pid], d) for d in dirs):
        return {'touches_review': True, 'reviewed': True}
    twins = S.twins(head, directory)
    checked = any(S.local_checks(twins, d) for d in dirs)
    remote = not local_only and rp['prefix'] == B.ORIGIN_HEADS
    if not checked and remote:
        checked = S.remote_checks('origin', twins, directory)
    if not checked:
        return {'touches_review': True}
    reviewed = remote and bool(RV.remote('origin', [pid], directory))
    return {'touches_review': True, 'checked': True, 'reviewed': reviewed}


def layout_facts(lay, repos, wts=(), sessions=(), events=None, now=None, claims=None, *,
                 read_only=False, local_only=False, paseo=None, linkable_sessions=None, unavailable=()):
    """按 layout.states 的事实键取 git、工作副本和会话；不给 now 时只取影响七格的事实。"""
    work = {(w['repo'], w['branch']): w for w in wts}
    claims = line_claims() if claims is None else claims
    directory = MANAGED.state
    failures = LF.failures(directory) if now is not None else {}
    fetched = refresh_state().get('fetch', {}) if not read_only and any(r['mirror'] for r in repos.values()) else {}
    pauses = LG.pause_facts(directory, repos, work, fetched, observed_at=now, read_only=read_only)
    locks = {n: LF.lock_branch(directory, n) for n in repos} if now is not None else {}
    starts = None
    new_heads, out = {}, {}
    for name, step in lay.steps.items():
        f = {'claimed': False, 'branches': {}}
        out[name] = f
        in_done = step['in_done']
        if in_done and not linkable_sessions:
            continue
        brs = layout_branches(step)
        if now is not None:
            trees = LG.step_worktrees(brs, work, claims, dict(REPOS))
            detached = A.detached_paseo_sessions(trees, linkable_sessions or sessions, paseo)
            if (linkable_sessions or detached) and (trees or not in_done):
                title = None if in_done else step['title']
                f['session_links'] = A.step_session_links(title, trees, [*(linkable_sessions or ()), *detached], CFG.get('name', ''))
            if not in_done:
                active = [*sessions, *(s for s in detached if A.session_status(s) != 'closed')]
                ss, ev, session, hours = active_session(step['title'], trees, active, events or {}, now, paseo is not None)
                f.update(session=session, sessions=ss, event=ev, waiting_hours=hours)
        if in_done:
            continue
        for repo, branch in brs:
            rp = repos.get(repo)
            if rp is None:
                continue
            k = (repo, branch)
            key = '%s:%s' % k
            tree = work.get(k, {})
            pause = pauses.get(key)
            state = branch_state(rp, branch)
            if state not in ('done', 'merged', 'deployed') and (k in claims or (tree and (tree.get('line') or not pause))):
                f['claimed'] = True
            if state == 'unknown':
                continue
            x = {'state': {'doing': 'open', 'merged': 'merged', 'deployed': 'deployed', 'done': 'live'}[state]}
            f['branches'][key] = x
            if state in ('done', 'merged', 'deployed'):
                if state != 'done':
                    x['awaiting'] = 'release' if state == 'deployed' or branch_no_deploy(rp, branch) else 'deploy'
                new_heads[key] = None
                continue
            head = tree.get('head') or rp['remote_heads'].get(branch)
            if pause:
                x['paused'] = pause
            if head and now is not None:
                new_heads[key] = head
                x.update(head=head, land_failed=failures.get(key, {}).get('head'), merging=locks[repo] == branch)
                if f['session'] == 'busy':
                    reader = dict(rp, dir=dict(REPOS)[repo], mirror=False) if k in work and rp['mirror'] else rp
                    if reader is not rp:
                        _, reader['prefix'], reader['main'] = source(repo, reader['dir'], False)
                    x.update(checked_review(reader, head, repo, local_only=local_only))
        if L.latest_pause(f):
            if f['claimed']:
                continue
            f.update(session=None, waiting_hours=None)
        elif now is not None and f['claimed'] and session != 'waiting' and not (session == 'busy' and ss):
            if not L.open_step_branches(brs, f):
                continue
            if any(b.get('merging') for b in f['branches'].values()):
                continue
            if starts is None:
                starts = F.by_branch(F.load(directory))
            stopped = LG.stopped_step(step['title'], brs, trees, starts, now=now, sessions=linkable_sessions or sessions,
                                      events=events or {}, project=CFG.get('name', ''), paseo=paseo, unavailable=unavailable)
            if stopped:
                f.update(stopped=stopped, session=None if session == 'busy' else session)
    if failures and not read_only:
        LF.reconcile(directory, new_heads, observed_at=now)
    return out


def step_no_deploy(step, branches, repos):
    """合并后按仓库事实判断；合并前识别纯计划范围。"""
    branch_repos = [(repos.get(repo, {}), branch) for repo, branch in branches]
    deployable = [(rp, branch) for rp, branch in branch_repos if rp.get('deploy_role') != 'none']
    if not deployable:
        return bool(branches)
    if any(branch in rp.get('merge_of', {}) for rp, branch in deployable):
        return all(branch_no_deploy(rp, branch) for rp, branch in deployable)
    return plan_scope(step)


def plan_scope(step):
    try:
        scope = layout_scope(step)
    except ValueError:
        return False
    return bool(scope) and all(repo == primary() and L.kind_of(path) for repo, path in scope)


def project_rows(lay, states, repos, commits, *, with_effort=True):
    """看板和命令共享的展示数据；步、需求状态已经由 layout.states 推出。"""
    reqs = req_order(lay)
    titles = {n: lay.reqs[n]['title'] or n for n in reqs}
    outside = {'fix': t('Miscellaneous fixes'), 'candidate': t('Candidates')}
    eff = F.by_branch(F.load(MANAGED.state)) if with_effort else {}
    model_names = M.full_model_names(M.read_list()) if eff else {}
    owners = L.detailed_by(lay, states)
    groups = {}
    for n, s in lay.steps.items():
        kind, key = ('req', s['req']) if s['req'] else (s['kind'] or 'candidate', s['kind'] or 'candidate')
        g = groups.setdefault((s['in_done'], kind, key),
                              {'kind': kind, 'block': key,
                               'name': titles.get(key, key) if kind == 'req' else outside.get(kind, kind), 'rows': []})
        cell, mark = states['steps'][n]
        branches = layout_branches(s)
        hits = {h: ts for ref in step_refs(s) for h, ts in commits.get(ref, {}).items()}
        row = dict(s, name=s['title'] or n, step=n, id=n, state=cell, mark=mark, what=s['intent'], note='', branches=branches,
                   derived=True, commits=[len(hits), max(hits.values())] if hits else None,
                   no_deploy=step_no_deploy(s, branches, repos),
                   **DV.step_fields(branches, repos, cell, plan_only=cell not in L.MERGED and plan_scope(s)),
                   waiting_after=L.waiting_after_refs(lay, s, states), detailed_by=owners.get(n, []),
                   bstates=[[tag(r).strip(), b, branch_state(repos[r], b) if r in repos else 'unknown',
                             branch_no_deploy(repos.get(r, {}), b)] for r, b in branches],
                   effort=F.info(eff, branches, lambda ts: clock.local_time(ts).strftime('%m-%d'), tag, model_names=model_names))
        g['rows'].append(row)
    order = [('req', n) for n in reqs] + [('fix', 'fix'), ('candidate', 'candidate')]
    order += [(k, n) for _, k, n in groups if (k, n) not in order]
    return tuple([groups[(done, k, n)] for k, n in dict.fromkeys(order) if (done, k, n) in groups] for done in (False, True))


def plan_findings(lay, states, facts, commits, sessions, missing):
    """格式问题和对账提醒共享短名及状态。"""
    for p in L.project_problems(lay, LABELS, primary()):
        yield dict(p, level='red'), lay.display_name(p['path'])
    for n, r in lay.reqs.items():
        if r['in_done']:
            continue
        if any(s['req'] == n and not s['in_done'] for s in lay.steps.values()) and all(
                states['steps'][s][0] == 'live' for s in lay.steps if lay.steps[s]['req'] == n):
            yield {'level': 'note', 'code': 'req-shipped', 'path': r['path'], 'detail': t('All steps are complete. Run pg plan tidy to archive the requirement')}, r['title'] or n
        who = r['who']
        if who and states['reqs'][n] != 'live' and not missing and CFG.get('agents') and line_key(who) not in {
                line_key(s['name']) for s in sessions} | fixed_roles():
            yield {'level': 'note', 'code': 'who-gone', 'path': r['path'], 'detail': t('Cannot find session "{session}"', session=who)}, r['title'] or n
    for n, s in lay.steps.items():
        if s['in_done']:
            continue
        cell, _ = states['steps'][n]
        if cell == 'live' and not s['req']:
            yield {'level': 'note', 'code': 'step-shipped', 'path': s['path'], 'detail': t('Complete. Run pg plan tidy to archive the step')}, s['title'] or n
        bstates = [x['state'] for x in facts[n]['branches'].values()]
        if bstates and len(bstates) < len(layout_branches(s)) and all(x == 'live' for x in bstates):
            yield {'level': 'note', 'code': 'branch-lost', 'path': s['path'], 'detail': t('Some branches have completed, and others are missing')}, s['title'] or n
    refs = {ref for step in lay.steps.values() for ref in step_refs(step)}
    for ref in sorted(commits.keys() - refs):
        yield {'level': 'note', 'code': 'step-unknown', 'path': 'steps/', 'detail': t('No step matches the Step trailer {ref} from the last two weeks', ref=ref)}, ref


# ---------- git 里的事实 ----------

def worktrees():
    """各仓库的工作副本，以及领活时存在 Git 配置里的会话信息。"""
    out = []
    for name, shared in REPOS:
        if not os.path.isdir(shared):
            continue
        cur, config = {}, None
        for l in git(shared, 'worktree', 'list', '--porcelain').splitlines() + ['']:
            if l.startswith('worktree '):
                cur = {'repo': name, 'path': l[9:]}
            elif l.startswith('HEAD '):
                cur['head'] = l[5:]
            elif l.startswith('branch refs/heads/'):
                cur['branch'] = l[len('branch refs/heads/'):]
            elif not l.strip() and cur.get('branch') and os.path.realpath(cur['path']) != os.path.realpath(shared) and os.path.isdir(cur['path']):
                config = config or PS.code_config(shared)
                for k in ('line', *A.BRANCH_SESSION_KEYS.values()):
                    cur[k] = config.last('branch.%s.%s' % (cur['branch'], k)).strip()
                out.append(cur)
                cur = {}
    return out


def external_worktree(path):
    """已有工作副本在 pg 的工作副本目录之外。"""
    return bool(path and not A.in_dirs(path, [os.path.realpath(WTROOT)]))


def project_sessions(now, wts, paseo=A.PASEO_UNREAD):
    return A.project_sessions(CFG.get('agents', []), now, ROOT, wts, paseo)


# ---------- 各线 ----------

def plan_lines(lay):
    """点名做需求的会话、登记的步名以及固定角色。"""
    return fixed_roles() | {line_key(r['who']) for r in lay.reqs.values() if r['who']} | {
        line_key(s['title']) for s in lay.steps.values() if s['title']}


def line_key(s):
    """线名的比较键（parse.line_key）：会话名开头的本项目名一起去掉（会话名写「<项目> <线名>」）。"""
    return P.line_key(s, CFG.get('name', ''))


def is_line(name, named):
    """这个会话是不是一条线：线名在计划里点了名，或者会话名带了本项目名。"""
    k = line_key(name)
    return k in named or k != P.line_key(name)



def fixed_roles():
    """固定角色（parse.roles）的比较键。"""
    return {line_key(r) for r in P.roles(CFG)}


def line_name(k):
    return t('(unassigned)') if k is None else k


def repo_of(path):
    """path 所在的 git 仓库是配置里哪一个（工作副本也认，按共用的 .git 目录比）。-> (名字, 共用检出) 或 (None, None)"""
    here = PS.git_identity(path)
    if here:
        for name, shared in REPOS:
            known = PS.git_identity(shared)
            if known and (known.common == here.common or (here.key and here.key == known.key)):
                return name, shared
    return None, None


def repo_cfg(name):
    return next((r for r in CFG.get('repos', []) if r['name'] == name), {})


def dependency_of(repo):
    want = repo_cfg(repo).get('depends_on')
    if want:
        found = next(((name, path) for name, path in REPOS if name != repo and want in (name, LABELS.get(name))), None)
        if not found:
            raise ValueError(t('Repository {repo} has an invalid depends_on value "{target}". Use the name or label of another repository in repos', repo=repo, target=want))
        return found


def dependency_env(dep):
    return 'PG_MAIN_' + re.sub(r'[^A-Z0-9]', '_', dep.upper())


def deploy_config(cfg=None):
    cfg = CFG if cfg is None else cfg
    manuals = {}
    for name, top in REPOS:
        path = os.path.join(top, 'DEPLOY.md') if top else ''
        if os.path.isfile(path):
            manuals[name] = read(path, None)
    return P.deploy_roles(cfg['repos'], cfg.get('deploy'), manuals)


def coding_lines(lines):
    """在写代码的线：手上有没合的分支（没归属的分支另在对账里提示，不算一条线）。"""
    return [l for l in lines if l['key'] is not None and any(not b['merged'] for b in l['branches'])]


def over_limit(shared):
    """pg start --over-limit 记下的：[(分支, 理由)]，存在 branch.<分支>.overlimit。"""
    return PS.code_config(shared).branches('overlimit') if shared and os.path.isdir(shared) else ()


def lines_of(groups, repos, sess, events, pending, now, named, wts, claims):
    """每条线：会话、手上的分支和对应的步、在不在干活、在等什么、分到哪组。线来自会话名和分支归属，计划里不写。"""
    row_of = {}
    for g in groups:
        for r in g['rows']:
            for repo, b in r.get('branches', []):
                row_of[(repo, b)] = (g, r)
    L = {}

    def get(k):
        return L.setdefault(k, {'key': k, 'name': line_name(k), 'sessions': [], 'branches': [], 'busy': False, 'events': []})
    for s in sess:
        k = line_key(s['name'])
        if not is_line(s['name'], named):      # 名字不是哪条线的会话（问一句的、别的事），先放一边；手上有分支再算
            continue
        ln = get(k)
        ln['sessions'].append(s)
        ln['busy'] = ln['busy'] or s['busy']
        ln['events'].extend(events[sid] for sid in sorted(A.session_ids(s)) if sid in events)
    by_id = {s['id']: line_key(s['name']) for s in sess if s['id']}
    seen = set()
    for w in wts:
        k = line_key(w['line']) if w.get('line') else next((v for i, v in by_id.items() if i and i in w['path']), '')
        rp = repos[w['repo']]
        merged = w['branch'] in rp['merge_of']
        get(k or None)['branches'].append(
            {'repo': w['repo'], 'branch': w['branch'], 'pushed': w['branch'] in rp['open_names'], 'merged': merged,
             'path': w['path'], 'row': row_of.get((w['repo'], w['branch']))})
        seen.add((w['repo'], w['branch']))
    for (name, b), line in claims.items():
        rp = repos[name]
        if (name, b) not in seen and b in rp['remote_heads'] and b not in rp['merge_of']:
            get(line_key(line))['branches'].append({'repo': name, 'branch': b, 'pushed': True, 'merged': False, 'path': '',
                                                    'row': row_of.get((name, b))})
    for ln in L.values():
        ev = max(ln['events'], key=lambda e: e['ts']) if ln['events'] else None
        ln['last'] = ev
        rows = [b['row'] for b in ln['branches'] if b['row']]
        mine = {n for g, r in rows for n in (r['step'], r['req']) if n}
        ln['waiting'] = (any('waiting' in s for s in ln['sessions']) or bool(inbox.related(pending, *mine))
                         or bool(ev and ev['kind'] == 'waiting' and now - ev['ts'] < 86400))
        live = [b for b in ln['branches'] if not b['merged']]
        ln['group'] = 'busy' if ln['busy'] else ('wait' if ln['waiting'] else ('merge' if any(b['pushed'] for b in live) else
                                                                              ('write' if live else 'idle')))
        ln['blocks'] = sorted({b['row'][0]['block'] for b in live if b['row'] and b['row'][0]['kind'] == 'req'})
    return sorted(L.values(), key=lambda l: (['busy', 'wait', 'merge', 'write', 'idle'].index(l['group']), l['key'] is None, l['key'] or ''))


def blocks(lay, states, facts):
    """需求列表给看板和命令；已收口的也有自己的需求页。"""
    busy = {s['req'] for n, s in lay.steps.items() if states['steps'][n][0] == 'in-progress' and facts[n].get('session') == 'busy'}
    return [dict(id=n, name=r['title'] or n, who=[r['who']] if r['who'] else [], state=states['reqs'][n],
                 busy=n in busy, in_done=r['in_done'], path=r['path'], body=r.get('body', ''))
            for n in req_order(lay) for r in (lay.reqs[n],)]


def shiplog():
    return DV.shiplog(read(SHIPLOG) if SHIPLOG else '')


def git_repos(use_mirror=True, *, wts=None, deploys=None, roles=None, plan_only=False, include_cached=False):
    """分支和部署的 Git 事实，按仓库使用本地或远端主干。"""
    repos, mains = {}, main_branch_names()
    if roles is None:
        roles = deploy_config()['roles']
    if wts is None:
        wts = worktrees()
    if deploys is None:
        deploys = shiplog()
    branch = B.gated_branches(CFG)[0]
    local = DV.read_markers(MANAGED.state) if MANAGED else {}
    for name, shared in REPOS:
        recorded = local.get(name, ())
        repo = repo_cfg(name)
        setting = DV.release(CFG, repo)
        shared_scope = DV.scope(CFG, repo) == 'shared'
        inspect_cache = use_mirror or (include_cached and (shared_scope or setting['mode'] != 'none'))
        cached = inspect_cache and os.path.isdir(mirror(name))
        dirp, prefix, main = source(name, shared) if use_mirror and cached else (shared, None, None)
        mirrored = dirp != shared
        if include_cached and cached and shared_scope:
            alternate = shared if mirrored else mirror(name)
            extra = DV.cached_markers(dirp, main or B.ORIGIN_HEADS + branch, alternate)
            recorded = [*recorded, *extra]
        refs = (ref_facts(dirp, prefix, main, plan_only=plan_only, recorded=recorded) if main else
                ref_facts(dirp, branch=branch, plan_only=plan_only, recorded=recorded))
        prefix, main = refs.prefix, refs.main
        merge_of, rows, empty_merges = merge_facts(dirp, main, mains=mains, plan_only=plan_only)
        role = roles[name]
        delivery = DV.deployment_facts(dirp, role, refs.tags, deploys if name == primary() else ())
        sources = ()
        if include_cached and cached and (mirrored or prefix == B.ORIGIN_HEADS):
            sources = (shared, mirror(name))
        releases = DV.release_facts(name, setting, dirp, refs.head, merge_of, empty_merges, tag_sources=sources)
        repos[name] = {'dir': dirp, 'main': main, 'prefix': prefix, 'mirror': mirrored, 'head': refs.head, 'remote_heads': refs.heads,
                       'remote': mirrored or prefix == B.ORIGIN_HEADS,
                       'merged_refs': refs.merged, 'merge_of': merge_of, 'merge_rows': rows,
                       'empty_merges': empty_merges, 'open': refs.open,
                       'open_names': {b['name'] for b in refs.open}, **delivery, **releases, 'recorded': recorded,
                       'deploy_tags': refs.tags,
                       'deploy_role': role, 'local': {w['branch'] for w in wts if w['repo'] == name}}
        for b in refs.open:
            b['repo'] = name
    return repos


def collect(light=False, lay=None, use_mirror=True, *, plan_only=False, read_only=False, local_only=False, now=None,
            paseo=A.PASEO_UNREAD, include_session_links=False, findings_only=False, commit_detail=None):
    """取项目状态。plan_only 只取计划的事实，light 跳过代码量和文档，read_only 跳过缓存写回和清理。"""
    now = time.time() if now is None else now
    limit = CFG['line_limit']
    if lay is None:
        lay = layouts()
    fetch = {} if plan_only else refresh_state().get('fetch', {})
    deployment = deploy_config()
    no_deploy = deployment['no_deploy']
    publishing = DV.release_flags(CFG)
    deploys, wts = (shiplog() if not no_deploy else []), worktrees()
    repos = git_repos(use_mirror, wts=wts, deploys=deploys, roles=deployment['roles'],
                      plan_only=plan_only, include_cached=True)

    if paseo is A.PASEO_UNREAD:
        paseo = A.paseo_snapshot()
    sess, missing, linkable = project_sessions(now, wts, paseo)
    linkable_sessions = linkable if include_session_links else None
    events = A.last_events(EVENTS, now)
    items = {'pending': [inbox.protocol(lay, item) for item in inbox.entries(lay)],
             'resolved': [inbox.protocol(lay, item) for item in inbox.entries(lay, resolved=True)]}
    claims = line_claims()
    facts = layout_facts(lay, repos, wts, sess, events, now, claims,
                         read_only=plan_only or read_only, local_only=plan_only or local_only,
                         paseo=paseo, linkable_sessions=linkable, unavailable=missing)
    states = L.states(lay, facts, primary(), labels=LABELS)
    sc = {} if plan_only else step_commits(repos, detail=commit_detail)
    if findings_only:
        return {'layout': lay, 'plan_check': [p for p, _ in plan_findings(lay, states, facts, sc, sess, missing)]}
    groups, done_groups = project_rows(lay, states, repos, sc, with_effort=not plan_only)
    bs = blocks(lay, states, facts)
    if plan_only:
        return {'now': now, 'deployment': deployment, 'no_deploy': no_deploy, **publishing, 'repos': repos, 'worktrees': wts,
                'sessions': sess, 'linkable_sessions': linkable_sessions, 'events': events, 'unavailable_agents': missing,
                'paseo_snapshot': paseo if include_session_links else None,
                'layout': lay, 'facts': facts, 'states': states,
                'deploy_locked': not no_deploy and any(LF.deploy_locked(MANAGED.state, name) for name, _ in REPOS),
                'groups': groups, 'done_groups': done_groups, 'inbox': items, 'blocks': bs,
                'line_limit': limit}

    # 部署次数和「最近部署」以主仓库的 deploy/* 标记为准；部署记录里同一个提交的那行只补说明，对不上标记的记录（打标记之前的部署）照旧算。
    # 记录写开始部署的时间、标记打在上完以后：几行对上同一个提交时，取标记之前（宽 10 分钟）最近的那行，都在之后取最早的
    tags = repos[primary()]['deploy_tags'] if repos and not no_deploy else []
    if tags:
        same = lambda a, b: a.startswith(b) or b.startswith(a)

        def note(ts, sha):
            rec = sorted((t, w) for t, c, w in deploys if same(sha, c))
            before = [x for x in rec if x[0] <= ts + 600]
            return before[-1][1] if before else (rec[0][1] if rec else '')
        rest = [x for x in deploys if not any(same(sha, x[1]) for _, sha in tags)]
        deploys = sorted([(ts, sha[:8], note(ts, sha)) for ts, sha in tags] + rest)

    pub = repos.get(primary(), {'deploy': None})
    deploy = {'commit': pub['deploy'][:8], 'ts': pub['deploy_ts']} if pub['deploy'] else None
    registrations = [(r['step'], declared_branches(r)) for g in groups + done_groups for r in g['rows']]
    merges = merge_events({name: r['merge_rows'] for name, r in repos.items()}, registrations)

    tot = dict.fromkeys(W.step_cells(no_deploy, publishing['no_release']), 0)
    for cell, _ in states['steps'].values():
        if cell in tot:
            tot[cell] += 1

    fetched = [fetch.get(name, {}).get('ok') if repo['mirror'] else None for name, repo in repos.items()]
    fetched_at = min(fetched, default=None) if all(t is not None for t in fetched) else None

    lines = lines_of(groups, repos, sess, events, items['pending'], now, plan_lines(lay), wts, claims)
    in_lines = {s['id'] for l in lines for s in l['sessions']}
    others = [s for s in sess if s['id'] not in in_lines]

    stale = [t('Cannot read sessions from {agent} (activity information is unavailable)', agent=m) for m in missing]
    reminders = [('sessions-unavailable', m) for m in missing]
    declared = {b for _, branches in registrations for b in branches}
    for b in sorted([b for r in repos.values() if r['remote'] for b in r['open'] if now - b['ts'] < 14 * 86400], key=lambda b: -b['ts']):
        if (b['repo'], b['name']) not in declared:
            stale.append(t('Branch `{branch}` ({repo}, pushed {age}) is not registered in any step file', branch=b['name'], repo=LABELS.get(b['repo'], b['repo']), age=ago(b['ts'], now)))
            reminders.append(('remote-branch', b['name']))
    for line in lines:
        loose = [b['branch'] for b in line['branches'] if not b['row'] and not b['merged']]
        if line['key'] is None and loose:
            stale.append(t('Worktree branches without a step: {branches}', branches=t(', ').join('`%s`' % b for b in loose)))
            reminders.extend(('local-branch', b) for b in loose)
    docs = {} if light else DR.build(CFG, ROOT, [(r, [b for _, b in r['branches']]) for g in groups + done_groups for r in g['rows']])
    findings = list(plan_findings(lay, states, facts, sc, sess, missing))
    pf = [p for p, _ in findings]
    red_pages = {p['path']: name for p, name in findings if p['level'] == 'red'}
    reminders.extend(('plan-format', name) for name in red_pages.values())
    reminders.extend((p['code'], name) for p, name in findings if p['level'] == 'note')
    stale += [t('{path} ({code}): {detail}', path=layout_path(p['path']), code=p['code'],
                detail=p.get('detail') or t('Run pg plan check to validate the format')) for p in pf]
    coding = [n for n, f in facts.items() if f['claimed'] and states['steps'][n][0] == 'in-progress']
    if len(coding) > limit:
        stale.append(t('{count} active steps are above the parallel step limit of {limit}: {steps}', count=len(coding), limit=limit, steps=t(', ').join(lay.steps[n]['title'] or n for n in coding)))
        reminders.extend(('line-limit', lay.steps[n]['title'] or n, limit) for n in coding)
    for name, shared in REPOS:
        rp = repos[name]
        marks = unchecked_pushes(mirror(name), B.LOCAL_HEADS + B.gated_branches(CFG)[0], now) if rp['remote'] else ()
        for sha, ts, why in marks:
            stale.append(t('{repo} main received `{commit}` without checks ({age}): {reason}', repo=LABELS.get(name, name), commit=sha[:8], age=ago(ts, now), reason=why))
            reminders.append(('unchecked-push', sha[:8]))
        for b, why in over_limit(shared):
            if b not in rp['merge_of'] and (b in rp['open_names'] or b in rp['local']):
                stale.append(t('Branch `{branch}` started over the parallel step limit. Reason: {reason} (this reminder clears after merge)', branch=b, reason=why))
                reminders.append(('over-limit-start', b))
    unrecorded = F.unrecorded_branches(F.by_branch(F.load(MANAGED.state)), wts, repos, git, F.since(MANAGED.state))
    stale.extend(F.unrecorded_text(repo, branch, line, primary()) for repo, branch, line in unrecorded)
    reminders.extend(('unrecorded-start', b) for _, b, _ in unrecorded)

    unattached, finished = orphan_docs(lay, groups, done_groups)
    for kind, names, text in (
        ('orphan-doc', unattached, t(' are unassigned. Prefix filenames with the branch name to assign them. Remove them when finished and move lasting conclusions into the documentation')),
        ('finished-doc', finished, t(' belong to completed branches and can be removed. Move lasting conclusions into the documentation first')),
    ):
        if names:
            stale.append(t('{count} work file(s){message}: {files}{more}', count=len(names), message=text,
                           files=t(', ').join(names[:8]), more=t(' and more') if len(names) > 8 else ''))
            reminders.extend((kind, name) for name in names)
    for repo, names in merged_left(repos, now):
        stale.append(t('{repo} has {count} remote branch(es) merged into main over two days ago: {branches}{more}',
                       repo=repo, count=len(names), branches=t(', ').join(names[:6]),
                       more=t(' and more') if len(names) > 6 else ''))
        reminders.extend(('merged-branch', b) for b in names)
    for repo, history in repos.items():
        for branch in merged_branch_commits(history, [w for w in wts if w['repo'] == repo]):
            name = tag(repo) + branch
            stale.append(t('Merged branch {branch} still has unmerged commits. Register a separate fix step', branch=name))
            reminders.append(('merged-branch-commits', name))

    from . import hooks as H       # 晚导入：hooks 也导入本模块
    for problem in H.problems(H.project_wants()):
        stale.append(H.project_problem_text(problem))
        reminders.append(H.project_reminder(problem))

    return {
        'now': now, 'deployment': deployment, 'no_deploy': no_deploy, **publishing, 'fetched_at': fetched_at, 'deploy': deploy, 'deploys': deploys,
        'merges': merges, 'groups': groups, 'done_groups': done_groups, 'tot': tot, 'inbox': items, 'lines': lines,
        'loc': [] if light else loc_series(repos, now, write_cache=not read_only),
        'blocks': bs, 'stale': stale,
        'coding': [lay.steps[n]['title'] or n for n in coding], 'line_limit': limit,
        'commits_by_step': sc,
        'health': health_state().get('groups', {}), 'sessions': sess, 'others': others, 'repos': repos,
        'reminder_facts': reminders, 'plan_check': pf, 'docs': docs, 'layout': lay, 'states': states, 'facts': facts, 'worktrees': wts,
    }
