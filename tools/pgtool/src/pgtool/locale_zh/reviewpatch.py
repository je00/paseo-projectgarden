"""Simplified Chinese messages for pgtool.reviewpatch."""

MESSAGES = {
    'git timed out': 'git 超时',
    'Could not compute the outgoing protected-path patch. Fetch the remote to obtain {commit}, then retry': '算不出这次推的安全路径补丁（远端原来的 {commit} 本机可能没有，先取远端）',
    'Could not compute the protected-path patch for {commit}. Verify the local Git objects and retry': '算不出 {commit} 的安全路径补丁',
}
