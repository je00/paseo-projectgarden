"""Simplified Chinese messages for pgtool.health_config."""

MESSAGES = {
    ', ': '、',
    '{where} must be a JSON object': '{where} 应该是 JSON 对象',
    '{where} contains unknown keys: {items}': '{where} 有不认的键 {items}',
    '{where} is missing {items}': '{where} 缺 {items}',
    '{where} must be a nonempty list of path patterns': '{where} 应该是路径模式的列表，至少一个',
    '{at} must give positive CPU seconds by suite': '{at} 应该按套名写大于 0 的 CPU 秒数',
    '{at}.class must be positive CPU seconds': '{at}.class 应该是大于 0 的 CPU 秒数',
    '{at}.machine must be a machine ID': '{at}.machine 应该是机器号',
    '{at} requires budget.machine': '{at} 需要 budget.machine',
    '{at}.commit must be a full Git commit hash': '{at}.commit 应该是完整的 Git 提交号',
    '{at}.total requires at least one measured suite': '{at}.total 至少登记一套实测时长',
    '{at}.at must be YYYY-MM-DD': '{at}.at 应该写 YYYY-MM-DD',
    'repos[].health must be a JSON object keyed by group': 'repos[].health 应该是按组名写的 JSON 对象',
    'repos[].health contains unknown group {name}': 'repos[].health 有不认的组名 {name}',
    '{at}.levels must be a JSON object keyed by metric': '{at}.levels 应该是按指标名写的 JSON 对象',
    (
        '{at}.levels.{mid} has an invalid metric or level. Use off, warn, or block'
    ): (
        '{at}.levels.{mid} 的指标名或档位不对，档位可用 off、warn、block'
    ),
    (
        '{where} must use test for standard and configure at least one suite'
    ): (
        '{where} 的 standard 只认 test，且要登记至少一套 suites'
    ),
    '{at}.name must be a unique lowercase English suite name': '{at} 的 name 要用不重复的小写英文套名',
    '{at}.runner must be one of {items}': '{at}.runner 只能是 {items}',
    '{at}.run and one must be commands': '{at} 的 run 和 one 应该是命令',
    '{at}.dir must be a relative path inside the repository': '{at}.dir 应该是仓库内的相对目录',
    'Code health configuration': '代码健康配置',
    '$schema must be a string': '$schema 应该是字符串',
    'groups must be a list of groups': 'groups 应该是组的列表',
    (
        '{where}.name must be a lowercase English group name and cannot use {items}: {name!r}'
    ): (
        '{where} 的 name 要用小写英文组名，且不能用 {items}：{name!r}'
    ),
    'Group name {name} is duplicated': '组名 {name} 重了',
    '{where}.baseline must be a relative path inside the repository': '{where} 的 baseline 应该是仓库内的相对路径',
    '{where}.title must be a string': '{where} 的 title 应该是字符串',
    '{where}.metrics must be a list of metrics': '{where} 的 metrics 应该是指标的列表',
    (
        'Only one group in .health.json may use the built-in test health standard'
    ): (
        '.health.json 只能有一组采用内置测试健康标准'
    ),
    '{where}.metrics[{j:d}]': '{where} 的 metrics[{j:d}]',
    '{at}.id must be lowercase English: {mid!r}': '{at} 的 id 要小写英文：{mid!r}',
    '{where} contains duplicate metric {mid}': '{where} 的指标 {mid} 重了',
    '{where}.worse must be one of {items}': '{where} 的 worse 只能是 {items}',
    '{where}.{k} must be numeric': '{where} 的 {k} 应该是数',
    '{where}.grow cannot be negative': '{where} 的 grow 不能是负的',
    '{where}.register must be over or all': '{where} 的 register 只能是 over 或 all',
    '{where}.only_changed must be true or false': '{where} 的 only_changed 是 true 或 false',
    '{where}.{key} must be a string': '{where} 的 {key} 应该是字符串',
    '{where}.count must choose one of {items}': '{where} 的 count 从 {items} 里选一种',
    '{where}.cmd must be a command': '{where} 的 cmd 应该是一条命令',
    '{where}.count.{kind}': '{where} 的 count.{kind}',
    '{where}.count.{kind}.{k}': '{where} 的 count.{kind}.{k}',
    '{where}.count.regex.{k} is not a regular expression ({e})': '{where} 的 count.regex.{k} 不是正则（{e}）',
    '{what} {path} contains invalid JSON ({e})': '{what} {path} 不是合法的 JSON（{e}）',
    'Baseline': '基线',
    (
        'Baseline {baseline} must be {{metric: {{item: number}}}} or {{metric: number}}'
    ): (
        '基线 {baseline} 应该是 {{指标: {{项: 数}}}} 或 {{指标: 数}}'
    ),
    'Baseline {mid} must be a number or {{item: number}}': '基线里的 {mid} 应该是一个数或 {{项: 数}}',
}
