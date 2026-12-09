# -*- coding: utf-8 -*-
"""pg check：跑仓库配置的检查，过了给当前提交留凭证（spec「检查分段」「认凭证」）。

  pg check [--all] [--force]

配置 repos[].check 写一条命令（等于一段「检查」、管整棵树），或者一组段 [{name, run, paths}]：写了 paths 的段只在这次改动碰到
那些路径时挑中（写法同 review_paths，git 的 glob 路径，! 开头的是排除），没写的每次都挑，--all 全挑。改动 = 跟主干的分叉点到工作区（连删掉的、
没跟踪没忽略的文件）。照先后串行跑，一段红了后面的照跑完；每段的输出进本机状态目录 check-logs/ 下一段一个日志，
只把红的段的末尾打出来，过了的一段一行，最后一行汇总；一段跑过一分钟的，每分钟打一行进度（同 pg land）。
仓库配了 depends_on 的，段命令里的 {dep} 和环境变量 PG_MAIN_<仓库> 给被依赖仓库那份最新主干检出（deprepos.py）。
挑中的段认得到段凭证时复用，--force 重跑。复用时若当前树缺少拦截档所需的测试量测，只补量缺的套。
通过的段各留段凭证，整趟过了留提交凭证。
"""
import contextlib
import json
import os
from pathlib import Path
import shlex
import sys
import tempfile
import time

from . import core as C
from . import data_paths as DP
from . import deprepos as D
from . import gitrefs as GR
from . import progress as G
from . import health as H
from . import reviews as R
from . import stamps as S
from .i18n import translator

t = translator(__name__)
legacy = translator(__name__, fixed='zh')

USAGE = 'Usage: pg check [--all] [--force] (see pg check --help)'
HELP = """pg check [--all] [--force]

Run configured checks for a clean checkout or worktree. A successful run records a stamp for the current commit.
  1. Compute changed paths since the merge base with main.
  2. Select matching sections. --all or an unknown merge base selects every section.
  3. Reuse valid section stamps unless --force is specified. Use --all --force to rerun all sections.
  4. Run sections in configuration order, continuing after failures. Logs are written to check-logs/.
  5. Report section results, elapsed time, and the last 40 lines of failed output.
  6. If reusing section stamps leaves required test measurements missing, run only the missing suites and recheck health.
  7. If all sections and blocking health checks pass, record refs/checks/<commit> locally and remotely.

Configuration: repos[].check accepts a shell command or sections with name, run, and optional paths. Paths accept files, directories, globs, and ! exclusions. Commands run at the repository root, with {root} set to the project root. repos[].depends_on provides {dep} and PG_MAIN_<repo>. repos[].review_paths triggers a reminder for missing review records.

Exit codes: 0 passed or reused valid stamps, 1 failed or could not record a stamp, 2 invalid usage, configuration, or working tree."""
TAIL = 40           # 红的段打印输出末尾几行
KEYS = {'name', 'run', 'paths'}
WHOLE = legacy('Check')      # 老写法（一条命令）那一段的名字


def die(msg, code=2):
    sys.stdout.flush()
    sys.stderr.write(msg.rstrip() + '\n')
    sys.exit(code)


def parse(v):
    """repos[].check -> (段的列表 [{name, run, paths}]（paths None 是每次都跑）, 写错的地方（一处一句）)。有写错的段列表照返回、不该跑。"""
    if isinstance(v, str):
        return ([{'name': WHOLE, 'run': v, 'paths': None}], []) if v.strip() else ([], [t('Check command is empty')])
    if not isinstance(v, list):
        return [], [t('Configure a check command or a list of sections')]
    if not v:
        return [], [t('The check section list is empty')]
    out, bad, seen = [], [], set()
    for i, s in enumerate(v, 1):
        if not isinstance(s, dict):
            bad.append(t('Check section {index} needs name, run, and optional paths', index=i))
            continue
        name, run, paths = s.get('name'), s.get('run'), s.get('paths')
        what = t('Section {index}{name}', index=i, name='「%s」' % name if isinstance(name, str) and name.strip() else '')
        errs = []
        if set(s) - KEYS:
            errs.append(t('{section} has unsupported keys {keys}. Use name, run, or paths', section=what, keys='、'.join(sorted(set(s) - KEYS))))
        if not isinstance(name, str) or not name.strip():
            errs.append(t('{section} is missing name', section=what))
        elif name in seen:
            errs.append(t('{section} duplicates an earlier name', section=what))
        if not isinstance(run, str) or not run.strip():
            errs.append(t('{section} is missing run', section=what))
        if paths is not None and (not isinstance(paths, list) or not paths):
            errs.append(t('{section} needs a list of paths. Omit paths to run it every time', section=what))
        elif paths is not None and bad_paths(paths):
            errs.append(t('{section} has invalid paths: {paths}. Use review_paths syntax and prefix exclusions with !. Empty or absolute paths, .., leading colons, and backslashes are invalid', section=what, paths='、'.join(repr(x) for x in bad_paths(paths))))
        seen.add(name)
        bad += errs
        if not errs:
            out.append({'name': name, 'run': run, 'paths': paths})
    return out, bad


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


