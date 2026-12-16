"""Simplified Chinese messages for deploy.py."""

MESSAGES = {
    'Recorded deployment on this machine for {repo}, {name} ({sha})': '只在本机记录了 {repo} 的部署 {name}（{sha}）',
    'Recorded deployment for {repo} at refs/pg/{name} ({sha})': '已在 refs/pg/{name} 记录 {repo} 的部署（{sha}）',
    'Record {repo} on this machine only': '只在本机记录 {repo} 的部署',
    'Record {repo} under refs/pg/deploy/ and share when tracking origin': '在 refs/pg/deploy/ 记录 {repo} 的部署，跟踪 origin 时同步过去',
    'would be recorded on this machine': '只在本机记录',
    'would be recorded in refs/pg/deploy/': '记录在 refs/pg/deploy/',
    '  %s: %s': '  %s：%s',
    '%s %s (%s)': '%s %s（%s）',
    '"%s"': '「%s」',
    ', ': '、',
    'Usage: pg deploy [--mark <commit> [--repo <repository>]] [--local | --shared] [--dry-run] (see pg deploy --help)': '用法：pg deploy [--mark <提交> [--repo <仓库>]] [--local | --shared] [--dry-run]（见 pg deploy --help）',
    (
        'pg deploy [--local | --shared] [--dry-run]\n'
        'pg deploy --mark <commit> [--repo <repository>] [--local | --shared] [--dry-run]\n'
        '\n'
        'Deploy main and archive completed steps. The deploy setting is the project\n'
        'default. repos[].deploy overrides it with a command, {"with": "<repository>"},\n'
        '{"manual": true} for DEPLOY.md or true to skip deployment. Command placeholders\n'
        '{commit} and {root} are shell-quoted.\n'
        '\n'
        '1. Group repositories with their followers and lock the group for merging.\n'
        '2. Fetch main and check for file changes since each last deployment.\n'
        '3. Fast-forward shared checkouts and run the lead command. Logs go to deploy-logs/.\n'
        '4. Record the deployed commits and run pg plan tidy. Successful groups keep their\n'
        '   records and skip unchanged commits on retry.\n'
        '\n'
        '--local records this run only on this machine. --shared uses refs/pg/deploy/\n'
        'and pushes where origin tracks main. Otherwise each repository uses its own\n'
        'deploy_scope. Older configurations without a scope keep deploy/* tags.\n'
        'Use pg deploy mode set to save a scope and pg deploy mode --help for settings.\n'
        '\n'
        '--mark records a manual deployment on main, defaulting to the primary repository.\n'
        '--dry-run fetches and previews commits and steps without recording a deployment.\n'
        'A step needing release stays open until every affected target has a version tag.\n'
        '\n'
        'Exit codes are 0 for success, 1 for execution, lock or archival failure,\n'
        '2 for usage or precondition errors and 3 for Git or repository errors.'
    ): (
        'pg deploy [--local | --shared] [--dry-run]\n'
        'pg deploy --mark <提交> [--repo <仓库>] [--local | --shared] [--dry-run]\n'
        '\n'
        '部署主干，收口已完成的步。deploy 设置项目默认值，repos[].deploy 单独设置仓库。\n'
        '可以写命令、用 {"with": "<仓库>"} 跟随、用 {"manual": true} 照 DEPLOY.md 手工部署，或写 true 跳过部署。\n'
        '命令里的 {commit} 和 {root} 会加上 shell 引号。\n'
        '\n'
        '1. 跟随的仓库和带头仓库分到同一组，按组拿合并锁。\n'
        '2. 取回主干，逐仓检查上次部署以来有无文件改动。\n'
        '3. 有改动就快进共用检出，执行带头仓库的命令。日志保存在 deploy-logs/。\n'
        '4. 记录部署的提交，再用 pg plan tidy 收口。成功的组保留记录，重试时跳过没有新改动的组。\n'
        '\n'
        '--local 只在本机记录本次部署。--shared 写入 refs/pg/deploy/，跟踪 origin 主干时推到远端。\n'
        '不加这两个选项就按各仓库的 deploy_scope 记录，没写范围的旧配置继续用 deploy/* 标签。\n'
        '要保存范围用 pg deploy mode set，配置方法见 pg deploy mode --help。\n'
        '\n'
        '--mark 记录手工部署的主干提交，默认取主仓库。\n'
        '--dry-run 取回主干，预览提交和步，不记录部署。\n'
        '需要发布的步要等所有受影响的目标都打了版本标签才会收口。\n'
        '\n'
        '退出码 0 表示成功，1 表示命令、拿锁或收口失败，2 表示用法有误或条件未满足，3 表示 Git 出错或缺仓库。'
    ),
    'Steps deployed (matched by branch): {items}{value2}': '这次部署的步（按分支对照登记）：{items}{value2}',
    'no matching steps': '没有对得上登记的步',
    '; unregistered branches: {items}': '；另有没登记的分支 {items}',
    'Steps deployed: {items}': '这次部署的步：{items}',
    'Merge-only steps archived: {items}': '合并即完成、本次收口的步：{items}',
    'Deployed branches whose steps are still open: {items} (pending deployment, release or registration)': '这次部署、步还没收的分支：{items}（待其他仓库部署、待发布或未登记）',
    'Could not fetch deployment tags ({shared}): {error}': '取远端的部署标记失败（{shared}）：{error}',
    'Could not retry pushing deployment tag {ref}: {error}': '补推上次没推上的部署标记 {ref} 失败：{error}',
    'Pushed previously unpushed deployment tag {ref} ({sha})': '补推了上次没推上的部署标记 {ref}（{sha}）',
    'Deployment needs shared checkout {shared} on {m}. Switch to {m} and rerun pg deploy': '共用检出 {shared} 不在 {m} 上，部署命令要用它，没上：切回 {m} 再跑 pg deploy',
    'Shared checkout {shared} has uncommitted changes. Commit or discard them and rerun pg deploy\n{dirty}': '共用检出 {shared} 有没提交的改动，部署命令要用它，没上：提交（或撤掉）再跑 pg deploy\n{dirty}',
    'Could not fast-forward shared checkout {shared} to {top}. Check for unpushed commits on local {m}{error}': '共用检出 {shared} 快进不到要部署的提交 {top}。请检查本地 {m} 是否有未推送的提交{error}',
    'Run {cmd} in {shared} (log {log})': '在 {shared} 跑部署命令 {cmd}（日志 {log}）',
    'Deployment command': '部署命令',
    'Deployment command failed (exit {rc:d}). No tags or archival for {items}. Log tail:\n{log_tail}\n{next_steps}': '部署命令没过（退出码 {rc:d}），{items} 没打标记、没收口。日志末尾：\n{log_tail}\n{next_steps}',
    'Could not create deployment tag {name}: {error}': '打部署标记 {name} 出错：{error}',
    'Deployment tag push was rejected on all {TRIES:d} attempts: {error}': '推部署标记推了 {TRIES:d} 回都被拒：{error}',
    '{what} (PID {pid:d}, started {date})': '{what}（进程 {pid:d}，{date} 起）',
    'Deploy': '部署',
    '{repo}: no new commits. Skipping': '{repo}：没有新提交，跳过',
    'Deploy {repo}: {it2} (last deployment {it3})': '部署 {repo}：{it2}（上次部署 {it3}）',
    '{repo} has no main branch commit. Deployment requires it for {items}': '{repo} 的主干还没有提交，跟着它部署的 {items} 需要等它的主干就绪',
    '{repo} has no new commits but its followers ({items}) do. Run the deployment command for {repo}': '{repo} 没有新提交，跟着它上的 {items} 有：照跑 {repo} 的部署命令',
    'The deployment command for {repo} tagged {it2} as {tag}. Reusing that tag': '{repo} 的部署命令自己在 {it2} 打了部署标记 {tag}，认它，不再打',
    'Created and pushed deployment tag for {repo}, {tag} ({it3})': '{repo} 打了部署标记 {tag}（{it3}）推上去了',
    'Created local deployment tag for {repo}, {tag} ({it3})': '{repo} 在本机打了部署标记 {tag}（{it3}）',
    'Next steps:\n  - Merge the fix into main and rerun pg deploy. Successfully deployed repositories retain their tags and are skipped on retry\n  - To roll back, follow the project deployment guide\nFull log: {log}': '下一步：\n  - 修好（修复合进主干）后重跑 pg deploy；前面已经部署的仓库标记留着，重跑时跳过\n  - 要回退：照项目自己那页的回退办法\n完整日志：{log}',
    'manual': '手工',
    'unset': '没选',
    'Cannot deploy: repository {items} is unavailable locally (repos[].path)': '仓库 {items} 不在本机（配置 repos 的 path）：上不了线',
    'no new commits, skipped': '没有新提交，跳过',
    'ran the deployment command': '跑了部署命令',
    'deployed with the command for {it}': '跟着 {it} 的部署命令上',
    'commit {it}, tag {tag} ({way}{value})': '提交 {it}，标记 {tag}（{way}{value}）',
    ', tag created by the deployment command': '，标记是部署命令自己打的',
    ' (with {items})': '（带 {items}）',
    'pg deploy --dry-run previews deployment for {items} in repos order': 'pg deploy --dry-run 按 repos 的先后预览 {items} 的部署',
    '{repo} has no main branch commit ({ref}). Skipping': '{repo} 的主干（{ref}）还没有提交，跳过',
    '{repo}: no new commits since deployment {base_tag}. Skipping': '{repo}：上次部署 {base_tag} 以后没有新提交，跳过',
    '{repo} has {new:d} commits on {branch} since deployment {it2}, up to {it4}{items}': '{repo} 的 {branch} 自上次部署 {it2} 后有 {new:d} 个提交，到 {it4}{items}',
    'none (first deployment)': '没有（头一次）',
    ', merged branches {items}': '，合进来的分支 {items}',
    'Acquire merge lock ({items}). Wait up to {wait:g} minutes if held': '拿合并锁（{items}；被别人拿着就等，最多 {wait:g} 分钟）',
    'Fetch remote main and deployment tags for {items} and retry pushing local deployment tags': '取 {items} 的远端主干和部署标记，补推本机已有的部署标记',
    '{repo} has no new commits but its followers ({names}) do. Run the deployment command for {repo}': '{repo} 没有新提交，跟着它上的 {names} 有：照跑 {repo} 的部署命令',
    'Fast-forward shared checkouts ({items}) to main. Stop if off {L} or if changes are uncommitted': '共用检出 {items} 快进到各自的主干头（不在 {L} 上、有没提交的改动就停）',
    'Run {cmd} in {shared} (substitute {{commit}} with {value}). Stop on failure before tagging or archival': '在 {shared} 跑部署命令 {cmd}（{{commit}} 换成 {value}）；没过就停，不打标记、不收口',
    'Create deploy/YYYYMMDD-HHMMZ tags for {names}. Reuse tags made by the deployment command for the same commit. Add -2 if the minute is taken': '给 {names} 打部署标记 deploy/YYYYMMDD-HHMMZ。复用部署命令为同一提交打的标记。该分钟已有标记时加 -2',
    'Push deployment tags for {items}': '推送 {items} 的部署标记',
    'No new commits to deploy': '没有新提交可部署',
    'Steps to deploy: {items}{value2}': '要部署的步：{items}{value2}',
    'no steps matching the plan': '没有对得上计划的步',
    '; branches missing from the plan: {items}': '；另有没登记在计划里的分支 {items}',
    'Completed steps awaiting archival: {items}': '已完成、还没收的步（收口一起收）：{items}',
    'Archive after deployment (pg plan tidy)': '都上完以后收口（pg plan tidy）',
    'Archival failed (see above). Deployment tags stay. Fix the issue and rerun pg plan tidy\n': '收口没成（上面是原话），部署标记照留：修好以后跑 pg plan tidy\n',
    'Repository "{repo}" not found. Use the name or label from repos': '没有仓库「{repo}」（配置 repos 里的名字或标签）',
    '{name} has deployment disabled': '{name} 不部署',
    'Cannot tag deployment: repository {name} is unavailable locally (repos[].path)': '仓库 {name} 不在本机（配置 repos 的 path）：打不了部署标记',
    'Tag deployment': '打部署标记',
    'Commit {commit} not found in repository {name}': '仓库 {name} 里认不出提交 {commit}',
    'Commit {sha} is not on {branch} in {name}. Only commits on main can receive deployment tags': '提交 {sha} 不在 {name} 的 {branch} 上。只给主干提交打部署标记',
    'pg deploy --mark --dry-run previews commit {sha} in {name}, which {value}. Planned close-out uses pg plan tidy': 'pg deploy --mark --dry-run 预览 {name} 的提交 {sha}。该提交{value}，随后用 pg plan tidy 收口',
    'already has deployment tag {have}': '已经有部署标记 {have}，不再打',
    'would receive a pushed deploy/YYYYMMDD-HHMMZ tag': '会打部署标记 deploy/YYYYMMDD-HHMMZ 并推送',
    'would receive a local deploy/YYYYMMDD-HHMMZ tag': '会在本机打部署标记 deploy/YYYYMMDD-HHMMZ',
    'Commit {sha} in {name} already has deployment tag {have}': '{name} 的提交 {sha} 已经有部署标记 {have}，不再打',
    'Created and pushed deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})': '{name} 的提交 {sha} 打了部署标记 {tag} 推上去了（上次部署 {base_tag}）',
    'Created local deployment tag {tag} for {name} commit {sha} (last deployment {base_tag})': '{name} 的提交 {sha} 在本机打了部署标记 {tag}（上次部署 {base_tag}）',
    'none': '没有',
    'This project has deployment disabled': '这个项目不部署',
    'Invalid deployment configuration:\n': '部署方式配置有错：\n',
    '{name}: deploy manually using DEPLOY.md, then run pg deploy --mark <commit> --repo {quoted}': '{name}：照 DEPLOY.md 手工部署，上完用 pg deploy --mark <提交> --repo {quoted}',
    '{name}: deployment mode is unset': '{name}：没选部署方式',
    'No repositories configured for automatic deployment': '没有可自动部署的仓库',
    '\nDeployed so far (tags retained): {items}': '\n这次已经部署、标记留着的：{items}',
    'Deployment complete:': '部署完了：',
}
