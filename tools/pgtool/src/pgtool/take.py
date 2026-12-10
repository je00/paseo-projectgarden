# -*- coding: utf-8 -*-
"""登记后的步由做一步的会话自己领。待接手列在待开工前，领活时在锁内复核前置步、位子和范围。

pg next [--json]；pg take [<短名|别名>] [--over-limit "<理由>"]；
pg start <会话> <分支>；pg pause <短名|别名> --why "<原因>"。
"""
import json
import os
import sys
import time

from . import agents as A
from . import core as C
from . import data_paths as DP
from . import deprepos as D
from . import effort as F
from . import gitrefs as GR
from . import inbox
from . import landfacts as LF
from . import layout as L
from . import layoutgit as LG
from . import models as M
from . import parse as P
from . import planstore as PS
from . import planwrite as W
from . import reviews as R
from . import stepstate as S
from . import words as V
from .i18n import translator, using

t = translator(__name__)

ACTUAL_ARGS = '[--provider <provider>] [--model <full-model-name>] [--effort <level>]'
NEED_CONFIRMATION = 'Requirement "{name}" needs confirmation. Run pg req confirm'


def actual_args():
    return t(ACTUAL_ARGS)


def take_usage():
    return t('Usage: pg take [<slug|alias>] [--over-limit "<reason>"] {options} (defaults to the first claimable step)',
             options=actual_args())


def die(msg, code=2):
    sys.stderr.write(msg.rstrip() + '\n')
    sys.exit(code)


def opt(args, name):
    if name in args:
        i = args.index(name)
        v = args[i + 1] if i + 1 < len(args) else ''
        del args[i:i + 2]
        return v
    return None


def blockers(x, over=None):
    return [w for w in x['why'] if not (over and w['code'] == 'full')]


def why_text(w, names):
    code = w['code']
    if code == 'clarify':
        return t(NEED_CONFIRMATION, name=w['name'])
    if code == 'after':
        return t(DEPENDENCY_BLOCKERS[code], name=w['name'])
    if code == 'bad-scope':
        return t('This step has an invalid scope. Run pg plan check')
    if code == 'unscoped':
        return t('Started step "{name}" is missing a scope. Set it with pg step scope {step} "<item>" …', name=w['name'], step=w['step'])
    if code == 'overlap':
        items = w['items']
        paths = '、'.join(names[item] for item in items[:3])
        if len(items) > 3:
            paths += t(' ({count} paths in total)', count=len(items))
        return t('Overlaps started step "{step}" at {paths}', step=w['name'], paths=paths)
    return t('Parallel step limit reached ({used}/{limit} steps). For urgent work, pass --over-limit "<reason>"', used=w['used'], limit=w['limit'])


def resume_text(row, why, paths):
    reason = row['paused_reason']
    if row['resume_kind'] == 'orphan':
        reason = t('Previous session ended')
        if paths:
            reason += t(' · worktree: {path}', path='、'.join(paths))
    if why:
        status = t('Cannot resume: ') + '；'.join(why)
    else:
        status = t('Ready to resume') if row['ok'] else t('Needs reassignment')
    return '%s · %s' % (reason, status) if reason else status


DEPENDENCY_BLOCKERS = {
    'after': 'Waiting for "{name}" to merge',
    'detailed-by': 'Waiting for "{name}" to define the details',
}


def read_layout(repo, *, locked=False):
    """领活使用已验证的托管计划。"""
    W.fetch(repo, locked=locked)
    return L.from_files(W.base_files(repo, repo.upstream))


def current_queue(repo, *, locked=False, claiming=False):
    lay = read_layout(repo, locked=locked)
    W.fetch_other_repos()
    # Claims and resumes refresh the limit after acquiring the same lock as project overrides.
    limit = PS.effective_line_limit(PS.read_local(repo.managed))
    return queue_layout(lay, limit, claiming=claiming)


