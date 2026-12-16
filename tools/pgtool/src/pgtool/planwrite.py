# -*- coding: utf-8 -*-
"""托管计划的结构化写命令。校验后本机提交，按项目设置同步。"""
from collections import namedtuple
import difflib
import os
import subprocess
import sys
import time

from . import oscompat as OS
from . import clock
from . import attachments as A
from . import core as C, delivery as DV
from . import gitrefs as GR
from . import hooks as H
from . import layout as L
from . import layoutgit as LG
from . import managedplan as MP
from . import parse as P
from . import planedit as E
from . import planfiles as PF
from . import planstore as PS
from . import reqremove, stepremove
from .i18n import translator


t = translator(__name__)

REMOVERS = {'req rm': reqremove, 'step rm': stepremove}
BRANCH_OPS = {'plan tidy', *REMOVERS, 'step add', 'step after', 'step detail', 'step move',
              'step repos', 'step unbranch', 'step triage'}
Context = namedtuple('Context', 'labels today grill_skill started was_merged branch_seen language timestamp')


def die(msg, code=2):
    sys.stderr.write(msg.rstrip() + '\n')
    sys.exit(code)


def git(top, *args, env=None, input=None, text=True, timeout=None):
    try:
        return subprocess.run(['git', '-C', top, *args], capture_output=True, text=text,
                              env=env, input=input, timeout=timeout)
    finally:
        if args[0] in ('branch', 'config', 'fetch', 'push', 'update-ref', 'worktree'):
            PS.invalidate_git(top)


class Repo:
    """当前项目的托管计划仓。"""

    def __init__(self):
        self.managed = C.MANAGED
        self.upstream = PS.VALIDATED


class Lock:
    """写计划与领活共用本机计划锁。"""

    def __init__(self, repo, wait=300, *, progress_file=None):
        self.path = repo.managed.lock
        self.wait, self.fd = wait, None
        self.progress_file = progress_file

    def __enter__(self):
        self.fd = OS.open_lock(self.path)
        end, said = time.time() + self.wait, False
        while True:
            try:
                OS.lock_file(self.fd, blocking=False)
                if said:
                    PS.invalidate_git(*(path for _, path in C.REPOS))
                return self
            except BlockingIOError:
                if time.time() > end:
                    self.fd.close()
                    die(t('Timed out after {seconds} seconds waiting for another session to finish editing the plan (lock {path})', seconds=self.wait, path=self.path), 3)
                if not said:
                    print(t('Waiting for another session to finish editing the plan…'), file=self.progress_file, flush=True)
                    said = True
                time.sleep(0.2)  # wait: flock 没有带超时的阻塞

    def __exit__(self, *a):
        self.fd.close()


def base_files(repo, base):
    return PF.tree(repo.managed, base)


def fetch(repo, *, locked=False):
    if not locked:
        with Lock(repo):
            return fetch(repo, locked=True)
    try:
        MP.outcome(MP.sync_committed(repo.managed))
    except ValueError as e:
        print(t('Cannot read the committed local plan: {error}', error=e), file=sys.stderr)


def fetch_other_repos(*, tidy=False):
    for name, shared in C.REPOS:
        if os.path.isdir(shared) and GR.has_origin(shared):
            try:
                repo = C.repo_cfg(name)
                scope = DV.scope(C.CFG, repo)
                env = dict(os.environ, GIT_TERMINAL_PROMPT='0')
                tags = ['--no-tags'] if scope or DV.release(C.CFG, repo)['mode'] != 'none' else []
                git(shared, 'fetch', '-q', '--prune', *tags, 'origin', env=env, timeout=20)
                if tidy and tags:
                    for specs in (DV.marker_specs(scope), DV.version_specs(C.CFG, repo)):
                        if specs:
                            git(shared, 'fetch', '-q', '--no-tags', 'origin', *specs, env=env, timeout=20)
            except subprocess.TimeoutExpired:
                continue    # 外置计划还能用上次取回的代码引用离线登记。


def message(res, why):
    body = [part.strip() for part in (why or '', getattr(res, 'body', '')) if part.strip()]
    subject = res.subject if res.subject.startswith('docs(plan): ') else 'docs(plan): ' + res.subject
    return '\n\n'.join([subject, *body]) + '\n'


