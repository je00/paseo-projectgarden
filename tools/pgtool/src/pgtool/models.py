# -*- coding: utf-8 -*-
"""本机模型表：按步查建议，读取名单、格子和改表记录，见 spec「模型表和开工记录」。
这里是表和名单文件唯一的读写处。"""
from contextlib import contextmanager
import json
import os
import re
import time
from pathlib import Path

from . import oscompat as OS
from . import data_paths as D, effort as F
from .i18n import translator

t = translator(__name__)

DIFFICULTY = {'easy': 'Easy', 'medium': 'Medium', 'hard': 'Hard'}
TYPES = {'frontend': 'Frontend', 'backend': 'Backend', 'architecture': 'Architecture', 'docs': 'Documentation', 'ops': 'Operations'}
# 可恢复继承的会话格，以及查兜底之前的上级键。
_SESSION_PARENT_KEYS = {'promote': ('dispatch',), 'detail': ('dispatch',), 'retro': ('dispatch',), 'deploy': ()}
PAGE_ROWS = (['%s/%s' % (k, d) for k in TYPES for d in DIFFICULTY]
             + ['review/' + d for d in DIFFICULTY] + ['dispatch', *_SESSION_PARENT_KEYS, 'fallback'])
_SLUG = re.compile(r'[\w.-]+')


def home(directory=None):
    if directory is not None:
        return Path(directory).resolve()
    return D.store_path('config')


def _data_file(directory, area, name):
    if directory is not None:
        return D.checked_path(home(directory), name)
    return D.store_path(area, name)


def _table(path):
    """整份表文件（写回时留着别的键和通配行）；读不出是 None。"""
    if path.is_symlink():
        return None
    try:
        with path.open(encoding='utf-8') as f:
            table = json.load(f)
    except (OSError, ValueError):
        return None
    return table if isinstance(table, dict) and isinstance(table.get('rows'), dict) else None


def _rows(table):
    if table is None:
        return None
    out = {}
    for key, row in table['rows'].items():
        if not isinstance(row, dict):
            continue
        fields = ('provider', 'model', 'effort') if 'effort' in row else ('provider', 'model')
        if all(isinstance(row.get(k), str) and row[k].strip() for k in fields):
            out[key] = {k: row[k].strip() for k in fields}
    return out


def _cached_list(directory):
    try:
        with _data_file(directory, 'cache', D.MODEL_LIST).open(encoding='utf-8') as f:
            doc = json.load(f)
    except (OSError, ValueError):
        return {}
    providers = doc.get('providers') if isinstance(doc, dict) else None
    return providers if isinstance(providers, dict) else {}


def _text(value):
    return (isinstance(value, str) and bool(value.strip()) and value == value.strip()
            and not re.search(r'[\ud800-\udfff]', value))


def _normalize_list(providers):
    """旧名单的别名只用来迁移和比较，当前可选项一律用完整名。"""
    out = {}
    for provider, group in providers.items():
        if not isinstance(group, dict) or not isinstance(group.get('models'), list):
            continue
        saved = group.get('aliases')
        aliases = {k: v for k, v in saved.items() if _text(v)} if isinstance(saved, dict) else {}
        models = {}
        for item in group['models']:
            if not isinstance(item, dict) or not _text(item.get('id')):
                continue
            mid = item['id']
            full = item.get('full') or mid
            if not _text(full):
                full = mid
            if mid != full:
                aliases[mid] = full
            efforts = item.get('efforts')
            options = [e for e in efforts if _text(e)] if isinstance(efforts, list) else []
            if full in models:
                models[full]['efforts'] = list(dict.fromkeys(models[full]['efforts'] + options))
            else:
                models[full] = dict(item, id=full, full=full, name=item.get('name') or full, efforts=options)
        out[provider] = dict(group, models=list(models.values()), aliases=aliases)
        if group.get('available') is not False:
            out[provider].pop('available', None)
    return out


def read_list(directory=None):
    return _normalize_list(_cached_list(directory))


def full_model_names(known):
    """当前完整名优先，其余按保存的别名映射比较。"""
    names = {}
    for provider, group in known.items():
        current = {m['id'] for m in group['models']}
        names.update({(provider, k): v for k, v in group.get('aliases', {}).items()})
        names.update({(provider, k): k for k in current})
    return names


