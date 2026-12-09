"""Resolve the local planning time zone and convert instants or wall times."""
from datetime import datetime, timezone
import os
from pathlib import Path
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from . import planstore

USAGE = 'pg timezone show [--json] | pg timezone set <IANA|system>'


def _zone(name, *, strict=True):
    try:
        return ZoneInfo(name)
    except (ValueError, ZoneInfoNotFoundError):
        if strict:
            raise ValueError(f'Invalid IANA time zone: {name!r}') from None
        return None


def _zone_path(path):
    try:
        resolved = str(Path(path).resolve(strict=True))
    except (OSError, RuntimeError):
        return None
    return resolved.partition('/zoneinfo/')[2] or None


def _system_zone():
    tz = os.environ.get('TZ')
    if tz is None:
        name = _zone_path('/etc/localtime')
    else:
        name = tz.removeprefix(':') or 'UTC'
        if name.startswith('/'):
            name = _zone_path(name)
    return _zone(name, strict=False) if name else None


def _resolve(configured):
    override = os.environ.get('PG_TZ')
    return _zone(override or configured) if override or configured else _system_zone()


def _effective_zone():
    override = os.environ.get('PG_TZ')
    return _zone(override) if override else _resolve(planstore.read_index()['timezone'])


def local_time(ts=None):
    now = datetime.fromtimestamp(time.time() if ts is None else ts, timezone.utc)
    return now.astimezone(_effective_zone())


def local_date(ts=None):
    return local_time(ts).date()


def wall_timestamp(wall):
    return wall.replace(tzinfo=_effective_zone()).timestamp()


def info():
    configured = planstore.read_index()['timezone']
    zone = _resolve(configured)
    if zone is not None:
        effective = zone.key
    else:
        offset = datetime.now().astimezone().strftime('%z')
        effective = 'UTC' if offset == '+0000' else f'{offset[:3]}:{offset[3:5]}'
    return {'configured': configured or None, 'effective': effective}


def set_timezone(value):
    if value != 'system':
        _zone(value)
    planstore.set_timezone('' if value == 'system' else value)
