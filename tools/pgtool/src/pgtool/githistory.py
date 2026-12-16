# -*- coding: utf-8 -*-
"""更新 Git 镜像，从 Git 历史取代码量、合并点、部署标记和合并流。"""
import datetime
import json
import os
import re
import subprocess
import tempfile
import time
from bisect import bisect_right
from collections import Counter, namedtuple
from contextlib import contextmanager

from . import oscompat as OS
from . import gitrefs as GR
from .parse import MAINS, merged_branch
from .i18n import translator


t = translator(__name__)


LEGACY_DEPLOY_ZONE = datetime.timezone(datetime.timedelta(hours=8))


class GitConfig:
    """按 Git 列出的作用域和顺序保留配置项，包括空值和重复键。"""

    def __init__(self, output, directory):
        self.entries = {}
        self.rows = []
        files = {}
        fields = iter(output.removesuffix('\0').split('\0')) if output else ()
        for scope, origin, entry in zip(fields, fields, fields):
            key, _, value = entry.partition('\n')
            if scope == 'local' and origin.startswith('file:'):
                if origin not in files:
                    files[origin] = os.path.realpath(os.path.join(directory, origin.removeprefix('file:')))
                origin = files[origin]
            self.entries.setdefault(key, []).append((scope, origin, value))
            self.rows.append((key, value))

    def values(self, key, *, scope=None, file=None):
        return [v for s, origin, v in self.entries.get(key, ())
                if (scope is None or s == scope) and (file is None or origin == file)]

    def last(self, key, *, scope=None, file=None):
        values = self.values(key, scope=scope, file=file)
        return values[-1] if values else ''

    def branches(self, setting):
        suffix = '.' + setting
        for key, value in self.rows:
            if key.startswith('branch.') and key.endswith(suffix):
                yield key[len('branch.'):-len(suffix)], value


def git(repo_dir, *args, timeout=60, env=None):
    return subprocess.run(['git', '-C', repo_dir] + list(args), capture_output=True, text=True,
                          timeout=timeout, env=env).stdout


def path_types(dirp, ref, paths):
    requests = ''.join(f'{ref}:{path}\n' for path in paths)
    result = subprocess.run(['git', '-C', dirp, 'cat-file', '--batch-check=%(objecttype)'],
                            input=requests, capture_output=True, text=True)
    if result.returncode:
        return {}
    kinds = {'blob': True, 'tree': False}
    return {path: kinds.get(kind) for path, kind in zip(paths, result.stdout.split('\n'))}


def is_ancestor(repo_dir, commit, tip):
    """同一个提交或它的祖先都算在历史中。"""
    return subprocess.run(['git', '-C', repo_dir, 'merge-base', '--is-ancestor', commit, tip],
                          capture_output=True, timeout=60).returncode == 0


def merged_branch_commits(repo, worktrees):
    """查已合并分支上留在主干之外的提交。同一分支可能同时有本地和远端头。"""
    top = repo['head']
    remote = repo['open_names']
    if not top or not (remote or worktrees):
        return []
    history = merge_map(repo['dir'], top, days=None)
    # 本地独有提交在镜像里没有对象，也必然不在镜像主干的历史里。
    local = {w['branch'] for w in worktrees if w['branch'] in history and w['branch'] not in remote
             and not is_ancestor(repo['dir'], w['head'], top)}
    return sorted((remote & history.keys()) | local)


def branch_head(repo_dir, ref):
    """一次 Git 查询取同一个提交的完整提交号和提交者时刻。"""
    try:
        line = git(repo_dir, 'log', '-1', '--no-show-signature', '--no-notes', '--format=%H%x09%ct', ref, '--')
    except (OSError, subprocess.TimeoutExpired):
        line = ''
    head, _, stamp = line.rstrip('\n').partition('\t')
    try:
        head_at = int(stamp) if head else None
    except ValueError:
        head_at = None
    return {'head': head or None, 'head_at': head_at}


@contextmanager
def temporary_checkout(directory, ref):
    """给读取或检查借一份指定版本的游离检出，用后移除。"""
    with tempfile.TemporaryDirectory(prefix='pg-worktree-') as temp:
        path = os.path.realpath(os.path.join(temp, 'checkout'))
        command = ['git', '-C', directory, 'worktree']
        added = False
        try:
            subprocess.run([*command, 'add', '--detach', '-q', path, ref], check=True, capture_output=True, timeout=60)
            added = True
            yield path
        finally:
            remove = [*command, 'remove', '--force', path]
            result = subprocess.run(remove, capture_output=True, timeout=60)
            if result.returncode and OS.WINDOWS and os.path.isdir(path):
                OS.remove_tree(path)
                result = subprocess.run(remove, capture_output=True, timeout=60)
            if added:
                result.check_returncode()