def _legacy_model_names(raw, known):
    """只有旧格式名单在读表时触发迁移；新名单的别名仍可用于解析原格。"""
    return full_model_names({
        provider: group for provider, group in known.items()
        if group.get('available') is not False
        and any(isinstance(model, dict) and model.get('id') != model.get('full')
                for model in raw[provider]['models'])
    })


def _valid_models(provider, entries):
    if not isinstance(entries, list):
        raise ValueError(t('{provider} needs an array of models', provider=provider))
    models = {}
    for position, entry in enumerate(entries, 1):
        label = t('{provider} model #{index}', provider=provider, index=position)
        if not isinstance(entry, dict) or not all(_text(entry.get(k)) for k in ('id', 'model')):
            raise ValueError(t('{model} needs a nonempty id and model', model=label))
        mid, options, default = entry['id'], entry.get('thinkingOptionIds'), entry.get('defaultThinkingOptionId')
        if not isinstance(options, list) or not all(map(_text, options)) or len(set(options)) != len(options):
            raise ValueError(t('{model} needs an array of distinct thinkingOptionIds', model=label))
        if default is not None and default not in options:
            raise ValueError(t('{model} defaultThinkingOptionId must be a supported option', model=label))
        if mid in models:
            raise ValueError(t('{model} duplicates id {id!r}', model=label, id=mid))
        models[mid] = {'id': mid, 'full': mid, 'name': entry['model'], 'efforts': options, 'default': default}
    return models


def _valid_group(provider, group):
    if not isinstance(group, dict):
        return None, _valid_models(provider, group)
    label = group.get('label')
    if 'label' in group and not _text(label):
        raise ValueError(t('{provider} needs a nonempty display label', provider=provider))
    available = group.get('available', True)
    if not isinstance(available, bool):
        raise ValueError(t('{provider} available must be a boolean', provider=provider))
    if not available:
        if 'models' in group:
            raise ValueError(t('{provider} is unavailable and must omit models', provider=provider))
        return label, None
    return label, _valid_models(provider, group.get('models'))


def _sync_aliases(provider, old, offered, used):
    """按新名单确认窗口后缀的完整名，保留历史开工记录使用的映射。"""
    aliases = dict(old.get('aliases', {}))
    candidates = used | aliases.keys() | {item['id'] for item in old.get('models', [])}
    available = {(provider, mid): mid for mid in offered}
    for mid in sorted(candidates - offered.keys()):
        full = aliases.get(mid, mid)
        base = F.full_model(available, provider, full)
        if base != full:
            aliases[mid] = base
    return aliases


def set_list(payload, directory=None, *, snapshot=False):
    """整份校验后在同一把锁里合并名单和可用状态。"""
    if not isinstance(payload, dict) or not payload:
        raise ValueError(t('Provide a nonempty JSON object listing models'))
    if not all(_text(name) for name in payload):
        raise ValueError(t('Provider IDs must be nonempty strings'))
    supplied = {name: _valid_group(name, group) for name, group in payload.items() if group is not None}
    if not supplied and not snapshot:
        return
    d = home(directory)
    with write_lock(d):
        raw = _cached_list(directory)
        known = _normalize_list(raw)
        if snapshot:
            supplied.update(dict.fromkeys(known.keys() - payload.keys(), (None, None)))
        if not supplied:
            return
        fresh = {provider for provider, (_, offered) in supplied.items() if offered is not None}
        paths = [_file(d, None), *sorted(d.glob('models.*.json'))] if fresh else []
        tables = {path: _table(path) for path in paths}
        used = {}
        for table in tables.values():
            for row in (_rows(table) or {}).values():
                used.setdefault(row['provider'], set()).add(row['model'])
        ts = int(time.time())
        for provider, (label, offered) in supplied.items():
            old = known.get(provider, {})
            if offered is None:
                kept = raw[provider] if provider in known else {'models': []}
                group = dict(kept, ts=ts, available=False)
            else:
                group = {'ts': ts, 'models': list(offered.values())}
                aliases = _sync_aliases(provider, old, offered, used.get(provider, set()))
                if aliases:
                    group['aliases'] = aliases
                label = label or old.get('label')
            if _text(label):
                group['label'] = label
            raw[provider] = group
        # 处理停用、加载中和恢复的同步只更新缓存。普通名单更新沿用旧表迁移。
        recovering = any(known.get(provider, {}).get('available') is False for provider in fresh)
        if not snapshot and fresh == payload.keys() and not recovering:
            current = {p: g for p, g in _normalize_list(raw).items() if g.get('available') is not False}
            _migrate_tables(tables, full_model_names(current))
        _save(_data_file(directory, 'cache', D.MODEL_LIST), {'providers': raw})


