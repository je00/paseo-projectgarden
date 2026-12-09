"""Simplified Chinese messages for pgtool.health_calibration."""

MESSAGES = {
    (
        'No reference measurement. Run pg health ratio on the reference machine'
    ): (
        '基准机还没录基准记录，在基准机上跑 pg health ratio'
    ),
    'Reference commit {commit} is missing from local main. Sync main first': '本机主干上找不到基准提交 {commit}，请先同步主干',
    'Could not fetch main: {error}': '取主干失败：{error}',
    (
        '.worktreeinclude requires paths relative to the repository: {path}'
    ): (
        '.worktreeinclude 要列仓库内的相对路径：{path}'
    ),
    '.worktreeinclude path points outside the repository: {path}': '.worktreeinclude 路径指向仓库外：{path}',
    (
        'Tests for {name} failed on the reference commit (exit {got:d}). Add required files to .worktreeinclude{value}'
    ): (
        '{name} 基准提交的测试没过（退出码 {got:d}），把要带的文件列进 .worktreeinclude{value}'
    ),
    (
        'Only {count:d} of six {name} attempts passed with enough workers on an idle machine. Rerun pg health ratio '
        '{name} when idle'
    ): (
        '{name} 六次尝试只量到 {count:d} 趟不忙、领足套所需份数且全过的测试，空闲时重跑 pg health ratio {name}'
    ),
    'Code health configuration at the reference commit': '基准提交的代码健康配置',
    (
        'No suite definition for {name} at the reference commit. Update the measurement on the reference machine'
    ): (
        '{name} 在基准提交没有测试套定义，请在基准机上更新基准记录'
    ),
    'Cannot read main for dependency {dependency}': '读不到依赖仓库 {dependency} 的主干',
    'The background calibration lock has expired': '后台量比例的锁已失效',
}
