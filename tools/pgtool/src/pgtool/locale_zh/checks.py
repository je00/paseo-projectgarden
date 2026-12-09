"""Simplified Chinese messages for pgtool.checks."""

MESSAGES = {
    'Usage: pg check [--all] [--force] (see pg check --help)': '用法：pg check [--all] [--force]（pg check --help 看全）',
    (
        'pg check [--all] [--force]\n'
        '\n'
        'Run configured checks for a clean checkout or worktree. A successful run records a stamp for the '
        'current commit.\n'
        '  1. Compute changed paths since the merge base with main.\n'
        '  2. Select matching sections. --all or an unknown merge base selects every section.\n'
        '  3. Reuse valid section stamps unless --force is specified. Use --all --force to rerun all sections.\n'
        '  4. Run sections in configuration order, continuing after failures. Logs are written to check-logs/.\n'
        '  5. Report section results, elapsed time, and the last 40 lines of failed output.\n'
        '  6. If reusing section stamps leaves required test measurements missing, run only the missing suites and '
        'recheck health.\n'
        '  7. If all sections and blocking health checks pass, record refs/checks/<commit> locally and '
        'remotely.\n'
        '\n'
        'Configuration: repos[].check accepts a shell command or sections with name, run, and optional '
        'paths. Paths accept files, directories, globs, and ! exclusions. Commands run at the repository '
        'root, with {root} set to the project root. repos[].depends_on provides {dep} and PG_MAIN_<repo>. '
        'repos[].review_paths triggers a reminder for missing review records.\n'
        '\n'
        'Exit codes: 0 passed or reused valid stamps, 1 failed or could not record a stamp, 2 invalid '
        'usage, configuration, or working tree.'
    ): (
        'pg check [--all] [--force]\n'
        '\n'
        '在仓库里（共用检出或工作副本）检查，整趟过了给当前提交留推主干用的凭证。要求没有没提交的改动。\n'
        '  1. 算改动：跟主干的分叉点到工作区（连删掉的、没跟踪没忽略的新文件）\n'
        '  2. 挑段：写了 paths 的段改动碰到才挑，没写的每次都挑。--all 或算不出分叉点时全挑\n'
        '  3. 认得到段凭证时打「查过了」并复用。--force 重跑挑中的段，--all --force 整跑\n'
        '  4. 照配置顺序处理，一段红了接着处理。被运行的段各有一份 check-logs/ 日志，跑过一分钟的每分钟一行\n'
        '  5. 过的段报用时，红的段报退出码、命令、输出末尾 40 行和日志路径。最后一行汇总过、红、跳过、查过的段数\n'
        '  6. 所有段通过后判断代码健康。复用段凭证时，若缺少拦截档所需的测试量测，只补量缺的套，再判断一次\n'
        '  7. 跑过的段各留段凭证，通过整趟留提交凭证 refs/checks/<提交>（本机和远端）。碰了安全路径还没审查记录的，末尾提醒\n'
        '\n'
        '读的配置键：\n'
        '  repos[].check        一条命令（等于一段「检查」、管整棵树），或一组段 [{"name", "run", "paths"}]：\n'
        '                       paths 写法同 review_paths（目录、文件、glob），! 开头的是排除（["!docs/"] 是只改 docs/ 就不跑）\n'
        '                       命令在仓库根跑，{root} 换成项目根\n'
        '  repos[].depends_on   段命令里 {dep} 和 PG_MAIN_<仓库> 给被依赖仓库那份最新主干检出\n'
        '  repos[].review_paths 过了以后提醒审查\n'
        '\n'
        '退出码：0 挑中的段均通过或认到段凭证；1 有段红了、检查期间代码变了或写凭证失败；2 用法或配置不对、有没提交的改动、仓库没配检查'
    ),
    'Check': '检查',
    'Check command is empty': '检查命令是空的',
    'Configure a check command or a list of sections': '检查要写一条命令或一组段',
    'The check section list is empty': '检查分段的列表一段也没有',
    'Check section {index} needs name, run, and optional paths': '第 {index} 段要写成 {{"name", "run", "paths"}}',
    'Section {index}{name}': '第 {index} 段{name}',
    '{section} has unsupported keys {keys}. Use name, run, or paths': '{section}有不认的键 {keys}（只认 name、run、paths）',
    '{section} is missing name': '{section}没写名字（name）',
    '{section} duplicates an earlier name': '{section}跟前面的段重名',
    '{section} is missing run': '{section}没写命令（run）',
    '{section} needs a list of paths. Omit paths to run it every time': '{section}的 paths 要写成列表（不写就每次都跑）',
    (
        '{section} has invalid paths: {paths}. Use review_paths syntax and prefix exclusions with !. '
        'Empty or absolute paths, .., leading colons, and backslashes are invalid'
    ): (
        '{section}的 paths 写法不认：{paths}（同 review_paths，! 开头的是排除：不许空的、绝对路径、..、: 开头、反斜杠）'
    ),
    'Match changes outside {paths}': '改到 {paths} 以外的才跑',
    'Match changes to {paths}{exclude}': '改到 {paths} 才跑{exclude}',
    ', excluding {paths}': '，{paths} 不算',
    '{seconds:.1f} s': '{seconds:.1f} 秒',
    '{minutes} min {seconds} s': '{minutes} 分 {seconds} 秒',
    '  {name} ... skipped (no matching changes: {reason})': '  {name} …… 没碰到，跳过（{reason}）',
    '  {name} ... already checked ({stamp})': '  {name} …… 查过了（{stamp}），不重跑',
    '  {name} ... failed: local.json is missing the sensitive-information list for {repo}': '  {name} …… 红：本机 local.json 缺少仓库 {repo} 的真实信息清单路径',
    'could not compute the section key': '算不出段键',
    ' ({reason}; no section stamp)': '（{reason}，不留段凭证）',
    '  {name} ... passed ({duration}){note}': '  {name} …… 过（{duration}）{note}',
    (
        '  {name} ... failed ({duration}, exit code {code})\n'
        '    Command: {command}\n'
        '    {output}:'
    ): (
        '  {name} …… 红（{duration}，退出码 {code}）\n'
        '    命令：{command}\n'
        '    {output}：'
    ),
    'Last {count} lines': '输出末尾 {count} 行',
    'Output': '输出',
    '    Full log: {path}': '    完整输出：{path}',
    'Code health': '代码健康',
    'Measure missing test results: {command}': '补量测试：{command}',
    'Test measurements': '测试补量',
    'Test measurements failed (exit code {code}). Full log: {path}': '测试补量失败（退出码 {code}）。完整输出：{path}',
    'Next step: run {command} in this worktree before retrying': '下一步：先跑 {command}（在当前工作副本），再重试',
    '  Code health ... failed (exit code {code})': '  代码健康 …… 红（退出码 {code}）',
    'Run pg check from a repository checkout or worktree': 'pg check 要在仓库里跑（共用检出或工作副本）',
    'Repository {repo} has no check configured (repos[].check)': '仓库 {repo} 没配检查（配置 repos[].check）',
    'Invalid check configuration for {repo} (repos[].check). No sections ran:\n{errors}': '仓库 {repo} 的检查（配置 repos[].check）写得不对，一段也没跑：\n{errors}',
    'Git could not verify the working tree. Fix the error and rerun pg check': 'Git 无法核对工作区，修好再检查',
    'Commit your changes before running pg check. Stamps apply to commits:\n': '有没提交的改动，先提交再检查（凭证认的是提交，没提交的改动查了也不算）：\n',
    'Git could not read HEAD. Fix the error and rerun pg check': 'Git 读不到当前提交，修好再检查',
    'selecting all sections by default': '默认全挑',
    'no merge base with main; selecting all sections': '算不出跟主干的分叉点，全挑',
    'Changes since the merge base with {main} ({base}): selecting {count} sections': '照跟 {main} 的分叉点 {base} 以来的改动，挑 {count} 段',
    '--all --force; rerunning all sections': '--all --force，全跑',
    '--all; reusing valid stamps': '--all，查过的不重跑',
    ', --force; rerunning selected sections': '，--force，挑中的全跑',
    'pg check: {repo} {commit}, {count} sections ({reason})': 'pg check：{repo} {commit}，{count} 段（{reason}）',
    'Dependency checkout is dirty or unreadable': '依赖仓库的检出不干净或读不到',
    (
        'pg check: {passed} passed, {failed} failed, {skipped} skipped, {cached} already checked, '
        '{duration} total'
    ): (
        'pg check：{passed} 段过、{failed} 段红、{skipped} 段跳过、{cached} 段查过，共 {duration}'
    ),
    '. Files changed or became unreadable during checks. Rerun pg check to record a stamp': '。检查期间代码变了或读不到，不留凭证，重跑',
    '. Dependency changed during checks. Rerun pg check to record a stamp': '。检查期间依赖仓库变了，不留凭证，重跑',
    '. Could not record the stamp: {error}': '。写凭证失败：{error}',
    'The stamp is local; push failed ({error})': '凭证留在本机，没推上远端（{error}）',
    'To push main from another machine, first run `git push origin refs/checks/{commit}` once connected': '要从别处推 main，网络通了以后先跑 `git push origin refs/checks/{commit}`',
    'Checks passed. The stamp for {commit} is available locally and remotely': '检查过了，{commit} 留了凭证（本机和远端），哪台机器推 main 都认',
    'Checks passed. The stamp for {commit} is available locally': '检查过了，{commit} 的凭证已保存在本机',
    'Recorded local stamps for the sections that passed': '已通过的段留了本机凭证',
    '. Checks failed. No commit stamp was recorded': '。检查没过，当趟不留提交凭证',
}
