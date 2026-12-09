"""Simplified Chinese messages for planstore.py."""

MESSAGES = {
    'Invalid requirement session records: {path}': '需求会话记录格式无效：{path}',
    'Specify the Git repository to register': '请指定要接入的代码仓库',
    'Specify a Git repository or pass --init-git to initialize this directory': '请指定 Git 仓库，或用 --init-git 在此目录初始化 Git',
    'Project directory is already registered: {directory}': '项目目录名已登记：{directory}',
    'Invalid plan repository directory name: {path}': '计划仓目录名不合格：{path}',
    'The managed plan repository has no separate Git directory: {path}': '托管计划仓缺少独立的 Git 目录：{path}',
    'The Git operation must run inside the managed plan repository or local state directory: {path}': '计划 Git 操作的目录不在托管仓或本机状态内：{path}',
    'This is not a temporary checkout of the current plan repository: {path}': '不是当前计划仓的临时检出：{path}',
    'Invalid mode, url, or real_info in the local plan state: {path}': '计划仓本机状态中的 mode、url 或 real_info 不合格：{path}',
    'Cannot read the validated managed plan configuration': '读不到已验证的托管计划配置',
    'Multiple projects register subrepository {repo}': '多个项目登记了子仓库 {repo}',
    'Git operation failed ({operation}): {error}': 'Git 操作失败（{operation}）：{error}',
    'Project key {key} is already registered to another project': '项目键 {key} 已登记在另一个项目',
    'The first managed plan repository path must point to the registered main checkout': '托管计划的第一个仓库路径须指向已接入的主检出',
    'Multiple code repositories in this project use the same project key {key}': '项目的多个代码仓使用了同一项目键 {key}',
    'docs(plan): initialize the plan': 'docs(plan): 初始化计划',
    'Cannot register the project because the plan directory already exists: {path}': '计划仓目录已存在，无法接入：{path}',
}