def shown(paths):
    """跳过那行说改到哪才跑。"""
    pos, neg = split(paths)
    if not pos:
        return t('Match changes outside {paths}', paths='、'.join(neg))
    return t('Match changes to {paths}{exclude}', paths='、'.join(pos), exclude=t(', excluding {paths}', paths='、'.join(neg)) if neg else '')


def touched(cwd, base, paths):
    """base 到工作区改到的（连删掉的；不认改名，两头都算）加上没跟踪、没忽略的文件里，落在 paths 里的。git 出错是 None。"""
    a = R.git(cwd, 'diff', '--name-only', '--no-renames', '--no-relative', base, '--', *specs(paths))
    b = R.git(cwd, 'ls-files', '--others', '--exclude-standard', '--full-name', '--', *specs(paths))
    if a.returncode or b.returncode:
        return None
    return sorted(set(a.stdout.splitlines()) | set(b.stdout.splitlines()))


def pick(cwd, base, stages, everything=False):
    """-> [(段, 跑不跑)]，照配置的先后。everything（--all）、没写 paths 的、算不出改动（base 空、git 出错）的都跑。"""
    out = []
    for s in stages:
        hit = everything or not s['paths'] or not base or touched(cwd, base, s['paths']) != []
        out.append((s, hit))
    return out


def base_of(here):
    """跟主干的分叉点（远端的 gated 第一个，本机没有远端那份用本地的）-> (提交, 主干引用)；算不出是 ('', 引用或空)。"""
    ref = R.main_ref(here)
    if not ref:
        return '', ''
    p = R.git(here, 'merge-base', ref, 'HEAD')
    return (p.stdout.strip() if p.returncode == 0 else ''), ref


def log_dir():
    d = DP.checked_path(C.MANAGED.state, DP.CHECK_LOGS)
    os.makedirs(d, exist_ok=True)
    return d


def safe(x):
    return ''.join('-' if ch in '/\\: ' else ch for ch in x)


def now_path(name, branch):
    """正在跑哪一段的记号（段名、开始时刻、日志），pg land 的进度行读它；跑完删。"""
    return os.path.join(log_dir(), '%s-%s.running.json' % (safe(name), safe(branch)))


def running(name, branch):
    """-> {name, start, log}；没在跑、读不出是 None。"""
    try:
        with open(now_path(name, branch), encoding='utf-8') as f:
            d = json.load(f)
        return d if isinstance(d, dict) and {'name', 'start', 'log'} <= set(d) else None
    except (OSError, ValueError):
        return None


def tail(path, n=TAIL):
    with open(path, encoding='utf-8', errors='replace') as f:
        lines = f.read().rstrip('\n').split('\n')
    return lines[-n:], len(lines) > n


def secs(duration):
    if duration < 120:
        return t('{seconds:.1f} s', seconds=duration)
    minutes, seconds = divmod(int(duration), 60)
    return t('{minutes} min {seconds} s', minutes=minutes, seconds=seconds)


