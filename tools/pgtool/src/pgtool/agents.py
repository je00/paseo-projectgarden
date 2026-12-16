# -*- coding: utf-8 -*-
"""代理运行时适配和事件收件箱：看板「谁在干、等什么」的第二、三层来源（照 SKILL.md「状态从哪来」）。

适配：一种代理一个函数，返回 [{'agent', 'id', 'name', 'busy', 'cwd', 'last'(可选)}]；读不到返回 None（看板显示「读不到」，不猜）。
- claude：官方 `claude agents --json`（受支持的接口），name 是会话名，status 是 busy / idle。
- codex：读 CODEX_HOME（默认 ~/.codex）下的 sessions。会话头带 cwd 和 ID，任务开始算忙，完成或中止算闲；
  最近 STALE 秒没动的也算闲。名字取 cwd 的末一段。
这是直开会话的读法。Paseo 起的会话共用同一份列表，不分提供方。

事件：代理的钩子往项目的事件目录里写，一个会话一个文件 `<agent>-<session>.jsonl`，一行一条
`{"ts", "agent", "session", "cwd", "kind": start|stop|waiting|error, "text", "paseo_session_id"?}`；看板只读每个文件最后一行。
"""
from concurrent.futures import ThreadPoolExecutor
import datetime
import glob
import json
import os
from pathlib import Path
import re
import subprocess
import shutil
import sys
import time

from . import sessiontree

STALE = 15 * 60     # Codex：会话记录这么久没动就不算在干活
KINDS = ('start', 'stop', 'waiting', 'error')
PASEO_TIMEOUT = 3.0  # 会话列表和待批准两条命令共用；守护进程没起时命令立即非零退出，不会等满
PASEO_UNREAD = object()
PASEO = 'paseo'
BRANCH_SESSION_KEYS = {'claude': 'claudesession', 'codex': 'codexsession', PASEO: 'paseosession'}
MATCH_RANK = {'binding': 0, 'worktree': 1, 'name': 2}


