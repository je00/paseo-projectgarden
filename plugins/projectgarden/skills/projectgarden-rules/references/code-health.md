# Code health

## Two places to configure

- `.health.json` at the code repository root defines each group's metrics and counting methods, one baseline per group, committed with the code. Group and metric names are lowercase English; `title` gives a display name. Syntax: this repository's `spec/health.schema.json` and `spec/fixtures/health-*.json`.
- The managed plan's `config.json` holds, under `repos[].health`, each group's master switch and each metric's level. A group is on only with `enabled: true`. Change and sync with `pg health set`. Lowering a level, turning off, or raising a time limit takes `--why "<reason>"`; the project Owner decides.
- `levels` sets each metric to `off` (not measured or reported), `warn` (reports limit overruns and counting errors) or `block` (check fails on an overrun or counting error). A metric with no level is off. The Owner turns on `block` for metrics whose counting is stable; ones still being validated start at `warn`.

```json
{
  "arch": {
    "enabled": true,
    "levels": {"big-files": "block", "cycles": "warn"}
  }
}
```

This is the `repos[].health` syntax. Hook your own scan scripts in as `cmd` metrics returning `{item: count}` or a list. Return `null` for an item that cannot be measured.

## Running and maintaining baselines

- `pg check` evaluates enabled metrics after its sections pass, and re-evaluates them when it reuses check stamps. The built-in check and stamp-aware merge scripts call `pg health`; any non-zero exit stops the merge. Manual checks may name one or more groups. Warn-level problems print `warn:` and exit 0.
- `pg health <group> --draft > <draft-file>` drafts a baseline from current counts. Review it, then replace the baseline file. Baselines store `{metric: {item: count}}`; lists store the item count. Registering an item over the limit for the first time also needs a reason. When the engine prints `note: can tighten:`, tighten to the measured value.
- Loosening a baseline, changing the counting method or limit of a block-level metric, or moving a group's baseline path or top-level upstream: each such commit's message carries a line `<group>-baseline: <reason>`. Changing only display names or hints needs no reason. For a metric with no new-item cap, deleting a registered baseline entry also counts as loosening.
- If managed settings are on but the metric definition is missing, report an error or warning per that metric's level. To delete or rename a block-level metric, the project Owner first sets it to off and saves the reason.
- Comparison defaults to the merge base with the project's main; `--base` picks another ref. The board runs `pg health --json <file>` in the main checkout and shows results per group plus warnings new in the past 7 days. For options when reading or writing both sets of files, see `pg health --help`.

## Built-in test health

1. `pg health init` detects the test suites and writes a group with `"standard": "test"` into `.health.json` at the repository root. Verify each suite's `name`, `runner`, full command `run`, and `tests` and `code` as repository-relative paths. Optional: `dir` for the working directory, `one` for the single-item template. You can still add project metrics under `metrics`.
2. Run `pg health run --sample` to measure each suite three times on the same version. Measure when the machine is idle and no other check runs concurrently. Runners: `unittest`, `pytest`, `go`, `node`, `times` (writes timing JSON in the `spec/times.schema.json` format or JUnit XML to `{out}`) and `plain` (any command). Run one item with `pg health run <suite> --only <item>`. For complex Node commands and the `times` runner, keep the needed arguments in `one`; the template accepts `{item}`, `{file}`, `{name}`, `{out}`.
3. `pg health init --finish` sets the baseline and saves the master switch, levels and `budget` in the managed config `repos[].health.<group>`. The full-suite time limit is the median CPU seconds of the three runs × 1.3, rounded up; the per-class time limit defaults to 10 CPU seconds. A migration session uses the default warn level. The Owner can adopt the table's default levels with `--levels default`, or turn on blocking per metric with `pg health set <group>/<metric> --level block`.
4. Change the check script's command for this suite to `pg health run <suite>`. Commit the metric definitions and the baseline. `pg health show` shows levels, time limits and the latest result. Add `--seed <number>` to a routine run to reproduce order-dependent failures.

