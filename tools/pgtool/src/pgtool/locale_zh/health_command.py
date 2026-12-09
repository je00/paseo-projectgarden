"""Simplified Chinese messages for pgtool.health_command."""

MESSAGES = {
    '{name}/{mid} is unsupported: {reason}': '{name}/{mid} 不支持：{reason}',
    'pg health run %s: %s': 'pg health run %s：%s',
    '%s: %s': '%s：%s',
    '%s (%d/3)': '%s（%d/3）',
    'pg health %s: %s': 'pg health %s：%s',
    ', ': '、',
    (
        'pg health init [--repo <repository>] [--finish [--levels warn|default]]'
    ): (
        'pg health init [--repo <仓库>] [--finish [--levels warn|default]]'
    ),
    (
        'pg health run [<suite>…] [--only <item>] [--seed <number>] [--sample]'
    ): (
        'pg health run [<套>…] [--only <项>] [--seed <数>] [--sample]'
    ),
    'pg health ratio [<suite>…] [--repo <repository>]': 'pg health ratio [<套>…] [--repo <仓库>]',
    (
        'pg health measure [<suite>…] [--repo <repository>] [--project <project-key>]'
    ): (
        'pg health measure [<套>…] [--repo <仓库>] [--project <项目键>]'
    ),
    'Register the project before measuring tests': '先接入项目再补测',
    'pg health base [--repo <repository>]': 'pg health base [--repo <仓库>]',
    (
        'pg health set <group>[/<metric>] (--enabled true|false | --level off|warn|block | --budget <key>=<seconds>) '
        '[--why <reason>] [--repo <repository>] [--project <project-key>]'
    ): (
        'pg health set <组>[/<指标>] (--enabled true|false | --level off|warn|block | --budget <键>=<秒>) [--why <理由>] '
        '[--repo <仓库>] [--project <项目键>]'
    ),
    'pg health show [--json] [--project <project-key>]': 'pg health show [--json] [--project <项目键>]',
    'Repository {selected} not found': '找不到仓库 {selected}',
    'Current Git repository not found': '找不到当前 Git 仓库',
    'No built-in test health definition. Run pg health init': '没有内置测试健康定义，先跑 pg health init',
    'Test suites not found: {items}. Available: {value2}': '没有这些测试套：{items}；可选 {value2}',
    (
        '--only requires exactly one suite and cannot be combined with --sample or --seed'
    ): (
        '--only 要点名一套，单跑不给 --sample 或 --seed'
    ),
    '--seed must be an integer from 1 to {T:d}': '--seed 要写 1 到 {T:d} 之间的整数',
    'Tests interrupted': '测试中断',
    'No usable measurements': '没有可用的实测记录',
    (
        'pg health run {name}: HEAD changed during the check. Run discarded'
    ): (
        'pg health run {name}：检查期间 HEAD 变了，这趟不存'
    ),
    'No measurement for this version': '没有同版本的实测记录',
    'excluded ({reason})': '不算数（{reason}）',
    'accepted': '算数',
    (
        '{name} sampling: {status}, {count:d} runs recorded, {max:d} more needed'
    ): (
        '{name} 采样：{status}，已有 {count:d} 趟，还差 {max:d} 趟'
    ),
    'Code health configuration': '代码健康配置',
    '{H} already defines test health': '{H} 已有测试健康定义',
    'No test suites discovered. Register suites in {H}': '没有探测到测试套，请在 {H} 登记 suites',
    'Test health': '测试健康',
    (
        '{H} already defines test health. Keeping the existing configuration. Detected differences:'
    ): (
        '{H} 已有测试健康定义，保留原配置。探测差异如下。'
    ),
    'Current configuration': '当前配置',
    'Detected configuration': '探测结果',
    (
        'Test health added to {H}. Verify the suite commands, then collect three runs per suite with pg health run '
        '--sample'
    ): (
        '已在 {H} 登记测试健康，核对各套命令后，用 pg health run --sample 各采三趟'
    ),
    'Could not fetch main: {error}': '取主干失败：{error}',
    'Main branch {branch} not found': '找不到主干 {branch}',
    (
        'No calibrated speed ratio for {items} on this machine. Run pg health ratio'
    ): (
        '本机尚未校准这些测试套的测速比例：{items}。请运行 pg health ratio'
    ),
    'Main failed code health checks. Settings were not saved': '主干有拦截项，本次设置未保存',
    (
        'The merge script runs its own checks and records them. Have it run pg health and stop on blocking issues'
    ): (
        '提醒：合并脚本自己检查并留凭证，脚本须运行 pg health 并在红时停止'
    ),
    (
        'Use --budget class=<seconds>, class.<suite>=<seconds>, or total.<suite>=<seconds>'
    ): (
        '--budget 写 class=<秒>、class.<套>=<秒> 或 total.<套>=<秒>'
    ),
    'A time limit must be greater than zero CPU seconds': '时长上限必须大于 0 CPU 秒',
    'Use <group>/<metric> for --level and <group> for other options': '--level 点名 <组>/<指标>，其他选项点名 <组>',
    'Provide --why <reason> to lower a level or raise a time limit': '降低检查档位或调高时长上限时，请用 --why <理由> 说明原因',
    'Set code health level or time limit for {args}': '设置 {args} 的代码健康档位或时长上限',
    'Saved code health settings for {args}': '已保存 {args} 的代码健康设置',
    (
        'Reference measurement changed during calibration. Rerun pg health ratio'
    ): (
        '测量期间基准记录已更新，请重跑 pg health ratio'
    ),
    'Record test timing reference for {repo}': '记录 {repo} 的测试时长基准',
    (
        '{name}: ratio {ratio:.6g}, {T} local CPU seconds / {T2} reference CPU seconds'
    ): (
        '{name}：比例 {ratio:.6g}，本机 {T} CPU 秒 ÷ 基准机 {T2} CPU 秒'
    ),
    (
        'Main has no built-in test health definition. Merge .health.json first'
    ): (
        '主干还没有内置测试健康定义，先合入 .health.json'
    ),
    'Latest main has no built-in test health definition': '最新主干还没有内置测试健康定义',
    (
        'Set a time limit with pg health set {name} --budget total.<suite>=<seconds>'
    ): (
        '请先运行 pg health set {name} --budget total.<套>=<秒> 设置时长上限'
    ),
    'Test suites not found: {items}': '没有这些测试套：{items}',
    (
        '{name} has no reference timing. Run pg health ratio {name} on the reference machine'
    ): (
        '{name} 尚无基准测速记录。请在基准机上运行 pg health ratio {name}'
    ),
    '{name}: reference commit {commit}, full run {T} CPU seconds': '{name}：基准提交 {commit}，整趟 {T} CPU 秒',
    'This project is already measuring its ratio': '这项目已经在量比例',
    'Set a time limit with pg health set first': '请先运行 pg health set 设置时长上限',
    'This machine is already the reference': '本机已经是基准机',
    (
        'These suites need a local ratio for the same reference commit: {items}. Run pg health ratio'
    ): (
        '这些测试套缺同一基准提交的本机比例：{items}。先跑 pg health ratio'
    ),
    'The class-time baseline must record CPU seconds by item': '基线 class-time 应该按项登记 CPU 秒',
    'Switch the reference machine for {repo} test timing': '切换 {repo} 测试时长的基准机',
    'This machine is now the reference. All test-suite ratios are 1': '已把本机设成基准机，各测试套的比例为 1',
    (
        'Converted the class timing baseline for {baseline}. Include {name}-baseline: Switch reference machine and '
        'convert CPU seconds in the commit message'
    ): (
        '已换算 {baseline} 的单类基线秒数，提交时写 {name}-baseline: 切换基准机并换算 CPU 秒'
    ),
    'Register test suites with pg health init first': '先用 pg health init 登记测试套',
    (
        'Each suite requires three idle, non-overlapping samples of the same version with enough workers: {items}. Run'
        ' pg health run --sample'
    ): (
        '需要每套三趟同一版本、不忙、不重叠且领足套所需份数的采样：{items}。先跑 pg health run --sample'
    ),
    'The baseline file must be inside the repository': '基线文件必须在仓库内',
    'Test health is already enabled. Adjust settings with pg health set': '测试健康已经启用，请用 pg health set 调整设置',
    'Enable test health for {repo} and save initial time limits': '启用 {repo} 的测试健康并保存初始时长上限',
    'Wrote baseline {baseline} with class limit {S} CPU seconds': '已写入基线 {baseline}，单类上限 {S} CPU 秒',
    '  {name}: {limit:d} CPU seconds': '  {name}：{limit:d} CPU 秒',
    'Metric levels: {items}': '指标档位：{items}',
    (
        'docs(plan): remove automatic health candidates\n\n'
        'Test health warnings now appear only in project data.\n'
    ): (
        'docs(plan): 删除旧的自动健康候选\n\n'
        '测试健康告警只在项目数据中显示。\n'
    ),
    'Run in a Git repository or choose a project with --project': '请在 Git 仓库里运行，或用 --project 指定项目',
    '--repo requires a registered project': '--repo 需要已接入的项目',
    '--levels requires --finish': '--levels 要和 --finish 一起使用',
    'Register the project with pg init before changing levels': '修改档位前先用 pg init 接入项目',
    'pg health {command}: cancelled': 'pg health {command}：已取消',
}
