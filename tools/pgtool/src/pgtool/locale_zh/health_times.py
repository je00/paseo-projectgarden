"""Simplified Chinese messages for pgtool.health_times."""

MESSAGES = {
    'git %s: %s': 'git %s：%s',
    '%d (%d%%)': '%d（%d%%）',
    ', ': '、',
    (
        '{key} must be {{group: {{item: seconds}}}} with nonnegative seconds'
    ): (
        '{key} 应该是 {{组: {{项: 秒}}}}，秒数不小于 0'
    ),
    '{key} must be {{group: seconds}} with nonnegative seconds': '{key} 应该是 {{组: 秒}}，秒数不小于 0',
    'Expected a JSON object': '应该是 JSON 对象',
    'Unknown keys: {items} (see spec/times.schema.json)': '有不认的键 {items}（写法见 spec/times.schema.json）',
    'Missing times': '缺 times',
    'Timing version must be 1 or 2. Use version 2 for run observations': '时长 version 只认 1、2，运行观察请用第 2 版',
    'load must be a list of load samples, for example [1.2, 3.4]': 'load 写成负载取样的列表，比如 [1.2, 3.4]',
    'cpus must be a core count of at least 1': 'cpus 是核数，至少 1',
    'others must be the average cores used by other processes during the run': 'others 是这趟里别的进程平均用了几核，写数',
    'overlap must be true or false': 'overlap 是 true 或 false',
    '{k} must be numeric': '{k} 应该是数',
    '{key} must be a count of at least 1': '{key} 是份数，至少 1',
    'over must be true or false': 'over 是 true 或 false',
    '{key} must be {{suite: [item]}}': '{key} 应该是 {{套: [项]}}',
    'spawns must map suites to item counts': 'spawns 应该是 {套: {项: 次数}}',
    'seed must be an integer between 1 and {MAX_SEED:d}': 'seed 应该是 1 到 {MAX_SEED:d} 的整数',
    'Invalid JSON and invalid XML ({e})': '不是 JSON，也不是合法的 XML（{e}）',
    'JUnit XML root must be testsuites or testsuite': 'JUnit XML 的根应该是 testsuites 或 testsuite',
    'JUnit XML time is not numeric': 'JUnit XML 里的 time 不是数',
    'JUnit XML has no testcase entries': 'JUnit XML 里一条 testcase 都没有',
    'Invalid JSON ({e})': '不是合法的 JSON（{e}）',
    'All parts of a run must use the same seed': '同一趟的各份要用同一个 seed',
    (
        'Local timing uses {cpus:d} performance cores. A run is busy when others average more than {OTHERS:g} cores, '
        'or load minus one exceeds {BUSY:g} without others. Each run uses its recorded core count'
    ): (
        '本机判忙按 {cpus:d} 核（性能核）：别人平均用的核超过 {OTHERS:g} 算忙（没交 others 的，负载平均减 1 超过 {BUSY:g} 算忙）；各趟照它存下的核数判'
    ),
    (
        '{d}  {n:d} runs: {busy:d} busy, {overlap:d} overlapping, {calm:d} usable'
    ): (
        '{d}  {n:d} 趟：忙 {busy:d}、重叠 {overlap:d}、能算数 {calm:d}'
    ),
    (
        '{n:d} timing runs (latest {KEEP:d} per suite): {pct} busy, {pct2} overlapping, {pct3} usable'
    ): (
        '合计 {n:d} 趟（每套留最近 {KEEP:d} 趟）：忙 {pct}、重叠 {pct2}、能算数 {pct3}'
    ),
}