| Metric | Limit | Default level |
|---|---|---|
| `total-time` whole-suite time | Separate time limit per suite. Warn at 80%; block only when over | block |
| `class-time` per-class time | New classes 10 CPU seconds; registered ones may grow at most 20%. On overrun, confirm by running it alone. Go counts per package, Node per independent test file | block |
| `ratio` test lines to code lines | Ratio more than 10% above baseline, subject to the merge-base exemption below | block |
| `file-lines` test file lines | New files 800 lines; registered ones may grow at most 10% | block |
| `slow-count` slow tests | Test classes or files that start subprocesses do not exceed baseline. Go counts packages whose test files import `os/exec` directly | block |
| `sleep` fixed sleeps | Lines without a `wait: <reason>` on the same line do not exceed baseline | block; warn when there is a Node suite |
| `twice` run twice | Python test definitions run by more than one test item do not exceed baseline. Parametrisation does not count | block |
| `alone` runs alone | Changed test files must run on their own. Go packages and Node's default separate processes are already isolated | block |
| `flaky` passes only reordered or rerun | Python and Go run in shuffled order. At warn level, the run counts as passed and the seed is recorded when the whole suite ran and every failing item passes alone, or the whole suite passes on a rerun in original order | warn |

- Exempt a registered ratio over its limit when test lines have held steady or fallen since the merge base. This rule also applies to custom `count.ratio` metrics. With a clean checkout at the base or without a usable comparison, apply the limit directly. `pg health --draft` stores ratio values and drops legacy `<metric>:tests` fields. Removing those fields needs no baseline reason.
- Newly onboarded repositories default to off. With the group off, `pg health run` just runs the test command; add `--sample` to sample only. Settings have no scheduled switch-over; the Owner manages them with `pg health set`. `plain` applies to `total-time`, `ratio` and `file-lines`.
- Change time limits with `pg health set <group> --budget class=<seconds>`, `--budget class.<suite>=<seconds>` or `--budget total.<suite>=<seconds>`. `class` resets the per-class time limit for every suite at once. Raising a time limit takes `--why`. Before lowering a time limit or turning on time blocking, this machine needs a ratio, and you re-verify with a measurement of the matching main tree.
- Match clean local runs by suite fingerprint, which covers the suite definition and the Git tree entries under its `tests` and `code` globs. Prefer the latest matching observation on the current commit's ancestry. A matching run from local history also works after a squash merge or rebase. Each suite keeps its own 200 latest runs.
- Whole-suite and per-class times include CPU time of reaped subprocesses. A busy-machine overrun only warns. When a changed suite lacks a matching observation, report "not measured" at the configured level. When `pg check` reuses a section stamp, it can fill in missing observations for changed suites at either level.
- A metric displays "unsupported" when it has no applicable suite or the runner cannot produce that observation. Node tests sharing a process lack per-file subprocess counts and need an isolating command for `alone`. Node per-file CPU timing requires separate processes with `node:ffi`. Unsupported observations leave the group's status to its measurable metrics. An entirely unsupported metric cannot be set to `block` and starts at `warn` with `--levels default`.
- Use `pg health measure [<suite>…] [--repo <repository>] [--project <project-key>]` for missing main measurements. It runs suites and calibrates missing local ratios from temporary checkouts using the parallel quota. List required local ignored files in `.worktreeinclude`. The command uses the local main ref or mirror and leaves the shared checkout untouched. Routine refresh imports saved runs and keeps its scheduled ratio calibration.
- Changing an existing suite's runner or file scope, or deleting a suite, needs `<group>-baseline: <reason>` in the commit whenever the group has any block-level metric. A new suite registers its full-suite time limit first; a time limit registered while the suite is not yet merged only produces a note.
- Read test health warnings on main in the Test Health card in Project Data. Warnings clear when the metric recovers.

### Multiple machines

