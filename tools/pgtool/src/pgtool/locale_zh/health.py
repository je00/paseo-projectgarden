"""Simplified Chinese messages for pgtool.health."""

MESSAGES = {
    '. ': '。',
    'Architecture': '架构健康',
    'Test health': '测试健康',
    'pg health: %s': 'pg health：%s',
    '%s: %s': '%s：%s',
    ', ': '、',
    (
        'Usage: pg health [<group>…] [--base <main>] [--json <result-file>] [--file <metrics-file>] '
        '[--policy <policy-file>]\n'
        '       pg health [<group>] --draft [--file <metrics-file>]\n'
        '       pg health --runs\n'
        '       pg health init|run|ratio|measure|base|set|show --help\n'
        '\n'
        'Metrics are defined in .health.json. Levels come from repos[].health or the JSON file passed to --policy. '
        'Blocking violations print red: and exit 1. Warnings print warn: and exit 0. Disabled metrics are skipped. '
        'Read or execution errors exit 2.\n'
        "--base defaults to the project's main branch. --json saves a version 2 result. --draft prints a baseline "
        'draft. --runs shows locally saved timings. See Code Health in projectgarden-rules.\n'
    ): (
        '用法：pg health [<组>…] [--base <主干>] [--json <结果文件>] [--file <指标定义>] [--policy <档位文件>]\n'
        '      pg health [<组>] --draft [--file <指标定义>]\n'
        '      pg health --runs\n'
        '      pg health init|run|ratio|measure|base|set|show --help\n'
        '\n'
        '代码健康的指标定义在仓库根 .health.json，档位由托管配置 repos[].health 决定。--policy 用指定 JSON 文件的档位。\n'
        '拦截档超出界限打印 red: 并退出 1，提醒档打印 warn: 并退出 0，关闭档不测量、不输出。无法读取或运行时退出 2。\n'
        '--base 默认项目的主干。--json 另存第 2 版的结果。--draft 打印一组指标的基线草稿。--runs 列出本机保存的时长。\n'
        '详细写法见技能 projectgarden-rules 的代码健康参考页。\n'
    ),
    '{where} not measured: {unmeasured}': '{where} 没量到：{unmeasured}',
    (
        'not compared: {where} only checks changes from this branch ({fork_why})'
    ): (
        'not compared: {where} 只看这次改到的项，{fork_why}'
    ),
    (
        'no baseline: {baseline} does not exist. Compare all entries as new (draft one with pg health {name} --draft)'
    ): (
        'no baseline: {baseline} 还没有，项都按新项比（pg health {name} --draft 起一份草稿）'
    ),
    (
        '{where} is enabled in project settings ({value}), but the current .health.json does not define it'
    ): (
        '{where} 已在项目设置中开启（{value}），但当前代码的 .health.json 未定义'
    ),
    'blocking': '拦截',
    'warning': '提醒',
    '{where} not measured: {e}': '{where} 没量到：{e}',
    (
        'pg health: {name}/{mid} not measured ({now}). Keeping the previous value in the draft\n'
    ): (
        'pg health：{name}/{mid} 量不到（{now}），草稿里留原来的\n'
    ),
    '{a} requires a value': '{a} 后面要写值',
    'Unknown option {a}. See pg health --help': '不认的选项 {a}（pg health --help 看用法）',
    '{name}/{mid} not measured: {error}': '{name}/{mid} 没量到：{error}',
    '{red:d} blocking issues, {warn:d} warnings': '拦截 {red:d} 处，提醒 {warn:d} 条',
    'passed': '通过',
    'No commits yet. Timing cannot be saved against a commit': '仓库还没有提交，时长没法按提交存',
    'Code health configuration': '代码健康配置',
    '--draft requires one defined group (available: {items})': '--draft 要指定一组已定义的指标（有 {items}）',
    'No divergence from {ref}': '跟 {ref} 比没有分叉',
    (
        'note: upstream: no comparison point at fork {mb} ({e}). Use changed files'
    ): (
        'note: upstream: 分叉点 {mb} 找不到比较点（{e}），按改到的文件算'
    ),
    (
        'note: not compared: {why}. Skipping relaxation reasons and changed-only comparisons'
    ): (
        'note: not compared: {why}。放宽理由和只看改到的项这次不查'
    ),
    'Run pg health in a Git repository': 'pg health 要在 Git 仓库里跑',
    'Level policy file': '档位文件',
}
