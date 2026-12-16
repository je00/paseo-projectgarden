"""Inventory release targets and verify publication against origin."""
import argparse
import json
import os
import subprocess

from . import clock, data_paths
from . import core as C
from . import delivery as D
from . import deploy, deploymode, githistory, gitrefs
from . import land as L
from . import planwrite as W
from . import releasefacts as F
from .i18n import translator
from .progress import run_logged, say, tail

t = translator(__name__)


def status_parser():
    parser = argparse.ArgumentParser(prog='pg release status', allow_abbrev=False,
                                     description=t('List pending changes and suggested versions by release target.'))
    parser.add_argument('--json', action='store_true', help=t('Print the inventory as JSON'))
    return parser


def run_parser():
    parser = argparse.ArgumentParser(prog='pg release', allow_abbrev=False,
                                     description=t('Run one automatic release or verify a published tag and archive completed steps.'))
    parser.add_argument('--repo', help=t('Select a repository by name or label'))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--dry-run', action='store_true', help=t('Preview the command and targets without publishing'))
    mode.add_argument('--mark', metavar='TAG', help=t('Verify a formal version tag already on origin'))
    parser.add_argument('--target', help=t('Check that the marked tag belongs to this target'))
    return parser


def configured(repo=None):
    selected = deploymode.mode_repo(C.CFG['repos'], repo) if repo is not None else None
    items = []
    for name, path in C.REPOS:
        setting = D.release(C.CFG, C.repo_cfg(name))
        if setting['mode'] != 'none' and (selected is None or name == selected):
            items.append(dict(repo=name, shared=path, **setting))
    if not items:
        raise L.Stop(t('Release is disabled. Check pg release mode show'), 2)
    return items


def git(it, *args, stdin=None):
    try:
        p = W.git(it['shared'], *args, input=stdin, timeout=120, env=dict(os.environ, GIT_TERMINAL_PROMPT='0'))
    except (OSError, subprocess.TimeoutExpired) as e:
        raise L.Stop(str(e), 3) from e
    if p.returncode:
        raise L.Stop(t('Git {command} failed in {repo}: {error}', command=args[0], repo=it['repo'],
                       error=p.stderr.strip()[-500:]), 3)
    return p.stdout


def remote(it):
    return F.remote_tags(git(it, 'ls-remote', '--tags', 'origin').splitlines(), it['targets'])


def fetch(it, tags):
    """Fetch remote main and formal versions, never overwriting a local tag."""
    branch = L.main_name()
    tracking = gitrefs.ORIGIN_HEADS + branch
    refs = [f'+refs/heads/{branch}:{tracking}']
    scope = D.scope(C.CFG, C.repo_cfg(it['repo']))
    refs.extend(spec.lstrip('+') for spec in D.marker_specs(scope))
    local = git(it, 'for-each-ref', '--format=%(refname:strip=2)%00%(objectname)%00%(*objectname)', 'refs/tags/')
    have = {}
    for line in local.splitlines():
        name, sha, peeled = line.split('\0')
        have[name] = peeled or sha
    for name, sha in tags.items():
        if name not in have:
            refs.append(f'refs/tags/{name}:refs/tags/{name}')
        elif have[name] != sha:
            raise L.Stop(t('Tag {tag} differs. Local {local}, origin {remote}. Resolve the conflict before retrying',
                           tag=name, local=have[name], remote=sha), 2)
    git(it, 'fetch', '-q', '--no-tags', '--stdin', 'origin', stdin=''.join(ref + '\n' for ref in refs))
    return git(it, 'rev-parse', '--verify', tracking + '^{commit}').strip()


def refresh(it, *, offline=False):
    """Only inventory and preview may fall back to the existing checkout."""
    if not it['shared'] or not os.path.isdir(it['shared']):
        raise L.Stop(t('Repository {repo} is unavailable locally', repo=it['repo']), 3)
    try:
        tags = remote(it)
        fetch(it, tags)
        return tags
    except L.Stop:
        if not offline:
            raise
        return None


def step_links(plan, repos):
    links, pending = {}, {}
    for step in plan.steps.values():
        req = step['req']
        row = dict(step=step['name'], name=step['title'], req=req, req_name=plan.reqs.get(req, {}).get('title'))
        links.update(dict.fromkeys(C.step_refs(step), row))
        if step['in_done']:
            continue
        fields = D.step_fields(C.layout_branches(step), repos, 'merged', plan_only=False)
        for release in fields['releases']:
            if not release['tag']:
                key = release['repo'], release['target']
                pending.setdefault(key, []).append(dict(row, awaiting=fields['awaiting']))
    return links, pending


