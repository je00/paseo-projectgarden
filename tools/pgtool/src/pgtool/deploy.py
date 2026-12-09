# -*- coding: utf-8 -*-
"""上线命令。自动的按组跑命令、打标记，手工的上完用 --mark。上线方式和命令流程见 spec「上线」。"""
import argparse
import contextlib
import datetime
import json
import os
import shlex
import sys

from . import clock
from . import core as C
from . import data_paths as D
from . import gitrefs as G
from . import land as L
from . import layout as A
from . import parse as P
from . import managedplan as MP
from . import planfiles as PF
from . import planstore as PS
from . import planwrite as W
from .githistory import merge_rows
from .progress import run_logged, say, tail
from .i18n import translator, using


t = translator(__name__)

USAGE = (
    'Usage: pg deploy [--dry-run] or pg deploy --mark <commit> [--repo <repository>] [--dry-run] (see pg deploy '
    '--help)'
)
HELP = (
    'pg deploy [--dry-run]\n'
    'pg deploy --mark <commit> [--repo <repository>] [--dry-run]\n'
    '\n'
    'Deploy main, tag deployed commits, and archive completed plan entries.\n'
    '\n'
    'Process deployment groups in repos order. A repository that runs a deployment command is grouped with its '
    'followers.\n'
    '  1. Check for file changes since the latest deploy/* tag on main. Empty commits do not trigger deployment.\n'
    '  2. Acquire the merge locks for the group, reporting once a minute while waiting.\n'
    '  3. Fetch main when origin is configured. Where origin tracks main, fetch deployment tags and retry pushing '
    'local deployment tags.\n'
    '  4. Fast-forward each shared checkout and run the configured command in the lead repository. Progress is '
    'reported once a minute and output is saved in deploy-logs/.\n'
    '  5. On success, create UTC deploy/YYYYMMDD-HHMMZ tags and push them where origin tracks main. Reuse tags '
    'created by the deployment command.\n'
    '  6. Run pg plan tidy and report the commits, tags, and archived steps.\n'
    'If a command fails, report the log and next steps. Tags from successful groups remain and those groups are '
    'skipped on retry unless they have new changes.\n'
    '\n'
    '--mark <commit> tags a manually deployed commit on main and tidies the plan. --repo '
    'defaults to the primary repository.\n'
    '--dry-run fetches and previews commits and steps. Projects with no deployment exit immediately.\n'
    'pg deploy mode --help explains deployment settings and the manual deployment template.\n'
    '\n'
    'Settings: deploy and repos[].deploy select a command (with quoted {commit} and {root}), follow a repository '
    '({"with": "<repository>"}), use DEPLOY.md ({"manual": true}), or finish at merge (true). Also reads repos[].path,'
    ' label, land_wait_minutes (default 30), and gated (first entry is main).\n'
    '\n'
    'Exit status: 0 success, no changes, or deployment disabled; 1 command failed, lock timed out, or archival failed;'
    ' 2 invalid usage or configuration, no automatic group, shared checkout unavailable, or commit off main; 3 remote '
    'Git error or missing local repository'
)
TRIES = 3       # 推标记撞上同名的，换名重推最多几回


def help_text():
    return t(HELP)


def tag_name(now, taken):
    """这一分钟（UTC「年月日-时分Z」）的上线标记名：已经有了（别的提交）加 -2、-3……"""
    base = 'deploy/' + now
    n = 2
    name = base
    while name in taken:
        name, n = '%s-%d' % (base, n), n + 1
    return name


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%MZ')


def last(shared, top):
    """top 的历史上最近的上线标记 -> (名字, 提交)；没有是 (None, None)。"""
    p = L.git(shared, 'describe', '--tags', '--match', 'deploy/*', '--abbrev=0', top)
    if p.returncode:
        return None, None
    name = p.stdout.strip()
    return name, L.rev(shared, 'refs/tags/' + name)


def news(it, base, top):
    """主干上自上次上线以来有文件改动的提交数。"""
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
    """上线的分支 [(仓库, 分支)] 对上登记的步 -> (步的名字, 对不上的分支)。"""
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
    """列出收口的步和部分仓库刚上线的分支。"""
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
            'Deployed branches whose steps are still open: {items} (other repositories remain undeployed or the branch is '
            'unregistered)',
            items=t(', ').join(left),
        ))


