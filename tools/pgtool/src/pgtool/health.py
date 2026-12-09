# -*- coding: utf-8 -*-
"""Measure code and test health."""
from datetime import datetime
import json
import os
import subprocess
import sys
import tempfile

from . import oscompat as OS
from . import gitrefs as GR
from . import health_own as O
from . import health_standard as S
from . import health_times as T
from .health_compare import beyond, compare, new_limit
from .health_config import Usage, check_baseline_metric, check_config, check_metric, check_policy, load_baseline, load_json
from .health_count import measure, measure_fork_tests, tracked
from .health_fork import baseline_reasons, changed_files, definition_reasons, fork_point, json_at
from .health_times import number
from .i18n import translator


t = translator(__name__)
t_zh = translator(__name__, fixed='zh')

CONFIG = '.health.json'
HELP = (
    'Usage: pg health [<group>…] [--base <main>] [--json <result-file>] [--file <metrics-file>] '
    '[--policy <policy-file>]\n'
    '       pg health [<group>] --draft [--file <metrics-file>]\n'
    '       pg health --runs\n'
    '       pg health init|run|ratio|measure|base|set|show --help\n'
    '\n'
    'Metrics are defined in .health.json. Levels come from repos[].health or the JSON file passed to --policy. '
    'Blocking violations print red: and exit 1. Warnings print warn: and exit 0. Disabled metrics are skipped. Read or'
    ' execution errors exit 2.\n'
    "--base defaults to the project's main branch. --json saves a version 2 result. --draft prints a baseline draft. "
    '--runs shows locally saved timings. See Code Health in projectgarden-rules.\n'
)


def help_text():
    return t(HELP)


def group_title(name, title):
    default = {'arch': 'Architecture', 'test': 'Test health'}.get(name)
    if default and (not title or title in (default, t_zh(default))):
        return t(default)
    return title or name


def group_result(name, setting, definition):
    return {'name': name, 'title': group_title(name, definition.get('title')), 'enabled': setting.get('enabled') is True,
            **({'standard': definition['standard']} if 'standard' in definition else {}),
            'baseline': definition.get('baseline'), 'red': [], 'warn': [], 'tighten': [], 'unmeasured': [],
            'unsupported': [], 'missing': [], 'notes': [], 'metrics': []}


def active_levels(setting):
    if setting.get('enabled') is not True:
        return {}
    return {mid: level for mid, level in setting.get('levels', {}).items() if level != 'off'}


def requires_check(repo):
    return bool(repo.get('check') or any('block' in active_levels(group).values() for group in repo.get('health', {}).values()))


def metric_result(mid, level, definition, base):
    title = definition.get('title')
    return {'id': mid, 'title': title if isinstance(title, str) and title else mid,
            'level': level, 'measured': False, 'now': None, 'baseline': base.get(mid)}


def issue(res, level, text, *, unmeasured=False):
    res['red' if level == 'block' else 'warn'].append(text)
    if unmeasured:
        res['unmeasured'].append(text)


def run_metric(root, met, base, ctx, res, rec, where, level):
    check_metric(met, where)
    check_baseline_metric(base, met['id'])
    now = measure(root, met['count'], ctx['files'], own=ctx['own'], variables=ctx.get('test_env'))
    rec.update(measured=not now['unmeasured'], now=now['values'])
    if now['unmeasured']:
        detail = t('{where} not measured: {unmeasured}', where=where, unmeasured=now['unmeasured'])
        issue(res, level, detail, unmeasured=True)
        return
    fork_tests = None
    if now['tests'] is not None:
        rec['tests'] = now['tests']
        fork_tests = measure_fork_tests(root, ctx, met['count']['ratio'])
    compared = compare(met, base, now, ctx['changed'], fork_tests=fork_tests)
    hint = t('. ') + met['hint'] if met.get('hint') else ''
    for _, detail in compared['red']:
        issue(res, level, '%s %s%s' % (where, detail, hint))
    res['tighten'] += ['%s %s' % (where, text) for _, text in compared['tighten']]
    res['unmeasured'] += ['%s %s' % (where, item) for item, _ in compared['unmeasured']]
    if compared['not_compared']:
        res['notes'].append(t(
            'not compared: {where} only checks changes from this branch ({fork_why})',
            where=where, fork_why=ctx['fork_why'],
        ))


