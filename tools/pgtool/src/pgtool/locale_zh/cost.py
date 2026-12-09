"""Simplified Chinese messages for pgtool.cost."""

MESSAGES = {
    'Unavailable: Claude Code session log directory does not exist ({path})': '读不到：没有 Claude Code 的会话记录目录（{path}）',
    'Unavailable: none of the {count} changed session logs could be read. The format may have changed': '读不到：会话记录认不出（{count} 份改过的记录里没有一条认得的，格式可能变了）',
    'Unavailable: no sessions found for this project in the past 7 days': '读不到：没找到本项目近 7 天的会话',
    'Cost per step merge is unavailable because no steps merged': '近 7 天没有步骤合并，每合并步骤花费读不到',
    'Workflow share is unavailable because no step sessions were recorded': '没有做一步的会话，流程活占比读不到',
    'Session logs for {agent} are unsupported and excluded from cost totals': '{agent} 的会话记录还没接，花费没算进去',
    'Unavailable: claude is absent from agents. Cost reporting reads Claude Code session logs': '读不到：配置 agents 里没有 claude（只认 Claude Code 的会话记录）',
    'unavailable': '读不到',
    '- Cost per step merge: {cost}{unit} (prior 7 days {previous}). Past 7 days: USD {total} across {count} step merges':
        '- 每合并步骤 {cost}{unit}（再前 7 天 {previous}），近 7 天 {total} 美元，步骤合并 {count} 次',
    ' USD': ' 美元',
    '- Coordination share: {share} (prior 7 days {previous}){detail}': '- 协调占 {share}（再前 7 天 {previous}）{detail}',
    '. Sessions outside step work cost USD {total:.2f}': '：不是做一步的会话花 {total:.2f} 美元',
    '- Workflow share: {share} (prior 7 days {previous}){detail}': '- 流程活占 {share}（再前 7 天 {previous}）{detail}',
    (
        '. Step sessions cost USD {total:.2f}, including USD {workflow:.2f} for pg commands, merges, '
        'pushes, reviews and messages'
    ): (
        '：做一步的会话花 {total:.2f} 美元，其中 pg 命令、合并推送、审查、传话的调用 {workflow:.2f}'
    ),
    (
        '- Fix commit share: {share} (prior 7 days {previous}). Past 7 days: {commits} commits landed on main, '
        'including {fixes} fixes{detail}'
    ): (
        '- 修补提交占 {share}（再前 7 天 {previous}）：近 7 天落地主干 {commits} 个提交，修补 {fixes} 个{detail}'
    ),
    '. Excluded {count} fix commits without a Step trailer': '；没写 `Step:` 的 fix {count} 个认不出修哪步，没算',
    'Past 7 days: ': '近 7 天',
    'Prior 7 days: ': '再前 7 天',
    '- {period}models without prices, excluded from totals: {models}': '- {period}没价的模型（没算进花费）：{models}',
    (
        'Costs use Claude Code session logs and the packaged price list, with optional prices overrides. '
        'The spec describes how sessions and calls are classified. Coordination covers planning, '
        'deployment, and project management. Other step work outside workflow calls includes coding and testing.'
    ): (
        '只算 Claude Code 的会话记录，钱照工具包的价目表（配置 prices 可盖写）；会话、调用怎么归类见 spec「花费」。协调是规划、上线、项目管理这些不做一步的会话；流程活之外是写和测。'
    ),
}
