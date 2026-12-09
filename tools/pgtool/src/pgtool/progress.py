# -*- coding: utf-8 -*-
"""跑得久的命令：输出进日志，跑着的时候每分钟打一行（跑了几分钟、日志最新一行）。pg land、pg deploy、pg check 共用这一个写法。"""
import os
import subprocess
import time
from .i18n import translator

t = translator(__name__)

TAIL = 40       # 失败时打印日志末尾几行


def say(msg):
    print(msg, flush=True)


def tail(path, n=TAIL):
    with open(path, encoding='utf-8', errors='replace') as f:
        return ''.join(f.readlines()[-n:]).rstrip()


def last_line(path):
    """日志最新一行（不算空行）；读不到是空串。"""
    try:
        with open(path, 'rb') as f:
            f.seek(max(0, os.path.getsize(path) - 4096))
            lines = [l.strip() for l in f.read().decode('utf-8', 'replace').splitlines() if l.strip()]
    except OSError:
        return ''
    return lines[-1][-200:] if lines else ''


def minutes(start, clock=time.monotonic):
    return ('%.1f' % ((clock() - start) / 60)).rstrip('0').rstrip('.')


def newest(log):
    """进度行默认的后半句：「，日志最新一行：…」（日志还是空的就没有）。"""
    line = last_line(log)
    return t('; latest log line: ') + line if line else ''


def run_logged(cmd, log, what, status=None, **kw):
    """跑一条命令，输出写进 log；跑着的时候每分钟打一行「还在跑<what>：<几> 分钟了<后半句>」，
    后半句是 status() 给的，不给就是 log 的最新一行。-> 退出码。"""
    tick = float(os.environ.get('PG_LAND_TICK_SECONDS') or 60)  # 测试可缩短间隔
    start = time.monotonic()
    with open(log, 'w', encoding='utf-8') as f:
        p = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, **kw)
        while True:
            try:
                return p.wait(timeout=tick)
            except subprocess.TimeoutExpired:
                say(t('  Still running{label} after {minutes} min{detail}', label=what, minutes=minutes(start), detail=status() if status else newest(log)))
