"""Simplified Chinese messages for pgtool.graph."""

MESSAGES = {
    'Dependency graph': '步骤依赖图',
    'Parallel steps {used}/{limit} · Ready to start {ready} · Action needed {waiting}':
        '{used} 步进行中（并行步骤上限 {limit}） · 此刻可开工 {ready} 步 · 待你处理 {waiting} 步',
    'Showing "{requirement}" and its upstream prerequisites': '筛选：「{requirement}」及其上游前置步骤',
    'No steps to show.': '没有符合条件的步骤。',
    'Independent steps ({count}) · No prerequisites, dependents, or same-wave or live overlaps':
        '独立步骤（{count} 步，无前置、无后续、无同波互斥或实时重叠）',
    'Wave {wave} ({count})': '第 {wave} 波（{count} 步）',
    'A dependency cycle blocks these steps. Run pg plan check.': '以下步骤受依赖环阻塞。请运行 pg plan check。',
    'Scope overlaps ({count})': '范围重叠（{count} 对）',
    'Active overlap': '实时重叠',
    'Same-wave overlap': '同波互斥',
    'Potential overlap': '潜在重叠',
    'Potential cross-wave overlap': '跨波潜在重叠',
    ' ({count} scope items in total)': '（等 {count} 处）',
    '      Prerequisite {step}': '      前置：{step}',
    '      Prerequisite {step} (defines details)': '      前置：{step}（负责细化）',
    '"{name}" [{step}]': '「{name}」 [{step}]',
    '{step} ({requirement})': '{step}（{requirement}）',
    ', ': '、',
}
