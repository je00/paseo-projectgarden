"""Simplified Chinese messages for pgtool.commitmsg."""

MESSAGES = {
    'The commit message is empty': '说明是空的',
    (
        'Use "<type>(<scope>): <description>" with one of these types: {types}. Put one space after the '
        'ASCII colon: {subject}'
    ): (
        '标题要写成「<类型>(<范围>): <描述>」，类型只用 {types}，冒号半角加一个空格：{subject}'
    ),
    'Subject has {length} characters (limit {limit}). Move details to the body': '标题 {length} 个字，过了 {limit}：细节挪到正文',
    'Remove the period at the end of the subject': '标题末尾不加句号',
    'Leave a blank line between the subject and body': '标题下面要空一行再写正文',
    'Use lowercase baseline trailer keys: {line}': '基线理由的键全小写：{line}',
    'Use the trailer key {key}: {line}': 'trailer 键写成 {key}：{line}',
    'Use an ASCII colon followed by a space in trailers: {line}': 'trailer 用半角冒号加空格：{line}',
    (
        'Omit # from Step values (use Step: 12). A leading # prevents pg from linking the commit to the '
        'step and can link to an issue on the hosting platform: {line}'
    ): (
        'Step 写号不带 #（写 Step: 12）：#12 挂不上那一步，在代码托管平台上还会链到同号的单子：{line}'
    ),
    'Add ! before the subject colon when using BREAKING CHANGE': '有 BREAKING CHANGE 时标题冒号前加 !',
    'Commit message guidance (see the commit-style skill):': '提交说明写法（照技能 commit-style）：',
    'Commit message rejected. Follow the commit-style skill and commit again:': '提交说明没过（照技能 commit-style 改了再提交）：',
    'Usage: pg hook commit-msg <message-file> [--warn]': '用法：pg hook commit-msg <提交说明文件> [--warn]',
}
