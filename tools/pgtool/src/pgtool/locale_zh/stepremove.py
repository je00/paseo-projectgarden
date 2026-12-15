"""Simplified Chinese messages for stepremove.py."""

MESSAGES = {
    'Step "{name}" ({step})': '步骤「{name}」（{step}）',
    'This step has been archived.': '该步骤已归档。',
    'This step has already started.': '该步骤已经开工。',
    'Steps that depend on this step:': '以下步骤依赖这一步：',
    '  {name} ({step})': '  「{name}」（{step}）',
    'Use pg step after to change prerequisites before a step starts. You cannot change archived steps.': '后续步骤尚未开工时，可用 pg step after 修改前置步。已归档的步骤无法解除依赖。',
    'No linked inbox items or attachments to change.': '没有需要改动的收件箱事项或附件。',
    'The removal preview changed. Refresh it before removing the step.': '预览清单有变化，刷新后再删除步骤。',
    'Remove step "{title}"': '删除步「{title}」',
    'Remove step {slug}': '删除步 {slug}',
    'Step title "{title}"': '步骤原名「{title}」',
}