def target_status(it, target, facts, links, pending):
    name = target['name']
    latest = next((v for v in reversed(facts['versions']) if v['target'] == name), {})
    base, main = latest.get('commit'), facts['head']
    # Explicit whole-tree pathspec also filters empty commits in single-package repositories.
    paths = D.specs(target.get('paths', ['**']))
    revs = [f'{base}..{main}' if base else main, '--', *paths]
    changed = bool(git(it, 'rev-list', '-1', '--first-parent', *revs))
    entries = []
    if changed:
        fmt = '%H%x00%s%x00%b%x00%(trailers:key=Step,valueonly,separator=%x2C)'
        data = git(it, 'log', '--no-merges', '--no-show-signature', '--no-notes', '-z', '--format=' + fmt, *revs)
        fields = iter(data.split('\0')[:-1])
        entries = [F.entry(*row, links) for row in zip(fields, fields, fields, fields)]
    return dict(target=name, primary=target['primary'], current=latest.get('version'), tag=latest.get('tag'),
                base=base, steps=pending.get((it['repo'], name), []), **F.summary(latest.get('version'), changed, entries))


def inventory(items, tags):
    with D.release_view(tags):
        repos = C.git_repos(use_mirror=False, wts=(), plan_only=True)
    links, pending = step_links(deploy.layout_now(), repos)
    rows = []
    for it in items:
        name = it['repo']
        facts = repos[name]
        if not facts['head']:
            raise L.Stop(t('Cannot read main history in {repo}', repo=name), 3)
        targets = [target_status(it, target, facts, links, pending) for target in it['targets']]
        rows.append(dict(repo=name, mode=it['mode'], main=facts['head'], stale=tags[name] is None,
                         guide_problems=D.guide_problems(it['shared'], it), targets=targets))
    return rows


def show(row, *, draft=True):
    say(f"{row['repo']} ({row['mode']}) · {row['main'][:12]}")
    if row['stale']:
        say(t('Refresh failed. Using local main and version tags, which may be stale'))
    for error in row['guide_problems']:
        say('  RELEASE.md: ' + error)
    undeployed = {}
    for item in row['targets']:
        version = item['tag'] or t('no version')
        if item['base']:
            version += ' · ' + item['base'][:12]
        action = t('skip')
        if item['changed']:
            action = t('{count} commits ({untyped} untyped) · {bump} · {version}', count=item['commits'],
                       untyped=item['untyped'], bump=item['bump'], version=item['next'] or t('choose a version'))
        say(f"  {item['target']} · {version} → {action}")
        for step in item['steps']:
            label = ' / '.join(filter(None, (step['req_name'], step['name'])))
            say('    ' + label)
            if step['awaiting'] == 'deploy':
                undeployed[step['step']] = label
        if draft:
            for commit in item['draft']:
                marker = t('BREAKING') + ' · ' if commit['breaking'] else ''
                say(f"    {commit['commit'][:8]} · {marker}{commit['subject']}")
    if undeployed:
        say(t('Not yet verified by deployment: {steps}', steps=', '.join(undeployed.values())))
    say(t('Suggested versions only. Check the versions in package manifests first'))


def status(argv):
    args = status_parser().parse_args(argv)
    items = configured()
    rows = inventory(items, {it['repo']: refresh(it, offline=True) for it in items})
    if args.json:
        print(json.dumps(dict(repos=rows), ensure_ascii=False, indent=2))
    else:
        for row in rows:
            show(row)


def select(args):
    if args.target is not None and args.mark is None:
        raise L.Stop(t('--target requires --mark <tag>'), 2)
    items = configured(args.repo)
    if args.mark is not None:
        items = [it for it in items if F.target_for(args.mark, it['targets'])]
        if not items:
            raise L.Stop(t('{tag} is not a formal version tag for any enabled target', tag=args.mark), 2)
    if len(items) > 1:
        raise L.Stop(t('Multiple repositories match. Select one with --repo: {repos}',
                       repos=', '.join(it['repo'] for it in items)), 2)
    it = items[0]
    if args.target is not None and F.target_for(args.mark, it['targets']) != args.target:
        raise L.Stop(t('Tag {tag} does not belong to target {target}', tag=args.mark, target=args.target), 2)
    if args.mark is None and it['mode'] == 'manual':
        raise L.Stop(t('Follow RELEASE.md in {repo}, then run pg release --mark <tag>', repo=it['repo']), 2)
    return it


