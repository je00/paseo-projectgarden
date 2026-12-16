"""Simplified Chinese messages for pgtool.land."""

MESSAGES = {
    'After merging, check affected packages and version tags before archival': '合并后按受影响的发布目标和版本标签判断能否归档',
    '"%s" (%s)': '「%s」(%s)',
    ', ': '、',
    (
        'Usage: pg land [<step slug or alias>] [--dry-run] (omit the step in its worktree; see pg land --help)'
    ): (
        '用法：pg land [<步短名或旧别名>] [--dry-run]（在这步的工作副本里跑可以不写步；pg land --help 看全）'
    ),
    (
        'pg land [<step slug or alias>] [--dry-run]\n'
        '\n'
        'Merge a claimed step into main. Omit the step when running in its worktree. All unmerged branches need clean '
        'worktrees with no merge in progress. Already merged branches without new commits can still be cleaned up.\n'
        '\n'
        'For each repository in the configured repos order:\n'
        '  1. Acquire its merge lock, reporting once a minute while waiting.\n'
        '  2. Fetch and skip to cleanup if already merged. Add an empty commit when there is nothing to merge, then '
        'merge main into the branch. Resolve any conflicts in the worktree.\n'
        '  3. Sync any depends_on checkout to its latest main. Run pg check --force if it changed.\n'
        '  4. Run pg check, reusing matching check records. Skip if a configured remote merge command runs checks. '
        'Log progress once a minute.\n'
        '  5. Require a review record if review_paths changed.\n'
        "  6. Create Merge branch '<branch>', validate domain documents, and push to main, retrying up to three times "
        'if main moves. With repos[].merge, push the branch and run that command in the shared checkout. Verify the '
        'branch reached main. Without origin/<main>, merge locally and fast-forward the checkout of main if present. '
        'The checkout of local main must be clean.\n'
        '  7. Clean up the remote branch and dependency checkout, and remove worktrees created by pg and their '
        'branches. Worktrees created elsewhere stay until workspace archival. Release the lock.\n'
        '\n'
        'If stopped, follow the printed next steps and rerun. Already merged branches only need cleanup. If no '
        'deployment is required, run plan tidy after merging. A tidy failure leaves the merge exit status at 0.\n'
        '--dry-run previews using local refs without fetching or making changes.\n'
        '\n'
        'Settings: repos[].path, label, check, merge ({branch}, {root}, {dep}), merge_runs_check, depends_on, '
        'review_paths, land_wait_minutes (default 30), and gated (first entry is main).\n'
        '\n'
        'Exit status: 0 merged; 1 stopped; 2 invalid usage or unmet prerequisite; 3 Git error or missing local '
        'repository'
    ): (
        'pg land [<步短名或旧别名>] [--dry-run]\n'
        '\n'
        '做一步的会话用它把领到的步合进主干。在这步的工作副本里跑可以不写步。\n'
        '前提：这步领着（没合上的分支都有工作副本），工作副本没有没提交的改动、没有并到一半的合并。\n'
        '已收口的步骤，或已合分支上又有未合并提交，先另起零碎修补步骤挪过去。已合分支没有新提交时仍能重跑清理。\n'
        '\n'
        '一步在几个仓库有分支的，照配置 repos 的先后一个仓库一个仓库合。每个仓库：\n'
        '  1. 拿这个仓库的合并锁（别的会话在合就等，每分钟一行「在等 …」）\n'
        '  2. 配了 origin 就取远端，已经合过的只清理。分支没有要合的提交时先补一个空提交，再把主干并进分支，\n'
        '     有冲突就停（冲突留在工作副本里）\n'
        '  3. 配了 depends_on 的：这一步那份被依赖仓库的检出换到最新主干，换过就 pg check --force 重查\n'
        '  4. 跑 pg check，按内容和依赖树逐段认凭证。远端合并命令带检查时可跳过。每分钟显示一次进度。\n'
        '  5. 碰了 review_paths 又认不到审查记录的停（说怎么补审查记录）\n'
        "  6. 合：默认造合并提交 Merge branch '<分支>' 推主干（检查合并结果的域文档格式；主干又动了重来，最多三轮）；\n"
        '     远端模式下，配了 merge 就先推分支，在共用检出里跑那条命令，再确认分支进了主干。\n'
        '     没有 origin/<主干> 时直接合进本地主干。主干已有检出时要求检出干净，并一起快进。\n'
        '  7. 删依赖检出。远端模式还会删远端分支。pg 开的工作副本和本地分支一起删，别处开的留到归档工作区。放锁\n'
        '停下了照打印的「下一步」办，修好重跑同一条命令：已经合上的仓库只清理，只做没做完的。\n'
        '各分支都合上且无需部署时（仓库不部署或空树合并），显示「已完成」并收口一次（同 pg plan tidy）。收口没成只提醒，合并仍返回 0。\n'
        '--dry-run 根据本机已有的 Git 引用预览各仓库的操作。\n'
        '\n'
        '读的配置键：\n'
        '  repos[].path、label         仓库在哪、计划里的标签\n'
        '  repos[].check               检查（pg check 跑的，见 pg check --help）\n'
        '  repos[].merge               只能跑自己合并工具的仓库：合并命令（{branch}、{root}、{dep}）\n'
        '  repos[].merge_runs_check    合并命令自己带检查的写 true：不先跑 pg check\n'
        '  repos[].depends_on          检查、合并命令要用哪个仓库的最新主干（{dep}、PG_MAIN_<仓库>）\n'
        '  repos[].review_paths        安全路径：碰了要审查记录（pg reviewed）\n'
        '  land_wait_minutes           等合并锁最多几分钟（默认 30）\n'
        '  gated                       第一个是主干（默认 main）\n'
        '\n'
        '退出码：0 合上了；1 停下了（冲突、检查红、缺审查记录、域文档格式不合格、推被拒、合并命令失败或没合上、等锁超时）；\n'
        '        2 用法不对、前提不满足（没领着、有没提交的改动、并到一半）；3 git 出错（取远端、造合并提交、删工作副本）、仓库不在本机'
    ),
    (
        'Next steps:\n'
        '  - If this step caused the failure, fix and commit it, then rerun pg land\n'
        '  - For reproducible unrelated failures, register a candidate (pg step add <slug> "<title>" --candidate '
        '--difficulty <difficulty> --type <type> --hit <number>). If you cannot wait, run pg pause {name} --why '
        '"<reason>"\n'
        'Full log: {log}'
    ): (
        '下一步：\n'
        '  - 是这一步改坏的：修好提交后重跑 pg land\n'
        '  - 红的跟这一步无关、每次都重现：登记候选步（pg step add <短名> "<名字>" --candidate --difficulty <难度> --type <类型> --hit <号>）；等不了就 pg '
        'pause {name} --why "<原因>" 暂停，不绕过检查（不硬推、不跳过）\n'
        '完整日志：{log}'
    ),
    'Fetch failed ({shared}): {error}': '取远端失败（{shared}）：{error}',
    'another session': '别的会话',
    (
        'Waited {minutes:g} minutes (land_wait_minutes) for the merge lock on {repo}, held by {who} ({path}). Retry pg'
        ' land after it finishes. The lock releases when the process exits'
    ): (
        '等了 {minutes:g} 分钟（配置 land_wait_minutes），仓库 {repo} 的合并锁还被 {who} 占着（锁 {path}）：等它合完再跑 pg land；占着的进程没了，锁自己会放'
    ),
    'Waiting for {self} (merge lock for {repo})': '在等 {self}（仓库 {repo} 的合并锁）',
    '. Did you mean {items}?': '。可能是 {items}',
    'No step found for {args}{suffix}': '没有找到步 {args}{suffix}',
    'Branch {C} is not registered to a step': '分支 {C} 没登记在哪一步',
    'Repository {items} is unavailable locally (repos[].path)': '仓库 {items} 不在本机（配置 repos 的 path）',
    (
        '\n'
        'Register a separate fix with pg step add <slug> "<title>" --fix --scope <paths> --difficulty <difficulty> '
        '--type <type> --hit <number>.\n'
        'Claim it with pg take <slug> and move the unmerged commits with git cherry-pick <commit>. Use the new slug in'
        ' the Step trailer.'
    ): (
        '\n'
        '请另起零碎修补步骤：用 pg step add <短名> "<中文名>" --fix --scope <范围> --difficulty <难度> --type <类型> --hit <号> 登记。\n'
        '用 pg take <短名> 领出新工作副本，再用 git cherry-pick <提交> 挪入未合并的提交。提交说明的 Step: 写新步骤的短名。'
    ),
    (
        'Branch {C} was already merged ({landed}) and has commits missing from main.'
    ): (
        '分支 {C} 已合并（上次合并 {landed}），现在还有未合入主干的提交。'
    ),
    ' (merge {previous})': '（合并 {previous}）',
    'Step "{title}" has been archived{note} and cannot be merged again.': '步骤「{title}」已收口{note}，不能再次合并。',
    'Could not read main branch {branch} in {shared}': '无法读取 {shared} 的主干 {branch}',
    (
        'Branch {name2} for "{title}" ({name}) is missing, and main has no record of merging it'
    ): (
        '找不到「{title}」（{name}）的分支 {name2}，主干上也认不到合过它'
    ),
    (
        '"{title}" ({name}) is unclaimed: branch {name2} has no local worktree (claim it with pg take {name})'
    ): (
        '「{title}」（{name}）没领着：分支 {name2} 本机没有工作副本（pg take {name} 领了再合）'
    ),
    (
        'Worktree {wt} has uncommitted changes. Commit or discard them and rerun pg land\n'
        '{dirty}'
    ): (
        '工作副本 {wt} 有没提交的改动，没合：提交（或撤掉）再跑 pg land\n'
        '{dirty}'
    ),
    (
        'Worktree {wt} has an unfinished merge from main. Resolve the conflicts, commit, and rerun pg land'
    ): (
        '工作副本 {wt} 里主干并到一半（冲突没解完）：解完提交后重跑 pg land'
    ),
    'Fetch and merge origin/{main_name} into the branch': '取远端，把 origin/{main_name} 并进分支',
    'Merge local {main_name} into the branch': '把本地主干 {main_name} 并进分支',
    (
        'Merge from main has conflicts. Stopped and released the lock.\n'
        '{items}\n'
        'Resolve and commit in {wt}, then rerun pg land'
    ): (
        '把主干并进分支有冲突，停了（放了锁）：\n'
        '{items}\n'
        '在工作副本 {wt} 里解完提交后重跑 pg land'
    ),
    'Merge from main failed. Stopped and released the lock: {error}': '把主干并进分支出错，停了（放了锁）：{error}',
    'Updated dependency {dep} to latest main: {path}': '依赖仓库 {dep} 的检出已对齐最新主干：{path}',
    (
        'Repository {repo} has no checks configured (repos[].check). Skipping'
    ): (
        '仓库 {repo} 没配检查（repos[].check），跳过'
    ),
    (
        'The merge command for {repo} runs checks (repos[].merge_runs_check). Skipping pg check'
    ): (
        '仓库 {repo} 的合并命令自己带检查（repos[].merge_runs_check），不先跑 pg check'
    ),
    'Run pg check (reusing matching check records, log {log})': '跑检查：pg check（逐段认凭证，日志 {log}）',
    'Check': '检查',
    (
        'Checks failed. Stopped and released the lock.\n'
        '{log_tail}\n'
        '{next_steps}'
    ): (
        '检查没过，停了（放了锁）：\n'
        '{log_tail}\n'
        '{next_steps}'
    ),
    ', running "{name}" ({G} minutes for this stage){value}': '，在跑「{name}」（这段 {G} 分钟）{value}',
    ', latest output:': '，这段最新一行：',
    (
        'Merged domain documents failed validation. Merge stopped.\n'
        '{LG}\n'
        'Fix the documents in {wt} and rerun pg land'
    ): (
        '合并结果的域文档格式不合格，已停止合并。\n'
        '{LG}\n'
        '修好 {wt} 的域文档后重跑 pg land'
    ),
    (
        'Invalid protected paths ({items}) in repos[].review_paths. Cannot merge'
    ): (
        '安全路径写得不认：{items}（项目配置 repos[].review_paths），合不了'
    ),
    (
        'Git could not compute the protected-path patch. Stopped and released the lock'
    ): (
        '算不出分支在安全路径上的补丁（git 出错），停了（放了锁）'
    ),
    (
        'Branch changes protected paths ({R}) and has no review record. Stopped and released the lock.\n'
        '  {R2}, then rerun pg land'
    ): (
        '分支碰了安全路径（{R}），认不到审查记录，停了（放了锁）：\n'
        '  {R2}，再重跑 pg land'
    ),
    'Could not read branch and main trees: {error}': '读取分支和主干的树出错：{error}',
    'Could not create the merge commit: {error}': '造合并提交出错：{error}',
    'Could not list worktrees in {shared}: {error}': '无法列出 {shared} 的工作副本（{error}）',
    'Local main {branch} is checked out in several worktrees. Leave it checked out in only one and retry': '本地主干 {branch} 在多个工作副本中检出。只保留一个检出后重试',
    'Could not check local main worktree {path}: {error}': '无法检查本地主干检出 {path}（{error}）',
    'Local main worktree {path} has uncommitted changes. Commit or stash them and rerun pg land': '本地主干检出 {path} 有未提交改动。先提交或收起改动，再重跑 pg land',
    'Could not update local main {branch}: {error}': '更新本地主干 {branch} 失败（{error}）',
    "Merge: update local {main_name} to {sha} (Merge branch '{b}')": "把本地主干 {main_name} 更新到合并提交 {sha}（Merge branch '{b}'）",
    (
        "Merge: push {sha} (Merge branch '{b}') to origin/{main_name}"
    ): (
        "合：合并提交 {sha}（Merge branch '{b}'）推到 origin/{main_name}"
    ),
    (
        'Main push was rejected by a hook or the remote. Stopped and released the lock.\n'
        '{error}'
    ): (
        '推主干被拒（主干没动：是钩子或远端拒的），停了（放了锁）：\n'
        '{error}'
    ),
    'Shared checkout {shared} is on a branch other than {m}. Left it as is': '共用检出 {shared} 不在 {m} 上，没动它',
    (
        'Shared checkout {shared} has uncommitted changes. Run git pull --ff-only once it is clean'
    ): (
        '共用检出 {shared} 有没提交的改动，没跟上主干（干净了以后 git pull --ff-only）'
    ),
    (
        'Could not fast-forward shared checkout {shared} to {sha}: {error}. Merge succeeded'
    ): (
        '共用检出 {shared} 没跟上主干（快进到 {sha}：{error}），合并不受影响'
    ),
    'Could not push branch {b}: {error}': '推分支 {b} 失败：{error}',
    'Merge: run {cmd} in {shared} (log {log})': '合：在 {shared} 跑合并命令 {cmd}（日志 {log}）',
    'Merge command': '合并命令',
    (
        'Merge command failed (exit {rc:d}). Stopped and released the lock. Log tail:\n'
        '{log_tail}\n'
        '{next_steps}'
    ): (
        '合并命令没过（退出码 {rc:d}），停了（放了锁）。日志末尾：\n'
        '{log_tail}\n'
        '{next_steps}'
    ),
    (
        'Merge command succeeded but the branch did not reach main ({head} is not an ancestor of origin/{main_name} '
        'after fetching). Stopped and released the lock. Log: {log}'
    ): (
        '合并命令说成功了，但分支不在主干里（取远端后 {head} 不是 origin/{main_name} 的祖先），停了（放了锁）。日志：{log}'
    ),
    'Worktree {wt} will be removed when its workspace is archived': '工作副本 {wt} 留着：归档它的工作区时删',
    'Merged, but could not remove worktree {wt}: {error}': '合上了，可删不掉工作副本 {wt}：{error}',
    'Git detached worktree {wt}. Leave this directory before removing it': 'Git 已移除工作副本登记，空目录 {wt} 离开这个目录后可删',
    '{repo} branch {branch} already merged ({got}). Cleanup only': '{repo} 分支 {branch} 已经合上了（{got}），只清理',
    'docs: record step results in the plan': 'docs: 这一步的产出已写入计划',
    'Could not add the empty commit: {error}': '补空提交出错：{error}',
    'Main moved. Merge it again (attempt {n:d})': '主干又动了，重新并入再来（第 {n:d} 轮）',
    'Main moved on all {TRIES:d} attempts. Retry pg land later': '主干在 {TRIES:d} 轮尝试中一直有变动，过会儿重跑 pg land',
    'Branch {C} for "{title}" (PID {pid:d}, started {date})': '「{title}」的分支 {C}（进程 {pid:d}，{date} 起）',
    'Acquired merge lock for {repo} branch {branch}': '合 {repo} 分支 {branch}：拿到合并锁',
    (
        'pg land --dry-run "{title}": merge {items} in repos order. No fetch or changes'
    ): (
        'pg land --dry-run「{title}」：照 repos 的先后合 {items}；没取远端，什么都不改'
    ),
    '{repo} branch {b} (worktree {wt}):': '{repo} 分支 {b}（工作副本 {wt}）：',
    'none': '没有',
    '  Already merged ({it}). Cleanup only: {value}': '  已经合上了（{it}），只清理：{value}',
    (
        'remove the remote branch if present and the dependency checkout, and retain the worktree and local branch'
    ): (
        '删远端分支（在的话）、依赖检出，工作副本和本地分支留着'
    ),
    'remove the remote branch if present, the worktree, and the local branch': '删远端分支（在的话）、工作副本、本地分支',
    'Remove the dependency checkout if present. Keep the worktree and local branch until workspace archival': '删除依赖检出（有的话）。工作副本和本地分支留到工作区归档',
    'Remove the worktree, dependency checkout if present, and local branch': '删除工作副本、依赖检出（有的话）和本地分支',
    (
        'Fetch dependency {d} in {D} and switch to latest main. Checks reuse records matching the dependency tree'
    ): (
        '依赖仓库 {d} 的检出 {D} 取远端换到最新主干，检查按依赖树逐段认凭证'
    ),
    '{e}: will stop': '{e}：会停',
    'Acquire merge lock ({LF}). Wait up to {value:g} minutes if held': '拿合并锁（{LF}；被别人拿着就等，最多 {value:g} 分钟）',
    'Branch has nothing to merge. Add an empty commit': '分支没有要合的提交，补一个空提交',
    (
        'Fetch and merge origin/{main_name} (currently {behind} commits behind). Stop on conflicts'
    ): (
        '取远端，把 origin/{main_name} 并进分支（现在落后 {behind} 个提交；有冲突就停）'
    ),
    'Merge local {main_name} (currently {behind} commits behind). Stop on conflicts': '把本地主干 {main_name} 并进分支（当前落后 {behind} 个提交，遇到冲突会停）',
    'No checks configured. Skip': '没配检查，跳过',
    (
        'The merge command runs checks (merge_runs_check). Skip pg check'
    ): (
        '合并命令自己带检查（merge_runs_check），不先跑 pg check'
    ),
    'Run pg check and reuse matching check records': '跑检查：pg check（照改动挑段，认到段凭证的不重跑）',
    'Review record: changes protected paths ({R}); {value}': '审查记录：碰了安全路径（{R}），{value}',
    'record present': '有记录',
    'missing record, will stop: {R}': '还没有记录，会停：{R}',
    'Review record: unnecessary because protected paths are unchanged': '审查记录：没碰安全路径，不用',
    'Merge: push the branch, then run {merge} in {shared}': '合：先推分支，在 {shared} 跑合并命令 {merge}',
    (
        "Merge: create Merge branch '{b}' (first parent origin/{main_name}, second parent branch head), validate "
        'domain documents, and push to origin/{main_name}. Retry up to {TRIES:d} times. Fast-forward the shared '
        'checkout if clean'
    ): (
        "合：造合并提交 Merge branch '{b}'（第一父 origin/{main_name}，第二父分支头），检查合并结果的域文档格式，推到 origin/{main_name}，被拒重来最多 {TRIES:d}"
        ' 轮；共用检出干净就快进到刚推的合并提交'
    ),
    "Merge: create Merge branch '{b}' and update local {main_name}. Fast-forward its checkout if present": "创建合并提交 Merge branch '{b}' 并更新本地主干 {main_name}。主干已有检出时一同快进",
    (
        'Remove the remote branch and dependency checkout if present. Keep the worktree and local branch until '
        'workspace archival. Release the lock'
    ): (
        '删远端分支（在的话）、依赖检出（有的话），工作副本和本地分支留着：归档它的工作区时删工作副本，放锁'
    ),
    (
        'Remove the remote branch if present, worktree, dependency checkout if present, and local branch. Release the '
        'lock'
    ): (
        '删远端分支（在的话）、工作副本、依赖仓库的那份检出（有的话）、本地分支，放锁'
    ),
    'After merging, the step will be "{landed_word}"': '都合上以后这步是「{landed_word}」',
    (
        'After merging, inspect the merge commits: Complete when no branch requires deployment, Merged when file '
        'changes need deployment'
    ): (
        '都合上以后按合并提交判断：各分支均无需部署时记「已完成」，有文件改动要部署时记「已合并」'
    ),
    'Finished merging "{title}"': '合完了「{title}」',
    '  {repo} branch {branch}: {value}': '  {repo} 分支 {branch}：{value}',
    'nothing to merge': '没有要合的提交',
    '{value}merge commit {it}': '{value}合并提交 {it}',
    'already merged, ': '之前就合上了，',
    'Now: {landed_word}': '现在：{landed_word}',
    'Archival failed. Fix the issue and rerun pg plan tidy\n': '收口没成：修好以后跑 pg plan tidy\n',
    (
        'Worktree {wt} was removed. Return to {shared} (cd {quoted})'
    ): (
        '工作副本删了：你在的 {wt} 没了，回 {shared}（cd {quoted}）'
    ),
}