def fetch_mirror(directory, shared, url, env):
    """第一次克隆只在完整以后才放到镜像路径，避免取数读到没建完的库。"""
    if os.path.isdir(directory):
        return subprocess.run(['git', '-C', directory, 'fetch', '-q', '--atomic', '--prune', 'origin'],
                              capture_output=True, text=True, timeout=180, env=env)
    with tempfile.TemporaryDirectory(prefix='.clone-', dir=os.path.dirname(directory)) as tmp:
        staging = os.path.join(tmp, 'mirror.git')
        p = subprocess.run(['git', 'clone', '-q', '--mirror', '--reference', shared, '--dissociate', url, staging],
                           capture_output=True, text=True, timeout=180, env=env)
        if p.returncode == 0:
            OS.replace(staging, directory)
        return p


def update_mirror(directory, shared, url, fallback):
    err = ''
    for ssh in ('ssh', fallback):
        if not ssh:
            continue
        env = dict(os.environ, GIT_SSH_COMMAND=ssh + ' -o BatchMode=yes -o ConnectTimeout=15')
        try:
            p = fetch_mirror(directory, shared, url, env)
        except (OSError, subprocess.TimeoutExpired) as e:
            err = str(e)[-200:]
            continue
        if p.returncode:
            err = p.stderr.strip()[-200:] or t('Git exited with status {p:d}', p=p.returncode)
            continue
        ok = time.time()
        try:
            prune_err = prune_remote_marks(directory, url, env)
        except (OSError, subprocess.TimeoutExpired) as e:
            prune_err = str(e)[-200:]
        return {'ok': ok, 'err': '', 'prune_err': prune_err}
    return {'err': err}


def prune_remote_marks(directory, url, env, days=14):
    """远端两周前的凭证和硬推记录删掉，镜像下次 fetch --prune 跟上。返回失败说明或空串。"""
    old = []
    for fmt, prefix in (('%(refname) %(committerdate:unix)', 'refs/checks/'), ('%(refname) %(contents:subject)', 'refs/unchecked/')):
        for line in git(directory, 'for-each-ref', '--format=' + fmt, prefix).splitlines():
            ref, _, rest = line.partition(' ')
            ts = rest.split(' ', 1)[0]
            if ts.isdigit() and time.time() - int(ts) > days * 86400:
                old.append(ref)
    if not old:
        return ''
    p = subprocess.run(['git', '-C', directory, 'push', '-q', url, '--delete', *old[:200]],
                       capture_output=True, text=True, timeout=180, env=env)
    return (p.stderr.strip()[-200:] or t('Git exited with status {p:d}', p=p.returncode)) if p.returncode else ''


LOC_CACHE_VERSION = 1
LOC_SKIP = re.compile(
    r'(^|/)(node_modules|dist)/|'
    r'(^|/)(openapi\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.ya?ml|go\.sum)$|'
    r'\.(lock|lockb)$|\.(min|gen|generated|pb|g|designer)\.[^.]+$',
    re.IGNORECASE,
)
LOC_LANG = re.compile(
    r'\.(go|[cm]?js|jsx|[cm]?ts|tsx|py|sh|bash|md|ya?ml|json|toml|rs|java|kts?|swift|'
    r'c|cc|cpp|cxx|h|hh|hpp|hxx|cs|rb|php|vue|svelte|css|scss|sass|less|html?|sql|proto|dart)$',
    re.IGNORECASE,
)
LOC_TEST = re.compile(
    r'(^|/)(tests?|fixtures|__tests__|spec)/|(^|/)test_[^/]*\.py$|'
    r'[._-](test|spec)s?\.[^.]+$|Tests?\.(java|kt|swift|cs|php)$',
)


def loc_at(dirp, rev):
    """数一个提交里的代码、测试和文档行数，跳过生成的文件。"""
    tot = {'code': 0, 'test': 0, 'doc': 0}
    for line in git(dirp, 'grep', '-c', '-I', '', rev, '--').splitlines():
        body, _, n = line.rpartition(':')
        f = body[len(rev) + 1:]
        if not LOC_LANG.search(f) or LOC_SKIP.search(f):
            continue
        kind = 'doc' if f.endswith('.md') else ('test' if LOC_TEST.search(f) else 'code')
        tot[kind] += int(n or 0)
    return tot


