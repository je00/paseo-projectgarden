"""Deployment markers and release targets derived from configuration and Git history."""
from bisect import bisect_left
from contextlib import contextmanager
from contextvars import ContextVar
import datetime
from pathlib import Path
import re

from . import clock
from . import data_paths
from . import githistory as G
from . import oscompat as OS
from . import planindex
from . import reviewpatch as R
from .parse import cells, release_problems
from .i18n import translator

t = translator(__name__)


def split(paths):
    """段的 paths -> (正着列的, 排除的（去掉开头的 !）)。"""
    return [p for p in paths if not p.startswith('!')], [p[1:] for p in paths if p.startswith('!')]


def bad_paths(paths):
    """不认的写法（原样）：同 review_paths（reviews.bad_paths），! 开头的照它后面那段认。"""
    if not isinstance(paths, list):
        return [paths]
    return [p for p in paths if R.bad_paths([p[1:] if isinstance(p, str) and p.startswith('!') else p])]


def specs(paths):
    """git 的路径写法：正着列的同 review_paths，排除的加 exclude；只有排除的，git 当整个仓库减掉它们。"""
    pos, neg = split(paths)
    return R.specs(pos) + [':(top,glob,exclude)' + R.norm(p) for p in neg]


def shiplog(text):
    # 部署记录（可省）：「## 日期」下每行：部署时间、提交、带了哪些步。部署以 deploy/* 标记为准（下面并进来），
    # 记录只给同一个提交补说明；打标记之前的部署、没有标记时的现网才用它
    deploys, year, day = [], None, None
    for l in text.split('\n'):
        h = re.match(r'^## (\d{4})-(\d{2})-(\d{2})', l)
        if h:
            year, day = int(h.group(1)), (int(h.group(2)), int(h.group(3)))
            continue
        if not (day and l.startswith('|')) or re.match(r'^\|\s*-', l):
            continue
        c = cells(l)
        t = re.match(r'^(?:(\d{1,2})-(\d{1,2})\s+)?(\d{1,2}):(\d)([\dx])', c[0]) if len(c) >= 3 else None
        sha = re.match(r'^`?([0-9a-f]{7,40})', c[1]) if t else None
        if not sha:
            continue
        mon, dd = (int(t.group(1)), int(t.group(2))) if t.group(1) else day
        ts = clock.wall_timestamp(datetime.datetime(
            year, mon, dd, int(t.group(3)), int(t.group(4) + t.group(5).replace('x', '0'))))
        deploys.append((ts, sha.group(1), c[2][:300]))
    deploys.sort()

    return deploys


def scope(config, repo):
    return repo.get('deploy_scope', config.get('deploy_scope'))


def release(config, repo):
    setting = repo.get('release', config.get('release', {'mode': 'none'}))
    targets = setting.get('targets', [{'name': 'default', 'tag_prefix': 'v'}])
    primary = next((r for r in targets if r.get('primary')), targets[0])
    return dict(setting, targets=[dict(r, primary=r is primary) for r in targets])


def guide_problems(directory, setting):
    if setting['mode'] != 'manual':
        return []
    try:
        text = (Path(directory) / 'RELEASE.md').read_text(encoding='utf-8') if directory else None
    except FileNotFoundError:
        return [t('Missing RELEASE.md at the repository root. Run pg release mode template to generate one')]
    except (OSError, UnicodeError):
        text = None
    return release_problems(text)


def release_flags(config):
    modes = {release(config, repo)['mode'] for repo in config['repos']} - {'none'}
    return {'no_release': not modes, 'release_auto': modes == {'auto'}}


def protected(config):
    return {(row.get('name') if row is not config else None, key): row[key]
            for row in [config, *config.get('repos', ())] for key in ('deploy_scope', 'release') if key in row}


def validate(config):
    for row in [config, *config.get('repos', ())]:
        if 'deploy_scope' in row and row['deploy_scope'] not in ('local', 'shared'):
            raise ValueError(t('deploy_scope must be local or shared'))
        if 'release' in row:
            validate_release(row['release'])


