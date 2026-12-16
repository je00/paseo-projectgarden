"""Simplified Chinese messages for parse.py."""

MESSAGES = {
    ', ': '、',
    'Cannot read {file}. Use UTF-8': '读不了 {file}（要用 UTF-8）',
    'Missing "{heading}"': '缺少「{heading}」',
    '"{heading}" has no content': '「{heading}」没有正文',
    'Invalid default project deploy setting: {value}': '项目默认 deploy 写法不认：{value}',
    'DEPLOY.md for repository {repo}: {error}': '仓库 {repo} 的 DEPLOY.md：{error}',
    'Repository {repo} has no DEPLOY.md at its root. Run pg deploy mode template to generate one': '仓库 {repo} 缺少仓库根的 DEPLOY.md，用 pg deploy mode template 生成空模板',
    'Invalid deploy setting for repository {repo}: {value}': '仓库 {repo} 的 deploy 写法不认：{value}',
    'The default deploy target "{repo}" must define a deploy command in repos': '项目默认跟着的「{repo}」要在 repos 里写部署命令',
    'Repository {repo} must follow another repository that defines a deploy command in repos. Check "{target}"': '仓库 {repo} 跟着的「{target}」要是 repos 里另一个写部署命令的仓库',
    'machine:{name}': '机器:{name}',
    '(entire repository)': '（整个仓库）',
    'Pre-deployment checks': '部署前查什么',
    'Deployment procedure': '怎么部署',
    'Verification': '怎么验证',
    'Rollback': '怎么回退',
    'Pre-release checks': '发布前查什么',
    'Build and verification': '打包与验收',
    'Release procedure': '怎么发',
    'Post-release verification': '发布后核对',
}