def verify(it, tags, names, head, *, marking=False):
    chain = set(git(it, 'rev-list', '--first-parent', head).splitlines())
    for name in names:
        sha = tags.get(name)
        if not sha:
            raise L.Stop(t('Tag {tag} is missing from origin', tag=name), 2)
        local = L.rev(it['shared'], 'refs/tags/' + name)
        if local != sha:
            raise L.Stop(t('Tag {tag} differs. Local {local}, origin {remote}. Resolve the conflict before retrying',
                           tag=name, local=local, remote=sha), 2)
        if sha not in chain:
            if not githistory.is_ancestor(it['shared'], sha, head):
                raise L.Stop(t('Tag {tag} points outside origin/{main}. Push the commit to main before marking it',
                               tag=name, main=L.main_name()), 2 if marking else 1)
            say(t('Tag {tag} is off the first-parent chain. Its merge may still await release', tag=name))
        say(t('Verified {repo} · {tag} ({commit}) on origin', repo=it['repo'], tag=name, commit=sha[:12]))


def close(it, tags):
    # A step can span repositories. Never let an unpushed tag in a sibling close it.
    snapshots = {it['repo']: tags}
    for other in configured():
        if other['repo'] != it['repo']:
            snapshots[other['repo']] = refresh(other)
    with D.release_view(snapshots):
        try:
            rc, moved = W.auto_tidy()
        except (OSError, ValueError, subprocess.TimeoutExpired) as error:
            say(str(error))
            rc = 1
    if rc:
        raise L.Stop(t('Versions verified, but archival failed. Fix the issue and rerun pg plan tidy'))
    if moved:
        plan = deploy.layout_now()
        say(t('Archived steps: {steps}', steps=', '.join(plan.steps[name]['title'] for name in moved)))


def run_command(it, command, before):
    directory = data_paths.checked_path(L.state_dir(), data_paths.RELEASE_LOGS)
    directory.mkdir(parents=True, exist_ok=True)
    stamp = clock.local_time().strftime('%Y%m%d-%H%M%S-%f')
    log = data_paths.checked_path(directory, f"{it['repo']}-{stamp}.log")
    say(t('Run {command} in {path} (log {log})', command=command, path=it['shared'], log=log))
    try:
        rc = run_logged(command, log, t('Release command'), shell=True, cwd=it['shared'])
    except OSError as error:
        raise L.Stop(t('Cannot run the release command. Log {log}: {error}', log=log, error=error)) from error
    if git(it, 'status', '--porcelain'):
        say(t('The shared checkout has uncommitted changes. Check and clean up {path}', path=it['shared']))
    if rc:
        message = t('Release command failed (exit {code}). Nothing archived. Log {log}\n{tail}',
                    code=rc, log=log, tail=tail(log))
        try:
            published = sorted(remote(it).keys() - before.keys())
            if published:
                message += '\n' + t('New remote tags: {tags}. Check the result, then run pg release --mark <tag>',
                                     tags=', '.join(published))
        except L.Stop as error:
            message += '\n' + error.msg
        raise L.Stop(message)


def automatic(it, *, dry):
    before = refresh(it, offline=dry)
    row, = inventory([it], {it['repo']: before})
    head = row['main']
    command = deploy.command_line(it['command'], head)
    show(row, draft=False)
    if dry:
        say(t('Would run {command} in {path}', command=command, path=it['shared']))
        return
    deploy.ready(it, head, command='pg release')
    changed = [item['target'] for item in row['targets'] if item['changed']]
    if not changed:
        return
    run_command(it, command, before)
    after = remote(it)
    head = fetch(it, after)
    new = sorted(after.keys() - before.keys())
    if not new:
        raise L.Stop(t('No new formal tag on origin. Push the tag or wait for publication, then run pg release --mark <tag>'))
    verify(it, after, new, head)
    released = {F.target_for(tag, it['targets']) for tag in new}
    for target in changed:
        if target not in released:
            say(t('Still missing a new version tag: {target}', target=target))
    close(it, after)


def main(argv):
    try:
        if argv[:1] == ['status']:
            return status(argv[1:])
        args = run_parser().parse_args(argv)
        it = select(args)
        if args.dry_run:
            return automatic(it, dry=True)
        minutes = float(C.CFG.get('land_wait_minutes', 30))
        with deploy.locks([it], t('Release'), minutes, kind='release'):
            if args.mark is None:
                return automatic(it, dry=False)
            tags = remote(it)
            head = fetch(it, tags)
            verify(it, tags, [args.mark], head, marking=True)
            close(it, tags)
    except subprocess.TimeoutExpired as error:
        raise L.Stop(str(error), 3) from error