- Time limits and registered per-class seconds are in reference-machine CPU seconds. `pg health show` lists this machine's ratio per suite with its date or the reason it is missing, and shows next to each limit the equivalent local CPU seconds. Enter time limits in reference-machine seconds.
- After time limits are set, run `pg health ratio [<suite>…]` on the reference machine to save a reference record for the latest main commit. Other machines sync the plan and run the same command to measure each suite's ratio on the reference commit. Each suite takes the smallest whole-run CPU seconds among runs that all passed, were not busy and got the suite's full slot count; at most six attempts. If the temporary worktree lacks dependencies, list the local ignored files in `.worktreeinclude`.
- `pg refresh` measures missing or stale ratios in the background when idle, at most twice a day per project. Re-record the reference after 30 days. If the reference commit changed, keep using the old ratio meanwhile. Re-measure when the reference machine, CPU, core count, major OS version, detectable runner toolchain minor version or local quota changes. Wrapped commands whose runtime cannot be probed use the reference renewal to pick up runtime changes.
- On another machine, divide local seconds by the ratio, then judge. Over the time limit but within 10% (whole run) or 50% (per class) slack only warns, noting the reference machine would block. Without a valid ratio, timing gives only a note; other metrics are still judged at their set levels.
- To switch reference machines, measure every suite's ratio on the same reference commit on the new machine, then run `pg health base`. It converts time limits and per-class baselines suite by suite and sets the local ratio to 1. Commit the baseline file change to the code repository with `<group>-baseline: switch reference machine and convert CPU seconds`. Other machines then measure their own ratios.

## Hooking test commands into the parallel quota

- `pg health run`, `pg health run --sample`, `pg health ratio` and `pg health measure` request slots by the same rule. For Go suites pg writes `-p=<slots>` into `GOFLAGS`. Other suites request the local quota if `run` contains `{jobs}`, otherwise one slot. Node can use `--test-concurrency={jobs}`. Pytest with xdist can use `-n {jobs}`. Valid samples for setting time limits and measuring ratios must get the suite's full slot count. `--only` runs take one slot. Waiting happens before test timing starts.
- For custom test commands use `pg quota run -- <command with {jobs}>`; add `--max N` to cap the slots taken. In `pg check` sections, hook test commands into the quota; the section's printed time includes the wait.
- Scripts that split work themselves can take the slot count via `--jobs {jobs}`. A script that reads `PG_QUOTA_JOBS` from the environment must still have `{jobs}` written in the parallel suite's `run`, e.g. append `# parallel quota {jobs}`. For a manual run of a few test classes, use the original command.
- View usage, change the quota or restore the hardware default in Paseo Settings → Plugins → Project Garden → Test health, “Parallel slots on this machine”. From the command line: `pg quota`, `pg quota set <slots>` or `pg quota set default`. The quota applies to every project on this machine.

### Declared limits

1. When a pg holding quota is killed with `SIGKILL`, its slots are released at once. If the command it ran is still alive, actual parallelism may briefly exceed the quota.
2. Quota is released when the main command exits. Background processes started in a new session are the test script's job to reap.
3. A command tree shares the slots it got. To start several inner test commands at once, the outer layer divides the slots among them.
4. If a middle layer reduces slots with `--max` and the innermost layer clears `PG_QUOTA_JOBS`, the innermost takes the slots its ancestor actually holds.
5. Go's `-p` controls parallelism between packages; `t.Parallel()` inside a package still follows `GOMAXPROCS`. A Node suite without `{jobs}` keeps Node's own parallelism.
6. Routine runs may get only the slots available at the time. Such a run may measure fewer CPU seconds; judge by what was actually measured.
7. After 15 minutes in the queue, take one slot over quota. Time from an over-quota run is treated as a busy machine: overruns only warn.

## Setting up test health