def show_diff(files, changes):
    for rel, new in sorted(changes.items()):
        old = files.get(rel, '')
        diff = difflib.unified_diff(old.splitlines(keepends=True), (new or '').splitlines(keepends=True),
                                    'a/' + rel, 'b/' + rel, n=1)
        for line in diff:
            sys.stdout.write(line if line.endswith('\n') else line + '\n')


def edit_ctx():
    now = clock.local_time()
    return Context(dict(C.LABELS), now.date().isoformat(), C.CFG.get('grill_skill', E.DEFAULT_SKILL),
                   H.step_started, lambda name: name in H.unavailable_step_names(), H.branch_seen,
                   PS.project_language(C.CFG.get('language')), now.isoformat(timespec='seconds'))


def validate(files, changes):
    after = {p: text for p, text in {**files, **changes}.items() if text is not None}
    probs = LG.problems(files, after, C.LABELS, C.primary())
    if probs:
        die(t('Invalid layout after the changes:\n') + '\n'.join(t('  {path} ({code})', path=p['path'], code=p['code']) for p in probs))


def require_no_drafts(project, changes, *, read_only=False):
    try:
        PF.require_no_drafts(project, changes, read_only=read_only)
    except PF.DraftInTheWay as e:
        die(str(e))


def report(res, tidy=False, preview=False):
    if res.changes:
        print(res.output if not preview and res.output else res.subject)
    else:
        print(t('No completed steps to archive') if tidy else t('No changes'))
    if res.notice:
        print(res.notice, file=sys.stderr)
    shared = dict(C.REPOS)
    main = GR.gated_branches(C.CFG)[0]
    remote_branches = [C.tag(repo) + b for repo, b in res.branches
                       if shared.get(repo) and GR.uses_origin(shared[repo], main)]
    if remote_branches:
        branches = t(', ').join(remote_branches)
        print(t('Remote branches to delete: {branches}', branches=branches) if preview
              else t('Remote branches: {branches}', branches=branches))
    if res.left_docs:
        print(t('Work files linked to these steps: ') + t(', ').join(res.left_docs))


def managed_transaction(repo, compute, opts, op):
    project = repo.managed
    is_tidy = op == 'plan tidy'
    with Lock(repo, progress_file=sys.stderr if op == 'idea add' else None):
        PF.recover(project)
        PF.require_idle(project)
        if op in BRANCH_OPS:
            fetch_other_repos(tidy=is_tidy)
        base = PF.verify_head(project)
        files, lay, res = compute(base)
        if op not in REMOVERS:
            require_no_drafts(project, res.changes)
        issue = None
        if op != 'idea order' or res.changes:
            issue = MP.commit(project, base, files, res.changes, message(res, opts.get('why')), why=opts.get('why') or '')
    report(res, tidy=is_tidy)
    if is_tidy:
        drop_local_branches(lay)
        drop_branches(res.branches)
    if rc := MP.outcome(issue):
        raise SystemExit(rc)
    return res


def transaction(repo, op, pos, opts):
    is_tidy = op == 'plan tidy'
    remover = REMOVERS.get(op)
    dry_run = opts.get('dry-run', False)

    if opts.get('preview'):
        base = PF.rev(repo.managed, 'HEAD')
        files = base_files(repo, base)
        try:
            return remover.show(L.from_files(files), pos[0], H.step_started, index=PF.attachment_index(repo.managed, base),
                                as_json=opts.get('json', False))
        except E.Refuse as e:
            die(str(e))

    def compute(base):
        files = base_files(repo, base)
        lay = L.from_files(files)
        try:
            if remover:
                res = remover.remove(files, lay, pos[0], opts, H.step_started, index=PF.attachment_index(repo.managed, base))
            elif is_tidy:
                res = for_tidy(lay, files)
            else:
                res = E.edit(files, lay, op, pos, opts, edit_ctx())
        except E.Refuse as e:
            die(str(e))
        res.changes = {p: text for p, text in res.changes.items() if A.is_asset(p) or files.get(p) != text}
        if remover:
            require_no_drafts(repo.managed, res.changes, read_only=dry_run)
        validate(files, res.changes)
        return files, lay, res

    if dry_run:
        base = PF.rev(repo.managed, 'HEAD')
        files, _, res = compute(base)
        print(t('(--dry-run: using local plan commit {commit}, with no fetch, writes, or commits)', commit=base[:8]))
        report(res, tidy=is_tidy, preview=True)
        if res.changes:
            show_diff(files, res.changes)
            print(t('\nCommit message:\n') + message(res, opts.get('why')).rstrip())
        return res
    return managed_transaction(repo, compute, opts, op)