def validate_release(setting):
    if (not isinstance(setting, dict) or setting.keys() - {'mode', 'command', 'targets'}
            or setting.get('mode') not in ('none', 'auto', 'manual')):
        raise ValueError(t('Specify release.mode as none, auto or manual and only use command and targets with it'))
    if setting['mode'] == 'auto':
        if not isinstance(setting.get('command'), str) or not setting['command'].strip() or '\0' in setting['command']:
            raise ValueError(t('Automatic release requires --command <command>'))
    elif 'command' in setting:
        raise ValueError(t('Only automatic release accepts --command'))
    if 'targets' not in setting:
        return
    targets = setting['targets']
    if not isinstance(targets, list) or not targets:
        raise ValueError(t('release.targets must be a nonempty list'))
    names, prefixes = set(), set()
    for row in targets:
        if (not isinstance(row, dict) or row.keys() - {'name', 'tag_prefix', 'primary', 'paths'}
                or not isinstance(row.get('primary', False), bool)):
            raise ValueError(t('Use name, tag_prefix, optional paths and an optional primary flag per target'))
        name, prefix = row.get('name'), row.get('tag_prefix')
        if not isinstance(name, str) or not name.strip() or name in names or re.search(r'[\x00-\x1f]', name):
            raise ValueError(t('Release targets need unique nonempty names'))
        if (not isinstance(prefix, str) or not prefix or prefix.startswith(('deploy/', '/'))
                or re.search(r'[\s\x00-\x1f\x7f~^:?*\[\\]|\.\.|@\{|//|(?:^|/)\.|\.lock/', prefix)):
            raise ValueError(t('Invalid release tag prefix for {name}', name=name))
        for other in prefixes:
            shorter, longer = sorted([other, prefix], key=len)
            if shorter == longer or (longer.startswith(shorter) and longer[len(shorter)].isdigit()):
                raise ValueError(t('Release tag prefixes overlap: {first}, {second}', first=shorter, second=longer))
        if 'paths' in row and (not row['paths'] or bad_paths(row['paths']) or any('\0' in p for p in row['paths'])):
            raise ValueError(t('Invalid paths for {name}. Use check section paths and ! exclusions', name=name))
        names.add(name)
        prefixes.add(prefix)
    if sum(row.get('primary', False) for row in targets) > 1:
        raise ValueError(t('Select only one primary release target per repository'))


def version(tag, prefix):
    suffix = tag[len(prefix):]
    if tag.startswith(prefix) and re.fullmatch(r'[0-9]+(?:\.[0-9]+)*(?:\+[0-9A-Za-z.-]+)?', suffix):
        return 'v' + suffix


def _release(repo, target, tag=None, at=None):
    return dict(repo=repo, target=target['name'], primary=target.get('primary', False), tag=tag,
                version=version(tag, target['tag_prefix']) if tag else None, at=at)


def release_index(repo, targets, affected, tags, positions):
    """First version covering each merge, in first-parent order. Missing tags remain pending."""
    index = {}
    for target in targets:
        marks = sorted((positions[sha], at, tag) for tag, sha, at in tags
                       if sha in positions and version(tag, target['tag_prefix']))
        for merge in affected[target['name']]:
            i = bisect_left(marks, (positions[merge],))
            item = _release(repo, target)
            if i < len(marks):
                _, at, tag = marks[i]
                item = _release(repo, target, tag, at)
            index.setdefault(merge, []).append(item)
    return index


def _history(directory, *args, stdin=None):
    result = R.git(directory, *args, stdin=stdin)
    if result.returncode:
        raise ValueError(t('Cannot determine release history: {error}', error=result.stderr.strip()))
    return result.stdout.splitlines()


_release_view = ContextVar('release_view', default=None)