def which(name):
    """找代理的命令：PATH 里，再看常见的用户安装位置（后台服务的 PATH 往往很短）。"""
    extra = [os.path.expanduser('~/.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', os.path.expanduser('~/.npm-global/bin')]
    return shutil.which(name) or shutil.which(name, path=os.pathsep.join(extra))


def claude(now):
    exe = which('claude')
    if not exe:
        return None
    try:
        p = subprocess.run([exe, 'agents', '--json'], capture_output=True, text=True, timeout=30, cwd=os.path.expanduser('~'))
        rows = json.loads(p.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    if not isinstance(rows, list):
        return None
    return [{'agent': 'claude', 'id': r.get('sessionId', ''), 'name': r.get('name') or '', 'busy': r.get('status') == 'busy',
             'cwd': r.get('cwd') or '', 'state': r.get('state')} for r in rows if isinstance(r, dict)]


def _session_id(value):
    return value if re.fullmatch(r'[a-zA-Z0-9_-]+', value) else ''


def paseo_session_id():
    return _session_id(os.environ.get('PASEO_AGENT_ID', ''))


def claude_session_id():
    return _session_id(os.environ.get('CLAUDE_CODE_SESSION_ID', ''))


def codex_session_id():
    return _session_id(os.environ.get('CODEX_THREAD_ID') or os.environ.get('CODEX_SESSION_ID') or '')


def _codex_root():
    return os.path.join(os.path.expanduser(os.environ.get('CODEX_HOME') or '~/.codex'), 'sessions')


def _codex_event(line):
    try:
        event = json.loads(line)
    except ValueError:
        return None, {}
    payload = event.get('payload') if isinstance(event, dict) else None
    return (event.get('type'), payload) if isinstance(payload, dict) else (None, {})


def _codex_id(meta):
    value = meta.get('id') or meta.get('session_id')
    return value if isinstance(value, str) else ''


def codex_effort(session):
    """仅取本会话最新版的 turn_context，不读用户默认档。"""
    if not session:
        return None
    for path in glob.glob(os.path.join(_codex_root(), '*', '*', '*', '*-' + glob.escape(session) + '.jsonl')):
        try:
            with open(path, 'rb') as f:
                kind, meta = _codex_event(f.readline())
                if kind != 'session_meta' or _codex_id(meta) != session:
                    continue
                effort = None
                for line in f:
                    if b'"turn_context"' not in line and b'"task_started"' not in line:
                        continue
                    kind, payload = _codex_event(line)
                    if kind == 'event_msg' and payload.get('type') == 'task_started':
                        effort = None
                    elif kind == 'turn_context':
                        value = payload.get('effort')
                        effort = value.strip() if isinstance(value, str) else None
                return effort
        except OSError:
            continue
    return None


def codex(now):
    # glob 会忽略目录读取错误。先单独列出年份，区分尚无会话和目录不可读。
    try:
        with os.scandir(_codex_root()) as entries:
            years = [e.path for e in entries if not e.name.startswith('.') and e.is_dir()]
    except FileNotFoundError:
        return []
    except OSError:
        return None
    threads, parents = {}, {}
    paths = (path for year in years for path in glob.iglob(os.path.join(glob.escape(year), '*', '*', '*.jsonl')))
    for path in paths:
        try:
            mt = os.path.getmtime(path)
            if now - mt > 2 * 86400:
                continue
            with open(path, 'rb') as f:
                kind, meta = _codex_event(f.readline())
                cwd = meta.get('cwd')
                sid = _codex_id(meta)
                if kind != 'session_meta' or not sid or not isinstance(cwd, str):
                    continue
                head = f.tell()
                f.seek(0, 2)
                start = max(head, f.tell() - 200000)
                f.seek(start)
                if start > head:
                    f.readline()
                tail = f.read().splitlines()
        except OSError:
            continue
        busy, last = now - mt < STALE, ''
        for line in reversed(tail):
            kind, payload = _codex_event(line)
            event = payload.get('type')
            if kind == 'event_msg' and event in ('task_complete', 'turn_aborted'):
                busy = False
                last = payload.get('last_agent_message') or ''
                break
            if kind == 'turn_context' or event in ('task_started', 'user_message', 'agent_message', 'function_call', 'exec_command_begin'):
                break
        threads[sid] = {'agent': 'codex', 'id': sid, 'name': os.path.basename(cwd),
                        'busy': busy, 'cwd': cwd, 'last': last[:300] if isinstance(last, str) else '', 'last_at': mt}
        if parent := _text(meta, 'parent_thread_id'):
            parents[sid] = parent
    return sessiontree.aggregate_codex(threads, parents)


def paseo_command():
    overrides = [os.environ[name] for name in ('PASEO_BIN', 'PASEO_CLI') if os.environ.get(name)]
    if overrides:
        return next((path for value in overrides if (path := shutil.which(os.path.expanduser(value.strip('"'))))), None)
    if sys.platform != 'win32':
        bundled = ('/Applications/Paseo.app/Contents/Resources/bin/paseo' if sys.platform == 'darwin'
                   else '/opt/Paseo/resources/bin/paseo')
        return which(PASEO) or shutil.which(bundled)

    # Search the explicit PATH entries. Older Python versions prepend the current
    # directory to shutil.which() on Windows, including when called inside a repo.
    folders = [Path(value.strip('"')) for value in os.get_exec_path() if Path(value.strip('"')).is_absolute()]
    folders.append(Path.home() / '.local' / 'bin')
    if appdata := os.environ.get('APPDATA'):
        folders.append(Path(appdata) / 'npm')
    for key, subdirs in (('LOCALAPPDATA', ('Programs',)), ('ProgramFiles', ())):
        if base := os.environ.get(key):
            folders.append(Path(base).joinpath(*subdirs, 'Paseo', 'resources', 'bin'))
    return next((str(path) for folder in folders for name in ('paseo.exe', 'paseo.cmd')
                 if (path := folder / name).is_file()), None)


def paseo_argv(command, args, env, *, home=None):
    """Launch Paseo with fixed CLI arguments, including its Windows batch shim."""
    if sys.platform == 'win32' and command.lower().endswith(('.cmd', '.bat')):
        if home is not None:
            env['PASEO_HOME'] = home
        shell = os.environ.get('ComSpec') or os.path.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'cmd.exe')
        env['PG_PASEO_SHIM'] = command
        return f'"{shell}" /d /v:off /s /c ""%PG_PASEO_SHIM%" {" ".join(args)}"'
    if home is not None:
        args = [*args, '--home', home]
    return [command, *args]


def _paseo_json(command, args, deadline):
    budget = deadline - time.monotonic()
    if budget <= 0:
        return None
    home = os.path.expanduser(os.environ.get('PASEO_HOME') or '~/.paseo')
    env = dict(os.environ)
    env.pop('PASEO_HOST', None)
    try:
        p = subprocess.run(paseo_argv(command, args, env, home=home), capture_output=True, check=True,
                           timeout=budget, cwd=os.path.expanduser('~'), env=env)
        rows = json.loads(p.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return rows if isinstance(rows, list) else None


def _text(row, key):
    value = row.get(key)
    return value.strip() if isinstance(value, str) else ''


def _timestamp(row, key):
    try:
        value = datetime.datetime.fromisoformat(_text(row, key).replace('Z', '+00:00'))
        return value.timestamp() if value.tzinfo else None
    except (ValueError, OverflowError, OSError):
        return None


def _paseo_row(row):
    """CLI 把提供方和模型放同一字段，模型编号本身也可能带斜杠。"""
    if not isinstance(row, dict):
        return None
    sid = _session_id(_text(row, 'id'))
    provider, _, model = _text(row, 'provider').partition('/')
    status = _text(row, 'status')
    if not sid or not provider or status not in ('initializing', 'running', 'idle', 'error', 'closed'):
        return None
    cwd = os.path.expanduser(_text(row, 'cwd'))
    effort = _text(row, 'thinking')
    labels = row.get('labels')
    work = row.get('backgroundWork')
    running = work.get('runningCount', work.get('count')) if isinstance(work, dict) else None
    return {'source': PASEO, 'agent': provider, 'id': sid, 'name': _text(row, 'name'),
            'cwd': cwd if os.path.isabs(cwd) else '', 'model': model or None,
            'effort': effort if effort != 'auto' else None, 'state': status,
            'busy': status in ('initializing', 'running') or (status != 'closed' and isinstance(running, int) and running > 0),
            'labels': labels if isinstance(labels, dict) else {}, 'background': row.get('background') is True,
            'updated_at': _timestamp(row, 'updatedAt'), 'archived': bool(_text(row, 'archivedAt')),
            'archived_at': _timestamp(row, 'archivedAt')}


def paseo_snapshot(*, permissions=True):
    """本机 Paseo 会话，包括用来判断失联时间的归档记录。"""
    exe = paseo_command()
    if not exe:
        return None
    deadline = time.monotonic() + PASEO_TIMEOUT
    listing = ['ls', '--global', '--all', '--json']
    if permissions:  # 两条命令各起一次 CLI，并行拉省掉一次启动时间
        with ThreadPoolExecutor(max_workers=2) as pool:
            listed, permits = (f.result() for f in [pool.submit(_paseo_json, exe, listing, deadline),
                                                     pool.submit(_paseo_json, exe, ['permit', 'ls', '--json'], deadline)])
    else:
        listed, permits = _paseo_json(exe, listing, deadline), None
    if listed is None:
        return None
    out = {s['id']: s for r in listed if (s := _paseo_row(r)) is not None}
    if not permissions:  # paseo_effort needs the exact session ID, including descendants.
        return out
    if any(s['state'] != 'closed' and not s['archived'] for s in out.values()):
        if permits is None:
            return None
        for row in permits:
            session = out.get(_text(row, 'agentId')) if isinstance(row, dict) else None
            if session is not None and session['state'] != 'closed' and not session['archived'] and 'waiting' not in session:
                description = _text(row, 'description')
                session.update(busy=False, waiting=description if description not in ('', '-') else _text(row, 'name'))
    return sessiontree.aggregate_paseo(out)


def paseo_effort(sid):
    if not sid:
        return None
    session = (paseo_snapshot(permissions=False) or {}).get(sid, {})
    return session.get('effort') if session.get('state') != 'closed' and not session.get('archived') else None


ADAPTERS = {'claude': claude, 'codex': codex}


def in_dirs(cwd, dirs):
    """目录或它的子目录；工作副本可能在项目根以外。dirs 已解析符号链接。"""
    if not cwd or not dirs:
        return False
    path = os.path.realpath(cwd)
    return any(path == d or path.startswith(os.path.join(d, '')) for d in dirs)


def bound_sessions(worktrees):
    """工作副本分支上绑定的 (代理, 会话 ID)。"""
    return {(agent, w[key]) for w in worktrees for agent, key in BRANCH_SESSION_KEYS.items() if w.get(key)}


def sessions(names, now, root, worktrees=(), bindings=()):
    """取项目目录、工作副本里或绑定到分支的会话。返回 (会话列表, 读不到的代理名)。"""
    dirs = [os.path.realpath(d) for d in (root, *worktrees)]
    got, missing = [], []
    for n in names:
        rows = ADAPTERS[n](now) if n in ADAPTERS else None
        if rows is None:
            missing.append(n)
            continue
        got += [r for r in rows if in_dirs(r['cwd'], dirs) or (n, r['id']) in bindings]
    return got, missing


def session_source(session):
    return session.get('source') or session.get('agent')


def session_ids(session):
    return {sid for sid in (session.get('id'), session.get('native_id')) if sid}


def waiting_text(session, events, now):
    """会话正在等批准，或最近一条事件是在 24 小时内等回话。"""
    if 'waiting' in session:
        return session['waiting'] or ''
    if session.get('state') == 'error':
        return None
    ids = session_ids(session)
    paseo = session['id'] if session_source(session) == PASEO else None
    last = max((e for sid, e in events.items() if sid in ids or (paseo and e.get('paseo_session_id') == paseo)),
               key=lambda e: e['ts'], default=None)
    if last and last['kind'] == 'waiting' and 0 <= now - last['ts'] < 24 * 3600:
        return last['text'] or ''
    return None


def project_sessions(names, now, root, worktrees, snapshot=PASEO_UNREAD):
    """取原有会话列表、读不到的来源、可关联会话列表。Paseo 读不到时第三项为 None。"""
    paths = [w['path'] for w in worktrees]
    bindings = bound_sessions(worktrees)
    native, missing = sessions(names, now, root, paths, bindings)
    if snapshot is PASEO_UNREAD:
        snapshot = paseo_snapshot()
    if snapshot is None:
        return native, missing, None
    dirs = [os.path.realpath(d) for d in (root, *paths)]
    paseo_key = BRANCH_SESSION_KEYS[PASEO]
    paired = {(w[paseo_key], agent): w[key] for w in worktrees if w.get(paseo_key)
              for agent, key in BRANCH_SESSION_KEYS.items() if agent != PASEO and w.get(key)}
    local = {(s['agent'], s['id']): s for s in native}
    # Paseo 已读到时，也不把归档会话残留的本地日志算作另一个会话。
    duplicates = {(agent, sid) for (_, agent), sid in paired.items()}
    got, closed, closed_native = [], [], set()
    for s in snapshot.values():
        if s.get('archived') or ((PASEO, s['id']) not in bindings and not in_dirs(s['cwd'], dirs)):
            continue
        paired_id = paired.get((s['id'], s['agent']))
        native_id = paired_id or s['id']
        key = (s['agent'], native_id)
        if session_status(s) == 'closed':
            closed.append(s)
            closed_native.add(key)
            continue
        old = local.get(key)
        duplicates.add(key)
        session = dict(s, native_id=native_id, last_at=old.get('last_at') if old else None)
        if paired_id and old and old['busy'] and s['state'] == 'idle' and 'waiting' not in s:
            session.update(busy=True, runtime_busy=True)
        got.append(session)
    native = [s for s in native if (s['agent'], s['id']) not in duplicates]
    linked_native = [s for s in native if (s['agent'], s['id']) not in closed_native]
    return got + native, missing, got + closed + linked_native


def _session_matches(title, paths, sessions, bindings, project):
    def name_key(name):
        prefix = project + ' '
        name = name.split('｜', 1)[0].split('|', 1)[0].strip()
        return (name[len(prefix):] if project and name.casefold().startswith(prefix.casefold()) else name).strip().casefold()

    title_key = name_key(title) if title else ''
    for s in sessions:
        if (session_source(s), s['id']) in bindings:
            yield 'binding', s
        elif in_dirs(s.get('cwd'), paths):
            yield 'worktree', s
        elif title_key and name_key(s['name']) == title_key:
            yield 'name', s


def _matched(title, paths, sessions, bindings, project):
    matches = list(_session_matches(title, paths, sessions, bindings, project))
    if not any(session_source(s) == PASEO for _, s in matches):
        return [s for _, s in matches]
    best = min((MATCH_RANK[match], session_source(s) != PASEO) for match, s in matches)
    return [s for match, s in matches if (MATCH_RANK[match], session_source(s) != PASEO) == best]


def session_status(session):
    if 'waiting' in session:
        return 'wait'
    if session['busy']:
        return 'busy'
    state = session.get('state')
    return state if state in ('closed', 'error') else 'idle'


def session_link(match, session):
    link = dict(id=session['id'], source=session_source(session), provider=session['agent'], name=session['name'],
                status=session_status(session), match=match)
    if session.get('runtime_busy'):
        link['runtime_busy'] = True
    return link


def session_links(matches):
    """关联会话按匹配档和编号输出，等待状态来自 Paseo 的待批准列表。"""
    links = [session_link(match, s) for match, s in matches if isinstance(s['id'], str) and s['id']]
    return sorted(links, key=lambda s: (MATCH_RANK[s['match']], s['id'], s['source']))


def step_session_links(title, trees, sessions, project):
    paths = [os.path.realpath(w['path']) for w in trees if w.get('path')]
    return session_links(_session_matches(title, paths, sessions, bound_sessions(trees), project))


def detached_paseo_sessions(trees, sessions, paseo):
    known = {s['id'] for s in sessions if session_source(s) == PASEO}
    ids = {w.get('paseosession') for w in trees if not w.get('path')} - known
    return [s for sid in ids if (s := (paseo or {}).get(sid)) and not s.get('archived')]


def stopped_activity(title, trees, sessions, events, *, project, paseo, unavailable):
    """Last known activity and a session to show, or None when activity can't be ruled out."""
    paths = [os.path.realpath(w['path']) for w in trees if w.get('path')]
    bindings = bound_sessions(trees)
    for w in trees:
        if w.get('paseosession'):
            if paseo is None:
                return None
        elif any(w.get(BRANCH_SESSION_KEYS.get(source)) for source in unavailable):
            return None
    by_id = {(session_source(s), s['id']): s for s in sessions}
    for source, sid in bindings:
        if source == PASEO and sid in (paseo or {}):
            by_id.setdefault((source, sid), paseo[sid])
    matches = list(_session_matches(title, paths, by_id.values(), bindings, project))
    attached = [s for rank, s in matches if rank != 'name'] or [s for _, s in matches]
    if not attached and not bindings and (paseo is None or unavailable):
        return None
    if any(not s.get('archived') and (s['busy'] or 'waiting' in s) for s in attached):
        return None
    ids = {sid for _, sid in bindings} | {sid for s in attached for sid in session_ids(s)}
    last_event = max((e['ts'] for sid, e in events.items() if isinstance(e.get('ts'), (int, float))
                      and (sid in ids or e.get('paseo_session_id') in ids or (not ids and in_dirs(e.get('cwd'), paths)))),
                     default=0)

    def activity(s):
        native_at = session_activity(s['agent'], s.get('native_id', s['id']), s.get('last_at'))
        return max(s.get('updated_at') or 0, s.get('archived_at') or 0, native_at or 0)

    timed = [(activity(s), s) for s in attached]
    at = max((last for last, _ in timed), default=0)
    openable = [(last, s) for last, s in timed if session_source(s) == PASEO and not s.get('archived')]
    _, session = max(openable or timed, key=lambda pair: (pair[0], pair[1]['id']), default=(0, {}))
    return max(at, last_event), session.get('name'), session.get('id') if openable else None


def active_session(title, trees, sessions, events, now, project, waiting_hours, paseo_available=False):
    paths = [os.path.realpath(w['path']) for w in trees if w.get('path')]
    bindings = bound_sessions(trees)
    attached = _matched(title, paths, sessions, bindings, project)
    paseo = [s for s in attached if session_source(s) == PASEO]
    if not attached and paseo_available and any(agent == PASEO for agent, _ in bindings):
        # 列表里已经没有的绑定，不让旧的开工或等待事件把它变回来。
        return [], None, None, None
    ids = {sid for s in attached for sid in session_ids(s)}
    last = max((ev for sid, ev in events.items() if sid in ids or (not paseo and in_dirs(ev.get('cwd'), paths))),
               key=lambda e: e['ts'], default=None)
    hours = (now - last['ts']) / 3600 if last else None
    if paseo:
        waiting = next((s for s in paseo if 'waiting' in s), None)
        if waiting:
            event = {'session': waiting['id'], 'kind': 'waiting', 'text': waiting['waiting']}
            if 'reply_id' in waiting:
                event.update(reply_id=waiting['reply_id'], reply_name=waiting['reply_name'])
            return attached, event, 'waiting', 0
        return attached, last, 'busy' if any(s['busy'] for s in paseo) else 'idle', hours
    if last and last['kind'] == 'waiting' and hours < waiting_hours:
        status = 'waiting'
    elif any(s['busy'] for s in attached) or (not attached and last and last['kind'] == 'start'):
        status = 'busy'
    else:
        status = 'idle' if attached else None
    return attached, last, status, hours


def session_activity(agent, session, last_at=None):
    """Claude 用相应会话日志的活动时间，Codex 已由会话适配器读出。"""
    if agent != 'claude' or not _session_id(session):
        return last_at
    directory = os.path.expanduser(os.environ.get('CLAUDE_CONFIG_DIR') or '~/.claude')
    for path in glob.glob(os.path.join(directory, 'projects', '*', session + '.jsonl')):
        try:
            last_at = max(last_at or 0, os.path.getmtime(path))
        except OSError:
            continue
    return last_at


def session_name(agent, session, fallback):
    """Codex 有会话索引时取会话标题。"""
    if agent != 'codex' or not _session_id(session):
        return fallback
    path = os.path.join(os.path.dirname(_codex_root()), 'session_index.jsonl')
    try:
        with open(path, encoding='utf-8') as index:
            for line in index:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if isinstance(row, dict) and row.get('id') == session and isinstance(row.get('thread_name'), str):
                    fallback = row['thread_name'].strip() or fallback
    except OSError:
        pass
    return fallback


# ---------- 事件 ----------

def write_event(events_dir, agent, session, kind, text='', cwd=''):
    if kind not in KINDS or not session:
        return
    os.makedirs(events_dir, exist_ok=True)
    name = re.sub(r'[^\w.-]+', '-', '%s-%s' % (agent, session))
    rec = {'ts': time.time(), 'agent': agent, 'session': session, 'cwd': cwd, 'kind': kind, 'text': (text or '')[:500]}
    if sid := paseo_session_id():
        rec['paseo_session_id'] = sid
    with open(os.path.join(events_dir, name + '.jsonl'), 'a', encoding='utf-8') as f:
        f.write(json.dumps(rec, ensure_ascii=False) + '\n')


def last_events(events_dir, now, keep=7 * 86400):
    """每个会话最后一条事件：session -> 记录。太旧的不要。"""
    out = {}
    for f in glob.glob(os.path.join(events_dir, '*.jsonl')):
        try:
            if now - os.path.getmtime(f) > keep:
                continue
            with open(f, 'rb') as fh:
                fh.seek(0, 2)
                fh.seek(max(0, fh.tell() - 4000))
                rows = [l for l in fh.read().decode('utf-8', 'ignore').splitlines() if l.strip()]
            rec = json.loads(rows[-1])
        except (OSError, ValueError, IndexError):
            continue
        out[rec.get('session', '')] = rec
    return out
