"""Simplified Chinese messages for pgtool.push."""

MESSAGES = {
    (
        'pg: Push to {branch} rejected because domain documents are invalid. Fix the listed problems and '
        'retry:\n'
        '{problems}'
    ): (
        'pg：推 {branch} 的域文档格式不合格，没推：\n'
        '{problems}'
    ),
    (
        'pg: Push to {branch} rejected. The sensitive-information list configured in repos[].real_info '
        '({setting}) is missing or unreadable at {path} ({error}).\n'
        'Copy it from a machine with the list to this path, then retry. Keep the list outside the repository.'
    ): (
        'pg：没推 {branch}：这个仓库配了真实信息清单（配置 repos[].real_info：{setting}），这台机器读不到 {path}（{error}）。\n'
        '从有清单的机器拷一份放到这个路径再推（清单不进仓库）；配了清单就要扫，读不到不放行'
    ),
    (
        'pg: Push to {branch} rejected. The sensitive-information list {path} has no entries.\n'
        'Restore its entries from a working copy of the list, then retry.'
    ): (
        'pg：没推 {branch}：这个仓库配的真实信息清单 {path} 里一个词也没有（只有空行、注释），当没配好。\n'
        '照有清单的机器补全再推'
    ),
    'pg: Push to {branch} rejected. Git could not list the outgoing commits ({error}). Fix the Git error and retry.': 'pg：没推 {branch}：列这次推的提交时 git 出错（{error}）',
    'pg: Push to {branch} rejected. git diff failed while scanning commit {commit}. Fix the Git error and retry.': 'pg：没推 {branch}：扫提交 {commit} 时 git diff 出错',
    '  {path}, line {line} (commit {commit}): "{term}"': '  {path} 第 {line} 行（提交 {commit}）：「{term}」',
    (
        'pg: Push to {branch} rejected. Outgoing commits add text from the sensitive-information list:\n'
        '{matches}\n'
        'Rewrite the unpushed commits using rebase or reset and recommit to remove the listed text from '
        'history. If an entry is incorrect, update the list at {path} and retry.'
    ): (
        'pg：推 {branch} 的提交里新加的行有真实信息清单上的词，没推（这个仓库会公开，推上去收不回来）：\n'
        '{matches}\n'
        '换成不带这些词的说法再推；已经提交的，后来的提交改掉也还在历史里，要改写这几个没推的提交（rebase、reset 后重新提交）；清单收错了的改清单 {path}'
    ),
    (
        'pg: Push rejected. The override reason must be recorded remotely before skipping a check or '
        'review. Recording failed ({error}). Fix the remote error and retry.'
    ): (
        'pg：没过检查或没审查就硬推要先在远端记下理由，没记上（{error}），这次不放行'
    ),
    'without passing checks': '没过检查',
    'without review (protected paths: {paths})': '没审查（安全路径：{paths}）',
    (
        'pg: Pushing {branch_notice} to {branch}. The override reason was recorded remotely and will '
        'appear on the dashboard: {reason}\n'
    ): (
        'pg：{branch_notice}就推 {branch}，理由记在远端了，看板会标出来：{reason}\n'
    ),
    (
        'pg: Push to {branch} requires a check stamp. No local or remote stamp covers {commit}. Commit '
        'your changes, run `pg check` in this repository, then retry.'
    ): (
        'pg：推 {branch} 要检查凭证，{commit} 没有（本机和远端都没有）。先在这个仓库跑 `pg check`（要先提交），过了再推。'
    ),
    (
        'pg: Push to {branch} touches protected paths (review_paths) and has no local or remote review '
        'record: {paths}.\n'
        '  {fix}, then retry. The record applies to the patch. Keep the existing merge commit, and reuse '
        'the review if merging latest main leaves the protected-path patch unchanged.'
    ): (
        'pg：推 {branch} 的提交碰了安全路径（配置 review_paths），认不到审查记录（本机和远端都没有）：{paths}。\n'
        '  {fix}，再推（合好的合并提交不用重做：记录认补丁不认提交）；分支只是并进最新主干、安全路径上的补丁没变的，不用重审。'
    ),
    (
        '\n'
        'Feature branches can be pushed without check stamps or review records. For a production '
        'incident, use PG_PUSH_REASON="<reason>" git push. The override appears on the dashboard.'
    ): (
        '\n'
        '推分支不用凭证和审查记录；等不得的（现网故障）用 PG_PUSH_REASON="<理由>" git push，看板会标出来。'
    ),
}
