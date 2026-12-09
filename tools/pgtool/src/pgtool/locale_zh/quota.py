"""Simplified Chinese messages for pgtool.quota."""

MESSAGES = {
    'Usage: pg quota [--json] | pg quota set <positive-integer|default> | pg quota run [--max N] -- <command…>': '用法：pg quota [--json] | pg quota set <正整数|default> | pg quota run [--max N] -- <命令…>',
    'pg quota run [--max N] -- <command…>': 'pg quota run [--max N] -- <命令…>',
    'Quota wait timed out. Starting with one extra slot.': '并行额度等过时限，超领 1 份开跑',
    ', ': '、',
    'allocation lock or another process': '分配锁或其他进程',
    'Waiting for quota held by {holders}': '等并行额度：{holders} 占着',
    'Quota must be a positive integer or default': '并行额度要写正整数或 default',
    'Local parallel quota: {quota}': '本机并行额度 {quota} 份',
    'Local parallel quota: {quota} (default)': '本机并行额度 {quota} 份（默认）',
    'Note: A quota above the local default can increase CPU time and cause timing checks to fail.': 'note: 并行额度超过本机默认值，CPU 秒会变多，时长预算可能误拦',
    'Provide a command after -- and use a positive integer for --max': '需要 -- 后的命令，--max 要写正整数',
    'Local parallel quota: {quota} (default: {default})': '本机并行额度 {quota} 份（默认 {default}）',
    'Slot': '份',
    'Extra slot': '超领',
    'starting': '准备中',
    '  {label} {slot}: {holder} {command}': '  {label} {slot}：{holder} {command}',
}