def usable(row, known):
    """有同步过名单时，提供方、模型和写了的档都要在里面。"""
    p = known.get(row['provider'])
    if p is None or 'ts' not in p:
        return not any('ts' in group for group in known.values())
    if p.get('available') is False:
        return False
    m = next((m for m in p['models'] if m['id'] == row['model']), None)
    return m is not None and ('effort' not in row or row['effort'] in m['efforts'])


def _resolved_row(row, names):
    model = F.full_model(names, row['provider'], row['model'])
    return row if model == row['model'] else dict(row, model=model)


def _mark_gone(rows, known):
    """名单里没了的格留着键、值换成 None：查到它时直接按兜底算。"""
    names = full_model_names(known)
    resolved = {key: _resolved_row(row, names) for key, row in rows.items()}
    return {key: row if usable(row, known) else None for key, row in resolved.items()}


def _converted(table, names):
    if table is None or not names:
        return None
    changes = {}
    for key, row in (_rows(table) or {}).items():
        resolved = _resolved_row(row, names)
        if resolved != row:
            changes[key] = dict(table['rows'][key], model=resolved['model'])
    if changes:
        return dict(table, rows={**table['rows'], **changes})
    return None


def _backup(path):
    original = path.read_bytes()
    number = 0
    while True:
        backup = path.with_name(path.name + ('.bak.%d' % number if number else '.bak'))
        try:
            os.link(path, backup)
            return
        except FileExistsError:
            if backup.is_file() and backup.read_bytes() == original:
                return
            number += 1


def _migrate_tables(tables, names):
    """持写锁迁移，每张表写回前留下原文件。"""
    for path, table in tables.items():
        converted = _converted(table, names)
        if converted is not None:
            _backup(path)
            _save(path, converted)
            tables[path] = converted


def _tables(d, directory, slug):
    paths = [_file(d, None)]
    if slug and _SLUG.fullmatch(slug):
        paths.append(_file(d, slug))
    raw = _cached_list(directory)
    known = _normalize_list(raw)
    names = _legacy_model_names(raw, known)
    tables = {path: _table(path) for path in paths}
    if any(_converted(table, names) is not None for table in tables.values()):
        with write_lock(d):
            raw = _cached_list(directory)
            known = _normalize_list(raw)
            tables = {path: _table(path) for path in paths}
            _migrate_tables(tables, _legacy_model_names(raw, known))
    default = _rows(tables[paths[0]])
    override = _rows(tables[paths[1]]) if len(paths) > 1 else None
    return default, override, known


def _merged(default, override, known):
    if default is None:
        return {}
    return _mark_gone({**default, **(override or {})}, known)


def load(slug, directory=None):
    """同一格优先读项目覆盖。没有本机表时无建议。名单里没了的格是 None（lookup 按兜底算）。"""
    default, override, known = _tables(home(directory), directory, slug)
    return _merged(default, override, known)


def _keys(kind, difficulty):
    if kind == 'dispatch':
        return ('dispatch',)
    if kind in _SESSION_PARENT_KEYS:
        return (kind, *_SESSION_PARENT_KEYS[kind])
    if kind == 'review':
        return ('review/' + difficulty,) if difficulty else ()
    if kind == 'fallback':
        return ()
    return (kind + '/' + difficulty, '*/' + difficulty, kind + '/*', '*/*') if difficulty else ()


def find(rows, kind, difficulty=None):
    """-> (查到的行或 None, 第一个对上的键, 那格没了没有)。没了的格按兜底，兜底也没了是 None。"""
    key = next((k for k in (*_keys(kind, difficulty), 'fallback') if k in rows), None)
    if key is None:
        return None, None, False
    if rows[key] is not None:
        return rows[key], key, False
    return rows.get('fallback'), key, True


def lookup(rows, kind, difficulty=None):
    return find(rows, kind, difficulty)[0]


