"""Simplified Chinese messages for planindex.py."""

MESSAGES = {
    'Duplicate JSON key {key!r}': 'JSON 键 {key!r} 重复',
    'Expected a JSON object': '需要 JSON 对象',
    'Cannot read {path} ({error})': '{path} 读不了（{error}）',
    'The plan index requires version 1 and a projects object: {path}': '计划仓索引需要版本 1 和 projects 对象：{path}',
    'Invalid project directory, main checkout, or subrepository in the plan index: {path}': '计划仓索引中的项目目录、主检出或子仓库不合格：{path}',
    'Invalid line_limit in {path}. Expected an integer of at least 1': '{path} 中的 line_limit 必须是不小于 1 的整数',
    'Invalid ignored project list or automatic adoption setting in the plan index: {path}': '计划仓索引中的忽略名单或自动接入设置不合格：{path}',
}