@contextmanager
def release_view(tags_by_repo):
    """Restrict inventory and nested plan tidy to main and the verified tag commits.

    A None entry permits local tags for offline inventory only. Unverified repositories
    default to no tags. Ordinary board queries and standalone tidy keep their normal view.
    """
    token = _release_view.set(tags_by_repo)
    try:
        yield
    finally:
        _release_view.reset(token)


def _versions(sources, targets, positions, *, merged=None, verified=None):
    """Use the checkout's tags first, then fill gaps from the refreshed mirror without writing refs."""
    fmt = '%(refname:strip=2)%00%(objectname)%00%(*objectname)%00%(creatordate:unix)%00%(objecttype)%00%(*objecttype)'
    tags = {}
    flags = ['--merged=' + merged] if merged else []
    for source in sources:
        other = set()
        for line in _history(source, 'for-each-ref', *flags, '--format=' + fmt, 'refs/tags/'):
            tag, sha, peeled, stamp, kind, obj = line.split('\0')
            if tag in tags or (obj or kind) != 'commit' or not stamp:
                continue
            if any(version(tag, target['tag_prefix']) for target in targets):
                sha = peeled or sha
                if verified is not None and verified.get(tag) != sha:
                    continue
                tags[tag] = tag, sha, int(stamp)
                if sha not in positions:
                    other.add(sha)
        # A maintenance branch or a newer mirror may contain versions beyond our main.
        # Traverse those tips together where their objects exist, retaining main's ranks.
        if other:
            history = _history(source, 'rev-list', '--parents', '--topo-order', '--reverse', '--stdin',
                               stdin=''.join(sha + '\n' for sha in other))
            for line in history:
                sha, *parents = line.split()
                if sha not in positions:
                    positions[sha] = max((positions.get(p, -1) for p in parents), default=-1)
    return list(tags.values())


def release_facts(name, setting, directory, main, merges, empty, *, tag_sources=()):
    if setting['mode'] == 'none':
        return {}
    targets = setting['targets']
    facts = dict(targets=targets, release_by_merge={}, versions=[])
    if not main:
        return facts
    positions = {sha: i for i, sha in enumerate(_history(directory, 'rev-list', '--first-parent', '--reverse', main))}
    view = _release_view.get()
    tags = _versions(tag_sources or (directory,), targets, positions,
                     merged=main if view is not None else None, verified=view.get(name, {}) if view is not None else None)
    changed = set(merges.values()) - empty.keys()
    affected = {}
    for target in targets:
        paths = target.get('paths')
        # Limit revision simplification to the first parent, including deleted and renamed paths.
        hit = _history(directory, 'rev-list', '--first-parent', main, '--', *specs(paths)) if paths else changed
        affected[target['name']] = changed.intersection(hit)
    facts['release_by_merge'] = release_index(name, targets, affected, tags, positions)
    facts['versions'] = [dict(_release(name, target, tag, at), commit=sha)
                         for tag, sha, at in sorted(tags, key=lambda x: (positions[x[1]], x[2], x[0]))
                         for target in targets if version(tag, target['tag_prefix'])]
    return facts


def _ordered(items, repos):
    """Latest per package. Retain repository and target order even when steps arrive out of order."""
    if not items:
        return []
    order = {(name, target['name']): i for i, (name, target) in enumerate(
        (name, target) for name, repo in repos.items() for target in repo.get('targets', ()))}
    ranks = {(name, v['tag']): i for name, repo in repos.items() for i, v in enumerate(repo.get('versions', ()))}

    def rank(item):
        if not item['tag']:
            return float('inf')  # a later step for this target still needs a tag
        return ranks.get((item['repo'], item['tag']), item['at'])

    by_target = {}
    for item in items:
        key = item['repo'], item['target']
        old = by_target.get(key)
        if old is None or rank(item) > rank(old):
            by_target[key] = item
    return [by_target[k] for k in sorted(by_target, key=lambda k: order.get(k, len(order)))]


