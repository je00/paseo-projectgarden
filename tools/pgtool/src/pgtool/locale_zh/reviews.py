"""Simplified Chinese messages for pgtool.reviews."""

MESSAGES = {
    (
        'Have a review subagent review these changes. After it passes, run `pg reviewed --by "<reviewer>" '
        '--note "<summary>"` in the branch worktree'
    ): (
        '起审查子代理审这些改动，过了在分支的工作副本里跑 `pg reviewed --by "<谁审的>" --note "<一句>"`'
    ),
    ' and {count} more': '等 {count} 个',
    (
        'Warning: this branch touches protected paths ({paths}) and has no review record. A push to main '
        'will be rejected: {fix}'
    ): (
        '提醒：这个分支碰了安全路径（{paths}），还没有审查记录，推 main 会被拒：{fix}'
    ),
    'Warning: this branch touches protected paths ({paths}) and has no review record. {fix}': '提醒：这个分支碰了安全路径（{paths}），还没有审查记录。{fix}',
    'Run pg reviewed from the branch worktree': 'pg reviewed 要在分支的工作副本里跑',
    'Repository {repo} has no protected paths configured (repos[].review_paths). No review record needed': '仓库 {repo} 没配安全路径（项目配置 repos[].review_paths），不用记',
    'Invalid protected paths: {paths} (repos[].review_paths; see the review record section of the spec)': '安全路径写得不认：{paths}（项目配置 repos[].review_paths；写法见 spec「审查记录」）',
    'Commit your changes first. The review record applies to the committed patch:\n': '有没提交的改动，先提交再记（记录认的是提交了的补丁）：\n',
    'Cannot compute the protected-path patch: no merge base with {main}': '算不出这个分支在安全路径上的补丁（跟主干 {main} 的分叉点找不到）',
    '(none)': '（没有）',
    'No protected paths changed ({paths}). No review record needed': '没碰安全路径，不用记（安全路径：{paths}）',
    'This patch already has a review record ({location}{record}). No new record needed{error}': '这份补丁已经有审查记录（{location}{record}），不用再记{error}',
    'on the remote': '在远端',
    ', local': '，本机的',
    '; could not push the record: {error}': '；推到远端没推上：{error}',
    '(unspecified)': '（没写）',
    '(not on a branch)': '（不在分支上）',
    'Could not save the review record: {error}': '记不下审查记录：{error}',
    'Recorded review of {branch} on protected paths ({paths}) as {record}': '记下了：{branch} 在安全路径上的补丁（{paths}）审查过，记录 {record}',
    (
        'Could not push the review record ({error}). Only this machine will accept the record for a push '
        'to main. When connected, run `git push origin {ref}`'
    ): (
        '没推上远端（{error}）：只有这台机器推 main 认它；通了以后跑 `git push origin {ref}`'
    ),
    (
        'The record is available locally and remotely. Merging the latest main requires no new review '
        'when the protected-path patch stays the same'
    ): (
        '本机和远端都有，哪台机器推 main 都认；分支只是并进最新主干、安全路径上的补丁没变的，不用重审'
    ),
    'The review record is available locally. It remains valid while the protected-path patch stays the same': '审查记录已保存在本机。安全路径上的补丁保持不变时，记录继续有效',
    (
        'Invalid protected paths: {paths} (repos[].review_paths). Fix the configuration and retry the '
        'push to main'
    ): (
        '安全路径写得不认：{paths}（项目配置 repos[].review_paths），推 main 不放行'
    ),
    '{branch} changes {paths}': '{branch} 改到 {paths}',
}
