"""Simplified Chinese messages for pgtool.review."""

MESSAGES = {
    '- Plan attachments use {size} MiB. Review them with pg attach list and estimate history savings with pg attach compact --dry-run.': '- 计划附件已占用 {size} MiB。用 pg attach list 查看附件，用 pg attach compact --dry-run 估算可回收的历史空间。',
    '- %s/%s: %s': '- %s/%s：%s',
    ')': '）',
    ', ': '、',
    (
        'Review report in Markdown, with comparisons by difficulty and model used.\n'
        '\n'
        'Usage:\n'
        '  pg review [--config <path>] [--steps] [--json] [--out <file>] [--no-fetch]\n'
        '  pg review --mark [--config <path>]\n'
        '\n'
        '--steps reports only step timing and rework without measuring code health. --json includes step, cost, and '
        'merge data. Omit --config to discover the project from the repository or PG_CONFIG.\n'
        '\n'
        'The report reads the same data as the board and refreshes code health when needed. It lists findings and '
        'candidates without making changes.\n'
        '\n'
        'Use --mark after completing the review checklist. It records the review in the managed plan history.\n'
    ): (
        '复盘报告：照技能 projectgarden-rules「复盘」的顺序，加难度和实用模型的分组比较，出一份 Markdown。\n'
        '\n'
        '用法：\n'
        '  pg review [--config <配置>] [--steps] [--json] [--out <文件>] [--no-fetch]\n'
        '  pg review --mark [--config <配置>]\n'
        '\n'
        '--steps 只出「按步耗时和返工」一节（不测代码健康）。--json 还出花费、合并数和合并等待时间。\n'
        '不带 --config 的由 pg 照别的命令那样找配置（从当前 Git 仓库反查托管配置，或用 PG_CONFIG 点名已接入的配置）补上。\n'
        '\n'
        '读的跟看板一样（同一份配置、同一套数据）。代码健康读看板留下的记录（health.json），看板没在跑就先刷新代码健康。\n'
        '报告只列事实和候选，不改任何东西；照着清、排、收紧、调先后的是项目管理。\n'
        '\n'
        '走完复盘清单后用 --mark 在托管计划的提交历史里记下这次复盘。\n'
    ),
    'Project review recorded': '本次复盘已记入计划仓',
    'Use --mark without report options': '请单独使用 --mark，可指定项目配置',
    'None.': '没有。',
    '- Archival: no completed steps awaiting archival': '- 收口：没有完成了没收的步',
    (
        '- **Completed steps awaiting archival: {count:d}**. Run `pg plan tidy`:'
    ): (
        '- **收口：有 {count:d} 步完成了还没收**，跑 `pg plan tidy` 收：'
    ),
    '- No records for {label}': '- {label} 尚无记录',
    ', compared with {date}': '，跟 {date} 比',
    '### {label} (main {cur}, {stamp}{since})': '### {label}（主干 {cur}，{stamp}{since}）',
    '- **Blocking**: {item}': '- **拦截**：{item}',
    '- **Unmeasured**: {item}': '- **没量到**：{item}',
    '- **{label}**: {count:d} entries': '- **{label}** {count:d} 条',
    ' ({warning:d} before, {count:d} new)': '（之前 {warning:d} 条，新增 {count:d} 条）',
    '  - …and {count:d} more': '  - …还有 {count:d} 条',
    '- No blocking issues or warnings': '- 没有拦截或提醒',
    (
        '- Session "{name}" ({agent} {id}): candidate for archival. Idle, with no branch or assigned requirement'
    ): (
        '- 会话「{name}」（{agent} {id}）：闲着，手上没有分支，也没有需求指派给它，归档候选'
    ),
    (
        'Check for uncommitted or unmerged work before archiving finished sessions. List uncertain sessions for '
        'confirmation. See projectgarden-rules for session naming. Work files and branches are listed under '
        'discrepancies.'
    ): (
        '核过工作副本里没有没提交、没合的，做完的直接归档、事后报；拿不准做没做完的列出待确认（技能 projectgarden-rules「会话命名」）。工作文件和分支的那几条在「对不上」里。'
    ),
    (
        "Open requirements: {n:d}. Active steps: {count:d} (parallel step limit {line_limit:d}): {value2}. "
        "Use the past 7 days' merge wait and rework to tune the limit."
    ): (
        '已开 {n:d} 条需求，{count:d} 步进行中（并行步骤上限 {line_limit:d}）：{value2}。按「近 7 天」的等合和返工情况调整上限。'
    ),
    '| Requirement | Status | Assignee | Completed steps |': '| 需求 | 状态 | 谁做 | 完成步数 |',
    'Active steps continue. New claims are blocked until usage falls below the parallel step limit.': '已开工的步骤照常做。进行中步数低于并行步骤上限后可以领新步骤。',
    '- Not enough data: no branches with start records have merged into main': '- 数据不够：还没有带开工记录且已合进主干的分支',
    'unknown': '不明',
    'Version {v:d} (since {date})': '第 {v:d} 版（{date} 起）',
    'Before recorded model-table changes': '改表记录之前',
    (
        '| Model table version | Difficulty | Provider / model used | Effort used | Branches merged | Median time to '
        'merge | Merged main first | Median branch commits | Follow-up fixes |'
    ): (
        '| 当时的表 | 难度 | 哪家 / 实用模型 | 实用档 | 合了几个分支 | 到合用时中位 | 合前先并主干 | 分支上提交中位 | 合后有补修 |'
    ),
    '{med:.1f} hours': '{med:.1f} 小时',
    'insufficient data': '数据不够',
    '{shown} · {who} · {shown2} ({n:d} branches)': '{shown} · {who} · {shown2}（{n:d} 个分支）',
    (
        "Grouped by the last start record before merge. Model table versions follow the board's edit history. "
        'Follow-up fixes are commits on main after the merge with the same Step trailer. Branches registered after '
        'work began are excluded from time-to-merge figures.'
    ): (
        '按合并时最后一次开工的记录分组；当时的表按看板「模型表」的改表记录算第几版。补修指合入后主干上又有写同一步 `Step:` 的提交。开工以后补记的分支不计到合用时。'
    ),
    'Insufficient data: ': '数据不够：',
    'fewer than 3 branches': '不足 3 个分支',
    'only one group has data': '只有一组有数据',
    '- Step merges: {count:d}': '- 步骤合并 {count:d} 次',
    ', deployments: {count:d} (deployed: {d})': '，部署 {count:d} 次（现网 {d}）',
    (
        '- Code: {formatted} lines ({formatted2} in the past 7 days), tests: {formatted3} ({formatted4}), docs: {formatted5} '
        '({formatted6})'
    ): (
        '- 代码 {formatted} 行（近 7 天 {formatted2}），测试 {formatted3} 行（近 7 天 {formatted4}），文档 {formatted5} 行（近 7 天 {formatted6}）'
    ),
    ' (prior 7 days ': '（再前 7 天 ',
    (
        '- Merge wait: median {wait_med:.1f} hours{cmp_}, 75th percentile {wait_p75:.1f} hours. {resync:.0f}%{cmp_2} '
        'merged main into the branch first'
    ): (
        '- 合并顺不顺：等合中位 {wait_med:.1f} 小时{cmp_}、四分之三在 {wait_p75:.1f} 小时内；合之前要先并 main 的 {resync:.0f}%{cmp_2}（多半是撞了别的线）'
    ),
    '- Plan: {sum:d} steps: {items}': '- 计划 {sum:d} 步：{items}',
    '# Review for {B} on {date}': '# {B}复盘 {date}',
    (
        'This report follows the review in projectgarden-rules. Project management handles follow-up.'
    ): (
        '照技能 projectgarden-rules「复盘」的顺序；报告只列事实和候选，照着改的是项目管理。'
    ),
    'Past 7 days': '近 7 天',
    '1. Discrepancies': '1. 对不上（清到零）',
    '2. Code health blockers and warnings': '2. 代码健康的拦截和提醒',
    '3. Baselines that can be tightened': '3. 能收紧的基线',
    '4. Cleanup': '4. 清理',
    '5. Requirements and priorities': '5. 需求和先后',
    '6. Comparison by difficulty and model used': '6. 按难度和实用模型比',
    '7. Step timing and rework': '7. 按步耗时和返工',
    '8. Costs (trial)': '8. 花费（试行）',
    '# Step timing and rework for {B} on {date}': '# {B}按步耗时和返工 {date}',
    'Step timing and rework': '按步耗时和返工',
}
