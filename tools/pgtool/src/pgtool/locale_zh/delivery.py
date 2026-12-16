"""Simplified Chinese messages for delivery.py."""

MESSAGES = {
    'Missing RELEASE.md at the repository root. Run pg release mode template to generate one': '仓库根缺少 RELEASE.md，用 pg release mode template 生成空模板',
    'deploy_scope must be local or shared': 'deploy_scope 只能是 local 或 shared',
    'Specify release.mode as none, auto or manual and only use command and targets with it': 'release.mode 只能是 none、auto 或 manual，其他字段只支持 command 和 targets',
    'Automatic release requires --command <command>': '自动发布需要 --command <命令>',
    'Only automatic release accepts --command': '只有自动发布能用 --command',
    'release.targets must be a nonempty list': 'release.targets 必须是非空列表',
    'Use name, tag_prefix, optional paths and an optional primary flag per target': '每个发布目标要有 name 和 tag_prefix，可选填 paths 和布尔值 primary',
    'Release targets need unique nonempty names': '发布目标名称不能为空或重复',
    'Invalid release tag prefix for {name}': '发布目标「{name}」的版本标签前缀无效',
    'Release tag prefixes overlap: {first}, {second}': '版本标签前缀冲突：{first}、{second}',
    'Invalid paths for {name}. Use check section paths and ! exclusions': '「{name}」的路径无效，请用检查分段的路径写法，! 开头表示排除',
    'Select only one primary release target per repository': '每个仓库最多指定一个主发布目标',
    'Cannot determine release history: {error}': '读不了发布历史：{error}',
}