def queue_layout(lay, limit, *, claiming=False):
    problems = L.project_problems(lay, C.LABELS, C.primary())
    if problems:
        die(t('Invalid plan layout: {problems}. Run pg plan check', problems='、'.join('%s %s' % (p['path'], p['code']) for p in problems[:5])))
    now, wts = time.time(), C.worktrees()
    paseo = A.paseo_snapshot()
    sessions, missing, linkable = C.project_sessions(now, wts, paseo)
    events = A.last_events(C.EVENTS, now)
    repos = C.git_repos(use_mirror=False, wts=wts, plan_only=True)
    primary = repos.get(C.primary())
    if claiming and primary and not primary['head'] and os.path.isdir(primary['dir']):
        require_initial_commit(primary['dir'])
    facts = C.layout_facts(lay, repos, wts, sessions, events, now,
                           paseo=paseo, linkable_sessions=linkable, unavailable=missing, local_only=True)
    states = L.states(lay, facts, C.primary(), labels=C.LABELS)
    q, _, steps = S.evaluate(dict(layout=lay, facts=facts, states=states, line_limit=limit))
    return lay, states, wts, q, steps, repos


def find(ref, lay):
    row, candidates = C.lookup_step(lay, ref)
    if row:
        if row['in_done']:
            die(t('"{step}" is already archived in steps/done/', step=row['title']))
        return row
    if candidates:
        die(t('No slug or alias matches "{ref}". Candidates: {steps}', ref=ref, steps='、'.join(r['name'] for r in candidates)))
    die(t('No step matches "{ref}". Find its slug with pg step list --grep', ref=ref))


def name_of(x):
    return '「%s」%s' % (x['name'], '（%s）' % x['requirement'] if x['requirement'] else '')


def scope_names(items, repos=None):
    """按仓库批量确认远端主干上的文件和目录，未知的由 scope_text 按名字判断。"""
    items = dict.fromkeys(items)
    types = C.scope_path_types(items, repos)
    is_file = lambda repo, path: types.get((repo, path))
    return {item: P.scope_text(item, C.LABELS, C.primary(), is_file,
                               machine=t('machine:{name}'), whole=t('(entire repository)')) for item in items}


def scope_of(x, names):
    return '、'.join(names[s] for s in x['scope']) or t('unspecified')


# ---------- pg next ----------

def next_payload(q, models, paths, names):
    def row(x):
        return {**{k: x[k] for k in ('step', 'name', 'requirement', 'difficulty', 'types', 'hits')},
                'branches': [{'repo': r, 'branch': b} for r, b in x['branches']], 'scope': [names[s] for s in x['scope']]}

    def candidate(x):
        why = [S.blocker_data(reason) for reason in x['why']]
        return dict(row(x), ok=x['ok'], why=why, suggestions=M.recommend(models, x))

    taking = [dict(row(x), paths=paths(x), session=V.session_key(x['session']), mark=x['mark'],
                   **({'stopped': x['stopped']} if x['stopped'] else {})) for x in q['taking']]
    paused = [dict(candidate(x), paused_reason=x['paused_reason'], paused_at=x['paused_at'],
                   claimed=x['claimed'], resume_kind=x['resume_kind']) for x in q['paused']]
    return dict(limit=q['limit'], used=q['used'], taking=taking, paused=paused, queue=[candidate(x) for x in q['queue']])


