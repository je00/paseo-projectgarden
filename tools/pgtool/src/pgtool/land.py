# -*- coding: utf-8 -*-
"""合并命令（spec「合并」）：把领到的一步合进主干，项目只在配置里填自己的做法（repos[].merge、merge_runs_check、land_wait_minutes）。

  pg land [<步短名或旧别名>] [--dry-run]     在这步的工作副本里跑可以不写步

一步在几个仓库有分支的，照配置 repos 的先后一个一个合。每个仓库一把合并锁（本机状态目录下 land-<仓库>.lock 上的 flock，
进程退了、被杀了系统替它放；同一时刻只拿一把，所以不会互相锁死），锁里：有 origin 时先取远端，再把主干并进分支、跑检查（pg check，
认得到段凭证的段不重跑；合并命令自己带检查、配了 merge_runs_check 的不跑）、查审查记录、合（默认造合并提交，改了计划的先查
合并结果的域文档格式，再推远端主干或更新本地主干；远端模式下配了 repos[].merge 的先推分支再跑那条命令）、清理。跑检查、合并命令时每分钟打一行进度。
停下的（冲突、检查红、缺审查记录、域文档格式不合格、推被钩子拒、合并命令失败或没合上、等锁超时）放锁、说怎么办；修好重跑同一条命令，
已经合上的仓库只清理，只做没做完的。全部仓库都不部署的项目，合并成功后收口一次。
"""
import json
import os
import shlex
import subprocess
import sys
import time
from pathlib import Path

from . import oscompat as OS
from . import clock
from . import core as C, delivery as DV
from . import data_paths as DP
from . import deprepos as D
from . import gitrefs as GR
from . import hooks as H
from . import landfacts as LF
from . import layout as L
from . import layoutgit as LG
from . import planstore as PS
from . import planwrite as W
from . import progress as G
from . import reviews as R
from . import words as WD
from .githistory import is_ancestor as contains, merge_rows
from .health import requires_check
from .i18n import translator
from .progress import TAIL, run_logged, say, tail


t = translator(__name__)

TRIES = 3       # 推主干被拒（主干又动了）最多几轮
USAGE = 'Usage: pg land [<step slug or alias>] [--dry-run] (omit the step in its worktree; see pg land --help)'
HELP = (
    'pg land [<step slug or alias>] [--dry-run]\n'
    '\n'
    'Merge a claimed step into main. Omit the step when running in its worktree. All unmerged branches need clean '
    'worktrees with no merge in progress. Already merged branches without new commits can still be cleaned up.\n'
    '\n'
    'For each repository in the configured repos order:\n'
    '  1. Acquire its merge lock, reporting once a minute while waiting.\n'
    '  2. Fetch and skip to cleanup if already merged. Add an empty commit when there is nothing to merge, then merge '
    'main into the branch. Resolve any conflicts in the worktree.\n'
    '  3. Sync any depends_on checkout to its latest main. Run pg check --force if it changed.\n'
    '  4. Run pg check, reusing matching check records. Skip if a configured remote merge command runs checks. '
    'Log progress once a minute.\n'
    '  5. Require a review record if review_paths changed.\n'
    "  6. Create Merge branch '<branch>', validate domain documents, and push to main, retrying up to three times if "
    'main moves. With repos[].merge, push the branch and run that command in the shared checkout. Verify the branch '
    'reached main. Without origin/<main>, merge locally and fast-forward the checkout of main if present. '
    'The checkout of local main must be clean.\n'
    '  7. Clean up the remote branch and dependency checkout, and remove worktrees created by pg and their branches. '
    'Worktrees created elsewhere stay until workspace archival. Release the lock.\n'
    '\n'
    'If stopped, follow the printed next steps and rerun. Already merged branches only need cleanup. If no deployment '
    'is required, run plan tidy after merging. A tidy failure leaves the merge exit status at 0.\n'
    '--dry-run previews using local refs without fetching or making changes.\n'
    '\n'
    'Settings: repos[].path, label, check, merge ({branch}, {root}, {dep}), merge_runs_check, depends_on, '
    'review_paths, land_wait_minutes (default 30), and gated (first entry is main).\n'
    '\n'
    'Exit status: 0 merged; 1 stopped; 2 invalid usage or unmet prerequisite; 3 Git error or missing local repository'
)


def help_text():
    return t(HELP)


class Stop(Exception):
    """这个仓库停下：锁照放（with 退出），打印 msg，退出码 code。"""

    def __init__(self, msg, code=1, why=None):
        super().__init__(msg)
        self.msg, self.code, self.why = msg, code, why


def die(msg, code=2):
    sys.stderr.write(msg.rstrip() + '\n')
    sys.exit(code)


