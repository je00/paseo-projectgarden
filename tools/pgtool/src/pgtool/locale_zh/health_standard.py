"""Simplified Chinese messages for pgtool.health_standard."""

MESSAGES = {
    ' (%s)': '（%s）',
    '; ': '；',
    ': ': '：',
    'Full-suite test time': '整套测试时长',
    (
        'Trim slow or duplicate tests, or raise the time limit'
    ): (
        '排查慢测试、合并重复用例，或调高时长上限'
    ),
    'Per-class test time': '单项测试时长',
    (
        'Speed up slow tests by waiting for conditions or using test doubles'
    ): (
        '排查慢测试，改用条件等待或测试替身'
    ),
    'Test-to-code ratio': '测试代码行数比',
    (
        'Combine similar cases into table-driven tests and remove duplicates'
    ): (
        '用表驱动测试合并相似用例，删除重复用例'
    ),
    'Test file length': '测试文件行数',
    'Split test files by behavior. Keep new files within 800 lines': '按测试行为拆分文件，新文件控制在 800 行以内',
    'Slow test count': '慢测试数量',
    (
        'Replace subprocesses with test doubles, or explain why the baseline needs to rise'
    ): (
        '用测试替身代替子进程，确需增加时说明原因'
    ),
    'Unexplained fixed waits': '无说明的固定等待',
    (
        'Wait for a condition or explain the fixed wait on the same line with wait: <reason>'
    ): (
        '改用条件等待，或在同一行用 wait: <理由> 说明必须固定等待的原因'
    ),
    'Duplicate test runs': '重复执行的测试',
    (
        'Share setup through a base class without tests. Remove inherited or imported test cases'
    ): (
        '用不含测试的基类共享准备工作，移除继承或导入的测试用例'
    ),
    'Non-isolated tests': '无法单独运行的测试',
    'Set up each test file so it can run on its own': '在文件内完成准备工作，使测试能单独跑',
    'Flaky tests': '不稳定测试',
    'Rerun with the reported seed and remove shared state between tests': '用提示里的种子重跑，移除测试之间的共享状态',
    'CPU seconds': 'CPU 秒',
    'ratio': '比值',
    'lines': '行',
    'Cannot read the local machine ID for test timing': '无法读取用于测试测速的本机标识',
    'No reference timing recorded. Run pg health ratio': '尚无基准测速记录。请运行 pg health ratio',
    (
        'No reference timing recorded. Run pg health ratio on the reference machine'
    ): (
        '尚无基准测速记录。请在基准机上运行 pg health ratio'
    ),
    'run pg health ratio': '运行 pg health ratio',
    (
        'No reference timing for this suite. Run pg health ratio {name} on the reference machine'
    ): (
        '本套测试尚无基准测速记录。请在基准机上运行 pg health ratio {name}'
    ),
    'This machine has no calibrated speed ratio': '本机尚未校准测速比例',
    '{why} (calibration runs in the background, or {retry} now)': '{why}（后台会自动校准，也可{retry}）',
    'The reference machine changed. To recalibrate, {retry}': '基准机已变更，请{retry} 重新校准',
    'Local hardware or software changed. To recalibrate, {retry}': '本机软硬件环境已变化，请{retry} 重新校准',
    (
        'The reference commit changed. The previous ratio still applies until you {retry}'
    ): (
        '基准提交已变更，暂用上次比例。请{retry} 重新校准'
    ),
    (
        'This suite has no timing for the new reference commit. Using the previous ratio. Run pg health ratio {name} on the reference machine'
    ): (
        '本套测试尚无新基准提交的测速记录，暂用上次比例。请在基准机上运行 pg health ratio {name}'
    ),
    'Baseline class-time:units': '基线 class-time:units',
    'items': '项',
    'overlapped another test run': '与其他测试趟重叠',
    'machine busy': '机器忙',
    'worker count or local capacity did not match': '份数或本机额度不符',
    'No test suites support this metric': '没有支持此指标的测试套',
    '. ': '。',
    '{name} has no {what} record for this version': '{name} 尚无当前版本的{what}记录',
    '{name} has no test record for this version': '{name} 尚无当前版本的测试记录',
    '. Run pg health run {name}': '。请运行 pg health run {name}',
    '{where} has a time limit for {name}, but the suite is not registered': '{where} 已设置 {name} 的时长上限，测试套尚未登记',
    (
        '{name} has no time limit. Run pg health set {self} --budget total.{name}=<seconds>'
    ): (
        '{name} 尚未设置时长上限。请运行 pg health set {self} --budget total.{name}=<秒>'
    ),
    '. Timing checks will not block yet': '，暂不按时长拦截',
    '{used}/{limit} CPU s': '累计 {used}/{limit} CPU 秒',
    (
        '{used}/{limit} reference CPU s after conversion (local {local} CPU s ÷ {ratio:.6g})'
    ): '换算后累计 {used}/{limit} 基准机 CPU 秒（本机 {local} CPU 秒 ÷ {ratio:.6g}）',
    ', ~{wall:.1f} min elapsed': '，实跑约 {wall:.1f} 分钟',
    (
        '{label} reached {share:d}% of its time limit ({detail}, warning at {threshold:g}%)'
    ): '{label} 耗时已达时长上限的 {share:d}%（{detail}，满 {threshold:g}% 预警）',
    '{label} exceeded its time limit ({detail})': '{label} 超过时长上限（{detail}）',
    ' ({others:.1f} cores used by other processes)': '（其他进程占用 {others:.1f} 核）',
    (
        '. Machine load{others} may have inflated the timing, so this run does not block'
    ): '。机器忙{others}，耗时可能偏高，本次不拦截',
    (
        '. The result is within the conversion margin, so this is a warning. The same result on the reference machine would block'
    ): '。结果在换算余量内，仅提醒。基准机测得同样的结果会拦截',
    '{item} cannot be checked on its own. Configure one': '{item} 无法单独运行确认。请配置 one',
    '{item} produced no timing when run alone{value}': '{item} 单独运行时没有测速记录{value}',
    '{name} {item} in isolation': '{name} {item} 单跑',
    'Windows cannot attribute whole-suite CPU time to individual test classes': 'Windows 无法将整套测试的 CPU 时长归到单个测试类',
    (
        '{name} cannot measure per-class CPU time (Node needs separate processes and node:ffi)'
    ): (
        '{name} 无法测量单项测试的 CPU 时长（Node 需要独立进程和 node:ffi）'
    ),
    '{name} did not record per-class CPU time': '{name} 未记录单项测试的 CPU 时长',
    'The class-time baseline must record CPU seconds by item': '基线 class-time 应该按项登记 CPU 秒',
    'shuffled test runs': '换序测试',
    (
        '{name} {item} ({count:d} occurrences, latest seed {seed})'
    ): (
        '{name} {item}（{count:d} 次，最近 seed {seed}）'
    ),
    'isolated test runs': '单独运行测试',
    '{name} cannot run test files on their own. Configure one': '{name} 无法单独运行测试文件。请配置 one',
    (
        '{name} runs Node tests in a shared process, which prevents per-file subprocess counts'
    ): (
        '{name} 的 Node 测试共用进程，无法按文件统计子进程'
    ),
    'test results': '测试结果',
}