def work_files(branches):
    names = {b for _, b in branches}
    docs = []
    for d in C.CFG.get('workdocs', []):
        root = os.path.join(C.ROOT, d)
        for f in os.listdir(root) if os.path.isdir(root) else []:
            if f.endswith('.md') and P.owner_branch(f, names):
                docs.append(os.path.normpath(os.path.join(d, f)))
    return sorted(set(docs))


def landed_state(step):
    """Derive the post-merge state with the same branch facts and path rules as close-out."""
    repos = C.git_repos(use_mirror=False, wts=(), plan_only=True)
    branches = C.layout_branches(step)
    states = [C.branch_state(repos[name], branch) for name, branch in branches]
    delivery = DV.step_fields(branches, repos, 'merged', plan_only=False)
    if all(s == 'done' for s in states):
        cell = 'live'
    elif delivery['awaiting'] == 'release' and 'deployed' in states:
        cell = 'deployed'
    else:
        cell = 'merged'
    return cell, C.step_no_deploy(step, branches, repos), delivery['no_release']


def for_tidy(lay, files):
    wts = C.worktrees()
    repos = C.git_repos(use_mirror=False, wts=wts, plan_only=True)
    facts = C.layout_facts(lay, repos, wts, read_only=True)
    states = L.states(lay, facts, C.primary(), labels=C.LABELS)

    def completion_day(step):
        times = []
        for rp, b in C.layout_branches(step):
            data = repos[rp]
            ts = C.completion_time(data, b)
            if ts is None:
                raise E.Refuse(t('Cannot archive "{title}" because its completion date is unavailable', title=step['title']))
            times.append(ts)
        return clock.local_date(max(times)).isoformat()

    return E.tidy(files, lay, states, completion_day, work_files)


def drop_branches(branches):
    """只有分支头还在远端主干历史里才删；带 lease 防止并发更新后误删新分支头。"""
    paths = dict(C.REPOS)
    main = GR.gated_branches(C.CFG)[0]
    remote_main = GR.ORIGIN_HEADS + main
    for rp, b in branches:
        top = paths.get(rp)
        if not top or not os.path.isdir(top) or not GR.uses_origin(top, main) or not GR.has_origin(top):
            continue
        # 清理只用远端引用，保留共用检出里其他 Git 命令的 FETCH_HEAD。
        f = git(top, 'fetch', '-q', '--prune', '--no-tags', '--no-write-fetch-head', 'origin')
        if f.returncode:
            print(t('Remote branch {branch} kept: fetch failed', branch=b))
            continue
        ref = GR.LOCAL_HEADS + b
        tracking = GR.ORIGIN_HEADS + b
        tips = GR.branch_tips(top, remote_main, tracking)
        if remote_main not in tips or tracking not in tips:
            continue
        head = tips[tracking]
        name = C.tag(rp) + b
        if git(top, 'merge-base', '--is-ancestor', head, tips[remote_main]).returncode:
            print(t('Remote branch {branch} kept: tip {commit} is outside remote main', branch=name, commit=head[:8]))
            continue
        p = git(top, 'push', '-q', '--force-with-lease=%s:%s' % (ref, head), 'origin', ':' + ref)
        print(t('Deleted remote branch {branch}', branch=name) if p.returncode == 0 else t('Could not delete remote branch {branch}: {error}', branch=name, error=p.stderr.strip()[-200:]))


def delete_local_branches(top, main, main_head, branches):
    """删已确认合上的本地分支，只删仍是同一提交、未被工作副本占用的引用。"""
    try:
        occupied = {tree.get('branch') for tree in H.repository_worktrees(top)}
    except (OSError, subprocess.SubprocessError):
        return []
    removed = []
    for branch, head in branches:
        ref = GR.LOCAL_HEADS + branch
        if ref in occupied or ref == main:
            continue
        updates = f'verify {main} {main_head}\ndelete {ref} {head}\n'
        if git(top, 'update-ref', '--stdin', input=updates).returncode == 0:
            git(top, 'config', '--local', '--remove-section', 'branch.' + branch)
            removed.append(branch)
    return removed


