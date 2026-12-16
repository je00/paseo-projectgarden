"""Release inventory derived from formal refs and target-specific commit messages."""
import re

from . import commitmsg, delivery

BREAKING = re.compile(r'^BREAKING(?: |-)CHANGE:', re.MULTILINE)


def target_for(tag, targets):
    return next((r['name'] for r in targets if delivery.version(tag, r['tag_prefix'])), None)


def remote_tags(lines, targets):
    """Git ls-remote lists an annotated tag object and a separate peeled ref."""
    tags = {}
    for line in lines:
        sha, _, ref = line.partition('\t')
        name = ref.removeprefix('refs/tags/').removesuffix('^{}')
        if ref.startswith('refs/tags/') and target_for(name, targets) and (name not in tags or ref.endswith('^{}')):
            tags[name] = sha
    return tags


def entry(sha, subject, body, refs, links):
    match = commitmsg.SUBJECT.match(subject)
    kind, scope, bang = match.groups('') if match else ('', '', '')
    step = next((links[s.strip()] for s in refs.split(',') if s.strip() in links), {})
    return dict(type=kind, scope=scope[1:-1], subject=subject, breaking=bool(bang or BREAKING.search(body)),
                commit=sha, step=step.get('step'), req=step.get('req'))


def next_version(current, bump):
    match = re.fullmatch(r'v([0-9]+)\.([0-9]+)\.([0-9]+)', (current or '').partition('+')[0])
    if not bump or not match:
        return None
    major, minor, patch = map(int, match.groups())
    if bump == 'major' and major:
        return f'{major + 1}.0.0'
    if bump in ('major', 'minor'):
        return f'{major}.{minor + 1}.0'
    return f'{major}.{minor}.{patch + 1}'


def summary(current, changed, entries):
    def rank(item):
        return 0 if item['breaking'] else {'feat': 1, 'fix': 2}.get(item['type'], 3)

    draft = sorted(entries, key=rank)
    breaking = [d['subject'] for d in draft if d['breaking']]
    bump = None
    if changed:
        bump = 'major' if breaking else 'minor' if any(d['type'] == 'feat' for d in draft) else 'patch'
    return dict(changed=changed, commits=len(draft), untyped=sum(not d['type'] for d in draft),
                breaking=breaking, bump=bump, next=next_version(current, bump), draft=draft)
