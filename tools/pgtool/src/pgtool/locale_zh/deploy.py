"""Simplified Chinese messages for pgtool.deploy."""

MESSAGES = {
    '%s: %s': '%s：%s',
    '  %s: %s': '  %s：%s',
    '%s %s (%s)': '%s %s（%s）',
    '"%s"': '「%s」',
    ', ': '、',
    '# Deployment instructions\n': '# 上线说明\n',
    (
        'Usage: pg deploy [--dry-run] or pg deploy --mark <commit> [--repo <repository>] [--dry-run] (see pg deploy '
        '--help)'
    ): (
        '用法：pg deploy [--dry-run]；pg deploy --mark <提交> [--repo <仓库>] [--dry-run]（pg deploy --help 看全）'
    ),
    (
        'pg deploy [--dry-run]\n'
        'pg deploy --mark <commit> [--repo <repository>] [--dry-run]\n'
        '\n'
        'Deploy main, tag deployed commits, and archive completed plan entries.\n'
        '\n'
        'Process deployment groups in repos order. A repository that runs a deployment command is grouped with its '
        'followers.\n'
        '  1. Check for file changes since the latest deploy/* tag on main. Empty commits do not trigger deployment.\n'
        '  2. Acquire the merge locks for the group, reporting once a minute while waiting.\n'
        '  3. Fetch main when origin is configured. Where origin tracks main, fetch deployment tags and retry pushing '
        'local deployment tags.\n'
        '  4. Fast-forward each shared checkout and run the configured command in the lead repository. Progress is '
        'reported once a minute and output is saved in deploy-logs/.\n'
        '  5. On success, create UTC deploy/YYYYMMDD-HHMMZ tags and push them where origin tracks main. Reuse tags '
        'created by the deployment command.\n'
        '  6. Run pg plan tidy and report the commits, tags, and archived steps.\n'
        'If a command fails, report the log and next steps. Tags from successful groups remain and those groups are '
        'skipped on retry unless they have new changes.\n'
        '\n'
        '--mark <commit> tags a manually deployed commit on main and tidies the plan. --repo '
        'defaults to the primary repository.\n'
        '--dry-run fetches and previews commits and steps. Projects with no deployment exit immediately.\n'
        'pg deploy mode --help explains deployment settings and the manual deployment template.\n'
        '\n'
        'Settings: deploy and repos[].deploy select a command (with quoted {commit} and {root}), follow a repository '
        '({"with": "<repository>"}), use DEPLOY.md ({"manual": true}), or finish at merge (true). Also reads '
        'repos[].path, label, land_wait_minutes (default 30), and gated (first entry is main).\n'
        '\n'
        'Exit status: 0 success, no changes, or deployment disabled; 1 command failed, lock timed out, or archival '
        'failed; 2 invalid usage or configuration, no automatic group, shared checkout unavailable, or commit off '
        'main; 3 remote Git error or missing local repository'
    ): (
        'pg deploy [--dry-run]\n'
        'pg deploy --mark <提交> [--repo <仓库>] [--dry-run]\n'
        '\n'
        '上线的会话用它：把各仓库的主干上线、打上线标记、收口计划。\n'
        '\n'
        '做哪几步（照配置 repos 的先后一组一组来；写了上线命令的仓库和跟着它的仓库是一组，别的一个仓库一组）：\n'
        '  1. 组里至少有一个仓库的主干自上次上线后有文件改动才上。上次上线取主干历史上最近的 deploy/* 标记\n'
        '  2. 拿组里各仓库的合并锁（同 pg land 那把；别人在合就等，每分钟一行）\n'
        '  3. 已配置 origin 的仓库先取远端，再确认各仓库的主干头。远端模式同时取上线标记，并补推本机的上线标记\n'
        '  4. 有上线命令的：组里的共用检出快进到各自的主干头，在写命令的那个仓库的共用检出里跑一遍（跑着每分钟一行，输出进 deploy-logs/）\n'
        '  5. 命令成功后，有新提交的仓库各打 UTC 上线标记 deploy/YYYYMMDD-HHMMZ。远端模式推送标记。命令自己打的标记直接复用\n'
        '  6. 都上完收口（同 pg plan tidy），打印各仓库的提交和标记、收口收走的步\n'
        '  上线命令没过：不打标记、不收口，贴日志末尾和下一步；前面上了的组标记留着，修好重跑时它们没新提交、跳过。\n'
        '\n'
        '--mark <提交>  给手工上线的主干提交打标记并收口。--repo 默认第一个仓库。\n'
        '--dry-run      预览要上的提交和步骤，已配置 origin 时取远端主干。不上线的项目直接退出。\n'
        'pg deploy mode --help  查看怎么配上线方式和生成手工上线说明模板。\n'
        '\n'
        '读的配置键：\n'
        '  deploy               项目默认上线方式\n'
        '  repos[].deploy       单独设置仓库的上线方式\n'
        '                       一条命令：在共用检出里跑，{commit} 换成要上线的提交、{root} 换成项目根（都加好引号）\n'
        '                       {"with": "<仓库名或标签>"}：跟着写上线命令的仓库上\n'
        '                       {"manual": true}：手工，照仓库根的 DEPLOY.md\n'
        '                       true：不上线，合并即完成\n'
        '  repos[].path、label 仓库在哪、计划里的标签\n'
        '  land_wait_minutes   等合并锁最多几分钟（默认 30）\n'
        '  gated               第一个是主干（默认 main）\n'
        '\n'
        '退出码：0 上完了、没有新提交或不上线；1 上线命令没过、等锁超时、收口没成（标记照留）；\n'
        '        2 用法或配置不对、没有自动组、共用检出不在主干上或不干净、--mark 的提交不在主干上；\n'
        '        3 取远端、推标记出错，仓库不在本机'
    ),
    'Steps deployed (matched by branch): {items}{value2}': '这次上线的步（按分支对照登记）：{items}{value2}',
    'no matching steps': '没有对得上登记的步',
    '; unregistered branches: {items}': '；另有没登记的分支 {items}',
    'Steps deployed: {items}': '这次上线的步：{items}',
    'Merge-only steps archived: {items}': '合并即完成、本次收口的步：{items}',
    (
        'Deployed branches whose steps are still open: {items} (other repositories remain undeployed or the branch is '
        'unregistered)'
    ): (
        '这次上了、步还没收的分支：{items}（其他仓库未上线或分支未登记）'
    ),
    'Could not fetch deployment tags ({shared}): {error}': '取远端的上线标记失败（{shared}）：{error}',
    'Could not retry pushing deployment tag {ref}: {error}': '补推上次没推上的上线标记 {ref} 失败：{error}',
    'Pushed previously unpushed deployment tag {ref} ({sha})': '补推了上次没推上的上线标记 {ref}（{sha}）',
    (
        'Deployment needs shared checkout {shared} on {m}. Switch to {m} and rerun pg deploy'
    ): (
        '共用检出 {shared} 不在 {m} 上，上线命令要用它，没上：切回 {m} 再跑 pg deploy'
    ),
    (
        'Shared checkout {shared} has uncommitted changes. Commit or discard them and rerun pg deploy\n'
        '{dirty}'
    ): (
        '共用检出 {shared} 有没提交的改动，上线命令要用它，没上：提交（或撤掉）再跑 pg deploy\n'
        '{dirty}'
    ),
    (
        'Could not fast-forward shared checkout {shared} to {top}. Check for unpushed commits on local {m}{error}'
    ): (
        '共用检出 {shared} 快进不到要上线的提交 {top}。请检查本地 {m} 是否有未推送的提交{error}'
    ),
    'Run {cmd} in {shared} (log {log})': '在 {shared} 跑上线命令 {cmd}（日志 {log}）',
    'Deployment command': '上线命令',
    (
        'Deployment command failed (exit {rc:d}). No tags or archival for {items}. Log tail:\n'
        '{log_tail}\n'
        '{next_steps}'
    ): (
        '上线命令没过（退出码 {rc:d}），{items} 没打标记、没收口。日志末尾：\n'
        '{log_tail}\n'
        '{next_steps}'
    ),
    'Could not create deployment tag {name}: {error}': '打上线标记 {name} 出错：{error}',
    'Deployment tag push was rejected on all {TRIES:d} attempts: {error}': '推上线标记推了 {TRIES:d} 回都被拒：{error}',
    '{what} (PID {pid:d}, started {date})': '{what}（进程 {pid:d}，{date} 起）',
    'Deploy': '上线',
    '{repo}: no new commits. Skipping': '{repo}：没有新提交，跳过',
    'Deploy {repo}: {it2} (last deployment {it3})': '上线 {repo}：{it2}（上次上线 {it3}）',
    '{repo} has no main branch commit. Deployment requires it for {items}': '{repo} 的主干还没有提交，跟着它上线的 {items} 需要等它的主干就绪',
    (
        '{repo} has no new commits but its followers ({items}) do. Run the deployment command for {repo}'
    ): (
        '{repo} 没有新提交，跟着它上的 {items} 有：照跑 {repo} 的上线命令'
    ),
    (
        'The deployment command for {repo} tagged {it2} as {tag}. Reusing that tag'
    ): (
        '{repo} 的上线命令自己在 {it2} 打了上线标记 {tag}，认它，不再打'
    ),
    'Created and pushed deployment tag for {repo}, {tag} ({it3})': '{repo} 打了上线标记 {tag}（{it3}）推上去了',
    'Created local deployment tag for {repo}, {tag} ({it3})': '{repo} 在本机打了上线标记 {tag}（{it3}）',
    (
        'Next steps:\n'
        '  - Merge the fix into main and rerun pg deploy. Successfully deployed repositories retain their tags and are'
        ' skipped on retry\n'
        '  - To roll back, follow the project deployment guide\n'
        'Full log: {log}'
    ): (
        '下一步：\n'
        '  - 修好（修复合进主干）后重跑 pg deploy；前面已经上线的仓库标记留着，重跑时跳过\n'
        '  - 要回退：照项目自己那页的回退办法\n'
        '完整日志：{log}'
    ),
    'automatic': '自动',
    'manual': '手工',
    'no deployment': '不上线',
    'unset': '没选',
    'automatic (follows {role})': '自动（跟着 {role}）',
    'Repository "{value}" not found. Use its name or label': '没有找到仓库「{value}」，请用仓库名或标签',
    'Deployment command is empty. Supply it with --command <command>': '上线命令不能为空，请用 --command <命令>',
    (
        'Automatic deployment requires --command <command> or --with <repository> to follow a repository with a '
        'command'
    ): (
        '自动需要上线命令，请用 --command <命令>，或用 --with <仓库> 跟着已有命令的仓库'
    ),
    (
        'For a project with several repositories, use --with <repository> to select the one that runs the default '
        'deployment command'
    ): (
        '项目有多个仓库，设置默认自动时用 --with <仓库> 指定跑上线命令的仓库'
    ),
    (
        'For a single repository setting, choose either --command or --with'
    ): (
        '设置单独仓库时，--command 和 --with 只能用一个'
    ),
    (
        'Repository {repo} cannot follow itself. Configure its deployment command with --command <command>'
    ): (
        '仓库 {repo} 不能跟着自己上线，请用 --command <命令> 给它配置上线命令'
    ),
    (
        'Repository {lead} has no deployment command. Configure it first with pg deploy mode set auto --repo {quoted} '
        '--command <command>'
    ): (
        '仓库 {lead} 缺上线命令，请用 pg deploy mode set auto --repo {quoted} --command <命令> 先配好'
    ),
    '--command and --with require auto mode': '只有选自动时才用 --command 或 --with',
    'docs(plan): set deployment mode\n': 'docs(plan): 设置上线方式\n',
    'Project default': '项目默认',
    'Repository {repo} ': '仓库 {repo} ',
    '{scope} set to {MODE_LABELS}': '{scope}已设为{MODE_LABELS}',
    'View or configure deployment mode.': '查看和配置上线方式。',
    'Show the effective deployment mode for each repository': '只读查看各仓库实际认到的上线方式',
    'Configure deployment mode': '选或改上线方式',
    (
        'Set the project default when no repository is specified. Repository settings take precedence.'
    ): (
        '不指定仓库时设置项目默认，仓库的单独设置优先。'
    ),
    'auto for automatic, manual for manual, none for no deployment': 'auto 自动，manual 手工，none 不上线',
    'Name or label of the repository to configure': '单独设置的仓库名或标签',
    'command': '命令',
    'Command for automatic deployment': '自动方式的上线命令',
    'repository': '仓库',
    (
        'Repository that runs the automatic deployment command. Required when setting the default for multiple '
        'repositories'
    ): (
        '自动方式里跑上线命令的仓库名或标签。多个仓库的项目设默认自动时必填'
    ),
    (
        'Print a blank template to complete and save as DEPLOY.md in the repository root'
    ): (
        '打印空模板，填好后放在仓库根的 DEPLOY.md'
    ),
    (
        'Project configuration not found. Run from a registered project or use --config <path>'
    ): (
        '找不到项目配置，请在接入的项目里运行，或用 --config <路径>'
    ),
    'Could not read or write project configuration ({e})': '读写项目配置失败（{e}）',
    (
        'Cannot deploy: repository {items} is unavailable locally (repos[].path)'
    ): (
        '仓库 {items} 不在本机（配置 repos 的 path）：上不了线'
    ),
    'no new commits, skipped': '没有新提交，跳过',
    'ran the deployment command': '跑了上线命令',
    'deployed with the command for {it}': '跟着 {it} 的上线命令上',
    'commit {it}, tag {tag} ({way}{value})': '提交 {it}，标记 {tag}（{way}{value}）',
    ', tag created by the deployment command': '，标记是上线命令自己打的',
    ' (with {items})': '（带 {items}）',
    'pg deploy --dry-run previews deployment for {items} in repos order': 'pg deploy --dry-run 按 repos 的先后预览 {items} 的上线',
    '{repo} has no main branch commit ({ref}). Skipping': '{repo} 的主干（{ref}）还没有提交，跳过',
    '{repo}: no new commits since deployment {base_tag}. Skipping': '{repo}：上次上线 {base_tag} 以后没有新提交，跳过',
    (
        '{repo} has {new:d} commits on {branch} since deployment {it2}, up to {it4}{items}'
    ): (
        '{repo} 的 {branch} 自上次上线 {it2} 后有 {new:d} 个提交，到 {it4}{items}'
    ),
    'none (first deployment)': '没有（头一次）',
    ', merged branches {items}': '，合进来的分支 {items}',
    (
        'Acquire merge lock ({items}). Wait up to {wait:g} minutes if held'
    ): (
        '拿合并锁（{items}；被别人拿着就等，最多 {wait:g} 分钟）'
    ),
    (
        'Fetch remote main and deployment tags for {items} and retry pushing local deployment tags'
    ): (
        '取 {items} 的远端主干和上线标记，补推本机已有的上线标记'
    ),
    (
        '{repo} has no new commits but its followers ({names}) do. Run the deployment command for {repo}'
    ): (
        '{repo} 没有新提交，跟着它上的 {names} 有：照跑 {repo} 的上线命令'
    ),
    (
        'Fast-forward shared checkouts ({items}) to main. Stop if off {L} or if changes are uncommitted'
    ): (
        '共用检出 {items} 快进到各自的主干头（不在 {L} 上、有没提交的改动就停）'
    ),
    (
        'Run {cmd} in {shared} (substitute {{commit}} with {value}). Stop on failure before tagging or archival'
    ): (
        '在 {shared} 跑上线命令 {cmd}（{{commit}} 换成 {value}）；没过就停，不打标记、不收口'
    ),
    (
        'Create deploy/YYYYMMDD-HHMMZ tags for {names}. Reuse tags made by the deployment command for '
        'the same commit. Add -2 if the minute is taken'
    ): (
        '给 {names} 打上线标记 deploy/YYYYMMDD-HHMMZ。复用上线命令为同一提交打的标记。该分钟已有标记时加 -2'
    ),
    'Push deployment tags for {items}': '推送 {items} 的上线标记',
    'No new commits to deploy': '没有新提交可上线',
    'Steps to deploy: {items}{value2}': '要上线的步：{items}{value2}',
    'no steps matching the plan': '没有对得上计划的步',
    '; branches missing from the plan: {items}': '；另有没登记在计划里的分支 {items}',
    'Completed steps awaiting archival: {items}': '已完成、还没收的步（收口一起收）：{items}',
    'Archive after deployment (pg plan tidy)': '都上完以后收口（pg plan tidy）',
    (
        'Archival failed (see above). Deployment tags stay. Fix the issue and rerun pg plan tidy\n'
    ): (
        '收口没成（上面是原话），上线标记照留：修好以后跑 pg plan tidy\n'
    ),
    'Repository "{repo}" not found. Use the name or label from repos': '没有仓库「{repo}」（配置 repos 里的名字或标签）',
    '{name} has deployment disabled': '{name} 不上线',
    (
        'Cannot tag deployment: repository {name} is unavailable locally (repos[].path)'
    ): (
        '仓库 {name} 不在本机（配置 repos 的 path）：打不了上线标记'
    ),
    'Tag deployment': '打上线标记',
    'Commit {commit} not found in repository {name}': '仓库 {name} 里认不出提交 {commit}',
    (
        'Commit {sha} is not on {branch} in {name}. Only commits on main can receive deployment tags'
    ): (
        '提交 {sha} 不在 {name} 的 {branch} 上。只给主干提交打上线标记'
    ),
    (
        'pg deploy --mark --dry-run previews commit {sha} in {name}, which {value}. Planned close-out uses pg plan tidy'
    ): (
        'pg deploy --mark --dry-run 预览 {name} 的提交 {sha}。该提交{value}，随后用 pg plan tidy 收口'
    ),
    'already has deployment tag {have}': '已经有上线标记 {have}，不再打',
    'would receive a pushed deploy/YYYYMMDD-HHMMZ tag': '会打上线标记 deploy/YYYYMMDD-HHMMZ 并推送',
    'would receive a local deploy/YYYYMMDD-HHMMZ tag': '会在本机打上线标记 deploy/YYYYMMDD-HHMMZ',
    'Commit {sha} in {name} already has deployment tag {have}': '{name} 的提交 {sha} 已经有上线标记 {have}，不再打',
    (
        'Created and pushed deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})'
    ): (
        '{name} 的提交 {sha} 打了上线标记 {tag} 推上去了（上次上线 {base_tag}）'
    ),
    (
        'Created local deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})'
    ): (
        '{name} 的提交 {sha} 在本机打了上线标记 {tag}（上次上线 {base_tag}）'
    ),
    'none': '没有',
    'This project has deployment disabled': '这个项目不上线',
    'Invalid deployment configuration:\n': '上线方式配置有错：\n',
    (
        '{name}: deploy manually using DEPLOY.md, then run pg deploy --mark <commit> --repo {quoted}'
    ): (
        '{name}：照 DEPLOY.md 手工上线，上完用 pg deploy --mark <提交> --repo {quoted}'
    ),
    '{name}: deployment mode is unset': '{name}：没选上线方式',
    'No repositories configured for automatic deployment': '没有可自动上线的仓库',
    (
        '\n'
        'Deployed so far (tags retained): {items}'
    ): (
        '\n'
        '这次已经上线、标记留着的：{items}'
    ),
    'Deployment complete:': '上线完了：',
}
