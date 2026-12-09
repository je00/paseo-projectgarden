"""Simplified Chinese messages for pgtool.seats."""

MESSAGES = {
    '{n} minute': '{n} 分钟',
    '{n} minutes': '{n} 分钟',
    '{n} hour': '{n} 小时',
    '{n} hours': '{n} 小时',
    '{n} day': '{n} 天',
    '{n} days': '{n} 天',
    'Small fixes': '零碎修补',
    'No steps to claim. Start a planning session': '没有可领的步：开一个规划会话',
    '"{name}" ({group}): held for {duration}; worktree {worktree}; {session}{details}': '「{name}」（{group}）：占了 {duration}；工作副本{worktree}；{session}{details}',
    'an unknown duration': '不知多久',
    'present': '在',
    'absent': '不在',
    ' ready to claim': '可领',
    ' blocked: ': '领不了：',
    '## Claimed steps ({used} active, parallel step limit {limit})': '## 占着的步（{used} 步，并行步骤上限 {limit}）',
    '## Waiting for you': '## 待你处理',
    '- "{name}" · Stopped without merging for {duration}': '- 「{name}」· 停了没合并，已停 {duration}',
    '- None': '- 没有',
    '## Ready to resume (use pg start)': '## 待接手（用 pg start）',
    '## Next steps (showing {shown} of {total}, {ready} ready to claim)': '## 接下来（pg next 的前 {shown} 步，共 {total} 步，可领 {ready} 步）',
    '## Next steps': '## 接下来',
    '- No steps ready to claim': '- 没有待开工的步',
    '- The queue is empty. Start a planning session to prepare more steps': '- 队列空了：开一个规划会话排下一批',
    'This session is working on "{step}"': '这是做「{step}」的会话',
    'This is the "{session}" session': '这是「{session}」会话',
    'This session is not linked to a step. Name it "<project> <step>"': '这个会话还没对上哪一步（会话名写「<项目> <步名>」）',
    'Project: {project}. {session}. Plan: {plan}. See the Projects page in Paseo for progress.': '{project}项目：{session}。计划 {plan}。进度到 Paseo 的「项目」页看。',
    'Read before starting:': '开工先读：',
    '- Branch `{branch}`{repo}: worktree {path}': '- 分支 `{branch}`{repo}：工作副本 {path}',
    'absent (use pg start to restore the existing branch)': '不在（用 pg start 找回已有分支）',
    '- Latest main checkout of dependency {repo}: {path} ({variable}; pg land refreshes it before merging)': '- 依赖仓库 {repo} 的最新主干检出：{path}（环境变量 {variable}；pg land 合之前换到最新）',
    (
        'Claim a step: use `pg next` to see what is available and `pg take <step>` to claim it. Status '
        'comes from Git and session activity.'
    ): (
        '领活：`pg next` 看能领的，`pg take <步>` 领；状态由 git 和会话推出来。'
    ),
}