def loc_cache(path):
    try:
        with open(path, encoding='utf-8') as f:
            value = json.load(f)
            if isinstance(value, dict) and value.get('version') == LOC_CACHE_VERSION:
                counts = value.get('counts')
                if isinstance(counts, dict):
                    return counts
            return {}
    except (OSError, ValueError):
        return {}


def save_loc_cache(path, added):
    """数行不占锁，写回时合并这期间别的进程算好的项，读者只看完整文件。"""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with OS.open_lock(path + '.lock') as lock:
        OS.lock_file(lock)
        cache = loc_cache(path)
        if added.keys() <= cache.keys():
            return
        for sha, counts in added.items():
            cache.setdefault(sha, counts)
        with open(path + '.tmp', 'w', encoding='utf-8') as f:
            json.dump({'version': LOC_CACHE_VERSION, 'counts': cache}, f)
        OS.replace(path + '.tmp', path)


def loc_series(repos, now, cache_path, *, write_cache=True):
    """从第一个提交起每 6 小时取一个点，取当时各仓库主干最后一个提交的行数相加。"""
    hist = {}
    for name, r in repos.items():
        out = git(r['dir'], 'log', '--first-parent', '--reverse', '--format=%H %ct', r['main'])
        rows = [(int(ct), sha) for sha, ct in (line.split() for line in out.splitlines() if line.strip())]
        rows.sort(key=lambda row: row[0])  # 同一秒保留主干顺序，采样时取最后一个提交
        if rows:
            hist[name] = ([ct for ct, _ in rows], [sha for _, sha in rows])
    if not hist:
        return []

    cache = loc_cache(cache_path)
    added = {}

    first = min(times[0] for times, _ in hist.values())
    step = 6 * 3600
    t = (first // step + 1) * step
    pts = []
    while True:
        tt = min(t, now)
        row = {'ts': tt, 'code': 0, 'test': 0, 'doc': 0, 'by': {}}
        for name, (times, revs) in hist.items():
            i = bisect_right(times, tt)
            if not i:
                continue
            sha = revs[i - 1]
            if sha not in cache:
                cache[sha] = added[sha] = loc_at(repos[name]['dir'], sha)
            counts = cache[sha]
            row['by'][name] = counts
            for k in ('code', 'test', 'doc'):
                row[k] += counts[k]
        pts.append(row)
        if t >= now:
            break
        t += step

    if write_cache and added:
        save_loc_cache(cache_path, added)
    return pts


Merge = namedtuple('Merge', 'sha short stamp branch empty tip')


def merge_rows(dirp, main, days=None, *, base=None, mains=MAINS):
    """一次读第一父链的树号。按范围读时同时取边界，才能比较最早的合并和它的第一父。"""
    revs = ['--boundary', f'{base}..{main}'] if base else [main]
    since = ['--since=%d days ago' % days] if days else []
    fmt = '%m%x09%H%x09%T%x09%P%x09%h%x09%ct%x09%s'
    history = git(dirp, 'log', '--first-parent', '--no-show-signature', '--no-notes',
                  '--format=' + fmt, *since, *revs, '--')
    trees, merges = {}, []
    for line in history.split('\n'):
        if not line:
            continue
        mark, sha, tree, parents, short, stamp, subject = line.split('\t', 6)
        trees[sha] = tree
        parent, sep, rest = parents.partition(' ')
        if mark != '-' and sep and (branch := merged_branch(subject, mains=mains)):
            merges.append((sha, short, int(stamp), branch, parent, rest.split(' ', 1)[0]))
    for sha, short, stamp, branch, parent, tip in merges:
        yield Merge(sha, short, stamp, branch, trees[sha] == trees.get(parent), tip)


def merge_facts(dirp, main, *, mains=MAINS, plan_only=False):
    mapping, rows, empty = {}, [], {}
    for merge in merge_rows(dirp, main, mains=mains):
        mapping.setdefault(merge.branch, merge.sha)
        if merge.empty:
            empty[merge.sha] = merge.stamp
        if not plan_only:
            rows.append(merge)
    return mapping, rows, empty


MergeEvent = namedtuple('MergeEvent', 'stamp repo branch sha tip step')
MergeWindow = namedtuple('MergeWindow', 'since until steps')
WEEK = 7 * 86400


def merge_events(repos, registrations):
    """Derive step merges from first-parent rows. Empty merges satisfy branch prerequisites."""
    owners = {}
    for step, branches in registrations:
        for key in branches:
            owners.setdefault(key, step)
    landed, latest = set(), {}
    for repo, rows in repos.items():
        for merge in rows:
            key = (repo, merge.branch)
            if key not in owners:
                continue
            landed.add(key)
            if not merge.empty and (key not in latest or merge.stamp > latest[key].stamp):
                latest[key] = MergeEvent(merge.stamp, repo, merge.branch, merge.sha, merge.tip, owners[key])
    steps = []
    for step, branches in registrations:
        if all(key in landed and owners[key] == step for key in branches):
            event = max((latest[key] for key in branches if key in latest), key=lambda m: m.stamp, default=None)
            if event is not None:
                steps.append(event)
    return steps


def merge_days(events, now, date_of):
    today = date_of(now)
    steps = Counter(date_of(m.stamp) for m in events if m.stamp <= now)
    days = (today - datetime.timedelta(days=i) for i in range(6, -1, -1))
    return [(day.isoformat(), steps[day]) for day in days]


def merge_weeks(events, now):
    windows = {}
    for name, lo, hi in (('week', now - WEEK, int(now) + 1), ('prev', now - 2 * WEEK, now - WEEK)):
        steps = [m for m in events if lo <= m.stamp < hi]
        windows[name] = MergeWindow(lo, hi, steps)
    return windows


def merge_counts(window):
    return {'since': window.since, 'until': window.until, 'step_merges': len(window.steps)}


def flow(repos, events):
    """Measure wait and resync for the branch merge representing each step in the window."""
    if not events:
        return {'n': 0}
    waits, resynced = [], 0
    for event in events:
        directory = repos[event.repo]['dir']
        tip_at = git(directory, 'log', '-1', '--format=%ct', event.tip).strip()
        waits.append(max(0.0, (event.stamp - int(tip_at)) / 3600) if tip_at else 0.0)
        resynced += bool(git(directory, 'rev-list', '--merges', '-1', f'{event.sha}^1..{event.tip}').strip())
    waits.sort()
    n = len(waits)
    return {'n': n, 'wait_med': waits[n // 2], 'wait_p75': waits[n * 3 // 4], 'resync': 100.0 * resynced / n}


RefFacts = namedtuple('RefFacts', 'head heads open merged tags prefix main')


DEPLOY_REFS = ('refs/tags/deploy/', 'refs/pg/deploy/')


def marker_name(ref):
    return ref.removeprefix('refs/tags/').removeprefix('refs/pg/')


def markers(directory, top=None):
    fmt = '%(refname)%00%(creatordate:unix)%00%(objectname)%00%(*objectname)'
    limit = ['--merged', top] if top else []
    for line in git(directory, 'for-each-ref', *limit, '--format=' + fmt, *DEPLOY_REFS).splitlines():
        ref, at, sha, peeled = line.split('\0')
        if at:
            yield ref, int(at), peeled or sha


def ref_facts(dirp, prefix='', main='', *, branch=None, plan_only=False, recorded=()):
    """一次读主干、分支和部署标记，一次读已合并的分支。"""
    branches, tags = {}, {(deploy_key(ref, at), sha) for ref, at, sha in recorded}
    fmt = '%00'.join('%(' + atom + ')' for atom in ('refname', 'objectname', '*objectname',
                     'creatordate:unix', 'committerdate:unix', 'objectname:short', 'refname:short', 'subject'))
    patterns = list(DEPLOY_REFS)
    if branch:
        patterns += [GR.ORIGIN_HEADS, GR.LOCAL_HEADS]
    elif prefix:
        patterns.append(prefix)
    for line in git(dirp, 'for-each-ref', '--format=' + fmt, *patterns).split('\n'):
        if not line:
            continue
        ref, sha, peeled, created, committed, short, name, subject = line.split('\0', 7)
        if ref.startswith(DEPLOY_REFS):
            if created:
                tags.add((deploy_key(ref, created), peeled or sha))
        else:
            branches[ref] = sha, committed, short, subject
    if branch:
        main = GR.main_ref(dirp, branch, refs=branches)
        prefix = main[:-len(branch)]
        branches = {ref: row for ref, row in branches.items() if ref.startswith(prefix)}
    head = branches.get(main, ('',))[0]
    heads = {ref[len(prefix):]: row[0] for ref, row in branches.items() if ref not in (main, prefix + 'HEAD')}
    deployed = [(key[0], sha) for key, sha in sorted(tags)]
    if plan_only or not head:
        return RefFacts(head, heads, [], {}, deployed, prefix, main)
    merged_refs = set(git(dirp, 'for-each-ref', prefix, '--merged', main, '--format=%(refname)').splitlines())
    merged, opened = {}, []
    for ref, (_, stamp, short, subject) in branches.items():
        name = ref[len(prefix):]
        if ref in merged_refs:
            merged[name] = int(stamp) if stamp else None
        elif ref != main and name != 'HEAD' and stamp:
            opened.append({'name': name, 'ts': int(stamp), 'h': short, 'subj': subject})
    opened.sort(key=lambda r: -r['ts'])
    return RefFacts(head, heads, opened, merged, deployed, prefix, main)


def open_branches(dirp, prefix, main):
    return ref_facts(dirp, prefix, main).open


def unchecked_pushes(directory, ref, now, days=7):
    """Read recent push overrides from the mirror once the commit reaches main."""
    if not os.path.isdir(directory):
        return
    for line in git(directory, 'for-each-ref', '--format=%(refname:lstrip=2)%09%(contents:subject)', 'refs/unchecked/').splitlines():
        sha, _, value = line.partition('\t')
        stamp, _, reason = value.partition(' ')
        if stamp.isdigit() and now - int(stamp) < days * 86400 and is_ancestor(directory, sha, ref):
            yield sha, int(stamp), reason


def branch_no_deploy(rp, b):
    return rp.get('deploy_role') == 'none' or rp.get('merge_of', {}).get(b) in rp.get('empty_merges', {})


def branch_releases(rp, b):
    return rp.get('release_by_merge', {}).get(rp['merge_of'].get(b), ())


def awaiting(rp, b):
    releases = branch_releases(rp, b)
    if releases and all(item['tag'] for item in releases):
        return None
    if not branch_no_deploy(rp, b) and rp['merge_of'][b] not in rp['deployed']:
        return 'deploy'
    return 'release' if releases else None


def branch_state(rp, b):
    """分支的 Git 状态，照 spec「git 历史的操作」。"""
    if b in rp['merge_of']:
        wait = awaiting(rp, b)
        if wait == 'release' and not branch_no_deploy(rp, b):
            return 'deployed'
        return 'merged' if wait else 'done'
    if b in rp.get('remote_heads', rp.get('open_names', ())) or b in rp.get('local', ()):
        return 'doing'
    return 'unknown'


def archived_branches(repos, branches):
    """已收口步的默认分支只返回 Git 认出的分支，也查未开工作副本的本地分支。"""
    found = []
    for branch in branches:
        state = branch['state']
        repo = repos.get(branch['repo'])
        if state == 'unknown' and repo is not None:
            name = branch['branch']
            if git(repo['dir'], 'show-ref', '--verify', '--hash', 'refs/heads/' + name).strip():
                state = 'doing'
        if state != 'unknown':
            found.append(dict(branch, state=state))
    return found


def completion_time(rp, b):
    """分支完成时刻：不部署的仓库和空树合并取合并时间，其余取第一次部署时间。"""
    m = rp['merge_of'].get(b)
    if not m:
        return None
    releases = branch_releases(rp, b)
    if releases:
        return max(r['at'] for r in releases) if all(r['tag'] for r in releases) else None
    if m in rp.get('empty_merges', {}):
        return rp['empty_merges'][m]
    if rp.get('deploy_role') == 'none':
        ts = git(rp['dir'], 'show', '-s', '--format=%ct', m).strip()
        return int(ts) if ts else None
    return deployed_time(rp, m)


def deployed_time(rp, merge):
    """合并提交第一次进入部署标记的时刻，旧记录取 Git 事实的回退值。"""
    return _deployment(rp, merge).at


Deployment = namedtuple('Deployment', 'at tag')
StepHistory = namedtuple('StepHistory', 'merged_at deployment branch_commits')


def first_deployment(refs, fallback=None):
    """从包含合并提交的标签里沿用 ref_facts 的排序，取最早的部署。"""
    first = min(((deploy_key(name, created), peeled or sha, ref)
                 for ref, name, created, sha, peeled in refs if created), default=None)
    if first is None:
        return Deployment(fallback, None)
    key, _, ref = first
    return Deployment(int(key[0]), ref.removeprefix('refs/tags/'))


def _deployment(rp, merge):
    fmt = '%(refname)%00%(refname)%00%(creatordate:unix)%00%(objectname)%00%(*objectname)'
    refs = git(rp['dir'], 'for-each-ref', '--contains', merge, '--format=' + fmt, *DEPLOY_REFS)
    rows = [line.split('\0') for line in refs.splitlines()]
    for ref, at, sha in sorted(rp.get('recorded', ()), key=lambda r: deploy_key(*r[:2])):
        if is_ancestor(rp['dir'], merge, sha):
            rows.append((ref, ref, at, sha, ''))
            break
    return first_deployment(rows, rp.get('deploy_ts'))


def deployment_cell(deployment, merged_at):
    """旧日期照用。有真实标签且时刻不早于合并时才给秒数。"""
    at, tag = deployment
    if tag is None or (merged_at is not None and at < merged_at):
        at = None
    return {'at': at, 'tag': tag}


def step_history(repos, branches, worktrees):
    """一步各分支的非合并提交、合并时刻和部署记录。"""
    local = {(w['repo'], w['branch']): w['head'] for w in worktrees}
    commits, merged, deployed = {}, [], []
    missing = Deployment(None, None)
    for name, branch in branches:
        rp = repos.get(name)
        if rp is None:
            merged.append(None)
            deployed.append(missing)
            continue
        sha = rp['merge_of'].get(branch)
        merged_at = rp.get('empty_merges', {}).get(sha)
        if merged_at is None and sha:
            stamp = git(rp['dir'], 'show', '-s', '--format=%ct', sha).strip()
            merged_at = int(stamp) if stamp else None
        merged.append(merged_at)
        if not branch_no_deploy(rp, branch):
            deployed.append(_deployment(rp, sha) if sha in rp['deployed'] else missing)
        if sha:
            revs = [sha + '^@', '--not', sha + '^1']
        else:
            heads = sorted({local.get((name, branch)), rp['remote_heads'].get(branch)} - {None, ''})
            revs = [*heads, '--not', rp['head']] if heads and rp['head'] else []
        if revs:
            out = git(rp['dir'], 'log', '--no-merges', '--no-show-signature', '--format=%H %ct', *revs)
            commits.update((commit, int(ts)) for commit, ts in (line.split() for line in out.splitlines()))

    merged_at = max(merged) if merged and None not in merged else None
    deployment = missing
    if deployed and all(d.at is not None for d in deployed):
        deployment = max(deployed, key=lambda d: (d.at, d.tag is not None, deploy_key(d.tag, d.at)[1] if d.tag else 0))
    return StepHistory(merged_at, deployment, {'count': len(commits), 'last_at': max(commits.values(), default=None)})


DEPLOY_NAME = re.compile(r'^deploy/(\d{8}-\d{4})(Z)?(?:-(\d+))?$')


def deploy_minute(name):
    """Decode a UTC tag or a legacy UTC+8 tag, including numbered tags."""
    match = DEPLOY_NAME.fullmatch(marker_name(name))
    if not match:
        return None
    minute, utc, _ = match.groups()
    try:
        return datetime.datetime.strptime(minute, '%Y%m%d-%H%M').replace(
            tzinfo=datetime.timezone.utc if utc else LEGACY_DEPLOY_ZONE)
    except ValueError:
        return None


def deploy_key(name, ts):
    """Order deployment tags by instant, then by the numeric suffix."""
    name = marker_name(name)
    minute, match = deploy_minute(name), DEPLOY_NAME.fullmatch(name)
    sequence = (match[3] or '1') if match else '1'
    return minute.timestamp() if minute else int(ts), int(sequence)


def deploy_tags(dirp):
    """仓库里的部署标记 deploy/*，旧的在前（同一分钟按序号，deploy_key）：[(部署时间, 提交)]。时刻从标签名读取，带 Z 为 UTC，旧标签为 UTC+8。
    名字里读不出的用标记自己的时间（附注标签是打标签的时间，轻量标签只有被标那个提交的时间，可能早于部署）。"""
    return ref_facts(dirp).tags


def deploy_commit(dirp, prefix_refs):
    """最近一次部署：仓库里最新的 deploy/* 标记指的提交，和部署时间（deploy_tags）。没有返回 (None, None)。"""
    tags = deploy_tags(dirp)
    return (tags[-1][1], int(tags[-1][0])) if tags else (None, None)


def merge_map(dirp, main, days=120):
    """主干上合并提交（标题照 merged_branch 认）：分支 -> 合并提交。days=None 看全部历史。"""
    out = {}
    for merge in merge_rows(dirp, main, days):
        out.setdefault(merge.branch, merge.sha)
    return out
