# -*- coding: utf-8 -*-
"""部署命令。自动的按组跑命令、打标记，手工的上完用 --mark。部署方式和命令流程见 spec「部署」。"""
import contextlib
import datetime
import os
import shlex
import sys

from . import clock
from . import core as C
from . import data_paths as D
from . import gitrefs as G, githistory as GH, delivery as DV
from . import land as L
from . import layout as A
from . import planwrite as W
from .githistory import merge_rows
from .progress import run_logged, say, tail
from .i18n import translator


t = translator(__name__)

USAGE = 'Usage: pg deploy [--mark <commit> [--repo <repository>]] [--local | --shared] [--dry-run] (see pg deploy --help)'
HELP = (
    'pg deploy [--local | --shared] [--dry-run]\n'
    'pg deploy --mark <commit> [--repo <repository>] [--local | --shared] [--dry-run]\n'
    '\n'
    'Deploy main and archive completed steps. The deploy setting is the project\n'
    'default. repos[].deploy overrides it with a command, {"with": "<repository>"},\n'
    '{"manual": true} for DEPLOY.md or true to skip deployment. Command placeholders\n'
    '{commit} and {root} are shell-quoted.\n'
    '\n'
    '1. Group repositories with their followers and lock the group for merging.\n'
    '2. Fetch main and check for file changes since each last deployment.\n'
    '3. Fast-forward shared checkouts and run the lead command. Logs go to deploy-logs/.\n'
    '4. Record the deployed commits and run pg plan tidy. Successful groups keep their\n'
    '   records and skip unchanged commits on retry.\n'
    '\n'
    '--local records this run only on this machine. --shared uses refs/pg/deploy/\n'
    'and pushes where origin tracks main. Otherwise each repository uses its own\n'
    'deploy_scope. Older configurations without a scope keep deploy/* tags.\n'
    'Use pg deploy mode set to save a scope and pg deploy mode --help for settings.\n'
    '\n'
    '--mark records a manual deployment on main, defaulting to the primary repository.\n'
    '--dry-run fetches and previews commits and steps without recording a deployment.\n'
    'A step needing release stays open until every affected target has a version tag.\n'
    '\n'
    'Exit codes are 0 for success, 1 for execution, lock or archival failure,\n'
    '2 for usage or precondition errors and 3 for Git or repository errors.'
)
TRIES = 3       # 推标记撞上同名的，换名重推最多几回


def help_text():
    return t(HELP)


def tag_name(now, taken):
    """这一分钟（UTC「年月日-时分Z」）的部署标记名：已经有了（别的提交）加 -2、-3……"""
    base = 'deploy/' + now
    n = 2
    name = base
    while name in taken:
        name, n = '%s-%d' % (base, n), n + 1
    return name


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%MZ')


def recorded(it):
    return DV.read_markers(C.MANAGED.state).get(it['repo'], ())


def last(it, top):
    history = list(GH.markers(it['shared'], top))
    local = sorted(recorded(it), key=lambda item: C.deploy_key(*item[:2]), reverse=True)
    for entry in local:
        if L.contains(it['shared'], entry[2], top):
            history.append(entry)
            break
    if not history:
        return None, None
    ref, _, sha = max(history, key=lambda item: C.deploy_key(*item[:2]))
    return GH.marker_name(ref), sha


def remote(it):
    return it['scope'] != 'local' and it['ref'].startswith(G.ORIGIN_HEADS)


def namespace(it):
    return 'refs/pg/' if it['scope'] == 'shared' else 'refs/tags/'


def push_marker(it, ref):
    lease = ['--force-with-lease=' + ref + ':'] if it['scope'] == 'shared' else []
    return L.git(it['shared'], 'push', '-q', *lease, 'origin', ref)