def recommend(rows, step):
    kinds, level = step['types'], step['difficulty']
    if not kinds or not level:
        return {}
    main, _, gone = find(rows, kinds[0], level)
    return {'main': main, 'gone': gone,
            'secondary': {k: v for k in kinds[1:] if (v := lookup(rows, k, level)) is not None},
            'review': lookup(rows, 'review', level), 'fallback': rows.get('fallback')}


def classification_summary(step):
    difficulty = t(DIFFICULTY.get(step['difficulty'], ''))
    types = t(', ').join(t(TYPES[k]) for k in step['types'] if k in TYPES)
    return ' · '.join(filter(None, (difficulty, types))) or '—'


def classification(step):
    level, kinds, hits = step.get('difficulty'), step.get('types'), step.get('hits')
    if not (level or kinds or hits is not None):
        return ''
    difficulty = '%s（%s）' % (t(DIFFICULTY[level]), level) if level in DIFFICULTY else t('not recorded')
    types = '、'.join('%s（%s%s）' % (t(TYPES[k]), k, t(', primary') if i == 0 else '') for i, k in enumerate(kinds or ()) if k in TYPES)
    questions = '、'.join('%d %s' % (i, F.hit_name(F.NAMES[i - 1])) for i in hits or () if 1 <= i <= 4)
    return t('Difficulty {difficulty} · Types {types} · Planning questions {hits}', difficulty=difficulty, types=types or t('not recorded'), hits=questions or (t('none') if hits == [] else t('not recorded')))


def advice(suggestions, primary):
    if suggestions.get('gone'):
        yield (t('This model table entry refers to an unavailable provider, model, or effort. ') + (t('Using the fallback') if suggestions.get('main') else t('The fallback is unavailable too'))
               + t('. Update the entry in Model Table on the board'))
    if suggestions.get('main'):
        yield t('Recommended primary session ({type}): {setting}', type=t(TYPES[primary]), setting=F.setting_text(suggestions['main']))
    for kind, row in suggestions.get('secondary', {}).items():
        yield t('Suggested for secondary work ({type}): {setting} (for work you can delegate independently)', type=t(TYPES[kind]), setting=F.setting_text(row))
    if suggestions.get('review'):
        yield t('Recommended review subagent: {setting}', setting=F.setting_text(suggestions['review']))
    if suggestions.get('fallback'):
        yield t('Fallback: {setting} (if the primary recommendation is unavailable)', setting=F.setting_text(suggestions['fallback']))


# ---------- 读写模型表和改表记录 ----------

@contextmanager
def write_lock(directory=None):
    """网页和命令串行写表和记录，也在同一把锁下更新模型名单。"""
    d = home(directory)
    d.mkdir(parents=True, exist_ok=True)
    with OS.open_lock(D.checked_path(d, D.MODEL_LOCK)) as lock:
        OS.lock_file(lock)
        yield