def run_group(root, name, setting, group, ctx):
    res = group_result(name, setting, group)
    levels = active_levels(setting)
    if not levels:
        return res
    definitions = {**S.metric_definitions(group, setting.get('budget', {})),
                   **{met['id']: met for met in group.get('metrics', [])}}
    metrics = {mid: met for mid, met in definitions.items() if mid in levels}
    base, baseline_error = {}, ''
    if metrics:
        try:
            baseline = load_baseline(root, group)
            if baseline is None:
                res['notes'].append(t(
                    'no baseline: {baseline} does not exist. Compare all entries as new (draft one with pg health {name} '
                    '--draft)',
                    baseline=group['baseline'], name=name,
                ))
            base = baseline or {}
        except (Usage, OSError) as e:
            baseline_error = str(e)
    standard = S.Standard(root, group, setting, base, ctx) if group.get('standard') else None
    for mid, level in levels.items():
        met = metrics.get(mid, {})
        rec = metric_result(mid, level, met, base)
        res['metrics'].append(rec)
        where = '%s/%s' % (name, mid)
        if not met:
            issue(res, level, t(
                '{where} is enabled in project settings ({value}), but the current .health.json does not define it',
                where=where, value=t('blocking') if level == 'block' else t('warning'),
            ), unmeasured=True)
            continue
        try:
            if baseline_error:
                raise Usage(baseline_error)
            if met.get('standard') is True:
                standard.apply(met, res, rec, level)
            else:
                red, warn = len(res['red']), len(res['warn'])
                run_metric(root, met, base, ctx, res, rec, where, level)
                rec['status'] = ('red' if len(res['red']) > red else 'warn' if len(res['warn']) > warn else
                                 'ok' if rec['measured'] else 'unmeasured')
        except (Usage, ValueError, OSError, subprocess.SubprocessError) as e:
            rec.update(measured=False, status='unmeasured', details=[])
            issue(res, level, t('{where} not measured: {e}', where=where, e=e), unmeasured=True)
    if standard:
        standard.finish_timing(res)
    if ctx['mb'] and ctx['head'] != ctx['mb']:
        if metrics:
            baseline_reasons(root, group, metrics, levels, ctx['mb'], res)
        blocking = [mid for mid, level in levels.items() if level == 'block']
        res['red'] += definition_reasons(root, name, blocking, ctx['mb'], ctx['definition_path'])
    return res


def draft(root, group, files, timing=None, own=None, budget=None):
    """照现在的数起一份基线：登记过的照现在（没了的拿掉），没登记的只收超出新项界限的（没写界限、或写了 register all 的都收），
    名单记条数；量不到的留原来的。"""
    base = load_baseline(root, group) or {}
    out = {}
    if group.get('standard') == 'test':
        dirty = changed_files(root, timing.head) if timing else ()
        standard = S.Standard(root, group, {'budget': budget or {}}, base, {'files': files, 'timing': timing, 'own': own, 'dirty': dirty})
        out.update(standard.draft({suite['name']: standard.samples(suite)[:3] for suite in group['suites']
                                   if standard.samples(suite)}))
    for met in group['metrics']:
        mid = met['id']
        check_metric(met, '%s/%s' % (group['name'], mid))
        check_baseline_metric(base, mid)
        now = measure(root, met['count'], files, own=own)
        if now['unmeasured']:
            sys.stderr.write(t(
                'pg health: {name}/{mid} not measured ({now}). Keeping the previous value in the draft\n',
                name=group['name'], mid=mid, now=now['unmeasured'],
            ))
            if mid in base:
                out[mid] = base[mid]
            continue
        values = now['values']
        if number(values):
            out[mid] = values
            continue
        counted = isinstance(values, list) or met['worse'] == 'longer'
        if counted:
            out[mid] = len(values)
            continue
        old = base.get(mid) if isinstance(base.get(mid), dict) else {}
        lim = new_limit(met, False)
        keep = {}
        for item, n in values.items():
            if n is None:
                if item in old:
                    keep[item] = old[item]
            elif item in old or lim is None or met.get('register') == 'all' or beyond(met['worse'], n, lim):
                keep[item] = n
        out[mid] = keep
    return out


