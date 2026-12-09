"""Simplified Chinese messages for attachstore.py."""

MESSAGES = {
    'Invalid attachment path: {path} [attachment-type]': '附件路径不合规：{path} [attachment-type]',
    'No unique attachment owner matches {ref!r}': '找不到唯一匹配 {ref!r} 的附件所属对象',
    'Attachment must be a regular file without links: {path} [attachment-type]': '附件须为普通文件，不能是软链接或硬链接：{path} [attachment-type]',
    'Attachment not found: {path}': '找不到附件：{path}',
    'Attachment exceeds 5 MB: {path} [attachment-size]': '附件超过 5 MB：{path} [attachment-size]',
    'Invalid attachment content: {path} [{code}]': '附件内容不合规：{path} [{code}]',
    'The working attachment differs from the committed version. Read the committed bytes with pg attach show {path} --out <file>':
        '工作区附件与已提交版本不同。用 pg attach show {path} --out <文件> 读取已提交版本',
    'Multiple input files would write {path}': '多个输入文件的目标都是 {path}',
    'Attachment already exists: {paths}': '附件已存在：{paths}',
    'add plan attachments': '添加计划附件',
    'Active plan files still reference these attachments: {paths}. Use --clean-refs to replace their links.':
        '以下未归档的计划文件仍引用这些附件：{paths}。用 --clean-refs 将引用换成已清理占位。',
    'remove plan attachments': '删除计划附件',
    'Draft attachment already exists: {path}': '草稿附件已存在：{path}',
    'promote draft attachments': '将草稿附件转正',
}
