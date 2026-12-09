"""Simplified Chinese messages for pgtool.health_fork."""

MESSAGES = {
    'git %s: %s': 'git %s：%s',
    ', ': '、',
    '{label} and HEAD have no common ancestor': '{label} 跟 HEAD 没有共同的祖先',
    'No main branch reference: {items}': '没有主干引用 {items}',
    'Expected a JSON object': '不是 JSON 对象',
    (
        'not compared: cannot read {path} for {name} at {sha} ({e})'
    ): (
        'not compared: {name} {sha} 那一版的 {path} 读不了（{e}）'
    ),
    '…{count:d} items total': '…共 {count:d} 项',
    (
        '{name}/{mid} baseline loosened in {sha} "{subject}" ({what}). Explain why with {name}-baseline: <reason> in the commit message'
    ): (
        '{name}/{mid} 在提交 {sha}「{subject}」放宽了基线（{what}）。请在提交说明里用 {name}-baseline: <理由> 解释原因'
    ),
    (
        '{name}/{mid} metric definition changed in {sha} "{subject}". Explain why with {name}-baseline: <reason> in the commit message'
    ): (
        '{name}/{mid} 在提交 {sha}「{subject}」改了指标定义。请在提交说明里用 {name}-baseline: <理由> 解释原因'
    ),
}
