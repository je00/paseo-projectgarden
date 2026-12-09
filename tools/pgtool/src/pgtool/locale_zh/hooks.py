"""Simplified Chinese messages for pgtool.hooks."""

MESSAGES = {
    ', ': '、',
    '; ': '；',
    '{project}: {result}': '「{project}」：{result}',
    '{label} {action}: {items}': '{label} {action}：{items}',
    'missing': '没装',
    'outdated': '过时',
    'managed by another tool (left in place)': '是别的工具的（没动）',
    'repository unavailable': '仓库不在',
    'up to date': '正常',
    'hooks bypassed': '把钩子挪走了',
    'unreadable': '读不了',
    'Add `{command}` to {hook}': '{hook} 里加 `{command}`',
    (
        '{repo} sets core.hooksPath to {path}. Git runs hooks from that path and skips these pg hooks in '
        '.git/hooks: {hooks}{impact}. To use pg hooks directly, run `git -C {directory} config --unset '
        'core.hooksPath` and disable the other tool during dependency installation (for example HUSKY=0). '
        'To keep those hooks, add these commands to them: {commands}'
    ): (
        '{repo} 的 core.hooksPath 指到 {path}：git 只跑那里的钩子，pg 装在 .git/hooks 的 {hooks} 不会跑{impact}。二选一：不要那套钩子的，'
        '`git -C {directory} config --unset core.hooksPath`，以后装依赖时关掉那个工具（例 `HUSKY=0`）；要留的，在那套工具的钩子里各加一行：'
        '{commands}'
    ),
    ' (including the main branch push check)': '（推 main 的凭证检查也跟着失效）',
    'repos entry "{repo}" in project configuration {path}': '项目配置 {path} 的 repos 里「{repo}」那条',
    'this repository’s hook_repos entry in {path}': '本机 {path} 的 hook_repos 里这个仓库那条',
    'register this repository under repos in {config} or hook_repos in {index}, then update that entry': '这个仓库没登记：记进项目配置 {config} 的 repos，或本机 {index} 的 hook_repos，在那条里写',
    'register this repository under hook_repos in {index}, then update that entry': '这个仓库没登记：记进本机 {index} 的 hook_repos，在那条里写',
    'pg: Invalid big_file_limit ({value!r}; {location}). Using the default 1 MB limit.\n': 'pg：大文件上限 big_file_limit 写得不认（{value!r}，在{location}），照默认 1 MB 拦\n',
    'pg: big_file_allow must be a list of strings (got {value!r}; {location}). Using an empty allowlist.\n': 'pg：允许名单 big_file_allow 要写成字符串列表（现在是 {value!r}，在{location}），当没有名单拦\n',
    (
        'pg: Configuration is unreadable. File sizes will be reported without blocking because the '
        'allowlist is unavailable.\n'
    ): (
        'pg：配置读不了，这次大文件只提醒不拦（允许名单读不到，怕误拦）\n'
    ),
    (
        '{repo} uses another tool’s pre-push hook. Add pg’s pre-push command to it to check large files '
        'on pushes to main. The commit hook still checks file sizes.'
    ): (
        '{repo} 的 pre-push 是别的工具装的，没换也没串接：这个仓库推主干拦大文件那道兜底没装（提交时照拦）'
    ),
    'Hook: ': '钩子：',
    ' (run `pg hooks` from the project root to install)': '（在项目根跑 `pg hooks` 装上）',
    '{repo} {hook}: {state}': '{repo} 的 {hook} {state}',
    '. To chain it, add this line: {command}': '：要接就把这行并进去：{command}',
    'installed': '装上了',
    'updated': '换成新版了',
    'removed': '删掉了（commit_msg 是 off）',
    '{path}: cannot read configuration ({error})': '{path}：读不了配置（{error}）',
    'All OK': '都对',
    'Repositories outside projects (hook_repos, {count}): {result}': '项目外的仓库（hook_repos，{count} 个）：{result}',
    'Use either --all or --extras': '--all 和 --extras 只能选一个',
    'Invalid hook settings': '钩子设置格式无效',
    'The file changed during cleanup. Retry the operation': '清理期间文件有变动，请重试',
    'Expected a regular settings file without symlinks': '设置文件须为普通文件，且路径不能包含软链接',
    'Could not clean up legacy session hooks in {path}: {error}': '{path} 的旧会话钩子未清理：{error}',
    'Removed legacy session hooks from {path}': '已清理 {path} 的旧会话钩子',
    'Could not list worktrees for {repo}: {error}': '列不出 {repo} 的工作副本：{error}',
    ' .worktreeinclude': ' 的 .worktreeinclude',
    'Could not write {label}: {error}': '{label} 写不了：{error}',
    'created': '写好了',
    'updated entries': '补了',
    'Could not read {label}: {path}': '{label} 读不了：{path}',
    '{repo} {file} is missing {items}': '{repo} 的 {file} 缺 {items}',
    'pg: Commit rejected because domain documents are invalid. Fix the listed problems and commit again:\n{problems}\n': 'pg：域文档格式不合格，没提交上：\n{problems}\n',
    'pg: Large file check failed ({kind}: {error}). Allowing this commit.\n': 'pg：查大文件时自己出错了，这次放行（{kind}: {error}）\n',
    'pg: Large file check failed ({kind}: {error}). Allowing this push.\n': 'pg：查推上去的大文件时自己出错了，这次放行（{kind}: {error}）\n',
}