def show_next(args):
    if args and args != ['--json']:
        die(t('Usage: pg next [--json]'))
    _, _, worktrees, q, _, repos = current_queue(W.Repo())
    wt = {(w['repo'], w['branch']): w for w in worktrees}
    models = M.load(C.SLUG)
    paths = lambda x: [wt[b]['path'] for b in x['branches'] if b in wt]
    steps = q['taking'] + q['paused'] + q['queue']
    scopes = [item for x in steps for item in x['scope']]
    if '--json' in args:
        with using('zh'):
            print(json.dumps(next_payload(q, models, paths, scope_names(scopes, repos)), ensure_ascii=False, indent=2))
        return 0
    scopes.extend(item for x in steps for item in S.blocker_scopes(x.get('why', ())))
    names = scope_names(scopes, repos)
    print(t('Active steps {used}/{limit} (parallel step limit)', used=q['used'], limit=q['limit']))
    for x in q['taking']:
        print(t('  - {step}; scope: {scope}; worktree: {path}; {session}', step=name_of(x), scope=scope_of(x, names), path='、'.join(paths(x)) or t('absent'), session=V.session_word(V.session_key(x['session']))))
    if q['paused']:
        print(t('Ready to resume (use pg start):'))
        for x in q['paused']:
            branches = '、'.join(C.tag(rp) + b for rp, b in x['branches'])
            state = resume_text(x, [why_text(w, names) for w in x['why']], paths(x))
            print(t('  - {name} [{step}]; branch: {branch}; scope: {scope}; {state}', name=name_of(x), step=x['step'], branch=branches, scope=scope_of(x, names), state=state))
            print_advice(x, M.recommend(models, x), '      ')
    if not q['queue']:
        print(t('No steps ready to start'))
        return 0
    print(t('{label} (requirement order, followed by small fixes):', label=t('Ready to start')))
    for x in q['queue']:
        state = t('ready to claim') if x['ok'] else t('blocked: ') + '；'.join(why_text(w, names) for w in x['why'])
        print(t('  - {name} [{step}]; scope: {scope}; {state}', name=name_of(x), step=x['step'], scope=scope_of(x, names), state=state))
        print_advice(x, M.recommend(models, x), '      ')
    return 0


def not_queued(lay, step, state, states):
    if state == 'in-progress':
        waiting = S.clarification(lay.reqs.get(step['req']), step['req'])
        if waiting:
            return why_text(waiting, {})
        return t('Already started. Continue in its worktree or run pg start to open one for the remote branch')
    if state == 'needs-details':
        blocker = S.pre_start_blocker(lay, step, state,
                                      detailed_by=L.detailed_by(lay, states).get(step['name'], ()),
                                      waiting_after=L.waiting_after_refs(lay, step, states))
        if blocker['code'] == 'clarify':
            return why_text(blocker, {})
        if blocker['code'] != 'details':
            return t(DEPENDENCY_BLOCKERS[blocker['code']], name=blocker['name'])
        labels = {'scope': t('scope'), 'difficulty': t('difficulty'), 'types': t('type')}
        return t('Missing details: ') + '、'.join(labels[key] for key in blocker['missing'])
    return V.word('step', state)


def worktree(rp, shared, b, main, existing=None):
    """复用现成副本或按本地分支、远端分支、主干依次找起点。返回路径、新开副本、新建分支。"""
    path = existing or DP.worktree_at(C.WTROOT, rp, b)
    run = lambda *a: W.git(shared, *a)
    if existing or os.path.isdir(path):
        got = W.git(path, 'symbolic-ref', '-q', 'HEAD').stdout.strip()
        if got == GR.LOCAL_HEADS + b and C.repo_of(path)[0] == rp:
            return path, False, False
        if existing:
            die(t('Existing worktree changed: {path}. Rerun pg take', path=path), 3)
        die(t('Worktree path is already occupied: {path}', path=path), 3)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    local, remote = GR.LOCAL_HEADS + b, GR.ORIGIN_HEADS + b
    refs = GR.branch_tips(shared, local, remote)
    if local in refs:
        p = run('worktree', 'add', path, b)
    else:
        base = remote if remote in refs else main
        p = run('worktree', 'add', '-b', b, path, base)
    if p.returncode:
        die(t('Could not create a worktree: {error}', error=(p.stderr or p.stdout).strip()), 3)
    return path, True, local not in refs


def print_advice(step, suggestions, indent=''):
    what = M.classification(step)
    if what:
        print(indent + what)
    for text in M.advice(suggestions, next(iter(step['types']), None)):
        print(indent + text)