def news(it, base, top):
    """主干上自上次部署以来有文件改动的提交数。"""
    rng = '%s..%s' % (base, top) if base else top
    p = L.git(it['shared'], 'log', '--first-parent', '--diff-merges=first-parent', '--no-renames',
              '--format=%x00%H', '--name-only', '-z', rng, '--')
    if p.returncode:
        return 1
    count = 0
    for commit in p.stdout.split('\0\0'):
        _, _, paths = commit.lstrip('\0').partition('\0')
        files = paths.removeprefix('\n').split('\0')
        if any(files):
            count += 1
    return count


def branches(it, base, top):
    """base 到 top 之间主干第一父链上有文件改动的合并分支，旧的在前。"""
    merged = list(merge_rows(it['shared'], top, base=base, mains=C.main_branch_names()))
    return list(dict.fromkeys(m.branch for m in reversed(merged) if not m.empty))


def layout_now():
    """从已验证的托管计划读发布清单。"""
    repo = W.Repo()
    return A.from_files(W.base_files(repo, repo.upstream))


def steps(done, plan):
    """部署的分支 [(仓库, 分支)] 对上登记的步 -> (步的名字, 对不上的分支)。"""
    lookup = {branch: step for step in plan.steps.values() for branch in C.layout_branches(step)}
    hit, seen, stray = [], set(), []
    for repo, branch in done:
        step = lookup.get((repo, branch))
        if step is None:
            stray.append(C.tag(repo) + branch)
        elif step['name'] not in seen:
            seen.add(step['name'])
            hit.append(t('"%s"') % step['title'])
    return hit, stray


def say_steps(names, done, plan, roles):
    """列出收口的步和部分仓库刚部署的分支。"""
    if names is None:
        hit, stray = steps(done, plan)
        say(t(
            'Steps deployed (matched by branch): {items}{value2}',
            items=t(', ').join(hit) or t('no matching steps'), value2=t('; unregistered branches: {items}', items=t(', ').join(stray)) if stray else '',
        ))
        return
    got = [plan.steps[name] for name in names if name in plan.steps]
    repos = C.git_repos(use_mirror=False, wts=(), deploys=(), roles=roles, plan_only=True) if got else {}
    merged_only, shipped = [], []
    for step in got:
        completed = merged_only if C.step_no_deploy(step, C.layout_branches(step), repos) else shipped
        completed.append(t('"%s"') % step['title'])
    say(t('Steps deployed: {items}', items=t(', ').join(shipped) or t('none')))
    if merged_only:
        say(t('Merge-only steps archived: {items}', items=t(', ').join(merged_only)))
    branches = {branch for r in got for branch in C.layout_branches(r)}
    left = [C.tag(rp) + b for rp, b in done if (rp, b) not in branches]
    if left:
        say(t(
            'Deployed branches whose steps are still open: {items} (pending deployment, release or registration)',
            items=t(', ').join(left),
        ))


def fetch(it, *, tags=True):
    L.fetch(it['shared'], tags=False)
    it['ref'] = G.main_ref(it['shared'], L.main_name())
    if not tags or not remote(it):
        return
    p = L.git(it['shared'], 'fetch', '-q', '--no-tags', 'origin', *DV.marker_specs(it['scope']))
    if p.returncode:
        raise L.Stop(t(
            'Could not fetch deployment tags ({shared}): {error}',
            shared=it['shared'], error=(p.stderr or p.stdout).strip()[-300:],
        ), 3)


def repush(it, top):
    """本机有、远端没有、指的提交在主干里的部署标记（上次推标记没推上）：补推。"""
    shared = it['shared']
    remote = {l.split()[1] for l in L.git(shared, 'ls-remote', 'origin', namespace(it) + 'deploy/*').stdout.splitlines() if l.strip()}
    for line in L.git(shared, 'for-each-ref', '--format=%(refname) %(objectname) %(*objectname)', namespace(it) + 'deploy/').stdout.splitlines():
        ref, sha = line.split()[0], line.split()[-1]
        if ref in remote or not L.contains(shared, sha, top):
            continue
        p = push_marker(it, ref)
        if p.returncode:
            raise L.Stop(t(
                'Could not retry pushing deployment tag {ref}: {error}',
                ref=GH.marker_name(ref), error=(p.stderr or p.stdout).strip()[-300:],
            ), 3)
        say(t('Pushed previously unpushed deployment tag {ref} ({sha})', ref=GH.marker_name(ref), sha=sha[:8]))


