"""Simplified Chinese messages for pgtool.health_own."""

MESSAGES = {
    'git %s: %s': 'git %s：%s',
    'from a clone with the tag, run git push origin %s': '在有这个标签的克隆里 git push origin %s',
    (
        'Merge {sha} used upstream version {m}, whose tag is missing here. Comparison falls back to {value}, counting '
        "upstream changes as local. Push the upstream tag to this repository's remote: {PUSH}"
    ): (
        '合并提交 {sha} 合的上游版本 {m} 这里没有这个标签，比较点会停在{value}，上游的改动会算成自家的。多半是合上游时标签没推到自家远端（看板从自家远端拉）：{PUSH}'
    ),
    'an older version': '旧版本',
    (
        "No upstream tag reachable from {value} matches {pattern}. Push the upstream tags to this repository's remote:"
        ' {PUSH}. Merge upstream with git merge <tag>'
    ): (
        '找不到上游版本标签（{value} 能到的、对上 {pattern} 的）。多半是上游标签没推到自家远端：{PUSH}；合上游要用 git merge <标签>'
    ),
    '<tag>': '<标签>',
    (
        'No upstream subtree commit for {d} (a squash commit with git-subtree-dir: {d}). Add and pull subtrees with '
        '--squash, preserving git-subtree-dir and git-subtree-split in the message'
    ): (
        '找不到 {d} 的上游 subtree 提交（说明里有 git-subtree-dir: {d} 的 squash 提交）：subtree 要用 --squash 带进来、pull，说明里 '
        'git-subtree-dir、git-subtree-split 两行要留着'
    ),
    'upstream: compared with {tag} ({self2}){items}': 'upstream: 跟 {tag}（{self2}）比{items}',
    '; {d} compared with {sq}': '；{d} 跟 {sq} 比',
    (
        'upstream tags must be an upstream tag pattern such as v[0-9]*'
    ): (
        'upstream 的 tags 写上游版本标签的匹配式（如 v[0-9]*）'
    ),
    (
        'upstream subtrees must be a list of subtree paths relative to the repository root'
    ): (
        'upstream 的 subtrees 写 subtree 目录的列表（相对仓库根）'
    ),
}
