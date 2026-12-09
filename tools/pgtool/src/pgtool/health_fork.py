# -*- coding: utf-8 -*-
"""计算代码健康的主干分叉点和需要说明理由的提交。"""
import json
import re
import subprocess

from . import gitrefs as GR
from .health_compare import SHOWN, loosened
from .health_config import STANDARD_METRICS
from .i18n import translator


t = translator(__name__)


def git(root, *args):
    p = subprocess.run(['git', '-C', root] + list(args), capture_output=True, encoding='utf-8', errors='replace')
    if p.returncode:
        raise RuntimeError(t('git %s: %s') % (' '.join(args), (p.stderr or p.stdout).strip()[-300:]))
    return p.stdout


def resolves(root, ref):
    return subprocess.run(['git', '-C', root, 'rev-parse', '--verify', '-q', ref + '^{commit}'], capture_output=True).returncode == 0


def fork_point(root, ref, branch=GR.DEFAULT_BRANCH, *, label=None):
    """返回分叉点、主干引用和找不到时的原因。"""
    revision = ref or GR.main_ref(root, branch)
    label = label or ref or GR.short_ref(revision)
    if not resolves(root, revision):
        return None, label, t('No main branch reference: {items}', items=label)
    p = subprocess.run(['git', '-C', root, 'merge-base', 'HEAD', revision], capture_output=True, text=True)
    if p.returncode:
        return None, label, t('{label} and HEAD have no common ancestor', label=label)
    return p.stdout.strip(), label, ''


def changed_files(root, mb):
    """分叉点以来改到的文件：提交了的、没提交的、新加的，改名的两头都算。"""
    out = subprocess.run(['git', '-C', root, 'diff', '--name-only', '--no-renames', '-z', mb], capture_output=True, check=True).stdout
    out += b'\0' + subprocess.run(['git', '-C', root, 'ls-files', '-z', '--others', '--exclude-standard'],
                                  capture_output=True, check=True).stdout
    return sorted({r.decode('utf-8', 'surrogateescape') for r in out.split(b'\0') if r})


def json_at(root, rev, path):
    """某个提交上的 JSON 对象。该版本没有文件时返回空对象。"""
    p = subprocess.run(['git', '-C', root, 'show', '%s:%s' % (rev, path)], capture_output=True)
    if p.returncode:
        return {}
    data = json.loads(p.stdout.decode('utf-8'))
    if not isinstance(data, dict):
        raise ValueError(t('Expected a JSON object'))
    return data


def unexplained(root, mb, path, name):
    reason = re.compile(r'^%s-baseline: \S' % re.escape(name), re.M)
    for sha in git(root, 'rev-list', '--reverse', '--full-history', '%s..HEAD' % mb, '--', path).split():
        msg = git(root, 'log', '-1', '--format=%B', sha)
        if not reason.search(msg):
            parents = git(root, 'rev-list', '--parents', '-n', '1', sha).split()[1:]
            yield sha, parents, (msg.splitlines() or [''])[0]


def baseline_reasons(root, group, metrics, levels, mb, res):
    name, path = group['name'], group['baseline']
    for sha, parents, subject in unexplained(root, mb, path, name):
        try:
            older = [json_at(root, p, path) for p in parents] or [{}]
            newer = json_at(root, sha, path)
        except ValueError as e:
            res['notes'].append(t(
                'not compared: cannot read {path} for {name} at {sha} ({e})',
                name=name, sha=sha[:10], path=path, e=e,
            ))
            continue
        changes = {}
        for mid, _, text in loosened(metrics, older, newer):
            if mid in levels:
                changes.setdefault(mid, []).append(text)
        for mid, details in changes.items():
            what = t(', ').join(details[:SHOWN]) + (t('…{count:d} items total', count=len(details)) if len(details) > SHOWN else '')
            res['red' if levels[mid] == 'block' else 'warn'].append(
                t(
                    '{name}/{mid} baseline loosened in {sha} "{subject}" ({what}). Explain why with {name}-baseline: <reason> in the commit message',
                    name=name, mid=mid, sha=sha[:10], subject=subject, what=what,
                ))


def definitions_at(root, rev, path, name):
    """指标定义和它引用的组基线、上游。显示用的文字不影响定义。"""
    try:
        top = json_at(root, rev, path)
    except ValueError:
        return {}
    groups = top.get('groups')
    if not isinstance(groups, list):
        return {}
    for group in groups:
        if not isinstance(group, dict) or group.get('name') != name or not isinstance(group.get('metrics'), list):
            continue
        definitions = {m['id']: (top.get('upstream'), group.get('baseline'),
                                 {k: v for k, v in m.items() if k not in ('title', 'hint')})
                       for m in group['metrics'] if isinstance(m, dict) and isinstance(m.get('id'), str)}
        if group.get('standard') == 'test' and isinstance(group.get('suites'), list):
            suites = {s['name']: s for s in group['suites']
                      if isinstance(s, dict) and isinstance(s.get('name'), str)}
            definition = top.get('upstream'), group.get('baseline'), {'standard': 'test', 'suites': suites}
            definitions.update(dict.fromkeys(STANDARD_METRICS, definition))
        return definitions
    return {}


def definition_changed(older, newer):
    if older and newer and older[:2] == newer[:2]:
        before, after = older[2], newer[2]
        if before.get('standard') == after.get('standard') == 'test':
            return any(after['suites'].get(name) != suite for name, suite in before['suites'].items())
    return older != newer


def definition_reasons(root, name, metrics, mb, path):
    if not metrics or not path:
        return []
    red = []
    for sha, parents, subject in unexplained(root, mb, path, name):
        before = [definitions_at(root, p, path, name) for p in parents] or [{}]
        after = definitions_at(root, sha, path, name)
        for mid in metrics:
            if all(definition_changed(d.get(mid), after.get(mid)) for d in before):
                red.append(t(
                    '{name}/{mid} metric definition changed in {sha} "{subject}". Explain why with {name}-baseline: <reason> in the commit message',
                    name=name, mid=mid, sha=sha[:10], subject=subject,
                ))
    return red