def drop_local_branches(lay):
    """清理已合的本地步分支，仍被工作副本占用的留到下回。"""
    by_repo = {}
    for step in lay.steps.values():
        for repo, branch in C.layout_branches(step):
            by_repo.setdefault(repo, set()).add(branch)
    gated = GR.gated_branches(C.CFG)
    for repo, top in C.REPOS:
        if repo not in by_repo or not top or not os.path.isdir(top):
            continue
        main = GR.main_ref(top, gated[0])
        remote = main.startswith(GR.ORIGIN_HEADS)
        base = main if remote else git(top, 'rev-parse', '-q', '--verify', main).stdout.strip()
        if not base:
            continue
        refs = git(top, 'for-each-ref', '--merged', base, '--format=%(refname:lstrip=2) %(objectname)', GR.LOCAL_HEADS)
        heads = dict(line.split(' ', 1) for line in refs.stdout.splitlines())
        candidates = by_repo[repo].intersection(heads) - set(gated)
        if not candidates:
            continue
        merged = sorted(candidates.intersection(C.merge_map(top, base, days=None)))
        if remote:
            removed = (b for b in merged if git(top, 'branch', '-d', '--', b).returncode == 0)
        elif merged:
            removed = delete_local_branches(top, main, base, ((b, heads[b]) for b in merged))
        else:
            continue
        for branch in removed:
            print(t('Deleted local branch {branch}', branch=C.tag(repo) + branch))


def tidy_peek():
    """按本机已验证的计划预览将收口的步短名。"""
    if not C.REPOS:
        return []
    repo = Repo()
    files = base_files(repo, repo.upstream)
    try:
        return for_tidy(L.from_files(files), files).moved
    except E.Refuse:
        return []


def tidy_main(args):
    return tidy(args)[0]


def tidy(args):
    return 0, run(['plan', 'tidy', *args])


def auto_tidy():
    """收口（同 pg plan tidy）。返回退出码和收走的步短名列表，收口没成时列表为 None。"""
    print(t('Archiving (pg plan tidy):'), flush=True)
    try:
        rc, res = tidy([])
        return rc or 0, (res.moved if res else [])
    except SystemExit as e:
        return (e.code if isinstance(e.code, int) else 1), None
    except OSError as e:
        sys.stderr.write(t('Archiving failed: {error}\n', error=e))
        return 1, None


def inbox_input(op, opts):
    structured = next((key for key in ('questions', 'answers') if key in opts), None)
    if structured and ('text' in opts or 'file' in opts):
        die(t('Use {option} on its own, without --text or --file', option='--' + structured))
    if 'text' in opts:
        if 'file' in opts:
            die(t('Use only one of --text and --file'))
        text = opts['text']
        if '\n' in text or '\r' in text:
            die(t('--text is for one line. Use --file or standard input for multiple lines.'))
        return text
    source = opts.get(structured or 'file')
    if structured and source == '-':
        return sys.stdin.read()
    if source is not None:
        with open(source, encoding='utf-8', newline='') as f:
            return f.read()
    if sys.stdin.isatty():
        if op == 'inbox done':
            return ''
        die(t('Provide text with --text, --file, or standard input.'))
    return sys.stdin.read()


def run(argv):
    try:
        op, pos, opts = E.parse_args(argv)
    except E.Refuse as e:
        die(str(e))
    if op in E.INBOX_TEXT_OPS:
        opts['replacement'] = inbox_input(op, opts)
    if op in E.IDEA_TEXT_POSITIONS or op == 'idea order':
        offset = E.IDEA_TEXT_POSITIONS.get(op, 0)
        if len(pos) > offset:
            opts['replacement'] = pos[offset]
        elif sys.stdin.isatty():
            die(E.usage(op))
        else:
            opts['replacement'] = sys.stdin.read()
    if op in ('req body', 'step body'):
        if opts.get('file'):
            with open(opts['file'], encoding='utf-8', newline='') as f:
                opts['replacement'] = f.read()
        else:
            opts['replacement'] = sys.stdin.read()
    return transaction(Repo(), op, pos, opts)


def main(cmd, args):
    run([cmd, *args])
    return 0