def actual_options(args):
    """环境里的实用档优先，读不到才用会话手报的档。"""
    reported = {}
    for k in ('provider', 'model', 'effort'):
        value = opt(args, '--' + k)
        if value is not None:
            if not value.strip() or value.startswith('--'):
                die(t('--{option} requires a value', option=k))
            reported[k] = value.strip()
    provider = reported.get('provider', F.UNKNOWN)
    codex = A.codex_session_id() if provider in ('codex', F.UNKNOWN) else ''
    if codex or provider == 'codex':
        effort, bindings = A.codex_effort(codex), {'codex': codex}
    elif provider in ('claude', F.UNKNOWN):
        effort = os.environ.get('CLAUDE_EFFORT', '').strip()
        bindings = {'claude': A.claude_session_id()}
    else:
        effort, bindings = None, {}
    paseo = A.paseo_session_id()
    if paseo:
        bindings[A.PASEO] = paseo
        effort = A.paseo_effort(paseo) or effort
    model = reported.get('model', F.UNKNOWN)
    if model != F.UNKNOWN:
        model = F.full_model(M.full_model_names(M.read_list()), provider, model)
    return {'provider': provider, 'model': model, 'effort': effort or reported.get('effort', F.UNKNOWN)}, bindings


def claim(repo, shared, branch, line, bindings, over=None):
    cfg = lambda *a: W.git(shared, 'config', *a)
    before = PS.code_config(shared)
    cfg('branch.%s.line' % branch, line)
    for agent, suffix in A.BRANCH_SESSION_KEYS.items():
        key = 'branch.%s.%s' % (branch, suffix)
        session = bindings.get(agent)
        if session:
            cfg(key, session)
        elif before.values(key, scope='local'):
            cfg('--unset-all', key)
    if over:
        cfg('branch.%s.overlimit' % branch, over)
    LF.clear_paused(C.MANAGED.state, repo, branch)


def clear_claim(shared, branch):
    before = PS.code_config(shared)
    for field in ('line', 'overlimit', *A.BRANCH_SESSION_KEYS.values()):
        key = 'branch.%s.%s' % (branch, field)
        if before.values(key, scope='local'):
            result = W.git(shared, 'config', '--local', '--unset-all', key)
            if result.returncode not in (0, 5):
                die(t('Could not clear the claim for {branch}: {error}', branch=branch, error=result.stderr.strip()), 3)


def require_initial_commit(shared):
    if GR.zero_commit(shared):
        die(t('Review .gitignore and make the initial commit before claiming a step'))


def record_start(repo, branch, line, step, actual, suggestions, late=False):
    F.since(C.MANAGED.state)
    F.add(C.MANAGED.state, dict(actual, repo=repo, branch=branch, line=line, step=step['step'], kind='start', late=late,
                      difficulty=step['difficulty'], hits=step['hits'], suggested=suggestions.get('main')))


def occupy(x, over, actual, bindings, suggestions, existing, repos):
    """先备齐工作副本，再记占位和开工。打开失败时只收这一趟新开的工作副本。"""
    shared = dict(C.REPOS)
    for repo, _ in x['branches']:
        if not os.path.isdir(shared.get(repo) or ''):
            die(t('Cannot claim this step. Repository {repo} is unavailable locally (check repos[].path)', repo=repo), 3)
        if repo != C.primary():
            require_initial_commit(shared[repo])
    got, created = [], []
    try:
        for repo, b in x['branches']:
            path, added, new_branch = worktree(repo, shared[repo], b, repos[repo]['main'], existing.get((repo, b)))
            got.append((repo, b, path))
            if added:
                created.append((repo, b, path, new_branch))
    except SystemExit:
        for repo, b, path, new_branch in reversed(created):
            W.git(shared[repo], 'worktree', 'remove', path)
            if new_branch:
                W.git(shared[repo], 'branch', '-D', b)
        raise
    for repo, b, _ in got:
        claim(repo, shared[repo], b, x['name'], bindings, over)
        record_start(repo, b, x['name'], x, actual, suggestions)
    return got