Sessions started from the “Configure” button for test health in Paseo follow this section. Projects onboarded from the command line can follow it too. Change only the project that was clicked.
1. Read how the project runs tests: check script, `package.json`, `go.mod`, `pyproject.toml`. See whether `repos[].check` in the config has a check.
2. Register before touching the code repository: `pg step add --fix` registers a small fix (difficulty `easy`, type `backend`, `--hit 0`), scope `.health.json` and the baseline file `scripts/test-baseline.json`, one `--scope` per file. Take it with `pg take`; do the steps below in the worktree. Files written in the shared checkout do not carry into the worktree.
3. `pg health init` writes the test-health group into `.health.json`, auto-detecting each suite; the group stays off. Verify each suite's command. Use `pg health run --sample <suite>` and fix until every suite runs to completion and passes. With the group off, only `--sample` measures and saves.
4. Measure each suite three times with `pg health run --sample`. `pg health --runs` shows busy/idle and overlaps; `pg health init --finish` checks the valid run count on the same version and lists how many are missing.
5. `pg health init --finish` sets the baseline, written to the file the group's `baseline` points to (default `scripts/test-baseline.json`). Time limits are the three-run median plus 30% headroom; it turns the group switch on and sets every metric to warn. Do not add `--levels default` and do not run `--level block`: the Owner switches to block on the settings page or from the command line.
6. Commit `.health.json` and the baseline file. If a check is configured, change the test line in the check script to `pg health run <suite>`. If none is configured, do not add one; state in the result that merges do not evaluate test health, so setting block will not stop merges. Merge into main with `pg land`.
7. Report enabled metrics, suite and class time limits, current usage, and which metrics count stably enough to switch to block. Read `now`, `limit`, and `used` from `pg health show --json`. Sampling can use the uncommitted tree. After merging, run `pg health measure` if main still has missing suites, then refresh to see the updated values.

The “Test health” settings page reads with `pg health show --json` and writes with `pg health set`; changes are stored in the managed config and take effect immediately. The UI supplies reasons automatically for lowering a level, turning off and raising a time limit. When switching to block, `pg` re-evaluates on main; if refused, the page shows the failing spots in red.

## Derived repositories: measure only your own
A repository that periodically merges an upstream project can set `upstream` at the top level of `.health.json` to count only **your own lines** in the counting methods below. Built-in test timing measures the configured suite.
```json
{"upstream": {"tags": "v[0-9]*", "subtrees": ["vendor/lib-a"]}, "groups": [ … ]}
```
- Your own lines: each working-tree file compared with its upstream version, counting added and changed lines (a renamed file compares with its pre-rename version); files upstream lacks count in full. Example: an upstream file has 900 lines; you changed 20 and added 30, so 50 are yours. After merging a new upstream that adds 400 lines to it, still 50.
- Compared against: `tags` is a pattern for upstream version tags; compare with the newest such tag reachable from HEAD (not an ancestor of another such tag, highest version). Each directory in `subtrees` compares with the latest `git subtree --squash` commit reachable from HEAD (one whose message has `git-subtree-dir: <dir>`; those made by `split --rejoin` do not count). After merging a new version the comparison point moves on its own; no config change.
- Per counting method: `lines` counts your own lines in each file; `ratio` is your test lines ÷ your code lines; `regex` searches only your own lines; `cmd` filters itself using env vars `PG_HEALTH_OWN` (one file with own lines per line), `PG_HEALTH_UPSTREAM` (the upstream tag's commit) and `PG_HEALTH_UPSTREAM_TREE` (the upstream tree with subtrees spliced in); for `{item: count}` output the engine further drops items that are paths with no own lines.
- Works together with `base`: `upstream` decides what is yours and how much; `base` still decides “only changed items” and where loosening reasons are verified from. “Changed” counts only files whose own lines changed; changes brought in by merging upstream do not count.
- Merging upstream:
  - Use `git merge <tag>` and keep git's default title `Merge tag '<tag>'` (write from which version to which in the body); do not squash or rebase. For subtrees use `git subtree add/pull --squash` and keep the `git-subtree-dir` and `git-subtree-split` lines in the message.
  - **Push version tags to your own remote too**: `git push origin <tag>`. `pg refresh` runs code health checks on a mirror fetched from your own remote; if the tag exists only locally, the mirror's comparison point stays on the old version. If the tag a merge commit merged cannot be found, or no tag matches at all, `pg health` exits 2 (when any metric is at block) and says which tag to push.
  - Your own tags must not match the `tags` pattern.
  - The upstream merge commit needs no baseline change: only your own lines are counted, upstream additions are not. These cases do change counts; they go red as usual and you write `<group>-baseline: merge upstream <version>, <which spots>` as usual: resolving conflicts added your own lines; you kept files upstream deleted; upstream moved a registered file (rename the baseline item to match).
- Not measured accurately:
  - After merging an upstream maintenance-branch version (v1.9) and then a new mainline version (v2.0): compared with v2.0, changes only in v1.9 count as yours.