def fetch(it, *, tags=True):
    L.fetch(it['shared'], tags=False)
    it['ref'] = G.main_ref(it['shared'], L.main_name())
    if not tags or not it['ref'].startswith(G.ORIGIN_HEADS):
        return
    p = L.git(it['shared'], 'fetch', '-q', 'origin', '+refs/tags/deploy/*:refs/tags/deploy/*')
    if p.returncode:
        raise L.Stop(t(
            'Could not fetch deployment tags ({shared}): {error}',
            shared=it['shared'], error=(p.stderr or p.stdout).strip()[-300:],
        ), 3)


def repush(it, top):
    """本机有、远端没有、指的提交在主干里的上线标记（上次推标记没推上）：补推。"""
    shared = it['shared']
    remote = {l.split()[1] for l in L.git(shared, 'ls-remote', 'origin', 'refs/tags/deploy/*').stdout.splitlines() if l.strip()}
    for line in L.git(shared, 'for-each-ref', '--format=%(refname) %(objectname) %(*objectname)', 'refs/tags/deploy/').stdout.splitlines():
        ref, sha = line.split()[0], line.split()[-1]
        if ref in remote or not L.contains(shared, sha, top):
            continue
        p = L.git(shared, 'push', '-q', 'origin', ref)
        if p.returncode:
            raise L.Stop(t(
                'Could not retry pushing deployment tag {ref}: {error}',
                ref=ref[len('refs/tags/'):], error=(p.stderr or p.stdout).strip()[-300:],
            ), 3)
        say(t('Pushed previously unpushed deployment tag {ref} ({sha})', ref=ref[len('refs/tags/'):], sha=sha[:8]))


def deployment_tags(it, sha):
    """找出当前模式下指向 sha 的上线标记，最近的在后。"""
    if it['ref'].startswith(G.ORIGIN_HEADS):
        names = set()
        for line in L.git(it['shared'], 'ls-remote', 'origin', 'refs/tags/deploy/*').stdout.splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0] == sha:
                names.add(parts[1].removeprefix('refs/tags/').removesuffix('^{}'))
    else:
        names = L.git(it['shared'], 'tag', '--points-at', sha, '--list', 'deploy/*').stdout.splitlines()
    return sorted(names, key=lambda n: (C.deploy_key(n, 0), n))


