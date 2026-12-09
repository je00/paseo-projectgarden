"""Simplified Chinese messages for pgtool.bigfiles."""

MESSAGES = {
    ', ': '、',
    'git {command} failed: {error}': 'git {command} 出错：{error}',
    (
        'pg: This commit contains files over the limit ({limit}); {outcome}:\n'
        '{files}\n'
        'Add generated or downloaded files to .gitignore. If staged, first run git rm --cached <file>. '
        'Store large assets outside Git (artifact storage or release attachments). To track an exception, '
        'add it to big_file_allow ({config}). The same entry controls big_file_limit.\n'
    ): (
        'pg：这次提交里有超过上限（{limit}）的文件，{outcome}：\n'
        '{files}\n'
        '大文件别进仓库：生成的、下载的加进 .gitignore（已经暂存的先 git rm --cached <文件>）；要留着的挪到仓库外（网盘、制品库、发布附件）；真要进仓库的写进允许名单 '
        'big_file_allow（{config}），上限在同一处的 big_file_limit 改\n'
    ),
    'allowing the commit because the configuration is unreadable': '配置读不了，先放行',
    'commit rejected': '没提交上',
    (
        'pg: Commits pushed to {branch} add files over the limit ({limit}); {outcome} (this can happen '
        'when committing without hooks):\n'
        '{files}\n'
        'Rewrite the unpushed commits to remove these files using rebase or reset and recommit. Deleting '
        'them in a later commit leaves them in history. Ignore generated or downloaded files, or add an '
        'intentional exception to big_file_allow ({config}) and retry. PG_PUSH_REASON cannot override the '
        'file size limit.\n'
    ): (
        'pg：推 {branch} 的提交里新加了超过上限（{limit}）的文件，{outcome}（多半是跳过钩子提交的，或在没装钩子的克隆里提交的）：\n'
        '{files}\n'
        '推上去就一直留在历史里，后来的提交删掉也不算：改写这几个没推的提交，把文件拿出去（rebase 改那个提交，或 reset 后重新提交），生成的、下载的加进 .gitignore；'
        '真要进仓库的写进允许名单 big_file_allow（{config}）再推。硬推理由（PG_PUSH_REASON）不放行大文件\n'
    ),
    'allowing the push because the configuration is unreadable': '配置读不了，先放行',
    'push rejected': '没推',
    '  {path}  {size} (commit {commit})': '  {path}  {size}（提交 {commit}）',
    (
        'pg: Warning: added or changed binary files below the limit: {files}. Verify they belong in Git '
        '(for example images or fonts). Add generated or downloaded files to .gitignore.\n'
    ): (
        'pg：提醒：这次加了或改了二进制文件（没到上限，放行）：{files}。确认是要进仓库的资源（图片、字体这类）；生成的、下载的加进 .gitignore\n'
    ),
}