def deployment_tags(it, sha):
    """找出当前模式下指向 sha 的部署标记，最近的在后。"""
    if it['scope'] == 'local':
        names = [ref for ref, _, head in recorded(it) if head == sha]
    elif remote(it):
        names = set()
        for line in L.git(it['shared'], 'ls-remote', 'origin', namespace(it) + 'deploy/*').stdout.splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0] == sha:
                names.add(GH.marker_name(parts[1]).removesuffix('^{}'))
    else:
        names = [GH.marker_name(ref) for ref, _, head in GH.markers(it['shared'])
                 if ref.startswith(namespace(it)) and head == sha]
    return sorted(names, key=lambda n: (C.deploy_key(n, 0), n))


def ready(it, top, command='pg deploy'):
    """部署命令在共用检出里跑：先让它到 top（在主干上、干净的快进过去）；到不了停下。"""
    shared, m = it['shared'], L.main_name()
    if L.git(shared, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.strip() != m:
        raise L.Stop(t('Shared checkout {shared} must be on {m}. Switch to {m} and rerun {command}',
                       shared=shared, m=m, command=command), 2)
    dirty = L.git(shared, 'status', '--porcelain', '--untracked-files=no').stdout.rstrip()
    if dirty:
        raise L.Stop(t(
            'Shared checkout {shared} has uncommitted changes. Commit or discard them and rerun {command}\n'
            '{dirty}',
            shared=shared, dirty=dirty, command=command,
        ), 2)
    if L.rev(shared, 'HEAD') != top:
        p = L.git(shared, 'merge', '--ff-only', '-q', top)
        if p.returncode or L.rev(shared, 'HEAD') != top:
            error = (p.stderr or p.stdout).strip()[-300:]
            raise L.Stop(t(
                'Could not fast-forward shared checkout {shared} to {top}. Check for unpushed commits on local {m}{error}',
                shared=shared, top=top[:8], m=m, error='\n' + error if error else '',
            ), 2)


def command_line(command, head):
    return command.replace('{commit}', shlex.quote(head)).replace('{root}', shlex.quote(C.ROOT))


def run(lead, fresh):
    log_dir = D.checked_path(L.state_dir(), D.DEPLOY_LOGS)
    os.makedirs(log_dir, exist_ok=True)
    log = os.path.join(log_dir, '%s-%s.log' % (lead['repo'], clock.local_time().strftime('%Y%m%d-%H%M%S')))     # 到秒：同一分钟重跑不盖掉上一份
    cmd = command_line(lead['cmd'], lead['head'])
    say(t('Run {cmd} in {shared} (log {log})', shared=lead['shared'], cmd=cmd, log=log))
    rc = run_logged(cmd, log, t('Deployment command'), shell=True, cwd=lead['shared'])
    if rc:
        raise L.Stop(t(
            'Deployment command failed (exit {rc:d}). No tags or archival for {items}. Log tail:\n'
            '{log_tail}\n'
            '{next_steps}',
            rc=rc, items=t(', ').join(it['repo'] for it in fresh), log_tail=tail(log), next_steps=next_steps(log),
        ))


def put_tag(it, top):
    """在 top 打部署标记。远端模式会推送，遇同名冲突时取远端并换名重试。"""
    shared = it['shared']
    for _ in range(TRIES):
        taken = {GH.marker_name(ref) for ref, _, _ in GH.markers(shared)}
        taken.update(GH.marker_name(ref) for ref, _, _ in recorded(it))
        name = tag_name(stamp(), taken)
        if it['scope'] == 'local':
            DV.save_markers(C.MANAGED.state, it['repo'], [(name, int(C.deploy_key(name, 0)[0]), top)])
            return name
        ref = namespace(it) + name
        p = L.git(shared, 'update-ref', ref, top, '') if it['scope'] else L.git(shared, 'tag', name, top)
        if p.returncode:
            raise L.Stop(t(
                'Could not create deployment tag {name}: {error}',
                name=name, error=(p.stderr or p.stdout).strip()[-300:],
            ), 3)
        if not remote(it):
            return name
        p = push_marker(it, ref)
        if p.returncode == 0:
            return name
        L.git(shared, 'update-ref', '-d', ref, top)
        fetch(it)
    raise L.Stop(t(
        'Deployment tag push was rejected on all {TRIES:d} attempts: {error}',
        TRIES=TRIES, error=(p.stderr or p.stdout).strip()[-300:],
    ), 3)


def marker_message(it, name, sha):
    if it['scope'] == 'local':
        return t('Recorded deployment on this machine for {repo}, {name} ({sha})', repo=it['repo'], name=name, sha=sha[:8])
    return t('Recorded deployment for {repo} at refs/pg/{name} ({sha})', repo=it['repo'], name=name, sha=sha[:8])


def locks(g, what, minutes, *, kind='deploy'):
    """组里各仓库的合并锁，照 repos 的先后拿（同一组仓库谁先谁后都一样，不会互相锁死）。"""
    who = t('{what} (PID {pid:d}, started {date})', what=what, pid=os.getpid(), date=clock.local_time().strftime('%m-%d %H:%M'))
    order = [n for n, _ in C.REPOS]
    stack = contextlib.ExitStack()
    try:
        for it in sorted(g, key=lambda x: order.index(x['repo'])):
            stack.enter_context(L.Lock(it, who, minutes, kind=kind))
    except BaseException:
        stack.close()
        raise
    return stack


def look(it):
    """读主干头、上次部署和新提交数。"""
    it['head'] = L.rev(it['shared'], it['ref'])
    if it['head']:
        it['base_tag'], it['base'] = last(it, it['head'])
        it['new'] = news(it, it['base'], it['head'])


def ship(g, minutes):
    """拿锁后确认各仓库的主干头。组里有新提交时，跑一遍命令，再给有新提交的仓库打标记。"""
    lead = g[0]
    with locks(g, t('Deploy'), minutes):
        for it in g:
            fetch(it)
            look(it)
            if not it['head']:
                say(t('{repo} has no main branch commit ({ref}). Skipping', repo=it['repo'], ref=it['ref']))
                continue
            if remote(it):
                repush(it, it['head'])
            if not it['new']:
                say(t('{repo}: no new commits. Skipping', repo=it['repo']))
        fresh = [it for it in g if it['new']]
        if not fresh:
            return
        for it in fresh:
            say(t('Deploy {repo}: {it2} (last deployment {it3})', repo=it['repo'], it2=it['head'][:8], it3=it['base_tag'] or t('none')))
        if not lead['head']:
            raise L.Stop(t(
                '{repo} has no main branch commit. Deployment requires it for {items}',
                repo=lead['repo'], items=t(', ').join(it['repo'] for it in fresh),
            ), 2)
        if not lead['new']:
            say(t(
                '{repo} has no new commits but its followers ({items}) do. Run the deployment command for {repo}',
                repo=lead['repo'], items=t(', ').join(it['repo'] for it in fresh),
            ))
        for it in g:
            if it['head']:
                ready(it, it['head'])
        run(lead, fresh)
        for it in fresh:
            fetch(it)
            own = deployment_tags(it, it['head'])
            if own:
                it['tag'], it['own'] = own[-1], True
                say(t(
                    'The deployment command for {repo} tagged {it2} as {tag}. Reusing that tag',
                    repo=it['repo'], it2=it['head'][:8], tag=it['tag'],
                ))
            else:
                it['tag'] = put_tag(it, it['head'])
                message = ('Created and pushed deployment tag for {repo}, {tag} ({it3})'
                           if remote(it) else 'Created local deployment tag for {repo}, {tag} ({it3})')
                if it['scope']:
                    say(marker_message(it, it['tag'], it['head']))
                else:
                    say(t(message, repo=it['repo'], tag=it['tag'], it3=it['head'][:8]))
            it['merged'] = branches(it, it['base'], it['head'])


def next_steps(log):
    return (t(
        'Next steps:\n'
        '  - Merge the fix into main and rerun pg deploy. Successfully deployed repositories retain their tags and are skipped '
        'on retry\n'
        '  - To roll back, follow the project deployment guide\n'
        'Full log: {log}',
        log=log,
    ))


# ---------- 入口 ----------

def items(deployment):
    """各自动仓库及分组，按配置先后。参与部署的仓库不在本机时停下。"""
    roles = deployment['roles']
    auto = {name for group in deployment['groups'] for name in group}
    its = {n: {'repo': n, 'shared': path, 'scope': DV.scope(C.CFG, C.repo_cfg(n)), 'role': roles[n], 'cmd': C.repo_cfg(n).get('deploy'),
               'head': '', 'new': 0, 'tag': None, 'own': False, 'base': None, 'base_tag': None, 'merged': []}
           for n, path in C.REPOS if n in auto}
    missing = [n for n, it in its.items() if not it['shared'] or not os.path.isdir(it['shared'])]
    if missing:
        L.die(t('Cannot deploy: repository {items} is unavailable locally (repos[].path)', items=t(', ').join(missing)), 3)
    return list(its.values()), [[its[n] for n in group] for group in deployment['groups']]


def how(it):
    """部署完了那几行里一个仓库怎么部署的。"""
    if not it['tag']:
        return t('no new commits, skipped')
    way = t('ran the deployment command') if it['role'] == 'run' else t('deployed with the command for {it}', it=it['role'][len('with:'):])
    if it['scope']:
        return marker_message(it, it['tag'], it['head'])
    return t(
        'commit {it}, tag {tag} ({way}{value})',
        it=it['head'][:8], tag=it['tag'], way=way, value=t(', tag created by the deployment command') if it['own'] else '',
    )


def group_name(g):
    return g[0]['repo'] + (t(' (with {items})', items=t(', ').join(it['repo'] for it in g[1:])) if g[1:] else '')


def preview(groups):
    say(t(
        'pg deploy --dry-run previews deployment for {items} in repos order',
        items=t(', ').join(group_name(g) for g in groups),
    ))
    done, any_new = [], False
    wait = float(C.CFG.get('land_wait_minutes', 30))
    for g in groups:
        lead = g[0]
        for it in g:
            try:
                fetch(it, tags=False)
            except L.Stop as e:
                L.die(e.msg, e.code)
            look(it)
            if not it['head']:
                say(t('{repo} has no main branch commit ({ref}). Skipping', repo=it['repo'], ref=it['ref']))
            elif not it['new']:
                say(t('{repo}: no new commits since deployment {base_tag}. Skipping', repo=it['repo'], base_tag=it['base_tag']))
        fresh = [it for it in g if it['new']]
        if not fresh:
            continue
        any_new = True
        for it in fresh:
            bs = branches(it, it['base'], it['head'])
            done += [(it['repo'], b) for b in bs]
            say(t(
                '{repo} has {new:d} commits on {branch} since deployment {it2}, up to {it4}{items}',
                repo=it['repo'], it2=it['base_tag'] or t('none (first deployment)'), branch=G.short_ref(it['ref']),
                new=it['new'], it4=it['head'][:8],
                items=t(', merged branches {items}', items=t(', ').join(bs)) if bs else '',
            ))
        steps_ = [t(
            'Acquire merge lock ({items}). Wait up to {wait:g} minutes if held',
            items=t(', ').join(str(D.checked_path(L.state_dir(), D.land_lock(it['repo']))) for it in g), wait=wait,
        )]
        remotes = [it['repo'] for it in g if remote(it) and not it['scope']]
        if remotes:
            steps_.append(t('Fetch remote main and deployment tags for {items} and retry pushing local deployment tags',
                            items=t(', ').join(remotes)))
        names = t(', ').join(it['repo'] for it in fresh)
        if not lead['new']:
            steps_.append(t(
                '{repo} has no new commits but its followers ({names}) do. Run the deployment command for {repo}',
                repo=lead['repo'], names=names,
            ))
        steps_.extend([
            t('Fast-forward shared checkouts ({items}) to main. Stop if off {L} or if changes are uncommitted',
              items=t(', ').join(it['shared'] for it in g if it['head']), L=L.main_name()),
            t('Run {cmd} in {shared} (substitute {{commit}} with {value}). Stop on failure before tagging or archival',
              shared=lead['shared'], cmd=lead['cmd'], value=(lead['head'] or '?')[:8]),
        ])
        old = [it['repo'] for it in fresh if not it['scope']]
        if old:
            steps_.append(t('Create deploy/YYYYMMDD-HHMMZ tags for {names}. Reuse tags made by the deployment command for '
                            'the same commit. Add -2 if the minute is taken', names=t(', ').join(old)))
        for it in fresh:
            if it['scope'] == 'local':
                steps_.append(t('Record {repo} on this machine only', repo=it['repo']))
            elif it['scope'] == 'shared':
                steps_.append(t('Record {repo} under refs/pg/deploy/ and share when tracking origin', repo=it['repo']))
        pushed = [it['repo'] for it in fresh if remote(it) and not it['scope']]
        if pushed:
            steps_.append(t('Push deployment tags for {items}', items=t(', ').join(pushed)))
        for i, s in enumerate(steps_, 1):
            say('  %d. %s' % (i, s))
    if not any_new:
        say(t('No new commits to deploy'))
        return 0
    plan = layout_now()
    hit, stray = steps(done, plan)
    say(t(
        'Steps to deploy: {items}{value2}',
        items=t(', ').join(hit) or t('no steps matching the plan'), value2=t('; branches missing from the plan: {items}', items=t(', ').join(stray)) if stray else '',
    ))
    left = [t('"%s"') % plan.steps[name]['title'] for name in W.tidy_peek() if name in plan.steps]
    if left:
        say(t('Completed steps awaiting archival: {items}', items=t(', ').join(left)))
    say(t('Archive after deployment (pg plan tidy)'))
    return 0


def finish(rc):
    if rc:
        sys.stderr.write(t('Archival failed (see above). Deployment tags stay. Fix the issue and rerun pg plan tidy\n'))
    return rc


def mark(commit, repo, dry, roles):
    """给指定仓库的主干提交打部署标记并收口。默认标记主仓库，远端模式会推送标签。"""
    name = next((n for n, _ in C.REPOS if repo in (n, C.LABELS.get(n))), None) if repo else C.primary()
    if not name:
        L.die(t('Repository "{repo}" not found. Use the name or label from repos', repo=repo), 2)
    if roles[name] == 'none':
        say(t('{name} has deployment disabled', name=name))
        return 0
    shared = dict(C.REPOS)[name]
    if not shared or not os.path.isdir(shared):
        L.die(t('Cannot tag deployment: repository {name} is unavailable locally (repos[].path)', name=name), 3)
    it = {'repo': name, 'shared': shared, 'scope': DV.scope(C.CFG, C.repo_cfg(name))}
    try:
        with contextlib.ExitStack() if dry else locks([it], t('Tag deployment'), float(C.CFG.get('land_wait_minutes', 30))):
            fetch(it, tags=not dry)
            sha = L.rev(shared, commit)
            if not sha:
                raise L.Stop(t('Commit {commit} not found in repository {name}', name=name, commit=commit), 2)
            if not L.contains(shared, sha, it['ref']):
                raise L.Stop(t(
                    'Commit {sha} is not on {branch} in {name}. Only commits on main can receive deployment tags',
                    sha=sha[:8], name=name, branch=G.short_ref(it['ref']),
                ), 2)
            have = deployment_tags(it, sha)
            if dry:
                message = ('would receive a pushed deploy/YYYYMMDD-HHMMZ tag' if remote(it)
                           else 'would receive a local deploy/YYYYMMDD-HHMMZ tag')
                if it['scope']:
                    message = 'would be recorded on this machine' if it['scope'] == 'local' else 'would be recorded in refs/pg/deploy/'
                say(t(
                    'pg deploy --mark --dry-run previews commit {sha} in {name}, which {value}. Planned close-out uses pg plan tidy',
                    name=name, sha=sha[:8], value=t('already has deployment tag {have}', have=have[-1]) if have else t(message),
                ))
                return 0
            base_tag, base = last(it, sha)
            if have:
                say(t('Commit {sha} in {name} already has deployment tag {have}', name=name, sha=sha[:8], have=have[-1]))
            else:
                tag = put_tag(it, sha)
                message = ('Created and pushed deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})'
                           if remote(it) else
                           'Created local deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})')
                say(marker_message(it, tag, sha) if it['scope'] else
                    t(message, name=name, sha=sha[:8], tag=tag, base_tag=base_tag or t('none')))
            merged = branches(it, base, sha) if base != sha else []
    except L.Stop as e:
        L.die(e.msg, e.code)
    rc, ids = W.auto_tidy()
    say_steps(ids, [(name, b) for b in merged], layout_now(), roles)
    return finish(rc)


def opts(args):
    """-> (dry, --mark 的提交, --repo)。不认的停下。"""
    dry, commit, repo, rest = False, None, None, list(args)
    override = None
    while rest:
        a = rest.pop(0)
        if a == '--dry-run':
            dry = True
        elif a in ('--local', '--shared') and not override:
            override = a[2:]
        elif a in ('--mark', '--repo') and rest and not rest[0].startswith('-'):
            commit, repo = (rest.pop(0), repo) if a == '--mark' else (commit, rest.pop(0))
        else:
            L.die(t(USAGE))
    if repo and not commit:
        L.die(t(USAGE))
    return dry, commit, repo, override


def main(args):
    if '-h' in args or '--help' in args:
        print(help_text())
        return 0
    dry, commit, repo, override = opts(args)
    if override:
        for row in C.CFG['repos']:
            row['deploy_scope'] = override
    if not dry:
        W.fetch(W.Repo())
    deployment = C.deploy_config()
    if deployment['no_deploy']:
        say(t('This project has deployment disabled'))
        if not dry and not commit and not DV.release_flags(C.CFG)['no_release']:
            return finish(W.auto_tidy()[0])
        return 0
    roles = deployment['roles']
    if commit:
        return mark(commit, repo, dry, roles)
    if deployment['bad']:
        L.die(t('Invalid deployment configuration:\n') + '\n'.join(deployment['bad']), 2)
    for name, role in roles.items():
        if role == 'manual':
            say(t(
                '{name}: deploy manually using DEPLOY.md, then run pg deploy --mark <commit> --repo {quoted}',
                name=name, quoted=shlex.quote(name),
            ))
        elif role == 'unset':
            say(t('{name}: deployment mode is unset', name=name))
    its, groups = items(deployment)
    if not groups:
        L.die(t('No repositories configured for automatic deployment'), 2)
    if dry:
        return preview(groups)
    minutes = float(C.CFG.get('land_wait_minutes', 30))
    for g in groups:
        try:
            ship(g, minutes)
        except L.Stop as e:
            up = [t('%s %s (%s)') % (x['repo'], x['tag'], x['head'][:8]) for x in its if x['tag']]
            L.die(e.msg + (t('\nDeployed so far (tags retained): {items}', items=t(', ').join(up)) if up else ''), e.code)
    shipped = [it for it in its if it['tag']]
    if not shipped:
        say(t('No new commits to deploy'))
        return 0 if DV.release_flags(C.CFG)['no_release'] else finish(W.auto_tidy()[0])
    rc, ids = W.auto_tidy()
    say(t('Deployment complete:'))
    for it in its:
        say(t('  %s: %s') % (it['repo'], how(it)))
    say_steps(ids, [(it['repo'], b) for it in shipped for b in it['merged']], layout_now(), roles)
    return finish(rc)