def ready(it, top):
    """上线命令在共用检出里跑：先让它到 top（在主干上、干净的快进过去）；到不了停下。"""
    shared, m = it['shared'], L.main_name()
    if L.git(shared, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.strip() != m:
        raise L.Stop(t('Deployment needs shared checkout {shared} on {m}. Switch to {m} and rerun pg deploy', shared=shared, m=m), 2)
    dirty = L.git(shared, 'status', '--porcelain', '--untracked-files=no').stdout.rstrip()
    if dirty:
        raise L.Stop(t(
            'Shared checkout {shared} has uncommitted changes. Commit or discard them and rerun pg deploy\n'
            '{dirty}',
            shared=shared, dirty=dirty,
        ), 2)
    if L.rev(shared, 'HEAD') != top:
        p = L.git(shared, 'merge', '--ff-only', '-q', top)
        if p.returncode or L.rev(shared, 'HEAD') != top:
            error = (p.stderr or p.stdout).strip()[-300:]
            raise L.Stop(t(
                'Could not fast-forward shared checkout {shared} to {top}. Check for unpushed commits on local {m}{error}',
                shared=shared, top=top[:8], m=m, error='\n' + error if error else '',
            ), 2)


def run(lead, fresh):
    log_dir = D.checked_path(L.state_dir(), D.DEPLOY_LOGS)
    os.makedirs(log_dir, exist_ok=True)
    log = os.path.join(log_dir, '%s-%s.log' % (lead['repo'], clock.local_time().strftime('%Y%m%d-%H%M%S')))     # 到秒：同一分钟重跑不盖掉上一份
    cmd = lead['cmd'].replace('{commit}', shlex.quote(lead['head'])).replace('{root}', shlex.quote(C.ROOT))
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
    """在 top 打上线标记。远端模式会推送，遇同名冲突时取远端并换名重试。"""
    shared = it['shared']
    for _ in range(TRIES):
        taken = set(L.git(shared, 'for-each-ref', '--format=%(refname:short)', 'refs/tags/deploy/').stdout.split())
        name = tag_name(stamp(), taken)
        p = L.git(shared, 'tag', name, top)
        if p.returncode:
            raise L.Stop(t(
                'Could not create deployment tag {name}: {error}',
                name=name, error=(p.stderr or p.stdout).strip()[-300:],
            ), 3)
        if not it['ref'].startswith(G.ORIGIN_HEADS):
            return name
        p = L.git(shared, 'push', '-q', 'origin', 'refs/tags/' + name)
        if p.returncode == 0:
            return name
        L.git(shared, 'tag', '-d', name)
        fetch(it)
    raise L.Stop(t(
        'Deployment tag push was rejected on all {TRIES:d} attempts: {error}',
        TRIES=TRIES, error=(p.stderr or p.stdout).strip()[-300:],
    ), 3)


def locks(g, what, minutes):
    """组里各仓库的合并锁，照 repos 的先后拿（同一组仓库谁先谁后都一样，不会互相锁死）。"""
    who = t('{what} (PID {pid:d}, started {date})', what=what, pid=os.getpid(), date=clock.local_time().strftime('%m-%d %H:%M'))
    order = [n for n, _ in C.REPOS]
    stack = contextlib.ExitStack()
    try:
        for it in sorted(g, key=lambda x: order.index(x['repo'])):
            stack.enter_context(L.Lock(it, who, minutes, kind='deploy'))
    except BaseException:
        stack.close()
        raise
    return stack


def look(it):
    """读主干头、上次上线和新提交数。"""
    it['head'] = L.rev(it['shared'], it['ref'])
    if it['head']:
        it['base_tag'], it['base'] = last(it['shared'], it['head'])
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
            if it['ref'].startswith(G.ORIGIN_HEADS):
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
                           if it['ref'].startswith(G.ORIGIN_HEADS) else 'Created local deployment tag for {repo}, {tag} ({it3})')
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


# ---------- 配上线方式 ----------

MODE_LABELS = {'auto': 'automatic', 'manual': 'manual', 'none': 'no deployment'}


def _show_mode():
    deployment = C.deploy_config()
    labels = {'run': MODE_LABELS['auto'], 'unset': 'unset', **MODE_LABELS}
    for repo, role in deployment['roles'].items():
        if role.startswith('with:'):
            label = t('automatic (follows {role})', role=role.removeprefix('with:'))
        else:
            label = t(labels[role])
        say(t('%s: %s') % (repo, label))
    if deployment['bad']:
        L.die(t('Invalid deployment configuration:\n') + '\n'.join(deployment['bad']))


def _mode_repo(repos, value):
    name = P.deploy_repo(repos, value)
    if name is None:
        L.die(t('Repository "{value}" not found. Use its name or label', value=value))
    return name


def _automatic_setting(args, repo, repos, current_roles):
    command = args.command
    if command is not None and not command.strip():
        L.die(t('Deployment command is empty. Supply it with --command <command>'))
    if args.follow is None:
        if command is None:
            L.die(t(
                'Automatic deployment requires --command <command> or --with <repository> to follow a repository with a command',
            ))
        if repo is not None:
            return command
        if len(repos) != 1:
            L.die(t(
                'For a project with several repositories, use --with <repository> to select the one that runs the default '
                'deployment command',
            ))
        lead = repos[0]['name']
    else:
        if repo is not None and command is not None:
            L.die(t('For a single repository setting, choose either --command or --with'))
        lead = _mode_repo(repos, args.follow)
    if lead == repo:
        L.die(t('Repository {repo} cannot follow itself. Configure its deployment command with --command <command>', repo=repo))
    if command is not None:
        next(r for r in repos if r['name'] == lead)['deploy'] = command
    elif current_roles.get(lead) != 'run':
        L.die(t(
            'Repository {lead} has no deployment command. Configure it first with pg deploy mode set auto --repo {quoted} '
            '--command <command>',
            lead=lead, quoted=shlex.quote(lead),
        ))
    return {'with': args.follow if args.follow is not None else lead}