def parse_args(argv):
    opts = {'names': [], 'draft': False, 'runs': False, 'base': None, 'json': None, 'file': None, 'policy': None, 'help': False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ('--draft', '--runs'):
            opts[a[2:]] = True
        elif a in ('--base', '--json', '--file', '--policy', '--fingerprint-root', '--missing-suites'):
            if i + 1 >= len(argv) or argv[i + 1].startswith('-'):
                raise Usage(t('{a} requires a value', a=a))
            opts[a[2:]] = argv[i + 1]
            i += 1
        elif a in ('-h', '--help'):
            opts['help'] = True
        elif a.startswith('-'):
            raise Usage(t('Unknown option {a}. See pg health --help', a=a))
        else:
            opts['names'].append(a)
        i += 1
    return opts


def save_result(path, result):
    with tempfile.NamedTemporaryFile(mode='w', dir=os.path.dirname(os.path.abspath(path)), encoding='utf-8',
                                     prefix='.pg-health-', delete=False) as f:
        tmp = f.name
        try:
            json.dump(result, f, ensure_ascii=False, indent=1)
            f.close()
            OS.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)


def finish(opts, head, ref, fork, groups, code, lines, own=None):
    if lines:
        print('\n'.join(lines))
    if opts['json']:
        result = {'version': 2, 'commit': head, 'base': ref, 'fork': fork, 'exit': code, 'groups': groups}
        if own:
            result['upstream'] = own.info()
        save_result(opts['json'], result)
    return code


def config_failure(opts, head, ref, policy, error):
    groups = []
    for name, setting in policy.items():
        res = group_result(name, setting, {})
        for mid, level in active_levels(setting).items():
            res['metrics'].append(metric_result(mid, level, {}, {}))
            issue(res, level, t('{name}/{mid} not measured: {error}', name=name, mid=mid, error=error), unmeasured=True)
        groups.append(res)
    code = 2 if any(res['red'] for res in groups) else 0
    if code:
        print(t('pg health: %s') % error, file=sys.stderr)
    lines = [] if code else ['warn: %s' % error]
    return finish(opts, head, ref, None, groups, code, lines)


def result_lines(res):
    if not res['metrics']:
        return []
    lines = []
    for key, prefix in [('red', 'red:'), ('warn', 'warn:'), ('tighten', 'note: can tighten:'),
                        ('unmeasured', 'note: not measured:'), ('unsupported', 'note: unsupported:'), ('notes', 'note:')]:
        lines += ['%s %s' % (prefix, detail) for detail in res[key]
                  if key != 'unmeasured' or detail not in res['red'] and detail not in res['warn']]
    red, warn = len(res['red']), len(res['warn'])
    summary = t('{red:d} blocking issues, {warn:d} warnings', red=red, warn=warn) if red or warn else t('passed')
    return lines + [t('%s: %s') % (res['name'], summary)]


def timing_for(root, head, needed):
    if not needed:
        return None
    if not head:
        raise Usage(t('No commits yet. Timing cannot be saved against a commit'))
    return T.History(root, head)


def config_groups(root, path):
    top = load_json(path, t('Code health configuration'))
    check_config(top)
    groups = {group['name']: group for group in top['groups']}
    own = O.find(root, top['upstream']) if top.get('upstream') else None
    return top, groups, own


def standard_at(root, commit):
    definition = json_at(root, commit, CONFIG)
    if definition:
        check_config(definition)
        return S.standard_group(definition['groups'])
    return None


def run_draft(root, head, path, opts, context):
    _, groups, own = config_groups(root, path)
    names = opts['names'] or list(groups)
    if len(names) != 1 or names[0] not in groups:
        raise Usage(t('--draft requires one defined group (available: {items})', items=t(', ').join(groups)))
    group = groups[names[0]]
    for met in group['metrics']:
        check_metric(met, '%s/%s' % (group['name'], met['id']))
    timing = timing_for(root, head, group.get('standard') == 'test')
    budget = {}
    if group.get('standard'):
        policy = load_json(opts['policy'], t('Level policy file')) if opts['policy'] else context(root)[1] if context else {}
        budget = check_policy(policy).get(group['name'], {}).get('budget', {})
    print(json.dumps(draft(root, group, tracked(root), timing, own, budget), ensure_ascii=False, indent=1, sort_keys=True))
    return 0