def adoption_worktrees(step, wts, repos):
    """给出各分支可复用的副本，已清掉的分支只保留开工历史。"""
    branches = set(C.layout_branches(step))
    mine = {(w['repo'], w['branch']): w for w in wts if (w['repo'], w['branch']) in branches}
    if not any(C.external_worktree(w['path']) for w in mine.values()):
        return {}
    if A.bound_sessions(mine.values()) or branches.intersection(C.line_claims()):
        return {}
    starts = F.by_branch(F.load(C.MANAGED.state))
    for repo, branch in branches.intersection(starts):
        source = repos[repo]
        work = mine.get((repo, branch))
        if branch in source['remote_heads']:
            return {}
        if not work:
            if GR.has_ref(source['dir'], GR.LOCAL_HEADS + branch):
                return {}
            continue
        # 用 Git 的副本登记文件，避免普通文件增删改变目录时间。
        created = LG.worktree_created_at(os.path.join(work['path'], '.git'))
        started = starts[repo, branch]['run_ts']
        if created is None or not isinstance(started, (int, float)) or not created > started > 0:
            return {}
    return {b: w['path'] for b, w in mine.items()}


def print_resolved(lay, step):
    items = inbox.related(inbox.entries(lay, resolved=True), step['name'], step['req'])
    if lines := inbox.resolved_lines([inbox.protocol(lay, item) for item in items], step=True):
        print('\n'.join(lines))


def take(args):
    over = opt(args, '--over-limit')
    actual, bindings = actual_options(args)
    if len(args) > 1 or any(a.startswith('-') for a in args) or over == '':
        die(take_usage())
    repo = W.Repo()
    with W.Lock(repo):
        LF.reap_deferred_worktrees(C.WTROOT)
        lay, states, wts, q, _, repos = current_queue(repo, locked=True, claiming=True)
        existing = {}
        if args:
            step = find(args[0], lay)
            x = next((x for x in q['queue'] if x['step'] == step['name']), None)
            cell = states['steps'][step['name']][0]
            if cell == 'in-progress':
                existing = adoption_worktrees(step, wts, repos)
                if existing:
                    cell = L.unstarted_cell(step)
                    if cell == 'ready':
                        x = S.step_info(lay, step, states)
                        x['why'] = S.guard(x, q['taking'], q['limit'])
            if not x:
                die(t('Cannot claim "{step}": {reason}', step=step['title'], reason=not_queued(lay, step, cell, states)))
            bad = blockers(x, over)
            if bad:
                names = scope_names(S.blocker_scopes(bad), repos)
                die(t('Cannot claim {step}:\n{reasons}', step=name_of(x), reasons='\n'.join('  - ' + why_text(w, names) for w in bad)))
        else:
            x = next((x for x in q['queue'] if not blockers(x, over)), None)
            if not x:
                die(t('No step can be claimed. Run pg next to check dependencies, scope, and the parallel step limit'))
        full = any(w['code'] == 'full' for w in x['why'])
        suggestions = M.recommend(M.load(C.SLUG), x)
        got = occupy(x, over if full else None, actual, bindings, suggestions, existing, repos)
    print(t('Claimed {step}', step=name_of(x)))
    step_path = lay.steps[x['step']]['path']
    plan_path = os.path.join(C.PLAN_DIR, step_path)
    print(t('Plan page: {path}', path=plan_path))
    print(t('Scope: {scope}', scope=scope_of(x, scope_names(x['scope'], repos))))
    print_advice(x, suggestions)
    flags = F.flags(dict(actual, suggested=suggestions.get('main')), model_names=M.full_model_names(M.read_list()))
    if flags:
        print(t('Start record: ') + '、'.join(F.flag_text(f) for f in flags))
    hits = review_hits(x, repos)
    if hits:
        print(t('Scope touches protected paths ({paths}; review_paths). Record a review before merging: {fix}', paths=R.short_list(hits), fix=R.fix_message()))
    for rp, b, path in got:
        here = (rp, b) in existing and A.in_dirs(os.getcwd(), [os.path.realpath(path)])
        print(t('Worktree ({repo}{branch}): {path}{here}', repo=C.tag(rp), branch=b, path=path, here=t(' (already here)') if here else ''))
        try:
            d = D.ensure(rp, b)
        except ValueError as e:
            print(str(e))
            continue
        if d:
            print(t('Latest main checkout of dependency {repo} (detached for this step; use {{dep}} or {variable} in check and merge commands): {path}', repo=d['dep'], variable=d['env'], path=d['path']))
    print_resolved(lay, lay.steps[x['step']])
    return 0