def _mode_change(args, raw):
    if args.mode != 'auto' and (args.command is not None or args.follow is not None):
        L.die(t('--command and --with require auto mode'))
    before = json.dumps(raw, ensure_ascii=False, indent=2)
    cfg = C.defaults(raw, C.ROOT)
    repos = cfg['repos']
    current = C.deploy_config(cfg)
    repo = _mode_repo(repos, args.repo) if args.repo is not None else None
    if args.mode == 'auto':
        value = _automatic_setting(args, repo, repos, current['roles'])
    else:
        value = {'manual': True} if args.mode == 'manual' else True
    if repo is not None:
        next(r for r in repos if r['name'] == repo)['deploy'] = value
    else:
        raw['deploy'] = value
    if repo is not None or (args.mode == 'auto' and args.command is not None):
        raw['repos'] = repos

    deployment = C.deploy_config(C.defaults(raw, C.ROOT))
    problems = [p for p in deployment['bad'] if p not in current['bad']]
    if args.mode == 'manual':
        affected = [repo] if repo is not None else [r['name'] for r in repos if 'deploy' not in r]
        if any(deployment['roles'][name] != 'manual' for name in affected):
            problems = deployment['bad']
    if problems:
        L.die(t('Invalid deployment configuration:\n') + '\n'.join(problems))
    after = json.dumps(raw, ensure_ascii=False, indent=2)
    return repo, after + '\n' if after != before else None


def _set_mode(args):
    rc = 0
    project = C.MANAGED
    with W.Lock(W.Repo()):
        PF.recover(project)
        PF.require_idle(project)
        base = PF.verify_head(project)
        files = PF.tree(project, base)
        repo, after = _mode_change(args, json.loads(files['config.json']))
        if after is not None:
            rc = MP.outcome(MP.commit(project, base, files, {'config.json': after}, t('docs(plan): set deployment mode\n')))
    scope = t('Project default') if repo is None else t('Repository {repo} ', repo=repo)
    say(t('{scope} set to {MODE_LABELS}', scope=scope, MODE_LABELS=t(MODE_LABELS[args.mode])))
    return rc


def mode_parser():
    parser = argparse.ArgumentParser(prog='pg deploy mode', description=t('View or configure deployment mode.'))
    actions = parser.add_subparsers(dest='action', required=True)
    actions.add_parser('show', help=t('Show the effective deployment mode for each repository'))
    setter = actions.add_parser('set', help=t('Configure deployment mode'), allow_abbrev=False,
                                description=t(
                                    'Set the project default when no repository is specified. Repository settings take '
                                    'precedence.',
                                ))
    setter.add_argument('mode', choices=MODE_LABELS, help=t('auto for automatic, manual for manual, none for no deployment'))
    setter.add_argument('--repo', metavar=t('repository'), help=t('Name or label of the repository to configure'))
    setter.add_argument('--command', metavar=t('command'), help=t('Command for automatic deployment'))
    setter.add_argument('--with', dest='follow', metavar=t('repository'),
                        help=t(
                            'Repository that runs the automatic deployment command. Required when setting the default for '
                            'multiple repositories',
                        ))
    actions.add_parser('template', help=t('Print a blank template to complete and save as DEPLOY.md in the repository root'))
    return parser, actions.choices


def mode(argv, config):
    parser, _ = mode_parser()
    args = parser.parse_args(argv)
    try:
        if args.action == 'template':
            if config:
                C.load_config(config, read_only=True)
            lang = PS.project_language(C.CFG.get('language') if config else None)
            with using(lang):
                print(t('# Deployment instructions\n') + ''.join('\n## %s\n' % title for title in P.DEPLOY_SECTIONS[lang]),
                      end='')
            return
        if not config:
            L.die(t('Project configuration not found. Run from a registered project or use --config <path>'))
        C.load_config(config)
        if args.action == 'show':
            _show_mode()
        else:
            return _set_mode(args)
    except (OSError, ValueError) as e:
        L.die(t('Could not read or write project configuration ({e})', e=e))


# ---------- 入口 ----------