def run_stages(here, name, branch, plan, dep, scopes, refs, matches, dep_issue):
    """照配置顺序处理一段一行，返回过、红、跳过、查过的段数和这趟可写的段凭证。"""
    passed = red = skipped = reused = 0
    save = []
    for s, go in plan:
        stage = s['name']
        label = t('Check') if stage == WHOLE and s['paths'] is None else stage
        if not go:
            skipped += 1
            print(t('  {name} ... skipped (no matching changes: {reason})', name=label, reason=shown(s['paths'])), flush=True)
            continue
        problem = S.worktree_issue(here, scopes[stage])
        if stage in matches and not problem:
            reused += 1
            print(t('  {name} ... already checked ({stamp})', name=label, stamp=matches[stage][:8]), flush=True)
            continue
        log = os.path.join(log_dir(), '%s-%s-%s.log' % (safe(name), safe(branch), safe(stage)))
        started = time.monotonic()
        run = s['run'].replace('{root}', C.ROOT)
        if '{real_info}' in run:
            listing = C.repo_cfg(name).get('real_info')
            if not listing:
                red += 1
                print(t('  {name} ... failed: local.json is missing the sensitive-information list for {repo}', name=label, repo=name), flush=True)
                continue
            run = run.replace('{real_info}', shlex.quote(os.path.expanduser(listing.replace('{root}', C.ROOT))))
        cmd, env = D.apply(run, dep)
        with open(now_path(name, branch), 'w', encoding='utf-8') as f:
            json.dump({'name': stage, 'start': time.time(), 'log': log}, f, ensure_ascii=False)
        try:
            rc = G.run_logged(cmd, log, '「%s」' % label, shell=True, cwd=here, env=env)
        finally:
            with contextlib.suppress(OSError):
                os.remove(now_path(name, branch))
        took = time.monotonic() - started
        if rc == 0:
            passed += 1
            problem = problem or S.worktree_issue(here, scopes[stage]) or dep_issue
            if not problem and stage in refs:
                save.append(refs[stage])
            elif not problem:
                problem = t('could not compute the section key')
            suffix = t(' ({reason}; no section stamp)', reason=problem) if problem else ''
            print(t('  {name} ... passed ({duration}){note}', name=label, duration=secs(took), note=suffix), flush=True)
            continue
        red += 1
        lines, cut = tail(log)
        print(t('  {name} ... failed ({duration}, exit code {code})\n    Command: {command}\n    {output}:', name=label, duration=secs(took), code=rc, command=s['run'], output=t('Last {count} lines', count=TAIL) if cut else t('Output')))
        print('\n'.join('    | ' + l for l in lines))
        print(t('    Full log: {path}', path=log), flush=True)
    return passed, red, skipped, reused, save


def health_verdict(argv, report, log, here, env):
    """取内置测试健康要求补量的套名，和本次健康判断的退出码。"""
    report.unlink(missing_ok=True)
    rc = G.run_logged(argv, log, t('Code health'), cwd=here, env=env)
    suites = json.loads(report.read_text(encoding='utf-8')) if report.is_file() else []
    return rc, suites


def remeasure(suites, log, here, env):
    command = 'pg health run ' + ' '.join(suites)
    G.say(t('Measure missing test results: {command}', command=command))
    rc = G.run_logged([*C.pg_argv(), 'health', 'run', *suites, '--config', C.CONFIG],
                      log, t('Test measurements'), cwd=here, env=env)
    if rc:
        G.say(t('Test measurements failed (exit code {code}). Full log: {path}', code=rc, path=log))
    return rc


def check_health(here, name, branch, policy, dep, *, reused):
    if not any(H.active_levels(setting) for setting in policy.values()):
        return 0
    log = os.path.join(log_dir(), '%s-%s.health.log' % (safe(name), safe(branch)))
    with tempfile.TemporaryDirectory(prefix='pg-check-health-') as tmp:
        settings, report = Path(tmp, 'policy.json'), Path(tmp, 'missing-suites.json')
        settings.write_text(json.dumps(policy), encoding='utf-8')
        argv = [*C.pg_argv(), 'health', '--policy', str(settings), '--missing-suites', str(report)]
        ref = base_of(here)[1]
        if ref:
            argv += ['--base', ref]
        _, env = D.apply('', dep)
        rc, suites = health_verdict(argv, report, log, here, env)
        if reused and suites and not remeasure(suites, log + '.run', here, env):
            rc, suites = health_verdict(argv, report, log, here, env)
    with open(log, encoding='utf-8', errors='replace') as output:
        lines = output.read().splitlines()
    warnings = [line for line in lines if line.startswith('warn:')]
    for line in warnings[:10]:
        print(line)
    if rc:
        print(t('  Code health ... failed (exit code {code})', code=rc))
        for line in [line for line in lines if not line.startswith('warn:')][-TAIL:]:
            print('    | ' + line)
    if rc or len(warnings) > 10:
        print(t('    Full log: {path}', path=log))
    if suites:
        print(t('Next step: run {command} in this worktree before retrying', command='pg health run ' + ' '.join(suites)))
    return rc


def help_text():
    return t(HELP)


