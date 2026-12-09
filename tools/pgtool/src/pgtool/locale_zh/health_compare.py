"""Simplified Chinese messages for pgtool.health_compare."""

MESSAGES = {
    ': ': '：',
    ', ': '，',
    (
        'Baseline {mid} must be a number (lists store counts), got {type}'
    ): (
        '基线里 {mid} 应该是一个数（名单记条数），现在是 {type}'
    ),
    'Baseline {mid} must be {{item: number}}, got {type}': '基线里 {mid} 应该是 {{项: 数}}，现在是 {type}',
    'Count': '数量',
    'Value': '数值',
    '{label} is new ({n}). Adding entries is prohibited': '{label} 为新增项（值为 {n}），禁止新增',
    '{label} is {n}, below the new-entry minimum of {limit}': '{label} 为 {n}，低于新项下限 {limit}',
    '{label} is {n}, above the new-entry limit of {limit}': '{label} 为 {n}，超过新项上限 {limit}',
    '{label} changed from {before} to {after}. Changes are prohibited': '{label} 从 {before} 变为 {after}，禁止变动',
    '{label} rose from {before} to {after} (only decreases are allowed)': '{label}从 {before} 项增至 {after} 项（只减不增）',
    '{item} test-to-code ratio': '{item} 测试代码行数比',
    '{label} fell from {before} to {after}': '{label} 从 {before} 降至 {after}',
    '{label} rose from {before} to {after}': '{label} 从 {before} 增至 {after}',
    'test lines {after}': '测试行 {after}',
    'test lines {before} → {after}': '测试行 {before} → {after}',
    'exceeds the allowed {grow:g}% change': '超过 {grow:g}% 的变动上限',
    'decreases are prohibited': '只增不减',
    'increases are prohibited': '只减不增',
    '{movement} ({reasons})': '{movement}（{reasons}）',
    (
        '{label} was removed (previous value {n}). Removing entries is prohibited'
    ): '{label} 已移除（原值 {n}），禁止移除',
    '{head}{formatted} → removed': '{head}{formatted} → 没了',
    '…{count:d} entries total': '…共 {count:d} 条',
    '{item} removed from the baseline': '{item} 删除基线条目',
    '{name} new entry {formatted}{value}': '{name}新登记 {formatted}{value}',
    ' (allowed {formatted}, new entry limit {formatted2})': '（能走到 {formatted}，新项界限 {formatted2}）',
}