def evaluate(root, opts, branch, policy, *, strict=False, test_env=None, fingerprint_root=None, confirm_timing=True):
    """对指定检出和拟生效的档位评估，调用方决定何时强制要时长记录。"""
    root = os.path.realpath(root)
    head = subprocess.run(['git', '-C', root, 'rev-parse', '-q', '--verify', 'HEAD'], capture_output=True, text=True).stdout.strip()
    path = os.path.abspath(opts['file']) if opts['file'] else os.path.join(root, CONFIG)
    policy = check_policy(policy)
    names = opts['names']
    policy = {name: policy[name] for name in dict.fromkeys(names) if name in policy} if names else policy
    active = {name: active_levels(setting) for name, setting in policy.items()}
    base = opts['base'] or GR.main_ref(root, branch)
    label = opts['base'] or GR.short_ref(base)
    if not any(active.values()):
        results = [group_result(name, setting, {}) for name, setting in policy.items()]
        return finish(opts, head, label, None, results, 0, [])
    top, groups, own = {}, {}, None
    try:
        if os.path.lexists(path):
            top, groups, own = config_groups(root, path)
        needed = any(group.get('standard') and active.get(name, {}).keys() & S.RUNTIME
                     for name, group in groups.items())
        timing = timing_for(root, head, needed)
    except (Usage, OSError, O.Unavailable) as e:
        return config_failure(opts, head, label, policy, e)
    mb, ref, why = fork_point(root, base, label=label)
    changed = changed_files(root, mb) if mb else None
    if mb and head == mb and not changed:
        changed, why = None, t('No divergence from {ref}', ref=ref)
    lines = ['note: ' + own.note()] if own else []
    fork_own = None
    if own and changed is not None:
        try:
            fork_own = O.find(root, top['upstream'], mb)
            changed = own.changed_since(fork_own, changed)
        except O.Unavailable as e:
            lines.append(t('note: upstream: no comparison point at fork {mb} ({e}). Use changed files', mb=mb[:10], e=e))
    if groups and not mb:
        lines.append(t('note: not compared: {why}. Skipping relaxation reasons and changed-only comparisons', why=why))
    definition_path = os.path.relpath(path, root) if os.path.commonpath([path, root]) == root else None
    dirty = changed_files(root, head) if timing and any(g.get('standard') for g in groups.values()) else []
    missing_suites = set() if opts.get('missing-suites') else None
    ctx = {'files': tracked(root) if groups else [], 'mb': mb, 'head': head, 'changed': changed, 'fork_why': why, 'dirty': dirty,
           'timing': timing, 'own': own, 'fork_own': fork_own, 'definition_path': definition_path, 'strict': strict,
           'test_env': test_env, 'fingerprint_root': fingerprint_root, 'missing_suites': missing_suites, 'confirm_timing': confirm_timing}
    results = [run_group(root, name, setting, groups.get(name, {}), ctx) for name, setting in policy.items()]
    if missing_suites is not None:
        save_result(opts['missing-suites'], sorted(missing_suites))
    for group in results:
        lines += result_lines(group)
    return finish(opts, head, ref, mb, results, int(any(group['red'] for group in results)), lines, own)


def run(argv, context=None, *, date_of=None):
    opts = parse_args(argv)
    if opts['help']:
        print(help_text())
        return 0
    p = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True)
    if p.returncode:
        raise Usage(t('Run pg health in a Git repository'))
    root = p.stdout.strip()
    if opts['runs']:
        print('\n'.join(T.summary(T.History(root, 'HEAD'), date_of=date_of or (lambda ts: datetime.fromtimestamp(ts).date()))))
        return 0
    path = os.path.abspath(opts['file']) if opts['file'] else os.path.join(root, CONFIG)
    if opts['draft']:
        head = subprocess.run(['git', '-C', root, 'rev-parse', '-q', '--verify', 'HEAD'], capture_output=True, text=True).stdout.strip()
        return run_draft(root, head, path, opts, context)
    if opts['policy'] and opts['base']:
        branch, policy = GR.DEFAULT_BRANCH, {}
    else:
        branch, policy = context(root) if context else (GR.default_branch(root, keep_main=True), {})
    if opts['policy']:
        policy = load_json(opts['policy'], t('Level policy file'))
    return evaluate(root, opts, branch, policy, fingerprint_root=opts.get('fingerprint-root') if opts['policy'] else None)


def main(argv=None, context=None, *, date_of=None):
    try:
        return run(list(sys.argv[1:] if argv is None else argv), context, date_of=date_of)
    except (Usage, OSError, O.Unavailable, ValueError, RuntimeError, subprocess.SubprocessError) as e:
        print(t('pg health: %s') % e, file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