def _save(path, obj):
    """整份写到旁边再换上，让读的一方始终读到完整的表。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name('.%s.%d.tmp' % (path.name, os.getpid()))
    try:
        with tmp.open('w', encoding='utf-8') as f:
            json.dump(obj, f, ensure_ascii=False, indent=2)
            f.write('\n')
        OS.replace(tmp, path)
    except (OSError, ValueError):
        tmp.unlink(missing_ok=True)
        raise


def _file(directory, slug):
    return D.checked_path(directory, D.model_table(slug))


def check(to, known):
    """校验一格：只能是已收到名单里的模型；有档栏的必须选一档、只能选它支持的。对就是 None，不对是一句话。"""
    if not isinstance(to, dict) or set(to) - {'provider', 'model', 'effort'}:
        return t('Invalid model table entry')
    provider = to.get('provider')
    p = known.get(provider) if isinstance(provider, str) else None
    if p is None or 'ts' not in p:
        return t('This provider has no model list')
    if p.get('available') is False:
        return t('This provider is unavailable in Paseo')
    m = next((m for m in p['models'] if m['id'] == to.get('model')), None)
    if m is None:
        return t('Model absent from the list. Refresh to check for changes')
    if m['efforts'] and to.get('effort') not in m['efforts']:
        return t('Choose an effort supported by this model')
    if not m['efforts'] and 'effort' in to:
        return t('This model has no separate effort setting')
    return None


def _save_changes(path, log_path, table, records):
    """确认记录能追加再换表。换表失败时把这批记录截掉。"""
    data = ''.join(json.dumps(rec, ensure_ascii=False) + '\n' for rec in records).encode('utf-8')
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open('ab', buffering=0) as log:
        start = log.tell()
        try:
            if log.write(data) != len(data):
                raise OSError(t('Incomplete model table change'))
            _save(path, table)
        except (OSError, ValueError):
            log.truncate(start)
            raise


def put_many(changes, slug=None, directory=None, now=None):
    """先校验所有格，再写一张表。返回 None 或 (格键, 原因)，表本身有问题时格键为 None。"""
    if slug is not None and not _SLUG.fullmatch(slug):
        return None, t('Invalid project slug')
    d = home(directory)
    with write_lock(d):
        raw = _cached_list(directory)
        known = _normalize_list(raw)
        for key, to in changes.items():
            if key not in PAGE_ROWS:
                return key, t('No such model table entry')
            if to is None:
                if slug is None and key not in _SESSION_PARENT_KEYS:
                    return key, t('Replace a default table entry with a new value')
            else:
                why = check(to, known)
                if why:
                    return key, why
        path = _file(d, slug)
        table = _table(path)
        if table is None:
            if path.exists():
                return None, t('Could not read the table ({error}). Fix the file and retry', error=path.name)
            table = {'rows': {}}
        if slug is None and all(to is None and table['rows'].get(key) is None for key, to in changes.items()):
            return None
        converted = _converted(table, _legacy_model_names(raw, known))
        if converted is not None:
            _backup(path)
            table = converted
        rows, records = table['rows'], []
        ts = int(now if now is not None else time.time())
        for key, to in changes.items():
            old = rows.get(key)
            if old == to:
                continue
            if to is None:
                rows.pop(key, None)
            else:
                to = {k: to[k] for k in ('provider', 'model', 'effort') if k in to}
                rows[key] = to
            records.append({'ts': ts, **({'project': slug} if slug else {}), 'row': key, 'from': old, 'to': to})
        if records:
            _save_changes(path, _data_file(directory, 'machine', D.MODEL_LOG), table, records)
        elif converted is not None:
            _save(path, table)
    return None


def history(directory=None):
    """改表记录，旧的在前；读不出的行跳过。"""
    try:
        with _data_file(directory, 'machine', D.MODEL_LOG).open(encoding='utf-8') as f:
            lines = f.read().splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if isinstance(rec, dict) and isinstance(rec.get('ts'), (int, float)) and isinstance(rec.get('row'), str):
            out.append(rec)
    return out


def version_at(slug, ts, directory=None, log=None):
    """ts 那一刻这个项目生效的表是第几版：之前改默认表的和改这个项目的记录共几行（0 是有记录之前），和最后那行的时刻。"""
    mine = [r for r in (history(directory) if log is None else log)
            if r['ts'] <= ts and r.get('project') in (None, slug)]
    return len(mine), (mine[-1]['ts'] if mine else None)


def read(slug=None, directory=None):
    """输出模型表格子的字段，见 spec「模型表命令」。"""
    d = home(directory)
    default, override, known = _tables(d, directory, slug)
    here_rows = (override if slug else default) or {}
    merged = _merged(default, override, known)
    names = full_model_names(known)
    out = {}
    for key in PAGE_ROWS:
        kind, _, level = key.partition('/')
        if key == 'fallback':
            used, hit = merged.get('fallback'), ('fallback' if 'fallback' in merged else None)
        else:
            used, hit, _ = find(merged, kind, level or None)
        here = here_rows.get(key)
        gone = here is not None and not usable(_resolved_row(here, names), known)
        src = None
        if gone and key != 'fallback' and known.get(here['provider'], {}).get('available') is False:
            src = 'fallback'
        elif here is None and hit:
            if hit == 'fallback' or merged[hit] is None:
                src = 'fallback'
            elif hit == key:
                src = 'default'
            elif hit == 'dispatch':
                src = 'dispatch'
            else:
                src = 'wild'
        out[key] = {'here': here, 'gone': gone, 'used': used, 'from': src}
    return {'project': slug, 'rows': here_rows, 'cells': out, 'model_list': {n: {k: v for k, v in p.items() if k != 'aliases'} for n, p in known.items()}}