def git(cwd, *a, shared=None):
    try:
        return subprocess.run(['git', '-C', cwd, *a], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    finally:
        if a[0] in ('branch', 'commit', 'commit-tree', 'fetch', 'merge', 'push', 'tag', 'update-ref', 'worktree'):
            PS.invalidate_git(shared or cwd)


def rev(cwd, ref):
    p = git(cwd, 'rev-parse', '-q', '--verify', ref + '^{commit}')
    return p.stdout.strip() if p.returncode == 0 else ''


def main_name():
    return GR.gated_branches(C.CFG)[0]


def state_dir():
    return C.MANAGED.state


def log_path(it, what):
    d = DP.checked_path(state_dir(), DP.LAND_LOGS)
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, '%s-%s-%s.log' % (it['repo'], it['branch'].replace('/', '-'), what))


def next_steps(r, log):
    """检查红、合并命令没过时，日志末尾后面那几行：下一步怎么办。"""
    return (t(
        'Next steps:\n'
        '  - If this step caused the failure, fix and commit it, then rerun pg land\n'
        '  - For reproducible unrelated failures, register a candidate (pg step add <slug> "<title>" --candidate --difficulty '
        '<difficulty> --type <type> --hit <number>). If you cannot wait, run pg pause {name} --why "<reason>"\n'
        'Full log: {log}',
        name=r['name'], log=log,
    ))


def fetch(shared, *, tags=True):
    if not GR.has_origin(shared):
        return
    if tags:
        name = next((name for name, path in C.REPOS if path == shared), None)
        if name and DV.scope(C.CFG, C.repo_cfg(name)) == 'local':
            tags = False
    p = git(shared, 'fetch', '-q', '--prune', *([] if tags else ['--no-tags']), 'origin')
    if p.returncode and GR.uses_origin(shared, main_name()):
        raise Stop(t('Fetch failed ({shared}): {error}', shared=shared, error=(p.stderr or p.stdout).strip()[-300:]), 3)


# ---------- 合并锁 ----------

