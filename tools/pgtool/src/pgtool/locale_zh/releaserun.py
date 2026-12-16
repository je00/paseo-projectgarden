"""Simplified Chinese messages for releaserun.py."""

MESSAGES = {
    'List pending changes and suggested versions by release target.': '按发布目标列出待发布改动和建议版本。',
    'Print the inventory as JSON': '用 JSON 输出盘点结果',
    'Release is disabled. Check pg release mode show': '未开启发布，请用 pg release mode show 查看配置',
    'Git {command} failed in {repo}: {error}': '仓库 {repo} 执行 git {command} 失败：{error}',
    'Tag {tag} differs. Local {local}, origin {remote}. Resolve the conflict before retrying': '标签 {tag} 冲突，本机指向 {local}，远端指向 {remote}。请先处理冲突再重试',
    'Repository {repo} is unavailable locally': '本机找不到仓库 {repo}',
    'Cannot read main history in {repo}': '读不到仓库 {repo} 的主干历史',
    'Refresh failed. Using local main and version tags, which may be stale': '取回主干或版本标签失败，按本机现有记录盘点，结果可能过时',
    'no version': '尚未发布',
    'skip': '跳过',
    '{count} commits ({untyped} untyped) · {bump} · {version}': '{count} 条提交（{untyped} 条无类型） · {bump} · {version}',
    'choose a version': '版本待定',
    'BREAKING': '不兼容改动',
    'Not yet verified by deployment: {steps}': '还没部署验证：{steps}',
    'Suggested versions only. Check the versions in package manifests first': '版本号仅供参考，先核包清单里的版本',
}