def main(args):
    if '-h' in args or '--help' in args:
        print(help_text())
        return
    bad_args = [a for a in args if a not in ('--all', '--force')]
    if bad_args:
        die(t(USAGE))
    here = S.git(None, 'rev-parse', '--show-toplevel').stdout.strip()
    if not here:
        die(t('Run pg check from a repository checkout or worktree'))
    name, _ = C.repo_of(here)
    cfg = C.repo_cfg(name) if name else {}
    raw = cfg.get('check')
    if not H.requires_check(cfg):
        die(t('Repository {repo} has no check configured (repos[].check)', repo=name or here))
    stages, bad = parse(raw) if raw else ([], [])
    if bad:
        die(t('Invalid check configuration for {repo} (repos[].check). No sections ran:\n{errors}', repo=name, errors='\n'.join('  ' + b for b in bad)))
    status = S.git(here, 'status', '--porcelain', '--untracked-files=no')
    if status.returncode:
        die(t('Git could not verify the working tree. Fix the error and rerun pg check'))
    if status.stdout:
        die(t('Commit your changes before running pg check. Stamps apply to commits:\n') + status.stdout)
    sha = S.git(here, 'rev-parse', '--verify', 'HEAD^{commit}').stdout.strip()
    if not S.SHA.fullmatch(sha):
        die(t('Git could not read HEAD. Fix the error and rerun pg check'))
    everything, force = '--all' in args, '--force' in args
    base, ref = ('', GR.main_ref(here, GR.gated_branches(C.CFG)[0])) if everything else base_of(here)
    remote = 'origin' if ref.startswith(GR.ORIGIN_HEADS) else None
    plan = pick(here, base, stages, everything)
    chosen = [s for s, go in plan if go]
    why = (t('selecting all sections by default') if all(not s['paths'] for s in stages) else
           t('no merge base with main; selecting all sections') if not base else
           t('Changes since the merge base with {main} ({base}): selecting {count} sections', main=GR.short_ref(ref), base=base[:8], count=len(chosen)))
    if everything:
        why = t('--all --force; rerunning all sections') if force else t('--all; reusing valid stamps')
    elif force:
        why += t(', --force; rerunning selected sections')
    print(t('pg check: {repo} {commit}, {count} sections ({reason})', repo=name, commit=sha[:8], count=len(stages), reason=why), flush=True)
    started = time.monotonic()
    branch = S.git(here, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.strip() or sha[:8]
    dep = D.use(name, branch)
    dep_tree = S.dependency_tree(dep[0]) if dep and chosen else ''
    dep_issue = t('Dependency checkout is dirty or unreadable') if cfg.get('depends_on') and not dep_tree else ''
    scopes = {s['name']: specs(s['paths'] or []) for s in chosen}
    refs = {} if dep_issue else S.stage_refs(here, sha, chosen, scopes, dep_tree, cfg.get('health'))
    matches = {} if force else S.stage_matches(here, sha, refs, scopes, remote=remote)
    passed, red, skipped, reused, saved = run_stages(here, name, branch, plan, dep, scopes, refs, matches, dep_issue)
    health_failed = not red and check_health(here, name, branch, cfg.get('health', {}), dep, reused=reused)
    total = t('pg check: {passed} passed, {failed} failed, {skipped} skipped, {cached} already checked, {duration} total', passed=passed, failed=red, skipped=skipped, cached=reused, duration=secs(time.monotonic() - started))
    head = S.git(here, 'rev-parse', '--verify', 'HEAD^{commit}')
    status = S.git(here, 'status', '--porcelain', '--untracked-files=no')
    if head.returncode or head.stdout.strip() != sha or status.returncode or status.stdout:
        die(total + t('. Files changed or became unreadable during checks. Rerun pg check to record a stamp'), 1)
    if dep_tree and S.dependency_tree(dep[0]) != dep_tree:
        die(total + t('. Dependency changed during checks. Rerun pg check to record a stamp'), 1)
    try:
        submitted, push_error = S.save(here, sha, saved, commit_ok=not (red or health_failed), remote=remote)
    except ValueError as e:
        die(total + t('. Could not record the stamp: {error}', error=e), 1)
    if push_error:
        print(t('The stamp is local; push failed ({error})', error=push_error))
        if submitted:
            print(t('To push main from another machine, first run `git push origin refs/checks/{commit}` once connected', commit=sha))
    elif submitted:
        message = ('Checks passed. The stamp for {commit} is available locally and remotely' if remote else
                   'Checks passed. The stamp for {commit} is available locally')
        print(t(message, commit=sha[:8]))
    if red or health_failed:
        if saved:
            print(t('Recorded local stamps for the sections that passed'))
        die(total + t('. Checks failed. No commit stamp was recorded'), 1)
    review_note = R.check_note(here, name)
    if review_note:
        print(review_note)
    print(total)