def summary(steps, repos):
    items = _ordered([v for step in steps for v in step.get('releases', ())], repos)
    complete = items and all(v['tag'] for v in items) and all(s.get('state', 'live') == 'live' for s in steps)
    primary = next((v for v in items if v['primary']), items[0] if items else None)
    return dict(releases=items, version=primary['version'] if complete else None,
                released_on=clock.local_date(max(v['at'] for v in items)).isoformat() if complete else None)


def step_fields(branches, repos, cell, *, plan_only):
    pending = set()
    items = []
    needs_release = False
    for name, branch in branches:
        rp = repos.get(name, {})
        sha = rp.get('merge_of', {}).get(branch)
        if not sha:
            needs_release |= bool(rp.get('targets')) and not plan_only
            continue
        affected = rp.get('release_by_merge', {}).get(sha, ())
        items.extend(affected)
        needs_release |= bool(affected)
        if wait := G.awaiting(rp, branch):
            pending.add(wait)
    awaiting = None
    if cell in ('merged', 'deployed'):
        awaiting = 'release' if pending == {'release'} or cell == 'deployed' else 'deploy'
    return dict(no_release=not needs_release, awaiting=awaiting, releases=_ordered(items, repos))


def release_history(data):
    steps = {}
    for group in data.get('groups', []) + data.get('done_groups', []):
        for row in group['rows']:
            for v in row.get('releases', ()):
                steps.setdefault((v['repo'], v['tag']), []).append(row['step'])
    records = [dict(v, steps=sorted(steps.get((name, v['tag']), [])))
               for name, repo in data.get('repos', {}).items() for v in repo.get('versions', ())]
    return sorted(records, key=lambda v: -v['at'])


def deployment_facts(dirp, role, tags, deploys):
    stamp, dsha = tags[-1] if tags and role != 'none' else (None, None)
    dts = int(stamp) if stamp is not None else None
    deployed = set(G.git(dirp, 'rev-list', '--first-parent', dsha).split()) if dsha else set()
    if not dsha and deploys and role != 'none':
        dsha, dts = G.git(dirp, 'rev-parse', '-q', '--verify', deploys[-1][1]).strip() or None, deploys[-1][0]
    return dict(deploy=dsha, deploy_ts=dts, deployed=deployed)


def cached_markers(directory, main, other):
    """Only import display facts whose deployment commits exist on the selected main."""
    records = list(G.markers(other))
    if not records:
        return []
    known = set(G.git(directory, 'rev-list', '--first-parent', main).split())
    return [entry for entry in records if entry[2] in known]


def read_markers(directory):
    try:
        return planindex.read_json_object(data_paths.checked_path(directory, 'deploys.json'))
    except FileNotFoundError:
        return {}


def save_markers(directory, repo, records):
    path = data_paths.checked_path(directory, 'deploys.json')
    path.parent.mkdir(parents=True, exist_ok=True)
    with OS.open_lock(data_paths.checked_path(directory, 'deploys.lock')) as lock:
        OS.lock_file(lock)
        data = read_markers(directory)
        markers = {ref: (at, sha) for ref, at, sha in data.get(repo, ())}
        for ref, at, sha in records:
            markers.setdefault(ref, (at, sha))
        data[repo] = [(ref, at, sha) for ref, (at, sha) in markers.items()]
        planindex.write_json(path, data)


def marker_specs(deploy_scope):
    if deploy_scope == 'local':
        return []
    specs = ['+refs/tags/deploy/*:refs/tags/deploy/*']
    if deploy_scope == 'shared':
        specs.append('refs/pg/deploy/*:refs/pg/deploy/*')
    return specs


def version_specs(config, repo):
    setting = release(config, repo)
    if setting['mode'] == 'none':
        return []
    # Never prune or force local version tags. A conflict doesn't prevent Git fetching other versions.
    refs = ['refs/tags/' + target['tag_prefix'] + '*' for target in setting['targets']]
    return [ref + ':' + ref for ref in refs] + ['^refs/tags/deploy/*']
