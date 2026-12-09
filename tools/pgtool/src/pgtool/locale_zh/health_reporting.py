"""Simplified Chinese messages for pgtool.health_reporting."""

MESSAGES = {
    ' (%s)': '（%s）',
    '; ': '；',
    '%s/%s: %s': '%s/%s：%s',
    ' (about {formatted} local CPU seconds)': '（本机约 {formatted} CPU 秒）',
    (
        '  {label} time limit is {formatted} reference CPU seconds{converted}'
    ): (
        '  {label}的时长上限为 {formatted} 基准机 CPU 秒{converted}'
    ),
    ' full suite': ' 整套测试',
    ' per class': ' 单项测试',
    ' ratio {ratio:.6g}': ' 比例 {ratio:.6g}',
    '  {value}: {value2}': '  {value}：{value2}',
    'Reference machine': '本机是基准机',
    'This machine needs timing conversion': '本机时长需换算到基准机',
    ', current:': '，现值',
    ' unmeasured': '未量到',
    ', time limit:': '，时长上限',
    ', limit:': '，上限',
    ' unset': '未设',
    ', at {formatted}% of the limit': '，已占上限 {formatted}%',
    'Code health configuration': '代码健康配置',
    'enabled': '开启',
    'disabled': '关闭',
    '  Time limits ': '  时长上限 ',
}
