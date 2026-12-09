"""Simplified Chinese messages for pgtool.health_measure."""

MESSAGES = {
    'This project is already calibrating test ratios': '这个项目正在校准测试换算比',
    'Could not calibrate the local ratio': '本机换算比校准失败',
    (
        'tests failed on main {commit} (exit {code:d}). Add required files to .worktreeinclude{detail}'
    ): (
        '主干 {commit} 上的测试失败（退出码 {code:d}）。本地缺的文件可写入 .worktreeinclude{detail}'
    ),
    'The test run did not leave a clean measurement': '测试未留下干净的实测记录',
    'This project is already measuring missing test results': '这个项目正在补测',
    'Cannot read local main for {repo}': '读不到 {repo} 的本地主干',
    'Main has no built-in test health definition. Run pg health init first': '主干上没有内置测试健康定义，先跑 pg health init',
    'Test suites not found: {items}': '找不到测试套：{items}',
    ', ': '、',
    'Main has no missing test measurements': '主干没有需要补测的测试套',
    '{name}: {reason}': '{name}：{reason}',
    '{name}: calibrated local ratio and measured missing results': '{name}：已校准本机换算比并补测',
    '{name}: measured missing results': '{name}：已补测',
    '{name}: calibrated local ratio': '{name}：已校准本机换算比',
}