class Lock:
    """一个仓库的合并锁。拿到后把「谁的哪一步」写进锁文件，等的人读它：开始等时、之后每分钟打一行；等过 minutes 分钟停。"""

    def __init__(self, it, who, minutes, *, kind='land'):
        self.path = LF.lock_path(state_dir(), it['repo'])
        self.kind, self.branch = kind, it.get('branch')
        self.repo, self.who, self.minutes = it['repo'], who, minutes

    def holder(self):
        try:
            with OS.open_lock(self.path, write=False) as f:
                text = f.read().strip()
                try:
                    return json.loads(text)['holder']
                except (ValueError, TypeError, KeyError):
                    return text or t('another session')
        except OSError:
            return t('another session')

    def __enter__(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        self.fd = OS.open_lock(self.path)
        start, said = time.time(), None
        while True:
            try:
                OS.lock_file(self.fd, blocking=False)
                break
            except BlockingIOError:
                now = time.time()
                if now - start > self.minutes * 60:
                    who = self.holder()
                    self.fd.close()
                    raise Stop(t(
                        'Waited {minutes:g} minutes (land_wait_minutes) for the merge lock on {repo}, held by {who} ({path}). '
                        'Retry pg land after it finishes. The lock releases when the process exits',
                        minutes=self.minutes, repo=self.repo, who=who, path=self.path,
                    ))
                if said is None or now - said >= 60:
                    say(t('Waiting for {self} (merge lock for {repo})', self=self.holder(), repo=self.repo))
                    said = now
                time.sleep(0.2)  # wait: 排队等锁，flock 没有带超时的阻塞
        self.fd.seek(0)
        self.fd.truncate()
        json.dump({'kind': self.kind, 'branch': self.branch, 'holder': self.who}, self.fd, ensure_ascii=False)
        self.fd.flush()
        return self

    def __exit__(self, *a):
        try:
            self.fd.truncate(0)
        finally:
            self.fd.close()


# ---------- 这一步、各仓库到哪了 ----------

def target(args, fetch_plan):
    """从远端主干的步文件取步及登记的分支。没有参数时按工作副本查。"""
    repo = W.Repo()
    if fetch_plan:
        W.fetch(repo)
    layout = L.from_files(W.base_files(repo, repo.upstream))
    if args:
        step, candidates = C.lookup_step(layout, args[0])
        if not step:
            suffix = t('. Did you mean {items}?', items=t(', ').join(t('"%s" (%s)') % (x['title'], x['name']) for x in candidates)) if candidates else ''
            die(t('No step found for {args}{suffix}', args=args[0], suffix=suffix))
    else:
        here = git(os.getcwd(), 'rev-parse', '--show-toplevel').stdout.strip()
        name, shared = C.repo_of(here) if here else (None, None)
        branch = git(here, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.strip() if name else ''
        if not name or not branch or os.path.realpath(here) == os.path.realpath(shared):
            die(t(USAGE))
        step = next((s for s in layout.steps.values() if (name, branch) in C.layout_branches(s)), None)
        if not step:
            die(t('Branch {C} is not registered to a step', C=C.tag(name) + branch))
    branches = list(dict.fromkeys(C.layout_branches(step)))
    order = dict(C.REPOS)
    bad = [rp for rp, _ in branches if rp not in order or not os.path.isdir(order[rp])]
    if bad:
        die(t('Repository {items} is unavailable locally (repos[].path)', items=t(', ').join(bad)), 3)
    return step, sorted(branches, key=lambda pair: list(order).index(pair[0]))


def refuse_remerge(reason):
    raise Stop(reason + t(
        '\n'
        'Register a separate fix with pg step add <slug> "<title>" --fix --scope <paths> --difficulty <difficulty> --type '
        '<type> --hit <number>.\n'
        'Claim it with pg take <slug> and move the unmerged commits with git cherry-pick <commit>. Use the new slug in the Step'
        ' trailer.',
    ), 2)


def entry(it, top, *, after_custom_merge=False):
    """合上了 -> 合并提交；还没合上 -> ''；分支和合并提交都找不到 -> None。
    有工作副本的空分支要补空提交。刚跑完自定义合并命令或没有工作副本时，沿用第一父链上的分支头。"""
    shared, b = it['shared'], it['branch']
    it['nothing'] = False
    it['empty'] = False
    local = rev(shared, GR.LOCAL_HEADS + b)
    remote = rev(shared, GR.ORIGIN_HEADS + b) if it['main'].startswith(GR.ORIGIN_HEADS) else ''
    landed = next((m for m in merge_rows(shared, top, mains=C.main_branch_names()) if m.branch == b), None) if top else None
    if landed:
        if not after_custom_merge and any(not contains(shared, h, top) for h in {local, remote} - {''}):
            refuse_remerge(t(
                'Branch {C} was already merged ({landed}) and has commits missing from main.',
                C=C.tag(it['repo']) + b, landed=landed.sha[:8],
            ))
        it['empty'] = landed.empty
        return landed.sha
    head = local or remote
    if not head:
        return None
    if not top or not contains(shared, head, top):
        return ''
    fp = git(shared, 'rev-list', '--first-parent', top).stdout.split()
    if head in fp:
        it['nothing'] = True
        return head if after_custom_merge or not it['wt'] else ''
    desc = set(git(shared, 'rev-list', '--ancestry-path', '%s..%s' % (head, top)).stdout.split())
    return next((c for c in reversed(fp) if c in desc), top)


def items_of(brs):
    wts = {(w['repo'], w['branch']): w['path'] for w in C.worktrees()}
    return [{'repo': rp, 'branch': b, 'shared': dict(C.REPOS)[rp], 'wt': wts.get((rp, b)),
             'merge': C.repo_cfg(rp).get('merge'), 'check': requires_check(C.repo_cfg(rp)),
             'own_check': C.repo_cfg(rp).get('merge_runs_check') is True, 'sha': '', 'was': False, 'nothing': False}
            for rp, b in brs]


def precheck(r, items, *, dry):
    """前提：没合上的分支都有工作副本；工作副本都没有没提交的改动、没有并到一半的合并。"""
    if not dry:
        for it in items:
            fetch(it['shared'])
    for it in items:
        it['main'], it['top'] = GR.main_tip(it['shared'], main_name())
    if r['in_done']:
        previous = next((sha for it in items if (sha := C.merge_map(it['shared'], it['main'], days=None).get(it['branch']))), None)
        note = t(' (merge {previous})', previous=previous[:8]) if previous else ''
        refuse_remerge(t('Step "{title}" has been archived{note} and cannot be merged again.', title=r['title'], note=note))
    for it in items:
        top = it['top']
        if not top:
            raise Stop(t('Could not read main branch {branch} in {shared}', branch=it['main'], shared=it['shared']), 3)
        it['done'] = entry(it, top)
    for it in items:
        name = C.tag(it['repo']) + it['branch']
        if it['done'] is None:
            die(t(
                'Branch {name2} for "{title}" ({name}) is missing, and main has no record of merging it',
                title=r['title'], name=r['name'], name2=name,
            ))
        wt = it['wt']
        if not wt:
            if not it['done']:
                die(t(
                    '"{title}" ({name}) is unclaimed: branch {name2} has no local worktree (claim it with pg take {name})',
                    title=r['title'], name=r['name'], name2=name,
                ))
            continue
        dirty = git(wt, 'status', '--porcelain').stdout.rstrip()
        if dirty:
            die(t('Worktree {wt} has uncommitted changes. Commit or discard them and rerun pg land\n{dirty}', wt=wt, dirty=dirty))
        if rev(wt, 'MERGE_HEAD'):
            die(t('Worktree {wt} has an unfinished merge from main. Resolve the conflicts, commit, and rerun pg land', wt=wt))
        if not it['done'] and it['main'].startswith(GR.LOCAL_HEADS):
            checked_main(it['shared'], it['main'])


# ---------- 锁里：一个仓库 ----------

def sync(it, top):
    """把主干（top）并进分支；有冲突停下，冲突留在工作副本里给人解。"""
    wt = it['wt']
    if contains(wt, top, 'HEAD'):
        return
    if it['main'].startswith(GR.ORIGIN_HEADS):
        say(t('Fetch and merge origin/{main_name} into the branch', main_name=main_name()))
        title = "Merge remote-tracking branch 'origin/%s' into %s"
    else:
        say(t('Merge local {main_name} into the branch', main_name=main_name()))
        title = "Merge branch '%s' into %s"
    p = git(wt, 'merge', '--no-edit', '-m', title % (main_name(), it['branch']), top, shared=it['shared'])
    if p.returncode == 0:
        return
    files = git(wt, 'diff', '--name-only', '--diff-filter=U').stdout.split()
    if files:
        raise Stop(t(
            'Merge from main has conflicts. Stopped and released the lock.\n'
            '{items}\n'
            'Resolve and commit in {wt}, then rerun pg land',
            items='\n'.join('  ' + f for f in files), wt=wt,
        ), why='conflict')
    git(wt, 'merge', '--abort', shared=it['shared'])
    raise Stop(t('Merge from main failed. Stopped and released the lock: {error}', error=(p.stderr or p.stdout).strip()[-600:]), 3)


def dep(it):
    """配了 depends_on 的：这一步那份被依赖仓库的检出换到最新主干（没有就开）。"""
    try:
        d = D.ensure(it['repo'], it['branch'], refresh=True)
    except ValueError as e:
        raise Stop(str(e), 3)
    if d:
        it['dep'] = (d['path'], d['env'])
        say(t('Updated dependency {dep} to latest main: {path}', dep=d['dep'], path=d['path']))


def check(it, r, merge):
    """跑这个仓库的 pg check（认得到段凭证的段不重跑）；红了停下，把检查结果贴一遍。
    配了合并命令又声明它自己带检查（repos[].merge_runs_check）的不跑。"""
    if not it['check']:
        say(t('Repository {repo} has no checks configured (repos[].check). Skipping', repo=it['repo']))
        return
    if merge and it['own_check']:
        say(t('The merge command for {repo} runs checks (repos[].merge_runs_check). Skipping pg check', repo=it['repo']))
        return
    log = log_path(it, 'check')
    say(t('Run pg check (reusing matching check records, log {log})', log=log))
    since = time.time()
    rc = run_logged(C.pg_argv() + ['check', '--config', C.CONFIG], log, t('Check'),
                    lambda: stage_now(it, since), cwd=it['wt'])
    PS.invalidate_git(it['shared'])
    if rc:
        raise Stop(t(
            'Checks failed. Stopped and released the lock.\n'
            '{log_tail}\n'
            '{next_steps}',
            log_tail=tail(log, 3 * TAIL), next_steps=next_steps(r, log),
        ), why='check')


def stage_now(it, since):
    """跑检查时进度行的后半句：pg check 正在跑哪一段、这段跑了几分钟、这段输出的最新一行（照 pg check 留的记号，
    checks.now_path；这次检查开始以前留的不算）。段和段之间、还没开始跑段的是空的。"""
    from . import checks as K
    d = K.running(it['repo'], it['branch'])
    if not d or d['start'] < since:
        return ''
    line = G.last_line(d['log'])
    return t(
        ', running "{name}" ({G} minutes for this stage){value}',
        name=d['name'], G=G.minutes(d['start'], time.time), value=t(', latest output:') + line if line else '',
    )


def domain_format(it, base, head):
    """commit-tree 不走提交钩子，更新主干之前查合并结果中的域文档格式。"""
    wt = it['wt']
    problems = LG.domain_problems(wt, head, LG.changed(wt, base, head))
    if problems:
        raise Stop(t(
            'Merged domain documents failed validation. Merge stopped.\n'
            '{LG}\n'
            'Fix the documents in {wt} and rerun pg land',
            LG=LG.show(problems), wt=wt,
        ), why='format')


def review(it, top):
    """碰了安全路径要有认得到的审查记录（同推主干的钩子）：合之前就拦。"""
    paths = R.paths_of(it['repo'])
    if not paths:
        return
    bad = R.bad_paths(paths)
    if bad:
        raise Stop(t(
            'Invalid protected paths ({items}) in repos[].review_paths. Cannot merge',
            items=t(', ').join(repr(x) for x in bad),
        ), 2)
    bp = R.branch_patch(it['wt'], top, paths)
    if bp['patch'] is None:
        raise Stop(t('Git could not compute the protected-path patch. Stopped and released the lock'), 3)
    remote = 'origin' if it['main'].startswith(GR.ORIGIN_HEADS) else None
    if bp['patch'] and not R.known(remote, it['wt'])([bp['patch']]):
        raise Stop(t(
            'Branch changes protected paths ({R}) and has no review record. Stopped and released the lock.\n'
            '  {R2}, then rerun pg land',
            R=R.short_list(bp['files'] or []), R2=R.fix_message(),
        ), why='review')


def checked_main(shared, ref):
    """找到占用主干的检出，并确认它的暂存区和已跟踪文件干净。"""
    try:
        trees = H.repository_worktrees(shared)
    except (OSError, subprocess.SubprocessError) as e:
        raise Stop(t('Could not list worktrees in {shared}: {error}', shared=shared, error=str(e)), 3)
    paths = [tree['worktree'] for tree in trees if tree.get('branch') == ref]
    if not paths:
        return None
    if len(paths) > 1:
        raise Stop(t('Local main {branch} is checked out in several worktrees. Leave it checked out in only one and retry',
                     branch=main_name()), 2)
    path = paths[0]
    status = git(path, 'status', '--porcelain', '--untracked-files=no')
    if status.returncode:
        raise Stop(t('Could not check local main worktree {path}: {error}', path=path, error=status.stderr.strip()), 3)
    if status.stdout.strip():
        raise Stop(t('Local main worktree {path} has uncommitted changes. Commit or stash them and rerun pg land', path=path), 2)
    return path


def update_local_main(it, top, sha):
    shared, ref = it['shared'], it['main']
    checkout = checked_main(shared, ref)
    if checkout:
        if git(checkout, 'symbolic-ref', '-q', 'HEAD').stdout.strip() != ref or rev(shared, ref) != top:
            return False
        result = git(checkout, 'merge', '-q', '--ff-only', '--no-autostash', '--no-overwrite-ignore', sha, shared=shared)
        current = rev(shared, ref)
        if result.returncode == 0 and current == sha:
            return True
    else:
        result = git(shared, 'update-ref', ref, sha, top)
        if result.returncode == 0:
            return True
        current = rev(shared, ref)
    if current != top:
        return False
    raise Stop(t('Could not update local main {branch}: {error}', branch=main_name(),
                 error=(result.stderr or result.stdout).strip()[-1500:]), 3)


def merge_commit(it, top):
    """造两个父提交的合并提交并更新主干。主干又动时返回 False 让调用方重试。"""
    wt, b = it['wt'], it['branch']
    head = rev(wt, 'HEAD')
    trees = git(wt, 'rev-parse', 'HEAD^{tree}', top + '^{tree}')
    if trees.returncode:
        raise Stop(t('Could not read branch and main trees: {error}', error=trees.stderr.strip()[-300:]), 3)
    tree, parent_tree = trees.stdout.splitlines()
    p = git(wt, 'commit-tree', tree, '-p', top, '-p', head, '-m', "Merge branch '%s'" % b, shared=it['shared'])
    sha = p.stdout.strip()
    if p.returncode or not sha:
        raise Stop(t('Could not create the merge commit: {error}', error=(p.stderr or p.stdout).strip()[-300:]), 3)
    if it['main'].startswith(GR.LOCAL_HEADS):
        say(t("Merge: update local {main_name} to {sha} (Merge branch '{b}')", sha=sha[:8], b=b, main_name=main_name()))
        if not update_local_main(it, top, sha):
            return False
        it['sha'], it['empty'] = sha, tree == parent_tree
        return True
    say(t("Merge: push {sha} (Merge branch '{b}') to origin/{main_name}", sha=sha[:8], b=b, main_name=main_name()))
    p = git(wt, 'push', 'origin', '%s:refs/heads/%s' % (sha, main_name()), shared=it['shared'])
    if p.returncode == 0:
        it['sha'] = sha
        it['empty'] = tree == parent_tree
        follow(it['shared'], sha)
        return True
    fetch(it['shared'])
    if rev(it['shared'], it['main']) != top:
        return False
    raise Stop(t(
        'Main push was rejected by a hook or the remote. Stopped and released the lock.\n'
        '{error}',
        error=(p.stderr or p.stdout).strip()[-1500:],
    ), why='push')


def follow(shared, sha):
    """共用检出在主干上、干净的，快进到刚推成功的合并提交。"""
    m = main_name()
    if git(shared, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.strip() != m:
        say(t('Shared checkout {shared} is on a branch other than {m}. Left it as is', shared=shared, m=m))
    elif git(shared, 'status', '--porcelain', '--untracked-files=no').stdout.strip():
        say(t('Shared checkout {shared} has uncommitted changes. Run git pull --ff-only once it is clean', shared=shared))
    else:
        p = git(shared, 'merge', '-q', '--ff-only', sha)
        if p.returncode:
            say(t(
                'Could not fast-forward shared checkout {shared} to {sha}: {error}. Merge succeeded',
                shared=shared, sha=sha[:8], error=(p.stderr or p.stdout).strip()[-200:],
            ))


def merge_cmd(it, r):
    """配了 repos[].merge 的：先推分支，再在共用检出里跑那条命令；退出码 0、取远端后分支头在主干里才算合上。"""
    wt, shared, b = it['wt'], it['shared'], it['branch']
    head = rev(wt, 'HEAD')
    p = git(wt, 'push', '-q', 'origin', 'HEAD:refs/heads/' + b, shared=shared)
    if p.returncode:
        raise Stop(t('Could not push branch {b}: {error}', b=b, error=(p.stderr or p.stdout).strip()[-600:]), 3, why='push')
    cmd, env = D.apply(it['merge'].replace('{branch}', shlex.quote(b)).replace('{root}', shlex.quote(C.ROOT)), it.get('dep'))
    log = log_path(it, 'merge')
    say(t('Merge: run {cmd} in {shared} (log {log})', shared=shared, cmd=cmd, log=log))
    rc = run_logged(cmd, log, t('Merge command'), shell=True, cwd=shared, env=env)
    if rc:
        raise Stop(t(
            'Merge command failed (exit {rc:d}). Stopped and released the lock. Log tail:\n'
            '{log_tail}\n'
            '{next_steps}',
            rc=rc, log_tail=tail(log), next_steps=next_steps(r, log),
        ), why='check' if it['own_check'] else 'push')
    fetch(shared)
    if not contains(shared, head, it['main']):
        raise Stop(t(
            'Merge command succeeded but the branch did not reach main ({head} is not an ancestor of origin/{main_name} after '
            'fetching). Stopped and released the lock. Log: {log}',
            head=head[:8], main_name=main_name(), log=log,
        ), why='push')
    it['sha'] = entry(it, rev(shared, it['main']), after_custom_merge=True) or ''


def defer_worktree(shared, wt):
    """Git can detach a worktree even when Windows cannot remove its empty directory."""
    path = Path(wt)
    try:
        if any(Path(tree['worktree']).resolve() == path.resolve() for tree in H.repository_worktrees(shared)):
            return False
        return LF.defer_worktree(C.WTROOT, path.parent.resolve() / path.name)
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def cleanup(it, here):
    """合上后删远端分支、依赖检出和 pg 开的工作副本；别处开的留到归档。"""
    shared, b, wt = it['shared'], it['branch'], it['wt']
    remote = it['main'].startswith(GR.ORIGIN_HEADS)
    if remote:
        W.drop_branches([(it['repo'], b)])
    keep = C.external_worktree(wt)
    if keep:
        say(t('Worktree {wt} will be removed when its workspace is archived', wt=wt))
    elif wt and os.path.isdir(wt):
        inside = Path(here).is_relative_to(Path(wt).resolve())
        if inside:
            os.chdir(shared)
        p = git(shared, 'worktree', 'remove', wt)
        if p.returncode:
            if not (OS.WINDOWS and inside and defer_worktree(shared, wt)):
                raise Stop(t('Merged, but could not remove worktree {wt}: {error}', wt=wt, error=(p.stderr or p.stdout).strip()), 3)
            say(t('Git detached worktree {wt}. Leave this directory before removing it', wt=wt))
    D.remove(it['repo'], b)
    if not keep and (head := rev(shared, GR.LOCAL_HEADS + b)):
        if remote:
            git(shared, 'branch', '-D', b)
        else:
            main = it['main']
            if (base := rev(shared, main)) and contains(shared, head, base):
                W.delete_local_branches(shared, main, base, [(b, head)])


def merge_locked(it, r):
    shared = it['shared']
    for n in range(1, TRIES + 1):
        fetch(shared)
        it['main'], top = GR.main_tip(shared, main_name())
        if not top:
            raise Stop(t('Could not read main branch {branch} in {shared}', branch=it['main'], shared=shared), 3)
        got = entry(it, top)
        if got:
            it['sha'], it['was'] = got, True
            say(t('{repo} branch {branch} already merged ({got}). Cleanup only', repo=it['repo'], branch=it['branch'], got=got[:8]))
            return
        remote = it['main'].startswith(GR.ORIGIN_HEADS)
        if not remote:
            checked_main(shared, it['main'])
        if it['nothing']:
            say(t('Branch has nothing to merge. Add an empty commit'))
            p = git(it['wt'], 'commit', '--only', '--allow-empty', '-m', t('docs: record step results in the plan'),
                    '-m', 'Step: ' + r['name'], shared=it['shared'])
            if p.returncode:
                raise Stop(t('Could not add the empty commit: {error}', error=(p.stderr or p.stdout).strip()[-600:]), 3)
            it['nothing'] = False
        sync(it, top)
        dep(it)
        custom = remote and it['merge']
        check(it, r, custom)
        review(it, top)
        domain_format(it, top, rev(it['wt'], 'HEAD'))
        if custom:
            merge_cmd(it, r)
            return
        if merge_commit(it, top):
            return
        if n < TRIES:
            say(t('Main moved. Merge it again (attempt {n:d})', n=n + 1))
    raise Stop(t('Main moved on all {TRIES:d} attempts. Retry pg land later', TRIES=TRIES), why='push')


def one(it, r, minutes, here):
    who = t(
        'Branch {C} for "{title}" (PID {pid:d}, started {date})',
        title=r['title'], C=C.tag(it['repo']) + it['branch'], pid=os.getpid(), date=clock.local_time().strftime('%m-%d %H:%M'),
    )
    with Lock(it, who, minutes):
        say(t('Acquired merge lock for {repo} branch {branch}', repo=it['repo'], branch=it['branch']))
        try:
            merge_locked(it, r)
        except Stop as e:
            if e.why:
                LF.fail(state_dir(), it['repo'], it['branch'], rev(it['wt'], 'HEAD'), e.why)
            raise
        LF.clear(state_dir(), it['repo'], it['branch'])
        LF.clear_paused(state_dir(), it['repo'], it['branch'])
        cleanup(it, here)


# ---------- 入口 ----------

def preview(r, items):
    say(t(
        'pg land --dry-run "{title}": merge {items} in repos order. No fetch or changes',
        title=r['title'], items=t(', ').join(it['repo'] for it in items),
    ))
    for it in items:
        b, wt = it['branch'], it['wt']
        say(t('{repo} branch {b} (worktree {wt}):', repo=it['repo'], b=b, wt=wt or t('none')))
        keep = C.external_worktree(wt)
        main = it['main']
        remote = main.startswith(GR.ORIGIN_HEADS)
        custom = remote and it['merge']
        if not remote:
            cleanup_text = (t('Remove the dependency checkout if present. Keep the worktree and local branch until workspace archival') if keep
                            else t('Remove the worktree, dependency checkout if present, and local branch'))
        elif it['done']:
            cleanup_text = (t('remove the remote branch if present and the dependency checkout, and retain the worktree and local branch') if keep
                            else t('remove the remote branch if present, the worktree, and the local branch'))
        else:
            cleanup_text = (t('Remove the remote branch and dependency checkout if present. Keep the worktree and local branch until '
                              'workspace archival. Release the lock') if keep else t(
                                  'Remove the remote branch if present, worktree, dependency checkout if present, and local branch. Release'
                                  ' the lock'))
        if it['done']:
            say(t('  Already merged ({it}). Cleanup only: {value}', it=it['done'][:8], value=cleanup_text))
            continue
        behind = git(wt, 'rev-list', '--count', 'HEAD..' + main).stdout.strip()
        paths = R.paths_of(it['repo'])
        bp = R.branch_patch(wt, main, paths) if paths and not R.bad_paths(paths) else {'patch': ''}
        try:
            d = D.dep_of(it['repo'])
            dep = [t(
                'Fetch dependency {d} in {D} and switch to latest main. Checks reuse records matching the dependency tree',
                d=d[0], D=D.path_of(it['repo'], b, d[0]),
            )] if d else []
        except ValueError as e:
            dep = [t('{e}: will stop', e=e)]
        steps = [t(
            'Acquire merge lock ({LF}). Wait up to {value:g} minutes if held',
            LF=LF.lock_path(state_dir(), it['repo']), value=float(C.CFG.get('land_wait_minutes', 30)),
        )]
        if it['nothing']:
            steps.append(t('Branch has nothing to merge. Add an empty commit'))
        action = ('Fetch and merge origin/{main_name} (currently {behind} commits behind). Stop on conflicts' if remote else
                  'Merge local {main_name} (currently {behind} commits behind). Stop on conflicts')
        if custom:
            merge_text = t('Merge: push the branch, then run {merge} in {shared}', shared=it['shared'], merge=it['merge'])
        elif remote:
            merge_text = t(
                "Merge: create Merge branch '{b}' (first parent origin/{main_name}, second parent branch head), validate "
                'domain documents, and push to origin/{main_name}. Retry up to {TRIES:d} times. Fast-forward the shared '
                'checkout if clean',
                b=b, main_name=main_name(), TRIES=TRIES,
            )
        else:
            merge_text = t(
                "Merge: create Merge branch '{b}' and update local {main_name}. Fast-forward its checkout if present",
                b=b, main_name=main_name(),
            )
        steps += [t(action, main_name=main_name(), behind=behind or '?')] + dep + [
                 (t('No checks configured. Skip') if not it['check'] else t('The merge command runs checks (merge_runs_check). Skip pg check')
                  if custom and it['own_check'] else t('Run pg check and reuse matching check records')),
                 (t(
                     'Review record: changes protected paths ({R}); {value}',
                     R=R.short_list(bp['files'] or []),
                     value=t('record present') if R.known('origin' if remote else None, wt)([bp['patch']])
                     else t('missing record, will stop: {R}', R=R.fix_message()),
                 )
                  if bp['patch'] else t('Review record: unnecessary because protected paths are unchanged')),
                 merge_text, cleanup_text]
        for i, s in enumerate(steps, 1):
            say('  %d. %s' % (i, s))
    roles = C.deploy_config()['roles']
    if not DV.release_flags(C.CFG)['no_release']:
        say(t('After merging, check affected packages and version tags before archival'))
    elif all(it['done'] for it in items) or all(roles[it['repo']] == 'none' for it in items):
        say(t('After merging, the step will be "{landed_word}"', landed_word=landed_word(merge_only(items, roles))))
    else:
        say(t(
            'After merging, inspect the merge commits: Complete when no branch requires deployment, Merged when file changes '
            'need deployment',
        ))
    return 0


def merge_only(items, roles):
    return all(roles[it['repo']] == 'none' or it['empty'] for it in items)


def landed_word(no_deploy):
    if no_deploy:
        return WD.word('step', 'live', True)
    return WD.word('step', 'merged')


def main(args):
    if '-h' in args or '--help' in args:
        print(help_text())
        return 0
    dry = '--dry-run' in args
    args = [a for a in args if a != '--dry-run']
    if len(args) > 1 or any(a.startswith('-') for a in args):
        die(t(USAGE))
    here = os.path.realpath(os.getcwd())
    if not dry:
        LF.reap_deferred_worktrees(C.WTROOT)
    r, brs = target(args, not dry)
    items = items_of(brs)
    try:
        precheck(r, items, dry=dry)
    except Stop as e:
        die(e.msg, e.code)
    if dry:
        return preview(r, items)
    minutes = float(C.CFG.get('land_wait_minutes', 30))
    for it in items:
        try:
            one(it, r, minutes, here)
        except Stop as e:
            die(e.msg, e.code)
    say(t('Finished merging "{title}"', title=r['title']))
    for it in items:
        say(t(
            '  {repo} branch {branch}: {value}',
            repo=it['repo'], branch=it['branch'],
            value=t('nothing to merge') if it['nothing']
                                 else t('{value}merge commit {it}', value=t('already merged, ') if it['was'] else '', it=it['sha'][:8]),
        ))
    deployment = C.deploy_config()
    landed = all(it['sha'] and not it['nothing'] for it in items)
    no_deploy = merge_only(items, deployment['roles'])
    release = not DV.release_flags(C.CFG)['no_release']
    if landed and not release:
        say(t('Now: {landed_word}', landed_word=landed_word(no_deploy)))
    if release or deployment['no_deploy'] or (landed and no_deploy):
        rc, _ = W.auto_tidy()
        if rc:
            sys.stderr.write(t('Archival failed. Fix the issue and rerun pg plan tidy\n'))
    if landed and release:
        say(t('Now: {landed_word}', landed_word=WD.word('step', *W.landed_state(r))))
    gone = [it for it in items if it['wt'] and not C.external_worktree(it['wt'])
            and not os.path.lexists(it['wt']) and Path(here).is_relative_to(Path(it['wt']).resolve())]
    for it in gone:
        say(t(
            'Worktree {wt} was removed. Return to {shared} (cd {quoted})',
            wt=it['wt'], shared=it['shared'], quoted=shlex.quote(it['shared']),
        ))
    return 0
