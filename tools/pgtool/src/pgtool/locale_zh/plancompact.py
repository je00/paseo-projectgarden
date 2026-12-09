"""Simplified Chinese messages for plancompact.py."""

MESSAGES = {
    'Plan compaction requires a complete linear commit history': '瘦身需要完整的线性计划历史',
    'Plan compaction cannot rewrite signed commits': '瘦身不能重写带签名的提交',
    'Plan compaction encountered an unsupported commit header': '瘦身遇到了无法原样保留的提交头',
    'Plan compaction changed the current plan tree': '瘦身后的计划树与原树不一致',
    'Attachment history: {blobs} retired blobs, {commits} commits to rewrite': '附件历史中有 {blobs} 个已移除对象，将重写 {commits} 个提交',
    'Attachment history: {blobs} retired blobs removed, {commits} commits rewritten': '已从附件历史去除 {blobs} 个对象，重写 {commits} 个提交',
    'Local plan backup refs to drop:': '将删除的本机计划备份引用',
    'Local plan backup refs to keep:': '保留的本机计划备份引用',
    'Plan .git size: {before} bytes': '计划仓 .git 大小为 {before} 字节',
    'Plan .git size: {before} → {after} bytes': '计划仓 .git 从 {before} 字节变为 {after} 字节',
    'Space in the remote repository is reclaimed by the server’s own Git garbage collection.': '远端仓库空间由服务器自己的 Git 垃圾回收释放。',
    'Validate the local plan with pg plan push before compacting its history': '先用 pg plan push 校验本机计划，再给历史瘦身',
    'Confirm the plan sync target before compacting history': '先确认计划同步目标，再给历史瘦身',
    'Sync the local plan with the remote before compacting history': '先将本机与远端计划同步到同一个提交，再给历史瘦身',
}
