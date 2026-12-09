"""Simplified Chinese messages for pgtool.health_runner."""

MESSAGES = {
    'pg health run %s: seed %d': 'pg health run %s：seed %d',
    'Single-item runs require a path inside the repository: {item}': '单跑的项需要仓库内路径：{item}',
    '{kind} run for {name} requires a configured one command': '{name} 的 {kind} 跑法需要配置单跑命令 one',
    (
        'Timing artifacts require suite key {name}, classes, or a single group'
    ): (
        '时长产物需要套名 {name}、classes 或唯一的组'
    ),
    'Test working directory is outside the repository: {cwd}': '测试执行目录不在仓库内：{cwd}',
    'Cannot read test observations: {e}': '测试观察读不到：{e}',
    'Test did not run: {only}': '没跑到 {only}',
    'HEAD changed during the check': '检查期间 HEAD 变了',
    'Test suite exceeded {timeout:g} seconds': '测试套超过 {timeout:g} 秒的时限',
    (
        'pg health run {name}: rerunning the entire suite in its original order'
    ): (
        'pg health run {name}：按原顺序复跑整套'
    ),
    (
        'note: {name} Node runner lacks {{jobs}}. Use --test-concurrency={{jobs}} to honor local capacity'
    ): (
        'note: {name} 的 Node 运行命令缺 {{jobs}}，用 --test-concurrency={{jobs}} 接入本机额度'
    ),
}