def items(deployment):
    """各自动仓库及分组，按配置先后。参与上线的仓库不在本机时停下。"""
    roles = deployment['roles']
    auto = {name for group in deployment['groups'] for name in group}
    its = {n: {'repo': n, 'shared': path, 'role': roles[n], 'cmd': C.repo_cfg(n).get('deploy'),
               'head': '', 'new': 0, 'tag': None, 'own': False, 'base': None, 'base_tag': None, 'merged': []}
           for n, path in C.REPOS if n in auto}
    missing = [n for n, it in its.items() if not it['shared'] or not os.path.isdir(it['shared'])]
    if missing:
        L.die(t('Cannot deploy: repository {items} is unavailable locally (repos[].path)', items=t(', ').join(missing)), 3)
    return list(its.values()), [[its[n] for n in group] for group in deployment['groups']]


def how(it):
    """上线完了那几行里一个仓库怎么上的。"""
    if not it['tag']:
        return t('no new commits, skipped')
    way = t('ran the deployment command') if it['role'] == 'run' else t('deployed with the command for {it}', it=it['role'][len('with:'):])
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
        remotes = [it['repo'] for it in g if it['ref'].startswith(G.ORIGIN_HEADS)]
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
            t('Create deploy/YYYYMMDD-HHMMZ tags for {names}. Reuse tags made by the deployment command for '
              'the same commit. Add -2 if the minute is taken', names=names),
        ])
        pushed = [it['repo'] for it in fresh if it['ref'].startswith(G.ORIGIN_HEADS)]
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
    """给指定仓库的主干提交打上线标记并收口。默认标记主仓库，远端模式会推送标签。"""
    name = next((n for n, _ in C.REPOS if repo in (n, C.LABELS.get(n))), None) if repo else C.primary()
    if not name:
        L.die(t('Repository "{repo}" not found. Use the name or label from repos', repo=repo), 2)
    if roles[name] == 'none':
        say(t('{name} has deployment disabled', name=name))
        return 0
    shared = dict(C.REPOS)[name]
    if not shared or not os.path.isdir(shared):
        L.die(t('Cannot tag deployment: repository {name} is unavailable locally (repos[].path)', name=name), 3)
    it = {'repo': name, 'shared': shared}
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
                message = ('would receive a pushed deploy/YYYYMMDD-HHMMZ tag' if it['ref'].startswith(G.ORIGIN_HEADS)
                           else 'would receive a local deploy/YYYYMMDD-HHMMZ tag')
                say(t(
                    'pg deploy --mark --dry-run previews commit {sha} in {name}, which {value}. Planned close-out uses pg plan tidy',
                    name=name, sha=sha[:8], value=t('already has deployment tag {have}', have=have[-1]) if have else t(message),
                ))
                return 0
            base_tag, base = last(shared, sha)
            if have:
                say(t('Commit {sha} in {name} already has deployment tag {have}', name=name, sha=sha[:8], have=have[-1]))
            else:
                tag = put_tag(it, sha)
                message = ('Created and pushed deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})'
                           if it['ref'].startswith(G.ORIGIN_HEADS) else
                           'Created local deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})')
                say(t(message, name=name, sha=sha[:8], tag=tag, base_tag=base_tag or t('none')))
            merged = branches(it, base, sha) if base != sha else []
    except L.Stop as e:
        L.die(e.msg, e.code)
    rc, ids = W.auto_tidy()
    say_steps(ids, [(name, b) for b in merged], layout_now(), roles)
    return finish(rc)


def opts(args):
    """-> (dry, --mark 的提交, --repo)。不认的停下。"""
    dry, commit, repo, rest = False, None, None, list(args)
    while rest:
        a = rest.pop(0)
        if a == '--dry-run':
            dry = True
        elif a in ('--mark', '--repo') and rest and not rest[0].startswith('-'):
            commit, repo = (rest.pop(0), repo) if a == '--mark' else (commit, rest.pop(0))
        else:
            L.die(t(USAGE))
    if repo and not commit:
        L.die(t(USAGE))
    return dry, commit, repo


def main(args):
    if '-h' in args or '--help' in args:
        print(help_text())
        return 0
    dry, commit, repo = opts(args)
    if not dry:
        W.fetch(W.Repo())
    deployment = C.deploy_config()
    if deployment['no_deploy']:
        say(t('This project has deployment disabled'))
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
        return 0
    rc, ids = W.auto_tidy()
    say(t('Deployment complete:'))
    for it in its:
        say(t('  %s: %s') % (it['repo'], how(it)))
    say_steps(ids, [(it['repo'], b) for it in shipped for b in it['merged']], layout_now(), roles)
    return finish(rc)