def review_hits(x, repos):
    """这一步的范围碰到的安全路径（按各仓库主干上的文件认，reviews.scope_hits）。"""
    out = []
    for rp, shared in C.REPOS:
        scope = [p for r, p in x['scope'] if r == rp]
        if scope and shared and os.path.isdir(shared):
            out += [C.tag(rp) + f for f in R.scope_hits(shared, repos[rp]['main'], scope, R.paths_of(rp))]
    return out


def start(args):
    """给指定分支开副本，或接手续做。位子和范围仍按步检查。"""
    label = opt(args, '--repo') or C.primary()
    repo = C.repo_name(label)
    over = opt(args, '--over-limit')
    actual, bindings = actual_options(args)
    if len(args) != 2 or any(a.startswith('-') for a in args):
        die(t('Usage: pg start <session> <branch> [--repo <repository>] {options}', options=actual_args()))
    line, branch = args
    shared = dict(C.REPOS).get(repo)
    if not shared:
        die(t('No repository named {repo} (check repos)', repo=label))
    plan_repo = W.Repo()
    with W.Lock(plan_repo):
        lay, states, wts, q, steps, repos = current_queue(plan_repo, locked=True)
        step = next((s for s in lay.steps.values() if not s['in_done'] and (repo, branch) in C.layout_branches(s)), None)
        if not step:
            die(t('Branch {branch} has no registered step. Use pg step add first', branch=C.tag(repo) + branch))
        state = states['steps'][step['name']][0]
        if state not in ('ready', 'in-progress') or branch in repos[repo]['merge_of']:
            die(t('Cannot start "{step}": {reason}', step=step['title'], reason=not_queued(lay, step, state, states)))
        x = next((row for row in q['paused'] + q['queue'] if row['step'] == step['name']), None)
        if x is None:
            # 显式重绑与故障重派也用续做的阻塞规则。
            x = S.step_info(lay, step, states)
            x['why'] = S.guard(x, q['taking'], q['limit'], claimed=steps[step['name']]['claimed'])
        suggestions = M.recommend(M.load(C.SLUG), x)
        path = next((w['path'] for w in wts if (w['repo'], w['branch']) == (repo, branch)), None)
        late = bool(path)
        bad = blockers(x, over)
        if bad:
            names = scope_names(S.blocker_scopes(bad), repos)
            die('\n'.join(why_text(w, names) for w in bad))
        extra = None
        if not path:
            path, _, _ = worktree(repo, shared, branch, repos[repo]['main'])
            if any(w['code'] == 'full' for w in x['why']):
                extra = over
        claim(repo, shared, branch, line, bindings, extra)
        previous = F.by_branch(F.load(C.MANAGED.state)).get((repo, branch)) if late else None
        reported_model = F.UNKNOWN not in (actual['provider'], actual['model'])
        if previous is None or reported_model and any(
            value != F.UNKNOWN and value != previous[key] for key, value in actual.items()
        ):
            record_start(repo, branch, line, x, actual, suggestions, late=late and previous is None)
    print_advice(x, suggestions)
    print_resolved(lay, step)
    print(path)


# ---------- pg pause ----------

