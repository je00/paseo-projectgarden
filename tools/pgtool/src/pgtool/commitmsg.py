# -*- coding: utf-8 -*-
"""pg hook commit-msg <说明文件> [--warn]：照技能 commit-style 查一条提交说明（git 的 commit-msg 钩子调它，`pg hooks` 装）。

查：标题的类型、范围、冒号写法和长度；标题和正文之间空一行；trailer 键的写法（已知键的大小写、半角冒号、基线键全小写）；
Step 的号不带 #。
不查：合并说明（git 默认的 Merge …）、git 默认的 Revert "…"、fixup!/squash!/amend!。
退出码：0 过了（--warn 时有毛病也是 0，只打印），1 没过，2 用法错。
"""
import re
import sys
from .i18n import translator

t = translator(__name__)

TYPES = ('feat', 'fix', 'docs', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert')
SUBJECT = re.compile(r'^(%s)(\([^()\s][^()]*\))?(!)?: \S' % '|'.join(TYPES))
KNOWN = {k.lower(): k for k in ('Step', 'Requested-by', 'Refs', 'Fixes', 'BREAKING CHANGE', 'Co-authored-by', 'Branches')}
TRAILER = re.compile(r'^([A-Za-z][A-Za-z0-9-]*(?: CHANGE)?)\s*[:：]\s?(.*)$')
MAX_SUBJECT = 72


def lines_of(text):
    out = []
    for line in text.splitlines():
        if line.startswith('# ------------------------ >8 ------------------------'):
            break
        if not line.startswith('#'):
            out.append(line.rstrip())
    while out and not out[-1]:
        out.pop()
    while out and not out[0]:
        out.pop(0)
    return out


def check(text):
    lines = lines_of(text)
    if not lines:
        return [t('The commit message is empty')]
    subj = lines[0]
    if subj.startswith(('Merge ', 'Revert "', 'fixup! ', 'squash! ', 'amend! ')):
        return []
    bad = []
    if not SUBJECT.match(subj):
        bad.append(t('Use "<type>(<scope>): <description>" with one of these types: {types}. Put one space after the ASCII colon: {subject}', types='/'.join(TYPES), subject=subj))
    if len(subj) > MAX_SUBJECT:
        bad.append(t('Subject has {length} characters (limit {limit}). Move details to the body', length=len(subj), limit=MAX_SUBJECT))
    if subj.endswith(('。', '.')):
        bad.append(t('Remove the period at the end of the subject'))
    if len(lines) > 1 and lines[1]:
        bad.append(t('Leave a blank line between the subject and body'))
    # trailer：最后一段里像「键: 值」的行
    tail = []
    for line in reversed(lines[1:]):
        if not line:
            break
        tail.append(line)
    for line in reversed(tail):
        m = TRAILER.match(line)
        if not m:
            continue
        key, colon = m.group(1), line[len(m.group(1)):].lstrip()[:1]
        low = key.lower()
        if low.endswith('-baseline'):
            if key != low:
                bad.append(t('Use lowercase baseline trailer keys: {line}', line=line))
        elif low in KNOWN and key != KNOWN[low] and low != 'co-authored-by':
            bad.append(t('Use the trailer key {key}: {line}', key=KNOWN[low], line=line))
        elif low not in KNOWN:
            continue
        if colon == '：':
            bad.append(t('Use an ASCII colon followed by a space in trailers: {line}', line=line))
        if low == 'step' and any(re.match(r'^#\d+$', v.strip()) for v in m.group(2).split(',')):
            bad.append(t('Omit # from Step values (use Step: 12). A leading # prevents pg from linking the commit to the step and can link to an issue on the hosting platform: {line}', line=line))
        if low == 'breaking change' and '!' not in subj.split(':', 1)[0]:
            bad.append(t('Add ! before the subject colon when using BREAKING CHANGE'))
    return bad


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 1:
        print(t('Usage: pg hook commit-msg <message-file> [--warn]'))
        return 2
    with open(args[0], encoding='utf-8', errors='replace') as f:
        bad = check(f.read())
    if not bad:
        return 0
    head = t('Commit message guidance (see the commit-style skill):') if '--warn' in argv else t('Commit message rejected. Follow the commit-style skill and commit again:')
    sys.stderr.write(head + '\n' + '\n'.join('- ' + b for b in bad) + '\n')
    return 0 if '--warn' in argv else 1

