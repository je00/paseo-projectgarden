"""Chinese terminal messages for inbox views and session context."""

MESSAGES = {
    'Revision: {rev}': '版本：{rev}',
    'Kind: ask (Question Card) · Blocks: [{targets}]': '类别：等你答复（提问卡） · 挡住：[{targets}]',
    'Status: Pending': '状态：待处理',
    'Status: Resolved ({at})': '状态：已答复（{at}）',
    ', ': '、',
    '## To digest': '## 待消化',
    "Use these answers or completed actions as written. Follow the Owner's words if the step file differs. Leave the items for the planning session.": '项目负责人已处理、还没写进文件的事，照原话做。跟步文件冲突时以原话为准。条目留给规划会话收。',
    'After recording each outcome in the requirement page or step file, run pg inbox rm <slug> --rev <revision>.': '写进需求页或步文件后，运行 pg inbox rm <短名> --rev <版本>。',
    '- {slug} (revision {rev})': '- {slug}（版本 {rev}）',
    'Request': '事项',
    'Response': '答复',
    'Marked done': '已办完',
}
