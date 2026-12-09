"""Simplified Chinese messages for pgtool.deprepos."""

MESSAGES = {
    (
        'Cannot create a main checkout: {rp} depends on local repository {dep}, which is unavailable (repos[].path)'
    ): (
        '仓库 {rp} 依赖的仓库 {dep} 不在本机（配置 repos 的 path），没开它的最新主干检出'
    ),
    'Fetch failed ({shared}): {error}': '取远端失败（{shared}）：{error}',
    'Cannot create a checkout for {dep}: no main branch commit ({ref})': '仓库 {dep} 的主干（{ref}）还没有提交，无法打开检出',
    'Could not create a checkout of latest main for {dep}: {error}': '开 {dep} 的最新主干检出失败：{error}',
    'Could not update {path} to latest main: {error}': '把 {path} 换到最新主干失败：{error}',
    (
        'Dependency {d}: no checkout of latest main for this step ({path}). Using the shared checkout {d2}'
    ): (
        '依赖仓库 {d}：没有这一步的最新主干检出（{path}），用它的共用检出 {d2}'
    ),
}
