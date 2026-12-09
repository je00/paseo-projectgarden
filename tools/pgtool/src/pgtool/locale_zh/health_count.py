"""Simplified Chinese messages for pgtool.health_count."""

MESSAGES = {
    ': ': '：',
    'Cannot read test blob {oid}': '读不到测试文件对象 {oid}',
    'Command timed out after {CMD_TIMEOUT:d} seconds': '命令跑了 {CMD_TIMEOUT:d} 秒没完',
    'Command exited with status {p:d}{value}': '命令退出码 {p:d}{value}',
    'Command output is not JSON': '命令的输出不是 JSON',
    'Command output must be an item-to-number object or a list': '命令打的不是 {项: 数} 也不是名单',
}