def pause_target(rp, branch, shared, worktree):
    """暂停前检查检出，返回是否为远端模式及续做时的分支头。"""
    path = worktree['path']
    main = C.source(rp, shared, False)[2]
    remote = main.startswith(GR.ORIGIN_HEADS)
    status = W.git(path, 'status', '--porcelain')
    if status.returncode:
        die(t('Could not read worktree {path}: {error}', path=path, error=status.stderr.strip()), 3)
    if status.stdout.strip():
        dirty = ('Worktree {path} has uncommitted changes. Commit and push them or discard them before pausing:\n{status}' if remote
                 else 'Worktree {path} has uncommitted changes. Commit or discard them before pausing:\n{status}')
        die(t(dirty, path=path, status=status.stdout.strip()))
    if not remote:
        return False, worktree['head']
    if GR.has_origin(shared):
        if W.git(shared, 'fetch', '-q', '--prune', 'origin').returncode:
            die(t('Could not fetch from the remote: {error}', error=shared), 3)
    tracking = GR.ORIGIN_HEADS + branch
    tips = GR.branch_tips(shared, main, tracking)
    if main not in tips:
        return False, worktree['head']
    head = tips.get(tracking, '')
    ahead = W.git(shared, 'rev-list', '--count', (head or main) + '..' + GR.LOCAL_HEADS + branch)
    if ahead.returncode:
        die(t('Could not determine whether {branch} was pushed: {error}', branch=C.tag(rp) + branch, error=ahead.stderr.strip()), 3)
    if ahead.stdout.strip() != '0':
        die(t('Branch {branch} has {count} unpushed commits. Run git push -u origin {remote_branch} before pausing',
              branch=C.tag(rp) + branch, count=ahead.stdout.strip(), remote_branch=branch))
    return True, head


def pause(args):
    why = (opt(args, '--why') or '').strip()
    if len(args) != 1 or not why:
        die(t('Usage: pg pause <slug|alias> --why "<reason>"'))
    repo = W.Repo()
    with W.Lock(repo):
        r = find(args[0], read_layout(repo, locked=True))
        wts = {(w['repo'], w['branch']): w for w in C.worktrees()}
        mine = [(rp, b, wts[(rp, b)]['path']) for rp, b in C.layout_branches(r) if (rp, b) in wts]
        if not mine:
            die(t('"{step}" is unclaimed. There is no local worktree', step=r['title']))
        shared = dict(C.REPOS)
        kept = {(rp, b): path for rp, b, path in mine if C.external_worktree(path)}
        targets = {(rp, b): (False, wts[rp, b]['head']) if (rp, b) in kept
                   else pause_target(rp, b, shared[rp], wts[rp, b]) for rp, b, _ in mine}
        directory = C.MANAGED.state
        removed = []
        for rp, b, path in mine:
            git = lambda *a: W.git(shared[rp], *a)
            remote, head = targets[rp, b]
            if (rp, b) not in kept:
                p = git('worktree', 'remove', path)
                if p.returncode:
                    die(t('Could not remove worktree {path}: {error}', path=path, error=(p.stderr or p.stdout).strip()), 3)
                removed.append(path)
            if remote:
                p = git('branch', '-D', b)
                if p.returncode:
                    die(t('Could not delete local branch {branch}: {error}', branch=C.tag(rp) + b, error=(p.stderr or p.stdout).strip()), 3)
            else:
                clear_claim(shared[rp], b)
            if head:
                LF.pause(directory, rp, b, head, why)
            else:
                LF.clear_paused(directory, rp, b)
            LF.clear(directory, rp, b)
            if (rp, b) not in kept:
                D.remove(rp, b)
    if removed:
        print(t('Paused "{step}". Removed worktree {path} and released the slot', step=r['title'], path='、'.join(removed)))
    if kept:
        print(t('Paused "{step}". Kept worktree {path} and released the slot', step=r['title'], path='、'.join(kept.values())))
    pushed = [C.tag(rp) + b for (rp, b), (remote, head) in targets.items() if remote and head]
    local = [C.tag(rp) + b for (rp, b), (remote, _) in targets.items() if not remote]
    if pushed:
        print(t('Remote branch {branch} remains available. Resume with pg start', branch='、'.join(pushed)))
    if local:
        print(t('Local branch {branch} remains available. Resume with pg start', branch='、'.join(local)))
    if not pushed and not local:
        print(t('Deleted the unpublished branch. The step can be claimed again from pg next'))
    return 0


def main(cmd, args):
    return {'next': show_next, 'take': take, 'start': start, 'pause': pause}[cmd](list(args))
