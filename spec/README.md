# Project Garden conventions and fixtures

`pgtool` and downstream consumers (release and merge scripts in other projects) read plans, commits, and configuration by the same specification. The layout and machine parsing rules are defined below; commit messages follow the `commit-style` skill. Configuration schemas and test fixtures live in this directory.

- Configuration JSON Schemas: `projectgarden.schema.json` (managed `config.json`, plus local index and state), `machine.schema.json` (local machine settings `machine.json`), and `health.schema.json` (repository-root metric definitions `.health.json`, read by `pg health`; authoring rules live in the `projectgarden-rules` skill, `references/code-health.md`).
- Timing observations for built-in test health: `times.schema.json`. A suite using `runner: times` writes JSON or JUnit XML to `{out}`.
- Fixtures: files under `fixtures/` pair given inputs with expected outputs. Tests under `tools/pgtool/tests/` run every case. Downstream implementations can pin this directory by commit and run the same fixtures against their own code.

Convention version 146. Bump the version and add an entry under [Changes](#changes) when introducing or changing a documented command or protocol, or when a fixture's expected output changes. Adding fixtures for existing behavior leaves the version unchanged.

## Fixtures

| File | Input | Expected output |
|---|---|---|
| `fixtures/quota.json` | Sample local `machine.json` (`machine`) | Output shape of `pg quota --json` when idle and when slots are held |
| `fixtures/parallel-limit.json` | Local default and project override, and `pg limit set` inputs | Effective limit, accepted values, and `pg limit show --json` output |
| `fixtures/external-plans.json` | Code repository `origin` URLs | Normalized project remote `key`; unnormalizable URLs yield `null` and fall back to a local managed-plan key |
| `fixtures/project-names.json` | Project `key` and a `name` used as both display name and checkout basename | Board project `slug` and new managed directory `dir` |
| `fixtures/plan-push-paths.json` | Working-tree edits (`edits`), pre-staged changes (`staged`), and explicit `paths` passed to `pg plan push` | Pushed commit modifies only `committed` files while preserving `remaining` Git status in the working tree |
| `fixtures/plan-write-drafts.json` | Working-tree edits, pre-staged changes, and structured write commands | Paths committed to the remote, remaining Git status, and paths that block a command |
| `fixtures/attachments.json` | Attachment paths, file bytes and sizes, Markdown documents and deletion scenarios | Path validation, reference extraction, placeholders, errors, deletion previews, and command results |
| `fixtures/layout/models.json` | Machine default table `default` and project override `project` (`null` if absent), with optional per-case overrides, `type` (work type or session key), and `difficulty` for steps | Selected row `expect` (`null` if none matches) and optional project `cell` as returned by `show` (see [Model Tables and Start Records](#model-tables-and-start-records)) |
| `fixtures/layout/model-commands.json` | Default table `default`, project slug `project`, model list file `list`, and sequential `pg models` `cases` (`args`, `changes` JSON for `set`, stdin `input` for `list-set`, and optional `lang`, default `zh`) | Exit `code` (default 0), selected fields `expect` in `show` JSON, appended change-log entries `log` (omitting timestamps), and `stderr` substring (see [Model Table Commands](#model-table-commands)) |
| `fixtures/layout/model-list-set.json` | Legacy list `legacy_list`, legacy `tables`, and stdin `input`. The `availability` cases start from their own `list` and `tables` and each supply `input` and optional `snapshot` | Updated list `expected_models` and migrated `expected_tables`. Availability cases give `cache_changes` and resolved `suggestions` with byte-identical tables (see [Model Table Commands](#model-table-commands)) |
| `fixtures/layout/adopt-worktree.json` | Named `step` with an external worktree, optional `line` (session name), `record` (existing start record), `pause` (`unpublished` or `pushed` before opening the worktree), `remote_only` (pushed branch only), `taking` (another claimed step), and slot `limit` (default 1) | When `refuse` is set, rejects with that reason. For `resume_blocker`, the paused queue and `pg start` also report the blocker. For `resume_while_claimed`, the claimed step appears in both queues and resumes on its existing worktree. Successful adoption appends the formal start and keeps the occupied count at `used`. With `pause_external`, pausing after adoption preserves the worktree and its changes, releases the slot, and resumes on the same worktree (see [Scopes and Claiming](#scopes-and-claiming)) |
| `fixtures/layout/paseo-sessions.json` | Paseo session rows and pending `permissions`; `step_matches` with bound and manually opened sessions; `descendants` with parent labels; `native` and `paired` CLI sessions; `codex_threads` with transcript metadata and tail events; `deploy` session states | Session and link status, running count, step marker, resume kind, and reply target. `step_matches` gives the full list and retained IDs after close-out. `native` gives lists with readable or unreadable snapshots. `paired` gives link overrides. `codex_threads` gives the native root's busy state |
| `fixtures/layout/stopped-unmerged.json` | Time of observation, session and branch state, claim, archive and activity times, current pauses and approvals, descendant sessions and paired runtime activity | Which claims appear under Waiting for you, stop time and duration, session to open or reply to, and marks on the CLI and board |
| `fixtures/layout/start-records.json` | `bindings` runs claim/resume in order with `env` and optional `provider`; `model_flags` gives `actual`, `suggested`, and shared `model_list` (overridable, `null` for absent list) with Claude Code and identical effort | `expect` verifies branch session bindings and model comparison flags (see [Model Tables and Start Records](#model-tables-and-start-records)) |
| `fixtures/layout/bilingual.json` | Bilingual requirement and step headings, mixed-language and retired headings, and title character combinations | Normalized section slots, open-question text, format problems, and title weight boundaries |
| `fixtures/layout/commands.json` | Sequential plan layout commands, optional stdin, and sample idea and scope files | Exit codes, notices, resulting files or JSON, and any expected one-commit changes |
| `fixtures/merge-subjects.json` | Merge commit `subject` and optional additional main names `mains` | Merged `branch` or `null` (see [Merge Statistics](#merge-statistics)) |
| `fixtures/merge-events.json` | First-parent merge rows by repo and registered branches by step | Step merge events and counts by day and review window |
| `fixtures/test-duration.json` | First-parent suite fingerprints, timing observations, suite ratios, and saved points | Long-term points and daily series (see [Test Duration History](#test-duration-history)) |
| `fixtures/commit-messages.json` | Commit `message` | Whether it complies with the `commit-style` skill (`ok`) |
| `fixtures/histories/<name>.json` | Sequence of Git `ops` applied to an empty repository with only `main` | `expect`: derived state of each branch |
| `fixtures/real-info.json` | Real-information `list` (one string per line), plus either a single `line` or `git diff -U0` output `diff` (array of lines) | Matched strings `hits` in list order; for diffs, `added` matches in newly added lines as `[file, new_line_number, term]` (see [Real Information](#real-information)) |
| `fixtures/big-files.json` | Size `limit` string (`big_file_limit`, or `null` if unset), or `allow` patterns (`big_file_allow`) with repository-relative `path` | Parsed `bytes` (`null` if invalid), or whether the path matches (`match`; see the `projectgarden-rules` skill, `references/push-and-hooks.md` "Blocking big files") |
| `fixtures/check-credentials.json` | Sequence of Git `ops` (as in `histories`, with `check` stamping the current commit) and pushed branch `push` | Matched stamp `expect` (`check` `name`, or `null` if none matches; see [Check Stamps](#check-stamps)) |
| `fixtures/review-paths.json` | Security path `patterns` (`repos[].review_paths`) and `changed` files in a commit | Sorted `expect` files touching security paths, and invalid patterns `bad` in input order (see [Review Records](#review-records)) |
| `fixtures/review-records.json` | Sequence of Git `ops` (with `review` recording a review for the current branch) and `push` (`from` old remote ref, `to` pushed ref); security path is `pay/` | Whether push is allowed (`ok`); `touched: false` means no security paths were touched so no record is required (see [Review Records](#review-records)) |
| `fixtures/check-stages.json` | Repository `check` (single command or stage list), `base` files at merge-base with main, subsequent `changed` / `deleted` files, `untracked` files, and `all` (`pg check --all`) | Selected `run` and skipped `skip` section names in config order; invalid configs give `bad` error count (see [Check Sections](#check-sections)) |
| `fixtures/check-stage-credentials.json` | `stages` selecting `whole`, `server/`, or `web/` (default `server`), plus `ops` performing Git actions, edits, config changes, failing sections, deleting local section stamps, or running `pg check`; `history` tests stamp reuse only | Per-check status per section in config order (`passed`, `red`, `skipped`, `reused`), count of newly written section stamps (`saved`), and output substring `message` (see [Check Sections](#check-sections)) |
| `fixtures/land-tidy.json` | Project `config`, `step_repos` touched by the step, and optional `empty_repos` whose merges change no files | `pg land` exit 0, number of close-out runs `tidy_runs`, and whether the step moved into `done/` (`done`) (see [Merging](#merging)) |
| `fixtures/layout/empty-merge.json` | Step in a deploying repository claimed with given `scope`, optionally committing `file` before merging | `before_no_deploy` before merge, plus post-merge `state`, `no_deploy`, and auto-close-out (see [Whether a Step Needs Deploying](#whether-a-step-needs-deploying)) |
| `fixtures/layout/release-status.json` | Target base, changes, messages, step links and remote refs | Draft order, breaking changes, suggested version and formal tag commits |
| `fixtures/release-guide.json` | Repository-root `RELEASE.md` contents | Missing or empty sections and read errors |
| `fixtures/layout/release-stages.json` | Deployment, paths, package prefixes, and tags | Valid configuration, stage count, completion and version |
| `fixtures/deploy-tags.json` | `name`: current UTC minute `now` (`YYYYMMDD-HHMMZ`) and existing `taken` tags; `time`: a deploy `tag`; `latest`: list of deploy `tags`; `first`: tags that contain a merge, its timestamp, and an optional legacy fallback | Generated `tag` name; parsed deploy timestamp `at`; most recent deploy tag `latest`; selected timestamp and tag for the step track |
| `fixtures/step-times.json` | Plan versions in Git log order with committer timestamp, root-commit flag, and whether scope, difficulty, and types are filled in | Registration and detailing timestamps in Unix seconds, or `null` |
| `fixtures/scout-conclusions.json` | Markdown containing a scouting conclusion or a reference to its wording | Whether weekly review counts the step as unnecessary scouting |
| `fixtures/standing-roles.json` | Project configuration with optional `roles` | Standing session names, with English and Chinese defaults |
| `fixtures/loc-counts.json` | Tracked text paths | Paths classified as code, tests, docs, or skipped artifacts |
| `fixtures/deploy-roles.json` | Project default `deploy`, ordered `repos` (`name`, `label`, `deploy`), and `DEPLOY.md` contents `manuals` (`null` if unreadable) | Resolved per-repo `roles` (`run`, `with:<repo>`, `manual`, `none`, `unset`), auto-deploy `groups`, and project-wide `auto` and `no_deploy`; invalid configs give `bad` error count (see [Deploy Modes](#deploy-modes)) |
| `fixtures/deploy-mode-commands.json` | Initial project `config` and sequential `cases` of `pg deploy mode` `args`, with optional pre-written `manuals` | Exit `code`, `output` substring, resulting `deploy` value (for `--repo` or project default), unchanged config on failure/read-only, and blank Chinese `template` and English `template_en` texts. Release templates and sequential `release_cases` cover preview, local tags, publication, skips and repeated close-out |
| `fixtures/session-kinds.json` | Shared `project` name (overridable per case) and `session` name (`null` if unnamed) | Session `kind` (`plan`, `step`, `deploy`, or `release`), planning `task`, and whether a planning title is a `resident` title (see [Read First](#read-first) and [Sessions](#sessions)) |
| `fixtures/req-sessions.json` | Plan writes with optional Paseo session IDs, prior records, requirement states, and a Paseo snapshot | Requirement session records with `created` and `created_only`, and ordered board links with and without a readable snapshot |
| `fixtures/clarify-holders.json` | Requirement session records and live group, promotion, manual, dedicated clarification or other plugin sessions | Which session holds clarification in the board and dispatch guard, and whether to hide Needs Answers |
| `fixtures/layout/health-show.json` | Sample project after sampling and enabling warn mode | `pg health show --json` repositories, standard groups, budgets, suites, and metric rows |
| `fixtures/configs.json` | A `config` document and target `schema` name | Whether it validates (`valid`) |
| `fixtures/health-globs.json` | Path `pattern` from a metric definition and repository-relative `path` | Whether the pattern matches (`match`) |
| `fixtures/health-counts.json` | Repository with committed `files`, `untracked` files (honoring `.gitignore`), and a `count` definition | `expect.values` (`{item: number}` or list); `expect.tests` (test lines per package) for ratios; `expect.unmeasured: true` when unmeasurable |
| `fixtures/health-compare.json` | `metric` config, group `baseline`, measured `now`, and `changed` files (`null` if undiverged). Ratios add current `tests` and optional merge-base `fork_tests` counts. | Sorted `expect` lists `red`, `tighten`, `unmeasured`, the boolean `not_compared`, and optional `test_detail` text in the diagnostic. Single-value and list metrics use the metric ID as item name. |
| `fixtures/health-own.json` | Derived repository `upstream` files (tagged as upstream), subsequent `head` commits (`null` deletes; identical or similar content counts as rename), and `dirty` working-tree edits | Own lines `expect` as `{path: [1-based line numbers]}`; files with no own lines are omitted (when `upstream` is set, metrics count only these lines) |
| `fixtures/health-loosens.json` | Metric directions and new-item caps (`metrics`), parent commit baselines (`parents`), and commit baseline (`new`) | Sorted `[metric, item]` pairs that loosened (commits with any loosening must include `<group>-baseline: <reason>`) |
| `fixtures/health-outlet.json` | Repository metric definitions, files, three-level policy, and standard suite observations and bilingual timing examples | Exit `code`, stdout `lines`, version-2 `json` group fields, and runtime metric states |
| `fixtures/health-suite-trees.json` | Suite definitions, raw Git tree entries, and local history | Suites whose fingerprints change and matching runs in preference order |
| `fixtures/health-times-input.json` | Single `input` (JSON object or JUnit XML string) or multiple `inputs` merged into one run | Merged run fields (only listed keys checked): `times`, `totals` (default sum of items), `cpu`, `cpu_totals`, `load`, `cpus` (`null` if omitted), `overlap`, or `invalid: true` |
| `fixtures/scopes.json` | Step `scope` list (`items` with `defaults` giving repo labels and primary repo), or two step scope lists `a` and `b` | Normalized deduplicated `scope` items in input order as `[repo, path]` (stripped of leading `./` and trailing `/`; empty string for whole repo) or `[null, machine_name]`; overlapping pair `[item_a, item_b]` or `null`, symmetric in `a` and `b` (see [Scopes and Claiming](#scopes-and-claiming)) |
| `fixtures/toolchain.json` | Core skill and Git hook names, status and cleanup fields, Paseo list outputs, and manifests keyed by test directory | Toolchain inventory and confirmation of plugin removal |
| `fixtures/layout/sample/` | Reference project with requirements, steps, inbox items, and an idea | Read by `layout/project.json` and `layout/states.json` |
| `fixtures/layout/short-names.json` | Candidate short `name` | Validity `ok` (see [Plan Layout](#plan-layout)) |
| `fixtures/layout/files.json` | Single plan file: plan-store-relative `path` (determines file kind) and `lines` | Sorted `expect.problems` error codes, plus parsed `fields` when specified (see [Plan Layout](#plan-layout)) |
| `fixtures/layout/inbox.json` | Inbox Markdown files and variants, pending items, and in-process command inputs | Parsed fields, format codes, pending order, preserved registration timestamps, and readable and stored card content |
| `fixtures/layout/inbox-protocol.json` | Inbox and step file overlays for a sample managed plan | Full `pg groups --layers` and `pg step-data` payloads plus `pg status --json`'s `inbox` object |
| `fixtures/layout/req-rm.json` | Plan `files`, per-case overlays, requirement references and started step slugs, plus draft and session-record inputs | Full requirement removal previews and exact plan changes for an accepted cascade |
| `fixtures/layout/step-rm.json` | Plan `files`, attachment paths, per-case overlays, step references and started step slugs | Full step removal previews, exact file changes and commit text for an accepted cascade |
| `fixtures/layout/commands.json` | Sequential CLI arguments and optional stdin and terminal language | Exit codes, output, plan file contents, commit messages, and changed paths |
| `fixtures/layout/project.json` | Project directory `dir` under `layout/`, optional `files` overrides (`{path: lines}` or `null` to delete), and `main_repo` label | `sample`: parsed `reqs`, `steps` (including registered `branches` as `[repo, branch]`), `plan`, `inbox`, and `ideas`. `cases`: sorted `[code, path]` project-level problems. Optional `after` verifies normalized prerequisites (see [Plan Layout](#plan-layout)) |
| `fixtures/layout/states.json` | Project directory with optional `files` overrides, per-step `facts`, including pending and resolved inbox entries | `expect.steps` as `[cell, mark]` (`null` mark outside `in-progress`) and `expect.reqs` states (see [Plan Layout](#plan-layout)) |
| `fixtures/layout/groups.json` | Layout states, sessions, and inbox items across projects | `expect`: projects and rows output by `pg groups` (see [Grouping](#grouping)) |
| `fixtures/layout/layers.json` | Effective-timezone `today`, step `completed` dates, `running` steps, `waiting_count`, `deploying`; `project_progress` plan order, requirement paths, and step properties; `scope_guard` scopes and slot limit; `blocked_steps` blockers and branch facts; `step_actions` claim, session and pause facts; `seat_guard` queue changes; `detail_guard` sequential merges of scout/prerequisite steps; `step_classification` step fields; `step_track` plan and code history in a CLI test. `idea_details` adds idea files and a promoted requirement's source ID. `ai_drafted` gives requirement pages' `confirmed_with`. `candidate_details` adds candidate files before and after triage. `deploy_modes` gives resolved deployment settings. `deploy_list` gives plan order, deployment settings, and branch facts. | Overview 14-day sorting and folding, project `progress`, structured blockers and pause fields, `claimed` and `action`, `seats` and `blocker_codes`, `detailed_by` / `waiting_after` transitions, `list_text` difficulty/type column, `track` / `detailers`, idea data, requirement `auto`, candidate groups, `deploy_auto` / `no_deploy`, and `deploy_list` |
| `fixtures/layout/row-status.json` | Requirement slug and ordered steps with `state`, `mark`, `running`, and `action` | Row `status_code`, selected `action_step` or fallback `action_req`, and `running_step` |
| `fixtures/layout/project-data.json` | Project ID `project`, per-repo health `groups`, collected `data`, and optional `hook_problems` converted to reminder facts | `expect`: JSON output of `pg project-data` (see [Project Data](#project-data)) |
| `fixtures/layout/step-graph.json` | Plan `files`, per-step `facts` and cell overrides `steps`, and `line_limit`. `cycles.files` is a separate plan with both kinds of cycle. | Full graph `expect`, full `filtered` graphs by requirement slug, and selected `cycles.expect` fields (see [Step Dependency Graph](#step-dependency-graph)). |
| `fixtures/costs.json` | Four sections: `prices` (`table`, `model`, `usage`, optional `override`); `sessions` (project `dirs` and `worktrees`, session `cwd` and `commands`); `calls` (`tools`, `prev` category, `review` flag); `fixes` (`steps` with `refs` and `branches`, 7-day `landed` entries with `branch` or `null` and `commits`) | `usd` cost, `unpriced` token counts, `skip: true`; session class (`step`, `coord`, `null`); call class (`process`, `build`); `commits`, `fixes`, and `no_step` fix counts (see [Costs](#costs)) |

Every fixture case includes a `why` field stating which rule it pins.

### Git History Operations

| `op` | Fields | Action |
|---|---|---|
| `commit` | `msg`, optional `file`, `empty: true` | Add a commit on the current branch (appends a line to `file`, default `f.txt`, subdirectories allowed; `empty` creates an empty commit with unchanged tree) |
| `branch` | `name` | Create and check out branch `name` at HEAD |
| `checkout` | `name` | Check out branch `name` |
| `merge` | `branch`, plus `subject` or `ff: true` | Merge into current branch: `git merge --no-ff -m <subject>` when `subject` is set, or `git merge --ff-only` when `ff` is set |
| `tag` | `name` | Create a lightweight tag at HEAD |
| `squash` | `branch`, `msg` | `git merge --squash` then commit (same content without branch ancestry) |
| `revert` | `msg` | `git revert` HEAD with commit message `msg` |
| `check` | `name` | Record a check stamp named `name` on HEAD (used in `check-credentials`) |
| `rebase` | `onto` | Rebase the current branch onto `onto` |
| `review` | `name` | Record a review named `name` for the current branch's security-path patch since its merge-base with `main` (used in `review-records`) |

Deployment markers use UTC minutes (`deploy/20261117-1631Z`). Legacy names without `Z` are interpreted as UTC+8. See [Delivery](#delivery) for storage and version matching.

Branch states (a step's board state is derived from its branches):
- `done`: a recognized first-parent merge is covered by every affected release target, or needs no release and either needs no deployment or is in the latest deployment. Empty-tree merges always complete immediately.
- `deployed`: installed, with an affected target still awaiting release.
- `merged`: merged and awaiting deployment or, if deployment is disabled, awaiting release.
- `doing`: the branch exists and is not merged into main.
- `unknown`: none of the above (fast-forward merges, unrecognized merge subjects, unpushed branches). See [Step cells](#plan-layout) for steps with no start facts.

### Check Stamps

In a repository with `check` configured, pushing commit `P` to a gated branch (`gated`) requires a check stamp (`refs/checks/<commit>`). `pg check` records it locally and publishes it in remote mode. When `P` has no stamp of its own, another commit `C` satisfies it if and only if:
- `C` has a check stamp and `C^{tree} == P^{tree}`;
- `C` is an ancestor of `P`, and every commit in `C..P` has the same tree as `P`.

Same-tree `--no-ff` merge commits (whose parent is the checked branch tip) and empty commits added after a check qualify. Squashed commits (`C` not in `P`'s history), add-then-revert pairs (an intermediate commit has a different tree), and differing trees do not qualify. When multiple commits qualify, the nearest wins (`P` itself first); lookup walks back at most 50 same-tree commits. Git errors or timeouts count as no match; `refs/replace` and `info/grafts` are ignored; shallow clones match only `P`'s own stamp. Only exact `refs/checks/<C>` refs pointing to `C` qualify (branches, tags, or remote refs like `x/refs/checks/<C>` do not). Tree-hash stamp files from a project's merge script (`repos[].check_stamps`) are checked separately by tree only, without history inspection. Per-section stamps used by `pg check` are defined under [Check Sections](#check-sections).

### Check Sections

`repos[].check` may be either a single command string or a list of section definitions (`check_stage`: `name`, `run`, optional `paths`). Implemented in `checks.py`:
- **Parsing**: a single command equals one unconditional section covering the whole tree. A section list must be non-empty; each section requires non-empty `name` (unique within the repo) and `run`. `paths` uses the same syntax as `review_paths` (plain paths match themselves or descendants by path segment; globs match the full path with `*` not crossing `/` and `**` crossing levels; empty strings, absolute paths, `..`, leading `:`, and backslashes are rejected), plus leading `!` to exclude matching paths (the part after `!` uses the same rules). Unknown keys are errors. Invalid definitions report one error per line, run no sections, and exit 2.
- **Selection**: compares against the merge-base with main, resolved per [repository mode](#merging). It counts committed and uncommitted changes since that base, including deletions and both ends of renames, plus untracked, non-ignored files. If no merge-base exists, every section is selected. A section with `paths` is selected when at least one touched file matches a positive pattern (an exclusion-only list treats the whole repo as positive) and matches no exclusion. Example: `["!docs/", "!**/*.md"]` skips when only docs changed. Sections without `paths` always run. `pg check --all` selects every section; `--force` reruns all selected sections.
- **Execution**: sections run in config order. Unselected sections report skipped with their `paths`. Sections matching a valid section stamp report already checked (`<short sha>`) and do not rerun. Remaining sections run at the repository root (`{root}` expands to project root), writing output to local state `check-logs/<repo>-<branch>-<section>.log`. Passing sections report elapsed time; failing sections report elapsed time, exit code, command, last 40 lines of output, and log path, and execution continues through remaining sections. A final summary prints counts (passed, failed, skipped, reused) and total time. Any failure exits 1 without writing a commit stamp; when all sections pass or reuse stamps, exits 0 and writes a commit stamp for HEAD if missing.
- **Long-running sections**: if a section runs longer than one minute, prints a progress line every minute showing elapsed minutes and the latest log line (same format as [Merging](#merging)).
- **Dependent repositories**: when `depends_on` (name or label of another repo) is set, `{dep}` expands to the quoted path of the detached latest-main checkout of that repo, and `PG_MAIN_<UPPERCASE_REPO_NAME>` (non-alphanumerics replaced by `_`) is set to that path. Inside a step worktree, uses the step's detached checkout (see [Scopes and Claiming](#scopes-and-claiming)); otherwise (shared checkout or step claimed before `depends_on` was configured) falls back to the dependency's shared checkout and logs that fact.
- **Section stamps**: `refs/checks/stages/<stage-key>` points to the commit where the section passed, stored locally first. A successful `pg check` in remote mode pushes all newly passed section stamps and the new commit stamp together. If any section fails, its passing section stamps stay local. A stage key updates in place and expires by referenced commit age alongside commit stamps. Section stamps expire after two weeks.
- **Stage key**: hash of the raw section `name`, `run`, `paths`, content hash, and (when `depends_on` is set) the dependency checkout's tree hash. The content hash hashes the list of `(path, mode, blob)` from `git diff-tree -r --no-renames` between the empty tree and HEAD, filtered by the same `paths` rules (whole repo if `paths` is omitted).
- **Matching section stamps**: computes the stage key at HEAD `P` and looks up local refs by full name. Remote mode queries missing keys in one batched `git ls-remote`. Referenced commit `C` must exist locally and be `P` or an ancestor of `P`. Runs `git log --full-history -c --name-only --no-renames --format= C..P`; if any commit touched files in the section's scope (including add-then-revert or merge-introduced edits), the section must rerun. Ignores `refs/replace` and `info/grafts`. Git errors, timeouts, or shallow clones force rerunning selected sections.
- **When section stamps are saved**: each passing section saves its stamp independently even if another section fails. At run end, HEAD must remain unchanged and tracked files in working tree and index must be clean. If untracked non-ignored files fall inside the section's paths, or tracked files have `skip-worktree` or `assume-unchanged` bits set, the section still runs and lists those files on pass without saving a stamp. If a `depends_on` checkout has an unreadable tree or dirty working tree, the section runs without saving a stamp.

### Review Records

`repos[].review_paths` lists security-sensitive paths (credentials, guards on outbound sending, spending, and account changes, isolation and privilege escalation, signature trust, externally exposed interfaces). Commits pushed to `gated` branches that touch them require a recognized review record written by `pg reviewed` in the branch worktree after a review subagent passes. Repositories without `review_paths` are unaffected. Implemented in `reviews.py`:
- **Path patterns**: Git glob syntax anchored at the repository root (hooks prefix each pattern with `:(top,glob)`). Leading `./` and consecutive `/` are normalized away. Plain paths without wildcards match the path itself and everything beneath by path segment (`pay/` and `pay` cover the directory; `README.md` matches only that root file; `paying/` does not match `pay`). Wildcard patterns match the full path: `*` does not cross `/`, `**` crosses levels (`*.key` matches root only, `**/*.key` matches any depth, `<dir>/**` covers a directory). Empty strings, absolute paths, `..` segments, leading `:` (Git pathspec magic), and backslashes are invalid: misconfiguration blocks pushes to main and makes `pg reviewed` fail.
- **Patch identity**: computes `git patch-id --stable` over the `git diff` between two commits restricted to `review_paths` (line numbers, whitespace, and file ordering are ignored). Diff formatting is pinned by `pgtool` (no color, external diff, or textconv; binary compared as text; no rename detection; myers algorithm; 3 context lines; diff-altering environment variables stripped) so local Git config cannot alter the ID. If no security paths changed, the patch ID is empty.
- **Recording on a branch**: hashes the diff from the merge-base with main to the branch HEAD. `pg reviewed` fetches a configured `origin`, then resolves main by repository mode. Merging or rebasing onto newer main advances the merge-base without changing the security-path patch, so the review record remains valid. Editing even one line under `review_paths` changes the patch ID and requires a new review; edits outside `review_paths` do not.
- **Verifying on push to main**: first checks the whole pushed range (old remote commit to pushed commit, or from empty tree for a new branch); if matched, allows push. Otherwise inspects each commit on the first-parent chain: every commit whose diff against its first parent touches `review_paths` must have a review record (`--no-ff` merge commits match the branch patch recorded by `pg reviewed`; multiple merges in one push are verified independently). Squashes and merges after unrelated main changes still match because records bind to patch IDs, not commit SHAs. Unmatched pushes are rejected with offending commit, touched files, and remediation; pushes where the old remote commit is missing locally are also rejected (fetch first). Force-pushes with `PG_PUSH_REASON` pass and record `refs/unchecked/<commit>` on the remote (one record per commit).
- **Storage**: local `refs/reviews/<patch-id>` points to an annotated tag with reviewer, note, patch ID, branch, changed files, and timestamp. Remote mode publishes it and tries the remote after local lookup. If publishing fails, the record remains local and the command prints the retry. Only exact `refs/reviews/<patch-id>` refs qualify.
- **`pg reviewed`**: exits 0 with a message if `review_paths` is unset or untouched; exits 2 if uncommitted changes exist; skips writing a duplicate if a record already exists for the patch. `--by` defaults to Git `user.name`.
- **Independent of check stamps**: check stamps match trees while review records match patches, so recording a review never requires rerunning `pg check`. When `pg check` passes on a branch that touches `review_paths` without a review record, it prints a reminder without changing exit code. Repositories with `review_paths` and no `check` still require review records on pushes to main.

### Code Health

- `.health.json` at the repository root defines groups, metrics, counting methods, and limits. Managed config `repos[].health` sets per-group `enabled` and per-metric `off`, `warn`, or `block`. Omitted switches or levels default to off. Manual comparisons and mirror runs may supply the same policy shape via `--policy <file>`. Default base is the first `gated` ref, overridable with `--base`.
- `pg health [<group>...]` runs all enabled `warn` and `block` metrics; `off` metrics are not measured. A `block` overrun, missing definition, or counting error prints `red: <group>/<metric> ...` and exits 1; a `warn` issue prints `warn: <group>/<metric> ...` and exits 0. If the entire definition file is unreadable, exits 2 when any `block` metric is enabled, or prints one `warn:` line and exits 0 when only `warn` metrics are enabled. When no metrics are enabled, `.health.json` need not be read and stdout is empty.
- `--json <file>` writes `version: 2`, `commit`, `base`, `fork`, `exit`, and `groups`. Each group contains `name`, `title`, `enabled`, `baseline`, `metrics`, and the lists `red`, `warn`, `unmeasured`, `unsupported`, `missing`, `tighten`, and `notes`. Built-in groups also include `standard`. Metric records include `id`, `title`, `level`, `measured`, `now`, and `baseline`, plus fields specific to the metric.
- Missing observations are reported in `unmeasured`. The CLI prints them with `note: not measured:` when they have no corresponding `red:` or `warn:` line. A framework or runtime limitation is reported in `unsupported` in the same `<group>/<metric> <reason>` format. If the base ref is missing, or HEAD is undiverged with no changes, loosening checks and `only_changed` comparisons are skipped. Items formatted as `<path>::<name>` match `only_changed` by `<path>`.

### Code Health Baselines

- One baseline JSON per group stores `{metric: {item: number}}`, or `{metric: number}` for list and single-value metrics. Baseline checks and drafts ignore legacy `<metric>:tests` entries. The `pg health --json` metric result reports current test lines as `tests`.
- A registered ratio above its limit is exempt when its test-line count is at most the count at the merge base. This applies to `test/ratio` and `count.ratio`. Use the current definition to select tests at both versions, counting only regular text files. Count only the repository's own lines in derived repositories. A missing item at a measurable merge base counts as zero test lines. Apply the ratio limit directly on a clean checkout at the base, without a merge base, or when a derived repository lacks an upstream comparison point at the merge base.
- A baseline loosens when it is looser than every parent commit's baseline. Newly registered items whose value plus `grow` exceeds the new-item limit also count as loosening. Deleting an entry from a metric without `new_max` (including the whole metric) counts as loosening. Every commit since the merge base that loosens a baseline must include `<group>-baseline: <reason>`. Report missing reasons at that metric's level.
- Every commit since the merge-base that modifies a `block`-level metric definition (other than `title` or `hint`), its group `baseline` path, or top-level `upstream` must carry `<group>-baseline: <reason>`.

### Timing

- `pg health run` stores one v2 record per observed suite in `machine/health-times/<first 12 hex chars of earliest root commit>/` in the [plugin data directory](#managed-plan-store). It adds `suite_tree` as a map from suite name to content fingerprint and keeps the latest 200 runs per suite by observation time. A suite introduced in uncommitted samples can have an empty map. The next write removes records without a suite fingerprint map and records from earlier versions. `pg health --runs` reports daily totals in the configured time zone and counts busy, overlapping, and usable runs in this history.
- Compute each fingerprint by feeding UTF-8 `json.dumps(suite, sort_keys=True)` into SHA-256, then feeding `<path>\0<mode>\0<object id>\0` for each matched entry in the order of `git ls-tree -r -z <commit>`. Match raw repository paths against the suite's `tests` and `code` globs. Use Git tree metadata with the definition from that commit. Changes to either the suite's paths or `.health.json` make the run dirty. Uncommitted `--sample` observations continue to use a working-tree snapshot.

### Scopes and Claiming

- Each `scope` entry is a repository-relative path, `<repo-label>:<path>` for another repository, or `machine:<name>` (`机器:<name>` also accepted) for a shared machine. Paths are normalized by segment; `.` represents the entire repository. Absolute paths, `..`, and unknown labels are rejected.
- Two paths in the same repository overlap if identical or if one is a slash-delimited prefix of the other. Two machine scopes overlap if they have the same name. If any started step lacks a scope, it must be scoped before claiming another step. `--over-limit "<reason>"` overrides only the [parallel step limit](#parallel-step-limit).
- Steps waiting for prerequisite steps (`after`) to merge into main stay in `ready` and do not count as waiting on you. A prerequisite is satisfied once it reaches `merged`, `deployed` or `live`. `pg next` lists unmerged prerequisites in `after` order. `pg take` refuses a step with unmerged prerequisites and skips it when claiming without a name.
- The shared step evaluation provides blockers for Detailed (`ready`) steps and Started steps marked `paused`. `pg next --json` (`paused[].why`, `queue[].why`), `pg status --json` (`steps_paused[].blockers`, `steps_next[].blockers`), and `pg step-data` (`blockers`) emit these as structured objects with `code` and the parameters below. `step` and `req` are short names, and `name` is the referenced step or requirement's title. Standalone steps have `req: null`.

| `code` | Parameters | Meaning |
|---|---|---|
| `clarify` | `req`, `name` | The step's requirement is unconfirmed. This blocker appears first |
| `after` | `step`, `name`, `req` | Waiting for prerequisite step `<name>` to merge |
| `overlap` | `step`, `name`, `req`, `scope_items` (each `{repo, path}` or `{machine}`) | Overlaps started step `<name>` at the listed paths (CLI shows up to 3 paths plus total count) |
| `unscoped` | `step`, `name`, `req` | Started step `<name>` is missing a scope (`pg step scope <step> "<item>" ...`) |
| `bad-scope` | *(none)* | Invalid scope syntax on this step (`pg plan check`) |
| `full` | `used` (count held by other steps), `limit` (parallel step limit), both numbers | Parallel step limit reached (`--over-limit "<reason>"` overrides) |

- One `overlap` entry is emitted per overlapping started step. `scope_items` compares each pair in declaration order (candidate step, then started step), keeping the deeper path of each pair, preserving first occurrence on duplicates, and keeping distinct parent/child intersections.
- `pg next`, `pg take`, `pg start`, `pg status`, and `pg brief` share the same blocker semantics and rendering.
- `pg next` and `pg status` list resume candidates with open branches before `ready` steps. These are steps marked `paused` and `stopped-unmerged` steps without a matched session. A resume candidate that still holds a seat appears in both the occupied and resume lists. Its own resume checks only `clarify` and `after`, while its scope and seat still count against other steps. Both sections follow requirement order, then step short name within a requirement, followed by standalone work.
- `pg next --json` adds `paused_reason`, `paused_at`, `claimed`, and `resume_kind` to each `paused` entry. Its `branches` lists only open branches. `pg status --json` adds the same four fields to `steps_paused`. In both commands `ok` indicates an available start or resume action. A paused step that needs reassignment can have `ok: false` and an empty blocker list. Text output gives the explicit pause reason or says the previous session ended and lists its worktrees when present. `efforts[].hit_ids` exposes recorded hardness question IDs (or `null` if unrecorded).
- Unnamed `pg take` claims the first claimable entry in `queue`. Steps under unconfirmed requirements cannot be registered or claimed. Work inside the claimed worktree and finish with `pg land`.
- Named `pg take <step>` can adopt an `in-progress` step with at least one worktree outside `pg`'s worktree root. Its branches must have no session name or binding, and removing start facts must put the step in `ready`. For a branch with a start record, adoption requires either that the branch be absent or that its current worktree was created after the last start and the branch has no retained remote ref in remote mode or local ref in local mode. All queue blockers still apply without double-counting the step's own seat. Adoption reuses worktrees, creates missing repo worktrees, and writes session bindings and a formal start record.
- `pg next` matches occupied steps to sessions identically to `pg status` and the board (binding, session name, or worktree path). `pg next --json` `taking[].session` uses the same values as `pg status --json` `steps_taken` (`busy`, `wait`, `idle`, `none`).
- Both occupied lists include `mark` and include `stopped` when a step has a stopped-unmerged reminder. The object has `at` (Unix seconds), `seconds` (elapsed whole seconds), `session` (known name or `null`), and `session_id` (openable Paseo ID or `null`). Text `pg status` lists the reminders and elapsed time under Waiting for you.
- `pg pause <slug|alias> --why "<reason>"` frees the slot. A worktree outside pg's worktree root stays in place with its local branch, uncommitted changes, and unpushed commits. Pausing clears its claim and records its current local head. For a worktree under pg's worktree root, pausing requires a clean worktree and removes it. In remote mode, commits must first be pushed. Pushed branches remain on the remote with a local pause record, and unpushed branches without commits are deleted while keeping their historical start record. In local mode the branch stays in the repository with a pause record and no push requirement. Resume with `pg start`. `pg take` and `pg start` use the same queue blockers, with the occupied-step rule above for resumes.
- When `depends_on` is configured, claiming creates a detached checkout of the dependency's main beside the worktree, exposed via `{dep}` and `PG_MAIN_<UPPERCASE_REPO_NAME>`. `pg land` updates it before checking and reruns checks if it changed. Landing or pausing cleans it up.
- `pg take` in a repository with zero commits asks the user to review `.gitignore` and create the initial commit.

### Sessions

- `pg` locates the Paseo CLI via `PASEO_CLI` or standard install paths. It reads `ls --global --all --json`, including background and archived rows, and matches approval prompts via `permit ls --json` (`agentId`). With approval prompts requested, both commands run in parallel and share a 3s deadline; a stopped daemon fails them at once. If either required response is missing or unreadable, `pg` falls back to native session sources.
- Paseo reports `provider` as `<provider>/<full-model>` (or `<provider>` alone) and `thinking` as effort. Split on the first `/` only. Missing model or effort falls back to the start record. Default `auto` counts as unreadable effort.
- Before project matching, follow `labels["paseo.parent-agent-id"]` across the snapshot, including `background: true` sessions, and fold descendants into the top unarchived ancestor. A missing or archived parent ends the chain. `labels["pg.plugin"] == "projectgarden"` starts an independent tree, including its own descendants. Cyclic chains stay separate. Folded descendants have no separate session links. Only unarchived descendants whose state is other than `closed` contribute activity.
- A session's own approval takes priority, then the pending approval of the descendant with the newest `updatedAt`. Both produce `wait`. Otherwise initialization, running, active `backgroundWork`, a running descendant, or paired native activity produces `busy`. The session's own `idle`, `error`, or `closed` state supplies the fallback. Busy work keeps the main session as its open target. A descendant approval's `reply` uses the waiting descendant's Paseo ID, its title (falling back to the main session title), and its approval description. The existing 24-hour window for waiting events still applies.
- A project includes only sessions matching its project directory, worktrees, or branch bindings. Match priority is Paseo branch binding, native branch binding, worktree directory (including subdirectories), then session name (stripped of project prefix and pipe suffix). Within the same priority tier, Paseo sessions take precedence. A branch that binds both Paseo and native IDs pairs the two records. When its readable Paseo session reports `idle` and has no pending approval, a busy paired runtime contributes `runtime_busy: true`. For other Paseo states the native record contributes no busy override. Sessions without Paseo use native adapters and available events.
- Claude reports native busy state through `claude agents --json`. Codex attributes busy threads to the native root using `session_meta.parent_thread_id`. Native child threads have no separate session rows. Their terminal event checks and 15-minute activity limit follow the same rules as native root threads.
- The composite state supplies `running`, `running_steps`, `mark`, `status_code`, and the step-detail `session.status`. Step markers still honor the priorities in [In-progress markers](#plan-layout). Activity or a pending approval suppresses the `stopped-unmerged` reminder. When a descendant stops, its last activity still contributes to the stop time.
- Name board planning sessions `<项目> 规划｜<具体事项>` or `<project> planning | <task>`. The first `｜` or `|` separates the task. The role key and trimmed task are compared case-insensitively.
- In `澄清` / `clarify` and `立项` / `promote` titles, a single space after the task introduces an optional description. The task is the text before that space. Clarification uses the requirement title. Idea promotion uses the first idea in registration order. Collapse whitespace in the description and trim it. Keep at most 40 Unicode code points of a requirement title or 12 of an idea, appending `…` when truncated.
- Use the same title for the workspace and session. If a described title matches an open or concurrently dispatched session, append the first available number starting with ` · 2` to the description.
- Only Group & Promote dispatches may set `clarifyMode` (`shared` or `per-requirement`). They record the choice in the `pg.clarify-mode` label. An omitted choice or label means `shared`.
- Only promotion (ideas or a candidate), Group & Promote and clarification dispatches may set `auto` (Auto-promote, Auto-clarify); other kinds are refused with `auto-not-available`. Auto sessions carry the label `pg.auto` set to `1` and are titled `<项目> 规划｜自动立项：<idea>`, `<项目> 规划｜自动澄清：<requirement title>` and `<项目> 规划｜自动归类立项`, or `<project> planning | auto-promote <idea>`, `auto-clarify <requirement title>` and `auto-group & promote`, with the same description limits. An auto Group & Promote dispatch takes no `clarifyMode` and records `per-requirement`. Only a Group & Promote session labeled `pg.auto` may pass `auto: true` to `pg_dispatch` to open auto-clarification sessions; other callers are refused with `group-auto-not-selected`.
- Only a plan dispatch in `advance` mode with `autoDeploy: true` can set `autoDeployTiming` to `end` or `asap`. It records `pg.autodeploy: "1"` and `pg.autodeploy-timing`. An omitted field or a missing or unrecognized timing label means `end` when enabled. Reopening keeps both labels and clears the deployment attempt.
- Version 1 of `pg.advance.deploy` records the attempt number `n`, time `at`, main commits by repository in `heads`, step IDs awaiting deployment at start in `pending`, attempts since the last success in `incident`, and unique step IDs dispatched after an attempt stopped in `asap` in `repairs`. Inline attempts have `inline: true`, a boolean `inProgress`, and `agentId: null`. While in progress, `error` is null. A closed attempt has a null error on success and a nonempty error on failure. Legacy records omit both flags and have either a nonempty `agentId` or a nonempty `error`, with the other field null. Missing lists and incident in older records default to empty lists and 1.
- `pg_sessions.deploy` includes the attempt and `succeeded`. With a readable board, a recorded error gives false. Otherwise success means the saved pending steps have cleared, even if later merges are still pending. An empty saved list falls back to the project's pending deployment state. Remaining steps give false after the attempt ends and null while it is active. An unreadable board gives null. In `asap`, `pg_sessions.autoDeploy` reports `ready`, complete requirements (`reqs`), small fixes (`fixes`), and steps from incomplete requirements (`partial`). It is ready when a complete requirement or fix has a deployment action and the project has no active deployment. `end` reports `{timing: "end"}`.
- Only auto-advance receives `pg_deploy`. It takes a strict object with `action` (`start` or `finish`) and an optional `error` of 1–500 characters. Both actions reject a finished run (`advance-finished`) or a run without automatic deployment selected (`autodeploy-not-selected`). Mutating tools for the same advance share a lock (`planner-tool-busy`).
  - Start rejects an `error` input (`planner-deploy-input`). Under the project deployment lock it checks the fresh board and automatic deploy configuration (`autodeploy-not-available`), then starts an inline attempt and returns `{ok: true, deploy, steps}`, with `{step, name, req}` for each pending step. A new start evaluates a still-open previous attempt as if finish had closed it without an explicit error. In `asap`, a missing qualifying action, occupied deployment or busy dispatch lock returns `autodeploy-not-ready`, and two consecutive failures in the incident return `autodeploy-exhausted`. In `end`, it requires a deployment action and returns `session-running` with the occupying title or `dispatch-busy` as applicable.
  - Finish requires an inline attempt in progress (`deploy-not-started`). It refreshes the board, closes the saved attempt, and returns `{ok: true, deploy, pending, autoDeploy}`. It sets `deploy.succeeded` from the saved steps, using `deploy-pending` when they have not cleared. A supplied error records failure even if the list cleared. Refusals and unreadable boards leave metadata intact.
- In auto-advance, `pg_dispatch` takes only `{kind: "start" | "resume", step}` and `pg_archive` takes only `{step}`. Both require a nonempty step ID. `pg_dispatch` and `pg_finish` return `deploy-unfinished` if an inline attempt still has `inProgress: true`. `pg_finish` directs pending deployment to `pg_deploy` and can close out eligible legacy deploy workspaces.
- Auto-advance `pg_dispatch` sets the step agent’s `parent` to the planning session ID on start and resume, including after reopening. The workspace has no `callerAgentId` and stays at the top level. Manual dispatch and Group & Promote clarification leave `parent` unset. The board and CLI keep each step’s activity tree separate. Manual detachment preserves `pg.advance`, which identifies the run for turn and archive callbacks, `pg_sessions`, `pg_archive` and the busy check in `pg_finish`.
- After setting `pg.advance.done` and archiving eligible workspaces, `pg_finish` detaches each remaining step session of the run whose `parentAgentId` or `paseo.parent-agent-id` label still points to the planner. This includes sessions without a workspace. A concurrent archive or detachment counts as success. The result keeps `{ok: true, archived, unarchived}` and adds `detachFailed` only for unresolved failures, one `{agentId, title, step, error}` per session. If either operation failed, `message` lists the affected sessions and reasons in the project language. The run stays finished.
- An inline attempt occupies the project's deployment action while the open advance is running or waiting for approval. A settled, errored, closed or archived session releases the action. The live board shows Deploying and links to the advance, or shows a single Needs Reply targeting the session with the approval. It suppresses the stale Deploy action during either state and refreshes when that occupation changes. Manual deployment dispatch uses the same project lock and reports `session-running` for an occupying advance.
- In an open advance with a readable project board, `pg_sessions.resolved` lists `{id, kind, blocks, resolved_at, held}` in the order of `project_details[].resolved.items`, including `[]` when there is nothing to digest. In other calls to `pg_sessions`, the field is `null`. A running or approval-waiting `digest`, `sync`, or `review` session for the project holds every item. Active `clarify` and `detail` sessions hold items whose `refs` match their `pg.req` or `pg.step` labels. Active `promote` sessions match `pg.candidate` against `refs[].step`.
- Once dispatched sessions settle, `pg_finish` refreshes the project board. With automatic deployment enabled, an unreadable board returns `finish-board-unavailable`. With a readable board and a plan free of sync conflicts, any item with `held: false` returns `finish-inbox-resolved` before `finish-deploy-pending`. The refusal includes a localized message and `error.params.items` with the comma-separated item IDs. The run stays open and its workspaces remain available.
- For clarification, an open requirement session holds the action even when idle. A Group & Promote session with mode `per-requirement` and a `created_only` link leaves that action available. A requirement session record makes a plugin session hold it only when its `pg.kind` is `plan`, `clarify`, `detail`, `promote` or `group`, or when the record says it created the requirement. Unlabeled sessions hold through any record. A dedicated clarification session takes precedence over a linked Group & Promote session. Both the board and the dispatch guard use these rules. For requirements linked to a `per-requirement` group, the board hides Needs Answers once a session holds clarification. The requirement row opens the holder.
- For review archive candidates, skip lines with unmerged branches and lines named by an open requirement. When a project has a standing planning role (`规划` or `planning`), exclude planning sessions with an empty task or the task `当面规划` / `interactive`. On planning lines, evaluate each other session's activity separately. List it when it is neither busy nor waiting for approval. On other lines, skip busy lines and standing roles.

### Model Tables and Start Records

- The machine default table lives at `config/models.json` in the [plugin data directory](#managed-plan-store). Project overrides live at `models.<project-slug>.json` in the same directory, using the board project slug. Both have shape `{"rows": {<row-key>: {provider, model, effort?}}}`. `provider` and `model` must be non-empty strings. Use the full model `id` from the Paseo list and omit `effort` when unspecified. Row keys include `<type or *>/<difficulty or *>`, `review/<difficulty>`, `dispatch` (planning), `promote` (promotion and clarification), `detail` (standalone step detailing), `retro` (project review), `deploy` (deployment and setup), and `fallback`. The default table should define `fallback`.
- Lookup merges the project override over the default table for each key before following the applicable chain.
  - Work types check `<type>/<difficulty>` → `*/<difficulty>` → `<type>/*` → `*/*` → `fallback`.
  - `promote`, `detail`, and `retro` check their own key → `dispatch` → `fallback`. A default value for the child's key wins over any project override of `dispatch`.
  - `review/<difficulty>`, `dispatch`, and `deploy` check their own key → `fallback`.
  - Skip unreadable rows. If the default table is missing or the chain matches no row, omit the suggestion. Models in `layout/models.json` are placeholders.
- `pg next`, `pg take`, and `pg start` print difficulty, primary/secondary types, hit hardness questions, and resolved suggestions (primary session by main type, review subagent separately, secondary type for optional delegation, and `fallback` when the primary model is unavailable).
- `pg take` and `pg start` append a `kind: start` record per branch to `effort.jsonl` with step short name, difficulty, hit questions, `provider`, `model`, `effort`, and `suggested` (resolved main-type suggestion, or `null`). `--provider` and `--model` (full model ID) report actual usage; effort is read from the session environment/runtime first, falling back to `--effort` and finally `unknown`. Known mismatches or unknown actual fields warn without blocking. Repeating `pg start` on an already-claimed worktree keeps the existing record; claiming again after pausing appends a new record.
- Comparing actual vs suggested models normalizes both to full model names using legacy `full` fields or retained `aliases`; when the current list only contains a suffix-stripped full name, comparison uses that too; otherwise uses the raw value. `pg take`, `pg status`, and the board report identical flags, while stored start records remain unchanged.
- Effort detection: Claude Code reads `CLAUDE_EFFORT`; Codex uses `CODEX_THREAD_ID` (or `CODEX_SESSION_ID`) to locate the session log under `$CODEX_HOME/sessions/` (default `~/.codex`) and reads `effort` from the current `turn_context`.
- `pg take` and `pg start` write `PASEO_AGENT_ID` to `branch.<branch>.paseosession` (preferred source for effort), alongside native bindings `claudesession` (`CLAUDE_CODE_SESSION_ID`, matching `claude agents --json` `sessionId`) and `codexsession` as fallbacks when Paseo is unavailable. Resuming replaces bindings and clears missing ones; pausing or landing removes them with the local branch.
- Reviews group start records by active table version (see change log below), difficulty, actual provider/model, and actual effort. Legacy records map `low` -> `easy`, `medium` -> `medium`, `high`+ -> `hard` with unknown provider/model, and normalize legacy phrasing and question numbers to canonical hardness-question names on read.
- The cached model list at `cache/model-list.json` has shape `{"providers": {<provider>: {ts, label?, available?, models: [{id, full, name, efforts, default}], aliases?}}}`. `ts` is the last sync time in Unix seconds. `id` and `full` are full model IDs. `efforts` lists selectable efforts (`[]` if none) and `default` is the default effort or `null`. `aliases` preserves legacy alias-to-full mappings. `label` defaults to the provider ID. `available` defaults to `true` and is written only as `false` for an unavailable provider.
- Reading a table can still migrate resolvable aliases for available providers whose cached models use the legacy ID format. An ordinary model-list update also migrates resolvable names, including bracketed context-window suffixes when only the unsuffixed full ID exists. A migration keeps other values and saves `<file>.bak` (with a numbered suffix if needed) without a change-log entry. Lookup resolves aliases that remain in saved rows in memory. Syncing a snapshot, marking a provider unavailable or loading, and restoring an unavailable provider preserve table files byte for byte.
- Once any provider list is synced, a cell is unavailable if its provider is missing or marked `available: false`, its model is absent from that provider's list, or its specified effort is unsupported. The first matching row sends lookup directly to `fallback` if it is unavailable. This applies to inherited rows too. `pg next`, `pg take` and `pg start` report an unavailable primary recommendation and use the fallback when available. An unavailable or unset fallback yields no suggestion for affected cells. Tables are used as-is only before any list has been synced, and a cache containing only unavailable providers counts as synced.
- The Paseo plugin saves changes via `pg models set`. This command edits the 15 `type × difficulty` cells, `review/<difficulty>`, `dispatch`, `promote`, `detail`, `retro`, `deploy`, and `fallback` while preserving wildcards and other rows. Each changed cell appends `{ts, project?, row, from, to}` to `machine/models-log.jsonl`. The log omits `project` for default-table changes and stores row objects or `null` in `from` and `to`. The active table version at timestamp `T` is the count of prior log lines for the default table plus that project (`0` before any log entries).

#### Model Table Commands

- `pg models show [--project <slug>]` writes JSON to stdout. It inspects the local default table or the specified project's override. The result contains `project` (slug or `null`), `rows` (readable saved rows including wildcards, `{}` if missing), `cells` by editable cell key, and `model_list` by provider. `model_list` includes cached labels and models even for providers marked `available: false`. It omits `aliases` and omits `available` for available providers.
  - Each cell exposes its saved value in `here` or `null`, its effective value in `used` or `null`, and `gone` if a saved value is unusable. `from` is `default` for the same key in the machine table, `wild` for a wildcard, `dispatch` for a child that inherits the planning row, and `fallback` for a cell that inherits the fallback row. `from` is normally `null` for a locally saved cell or when there is no match.
  - A cell saved with an explicitly unavailable provider has `gone: true` and `from: "fallback"` (except the fallback cell itself). A cell that inherits an unavailable row has `here: null`, `gone: false`, and `from: "fallback"`. If the fallback is missing or unavailable, affected cells have `used: null`.
- `pg models set '<JSON>' [--project <slug>]` takes a non-empty JSON object with unique cell keys mapping to row objects or `null`. It updates one table per call. Use `null` to clear a project override or restore inheritance for `promote`, `detail`, `retro`, or `deploy` in the machine default table, including when the saved provider is unavailable. All other default cells require a replacement value. Clearing a default child that already follows its parent leaves the table and log untouched.
- `pg models set` requires an available provider and a full model `id` from the cached model list. Models with selectable efforts require a supported `effort`. Models with effort baked into the name omit `effort`. Saving an identical value still requires passing validation. Invalid cells exit 2 with the first failing key and reason on stderr, leaving files and `models-log.jsonl` untouched. Invalid arguments, projects, or table files also exit 2. Success outputs `{"ok":true}` and logs only cells that changed.
- `pg models list-set [--snapshot]` reads a non-empty JSON object from stdin keyed by provider ID. Each value is one of the following.
  - A model array or `{label?, available?: true, models}` replaces the provider's list and clears the unavailable marker. Omit `label` to keep the cached display name. Each model gives `id` (full name), `model` (display name), `thinkingOptionIds` (`[]` if none), and optional `defaultThinkingOptionId` (`null` or a supported option). Extra Paseo fields are ignored. An empty model array clears selectable models for that provider.
  - `{label?, available: false}` marks the provider unavailable and updates `ts`. The cached models, label and aliases are preserved. An explicit label replaces the cached label. A new provider gets `models: []`.
  - `null` keeps the cached entry as-is while the provider loads. A provider that was never cached gets no entry.
  - With `--snapshot`, cached providers omitted from the input are marked unavailable and retain their cached data. Without it, omitted providers keep their previous status. A snapshot can contain only unavailable or loading providers.
  - The command rejects non-boolean `available`, `models` alongside `available: false`, and duplicate provider, model or effort IDs. All validation passes before writing. Success outputs `{"ok":true}`. Invalid input exits 2 without modifying files. See `layout/model-list-set.json`.

### Merging

A step session merges its claimed step into main with `pg land [<step>] [--dry-run]` (`<step>` may be omitted inside the step's worktree). Implemented in `land.py`:
- **Repository mode**. For each repository, main is the first configured `gated` branch, defaulting to `main`. When `refs/remotes/origin/<main>` exists in the shared checkout, commands use that ref and may use a mirror of the remote. Otherwise commands use `refs/heads/<main>` in the shared checkout. A configured but empty `origin` counts as local until the tracking ref appears. Commands that fetch only do so for a configured `origin` and select mode after fetching.
- **Preconditions**: the step is claimed (each unmerged branch has a worktree); every worktree is clean (no uncommitted or untracked files, listed on refusal) and has no in-progress merge.
- **Preflight**: after fetching, before taking merge locks, refuses to re-merge steps already in `steps/done/`. For other steps, checks branch names against each repository's full first-parent merge history on remote main; if a previously merged branch has a local or remote head not in remote main's history, displays the previous merge commit and rejects the whole step. Both exit 2 and direct you to register a fix (`pg step add ... --fix`), claim a fresh branch with `pg take`, and move the commits. Already-merged repos with no new commits proceed straight to cleanup (supporting retries of partially landed multi-repo steps).
- **Order**: multi-repo steps merge sequentially in config `repos` order (primary repository first).
- **Merge lock**: one `flock` per repository at `state/<dir>/land-<repo>.lock` in the [plugin data directory](#managed-plan-store) (automatically released by the OS if the process exits or is killed). After acquiring, writes holder step, PID, and start time; contenders wait and print the holder once per minute, stopping after `land_wait_minutes` (default 30, fractional allowed). Locks are held one repo at a time, preventing deadlocks across sessions.
- **Inside the lock** for one repository: fetch a configured `origin` and recheck merged branch heads. If the branch head is already in main, skip straight to cleanup. Otherwise:
  1. Merge main into the branch. The subject is `Merge remote-tracking branch 'origin/<main>' into <branch>` in remote mode or `Merge branch '<main>' into <branch>` in local mode. On conflict, leave conflicts in the worktree, list conflicting files, and stop so you can resolve, commit, and rerun `pg land`.
  2. If `depends_on` is configured, update the step's detached checkout to the dependency's main. Run `pg check`, matching section stamps against current content and the dependency tree. Skip when checks are unset or a custom merge command runs them through `merge_runs_check: true`. Logs to `land-logs/<repo>-<branch>-check.log`. On failure prints the output and log path.
  3. If `review_paths` is touched without a matching patch review record, stop and list the touched files and `pg reviewed` instructions (review subagent suggestions appear in claim output).
  4. Merge. Default mode does not disturb the shared checkout's working tree: constructs a merge commit (first parent = fetched remote main head, second parent = branch head, tree = branch head tree, subject `Merge branch '<branch>'`), validates domain-doc formatting on the merged result (matching the pre-merge-commit hook; stops without pushing on failure), and pushes to remote main (subject to pre-push stamp and review hooks). If push is rejected because main advanced after fetch, loops back to step 1 up to 3 rounds; if main did not advance (hook rejection), stops and prints the hook's message. After push succeeds, fast-forwards the shared checkout if it is clean and on main, otherwise prints a note and leaves it alone. For repos with `repos[].merge`: pushes the branch, then runs the shell command in the shared checkout (`{branch}`, `{root}`, `{dep}` expanded with shell quoting; same env vars as `pg check`), logging to `land-logs/<repo>-<branch>-merge.log` (prints last 40 lines once and log path on failure). Succeeds only when exit code is 0 and the branch head is an ancestor of remote main after fetch.
  5. Cleanup: delete the remote branch (if present in remote mode) and any `depends_on` checkout. Worktrees under `pg`'s worktree directory are removed along with their local branches; external worktrees (such as Paseo-managed ones) and their local branches stay until the workspace is archived. Merging frees the step's slot.
     On Windows, if the caller is still inside a worktree and Git has removed its registration but left an empty directory, finish branch cleanup and close-out and tell the caller to leave the directory. The next real `pg land`, `pg take`, or worktree purge can remove the recorded directory if it is still the same empty directory.
- **Local mode**. `pg land` checks the worktree that has main checked out, wherever it lives, and stops if it has uncommitted tracked changes. It merges local main into the step branch, runs checks and constructs the same two-parent merge commit. It fast-forwards the worktree on main or updates the free main ref using the previous tip as a compare-and-swap guard. An advanced main causes a retry. Local landing uses the built-in merge path and has no pushes or remote branch deletions. `pg plan tidy` compares local branch ancestry against the same main ref; `pg deploy` writes local tags. Check and review records stay local.
- **Progress while waiting**: while running checks or a merge command, prints elapsed minutes and the latest log line every minute.
- **Stopping on failure**: check or merge failures print next steps and the full log path after the tail output. Fix, commit, and rerun `pg land`. For unrelated reproducible failures, register a candidate (`pg step add --candidate`) and pause (`pg pause <step> --why "<reason>"`) if blocked. Conflicts, failed checks, missing reviews, hook rejections, 3 failed retry rounds, merge command failures, and lock timeouts release the lock and exit 1 (Git errors exit 3, unmet preconditions exit 2). Rerunning after fixing cleans up already-merged repos without re-merging them.
- **Auto-close-out**: `pg land` runs `pg plan tidy` after releasing merge locks for merge-only work and projects with release enabled. It archives only terminal steps.
- **Summary & dry run**: prints each repo's merge commit (or notes no commits to merge / already merged), the step's resulting state, and—if run inside a deleted worktree—which directory to return to. `--dry-run` skips fetching, locking, and mutations, printing planned actions from the current refs.
- Merged-step detection remains Git-derived (`merge-subjects`); retained external worktrees do not trigger stale-worktree warnings.

### Local Files in Worktrees

- If the primary repository (`repos[0]`) has `CLAUDE.local.md`, `pg hooks` ensures `.worktreeinclude` lists it and preserves the other lines. Commit that list so Paseo can copy ignored local files into worktrees. For other repositories, hook installation leaves the include file alone.
- `pg hooks` writes this tool's commit-message, pre-commit, pre-merge and pre-push hooks to the Git hooks directory and preserves external hooks. Detaching or uninstalling removes the hooks installed by this tool. `pg hooks --check` reports Git hook problems and, where applicable, missing entries in `.worktreeinclude`. See `fixtures/subrepo-hooks.json`.
- Installation also removes legacy `pg hook claude` commands from existing `.claude/settings.json` files in project checkouts and their Git worktrees. It preserves unrelated settings and removes the file when cleanup leaves an empty object. Malformed files are reported and preserved.

### Deploying

#### Deploy Modes

Top-level `deploy` is the project default; `repos[].deploy` overrides it per repository. Each repository resolves to one role (`deploy-roles.json`):

| Mode | Configuration and recognition | `roles` |
|---|---|---|
| Auto | Repo sets a non-empty command string, or `{"with": "<repo name or label>"}` to follow a repo that has a command. Project default may set `{"with": "<repo name or label>"}` naming the command repo. | `run`, `with:<repo>` |
| Manual | Repo or project default sets `{"manual": true}` and the repo root contains a complete `DEPLOY.md`. A repo that inherits no default and sets neither auto nor none also resolves to `manual` if a complete `DEPLOY.md` exists at its root. | `manual` |
| No deploy | Sets `true`. After merge only release can remain. | `none` |

- Legacy `false` on a repo opts out of auto deploy and project default inheritance (resolving to `manual` if a complete `DEPLOY.md` exists, otherwise `unset`).
- Manual `DEPLOY.md` is a UTF-8 file at the repository root containing four flush-left `##` sections. The accepted headings are `Pre-deployment checks` or `部署前查什么`, `Deployment procedure` or `怎么部署`, `Verification` or `怎么验证`, and `Rollback` or `怎么回退`. Each section needs non-empty body text. Whitespace, HTML comments, and code fences alone do not count. Headings inside code fences are ignored. Legacy headings `上线前查什么` and `怎么上` remain valid.
- Unmatched repositories resolve to `unset`. Unrecognized syntax, `with` pointing to a missing repo or one without a deploy command, explicit `manual` missing `DEPLOY.md`, or unreadable/incomplete `DEPLOY.md` produce errors. The project is `no_deploy` only when every repository resolves to `none`.
- The project is fully automatic (`auto: true`) when its configuration has no errors, at least one deploy group runs a command, and every repository resolves to `run`, `with:<repo>`, or `none`.
- The step completion date is the latest branch completion date. A release uses the last required target's first covering version. Without a release, use the merge time for non-deploying or empty branches and the first containing deployment otherwise.

### Delivery

`deploy_scope` and `release` are independent project defaults. Each repository can override either field in full. Use the commands below to change them. Manual changes through `pg plan push` are rejected.

- `pg deploy mode set … [--local | --shared]` selects the marker store. The first setting for an unconfigured scope defaults to shared. Resetting an existing deploy method without specifying a scope preserves its marker format. `pg deploy mode show` includes each effective scope.
- With no scope key, keep writing and pushing `refs/tags/deploy/*`. Explicit `shared` writes `refs/pg/deploy/*` with create-only local updates and a remote lease requiring an absent ref. These refs stay out of tag listings but are readable by repository readers. A repository without remote main keeps the marker in the selected store locally.
- `local` writes only the machine's locked, atomically replaced `deploys.json`, keyed by repository. Switching imports known Git markers to retain completion dates. Never fetch, repush or publish deployment markers in local scope. Read all three stores together. In shared scope the board also uses refreshed mirror markers on the selected main.
- `pg release mode show` lists effective settings. `pg release mode set none|manual|auto [--repo <name or label>] [--command <command>]` selects a method. Only `auto` accepts and requires a nonblank command. Omission of `release` means `none`. `pg release mode template` prints an empty guide. Setting `manual` checks the [release guide](#release-command) for each repository adopting the setting. Configuration never runs the command. Auto-advance never publishes versions.
- `pg release target set <name> --prefix <tag_prefix> [--path <path>]… [--primary] [--repo <repo>]` replaces a named target or appends it. `pg release target rm <name> [--repo <repo>]` removes it. Omitting `targets` (also after removing the last explicit rule) means one whole-repository target with prefix `v`. A repository edit starts from the inherited settings.
- Each target has a unique `name` and literal `tag_prefix`, optional `paths` with check section syntax (including `!` exclusions) and optional boolean `primary`. Choose at most one primary per repository, defaulting to the first. Reject duplicate prefixes, a prefix followed by a digit in another prefix, and prefixes starting with `deploy/`.
- A formal tag ends in the entire suffix `[0-9]+(\.[0-9]+)*(\+[0-9A-Za-z.-]+)?` after the prefix. Ignore prereleases. Match changes against the merge's first parent. For each affected target find the first covering version along main, including annotated and externally created tags. The tagger time (commit time for lightweight tags) supplies `at`. A full match can skip deployment. For display, use tags in the shared checkout first, then missing tags from the refreshed mirror. Refresh neither writes checkout tags nor archives steps. Fetch version tags without force before archival. Archived steps stay terminal.
- `no_release` is true for disabled release, plan-only scope before merge, or no affected targets after merge. Steps expose `awaiting` (`deploy`, `release`, or null), `no_release`, and `releases` entries `{repo, target, primary, tag, version, at}` with normalized versions such as `v1.2`. A pending target has null tag, version and time.
- In `pg groups --layers`, project details include `no_release`, `release_auto` and `release_list` (same shape as `deploy_list`, with affected targets per step). Each list counts only steps awaiting that stage. The optional Release stage adds no waiting action. Delivered rows and all requirement details carry `version`, `releases` and `released_on`. For each target use its latest affected version, prefer the primary in repository order for display, then the first affected target. `pg project-data` includes `no_release` and `releases` grouped by version with associated steps.

#### Configuring Deploy Modes

- `pg deploy mode show [--config <path>]` is read-only and lists each repository's resolved deploy mode (and followed repo for `with`) in config order without fetching; exits 2 on config errors.
- `pg deploy mode set <auto|manual|none> [--repo <name or label>] [--local | --shared]` sets the mode for a single repository (taking precedence) or the project default when `--repo` is omitted.
- Setting a repository to `auto` takes `--command <cmd>` or `--with <repo>` (must target a repo with a command). Setting the project default to `auto` takes `--with <repo>` and optionally `--command <cmd>` for that repo in the same call (`--with` may be omitted in single-repo projects when `--command` is given). Empty/missing commands, self-following, missing/incomplete `DEPLOY.md`, or changes that orphan another repo's `with` exit 2 without modifying config. Unrelated preexisting errors can be fixed one by one.
- Setting `manual` validates the repos newly set to `manual` (for project default, only repos inheriting it). `pg deploy mode template` prints a four-section skeleton in the project language, falling back to the terminal language when the project language is unset.
- `pg deploy mode set` edits only relevant keys (writing explicit `repos` only when needed for an auto-discovered repo override). `pg init` defaults new projects to `none` (`deploy: true`) and hints how to change it.

#### Deploy Command

Deploy sessions run `pg deploy [--local | --shared] [--dry-run]`. The scope flags override all repositories for this invocation only, including with `--mark`. Config errors are reported per item with exit 2 and no deploys run. In a `no_deploy` project, no deployment runs. With release tracking, a normal invocation still checks for published versions and closes out completed steps. Neither `--mark` nor `--dry-run` archives steps when deployment is disabled.
- **Grouping**: a repo with a deploy command and all repos following it (`with`) form one deploy group (command repo first, followers in `repos` order); groups are ordered by their earliest repo in `repos`. Manual repos print `DEPLOY.md` and `--mark` instructions; unset repos prompt configuration; `none` repos are skipped. If no auto groups exist and the project still needs deploying or configuration, exits 2.
- **Selecting groups**: a group deploys when at least one repo in it has commits on main changing files since its latest reachable deployment marker. Never-deployed repos count as having changes. If no group has new commits, prints so and runs close-out only when release tracking is enabled.
- **Running a group**: acquires merge locks across the group's repos in `repos` order (same lock as [Merging](#merging); lock JSON writes `kind: "deploy"`, holder, PID, start time; waits with 1-minute progress lines and respects timeout; only actively held locks count as deploy locks; legacy locks without `kind` match holder prefixes `上线` or `打上线标记`). Inside the locks it pins each repo's main head and skips heads that already have a deploy tag. Shared scopes fetch Git markers and retry pending pushes for the configured namespace. When the group has new commits:
  - Fast-forwards each repo's shared checkout on main to its pinned head (exits 2 if off main, dirty, or non-fast-forward). Runs the command repo's shell command in its shared checkout (`{commit}` and `{root}` shell-quoted), logging to `deploy-logs/<repo>-<YYYYMMDD-HHMMSS>.log` with 1-minute progress lines. Runs even when only follower repos have new commits.
  - On exit 0, record a marker in the selected scope for each changed repository. Reuse markers for the same head in that store.
- **Marking**: deployment name `deploy/<YYYYMMDD-HHMM>Z` (UTC) on the pinned commit; if that minute's name already points to another commit, appends `-2`, `-3`, ... after `Z` (e.g. `deploy/20261117-1631Z-2`). On push collision, removes the attempted marker, re-fetches markers, and retries up to 3 times. Tags with `Z` parse as UTC; legacy tags without `Z` parse as UTC+8. Ordering breaks timestamp ties by suffix number (no suffix = 1).
- **Completion**: runs close-out (`pg plan tidy`), then prints each repo's deployed commit, marker, and how it deployed (or notes skipped with no new commits), followed by closed-out steps (separating merge-completed steps from deployed steps, including steps deployed previously and closed out now; branches deployed without closing a step are listed separately). If close-out fails, reports deployed branches against the plan.
- **Failure**: if the deploy command fails, tags nothing and skips close-out, prints the last 40 log lines (once), next steps (fix on main and rerun `pg deploy`, or follow the project's rollback procedure), and log path; exits 1. Earlier groups that already deployed keep their tags and are skipped on rerun. Fetch or tag-push errors exit 3; unmet preconditions exit 2. Close-out failures keep pushed tags, print close-out output plus instructions to rerun `pg plan tidy`, and return close-out's exit code.
- **`--mark <commit> [--repo <name or label>]`**: marks a manual deploy (also accepted for unset legacy repos; defaults to `repos[0]`). Exits immediately without tagging for `none` repos. Otherwise locks, verifies that `<commit>` exists on main (exits 2 if missing), reuses or creates a deployment marker according to the effective scope, then runs close-out and prints deployed steps. Remains accurate even if main advances during deploy.
- **`--dry-run`**: fetches from configured remotes without fetching tags, and prints pending commits per group, planned actions, steps to deploy, and already-completed steps pending close-out. It skips locking and tagging. Empty-tree merges are excluded from branches needing deploy. With `--mark`, reports whether a marker would be created.

#### Release Command

`pg release mode template` prints four empty sections in the project language, falling back to the terminal language. Save the completed guide as `RELEASE.md` in the repository root. Use the encoding, heading and body rules of `DEPLOY.md` with these headings.

| English | Simplified Chinese |
|---|---|
| Pre-release checks | 发布前查什么 |
| Build and verification | 打包与验收 |
| Release procedure | 怎么发 |
| Post-release verification | 发布后核对 |

Mixed languages and extra sections are valid. Missing or incomplete guides block `mode set manual` with exit 2. For an existing manual configuration, `mode show` and `status` report problems without invalidating the project. Automatic releases need no guide.

`pg release status [--json]` reads the plan and refreshes main and version tags. On refresh failure, use available local history with a warning and `stale: true`. Return `{repos: [{repo, mode, main, stale, guide_problems, targets}]}` for enabled repositories in configuration order. Each target includes the following fields.

- `target`, `primary`, `current` (normalized version), `tag` and `base` (commit). Use the last formal version in main history order whose commit is an ancestor of remote main. With no baseline the last three fields are null.
- `changed` requires a first-parent file change on the target paths after the baseline. Skip unchanged targets. `steps` lists the pending merges for this target as `{step, name, req, req_name, awaiting}`. Highlight steps still awaiting deployment. A version on a side branch can precede the merge that brings it in. Tag the merge on main to cover that step.
- `commits` counts path-matching non-merge commits, including direct and squashed work. `untyped` counts unrecognized subjects. Each `draft` item has `{type, scope, subject, breaking, commit, step, req}`, with empty type or scope when absent and null links without a matching `Step:` trailer. Order by breaking changes, features, fixes, then other changes. `breaking` lists subjects with a Conventional Commits `!` or a body line starting with `BREAKING CHANGE:` or `BREAKING-CHANGE:`.
- `bump` is null when unchanged, otherwise `major` for any breaking change, `minor` for any feature, else `patch`. Reverts do not cancel features. `next` suggests a bare three-part version, dropping build metadata and advancing only the minor component for a breaking change below 1.0. It is null without a bump or a three-part base. Check package manifests before choosing the actual version.

`pg release [--repo <repo>] [--dry-run]` runs one automatic repository. Select it explicitly if several repositories have releases enabled. Preview prints the command and inventory without a lock, log, publication or archival. Execution takes the merge lock, checks and fast-forwards the shared checkout as for deploy, and skips unchanged repositories. Run the configured shell command with shell-quoted `{commit}` and `{root}`, keeping output under `release-logs/`. Compare remote tags before and after, refreshing main to include any version commit. Require at least one new formal target tag on remote main. Report targets still missing a version and any uncommitted changes.

`pg release --mark <tag> [--target <name>] [--repo <repo>]` verifies an existing manual or automatic release. Match by prefix, require a repository for ambiguous matches and use `--target` only to check the match. Never create, push or overwrite a tag. Warn if the tag is off the first-parent chain. Repeating a valid mark succeeds even when nothing remains to archive.

Both paths verify peeled commits from `git ls-remote --tags origin` before `pg plan tidy`. Exclude unpushed and off-main versions from release close-out. Exit 0 on success, 1 for lock, execution, output-tag or archival failure, 2 for usage, configuration, checkout, conflicting tags or invalid marks, and 3 for Git or network failures. Only inventory and preview can fall back to stale data. A failed command skips archival even if it pushed tags. Verify those tags with `--mark` after checking the result. Retry failed archival with `pg plan tidy`.

### Read First

`read_first` maps the `plan`, `step`, `deploy`, and `release` session kinds to lists of paths relative to the project root. Paseo dispatch prompts and `pg brief` show a "Read before starting" line when the matching list has entries. Both expand `{plan_dir}` to the managed plan directory.

Paseo uses the dispatch action to select the list. Start, resume and reassign use `step`. Deploy and configure deployment use `deploy`. Planning and test health setup use `plan`.

`pg brief` strips the project prefix with `line_key` and matches the session name case-insensitively. Prefix matching ignores surrounding whitespace in the configured project name, including names saved before version 140.

- `plan` includes `planning` / `规划`, `review` / `复盘`, and `test health setup` / `配测试健康`. Project-wide and specialist planning titles follow [Sessions](#sessions).
- `deploy` includes `deploy` / `部署`, `deploy setup` / `配部署方式` and `release setup` / `配发布方式`. Legacy titles `上线` and `配上线方式` remain valid. Only actual deployment sessions contribute to deploy activity.
- `release` matches `release` / `发布`.
- `step` covers all other names and unnamed sessions.

### Merge Statistics

Recognize branch merges by the Git default, platform, and legacy subjects in `merge-subjects.json`. Tag, commit, and multi-branch subjects identify no single branch. Ignore plain main branch names and their remote-tracking forms for any remote. Main names include `main`, `master`, `HEAD`, and the project's `gated` branches. Strip the `origin/` prefix from recognized branches and keep other remote prefixes.

- **Step merges** come from main's first-parent history and cover registered steps, including standalone fixes and archived steps. Each branch belongs to one step. For each repository and branch, keep the latest non-empty merge by timestamp.
- Count one event per step once every registered branch has merged and at least one branch has a non-empty merge. An empty-tree merge (same tree as the first parent) satisfies branch completion. Use the latest non-empty merge among the step's branches as its event.
- `pg project-data` groups the shared events by local calendar day. `pg review` uses seven rolling 24-hour periods and the preceding seven for comparison. The review's merge wait and resync metrics use only the selected step events. Wait is the time from the branch tip (second parent) to the merge. A resync is a merge commit in the second parent's history outside the first parent's history.
- `pg review --json` includes `steps`, `cost`, `merges`, and `flow`. Each of `merges.week` and `merges.prev` gives `since`, `until` (exclusive), and `step_merges`. Each corresponding `flow` entry gives `n` (equal to `step_merges`), and when nonzero, `wait_med` and `wait_p75` in hours and `resync` as a percentage.

### Costs

The Costs section of `pg review` (`cost.py`) compares the past 7 days against the preceding 7 days using four metrics:
- **Cost per step merge** is total USD across the project's sessions divided by the step merge count in the same window (see [Merge Statistics](#merge-statistics)).
- **Coordination share**: fraction of spend from non-step sessions. Classification inspects the parent session log (excluding subagents): if the first record with `cwd` is outside the project root, project repos, and project worktree directories (`git worktree list` branch worktrees plus configured `worktrees` subdir), it does not belong to this project; if under a worktree directory or a `.claude/worktrees/` agent worktree, it is `step`; otherwise running `pg take` (command word `pg` with optional path/env prefix and subcommand `take`) makes it `step`; everything else (planning, deploy, project management, legacy lines) is `coord`. Legacy `pg start` does not mark a session as `step`. Subagent calls inherit their parent session's class.
- **Process share**: within `step` sessions, fraction of spend on process calls. A call counts as `process` if any emitted tool call runs a `pg` subcommand, runs `git` `merge`/`push`/`pull`/`fetch`/`rebase` (allowing `-C`, `-c`, or `--` flags before the subcommand), dispatches an `Agent`/`Task` subagent whose description or prompt mentions `review` or `审查`, or sends a message (`SendMessage`, or any `mcp__*` tool containing `send`). All calls inside a review subagent (initial prompt mentions `review` or `审查`) count as `process`. Calls without tool invocations inherit the previous call's class in the same log (defaulting to `build` for the first call). All other calls (reading, editing, testing, committing) are `build`.
- **Fix-commit share**: among commits landed on main in the past 7 days (brought in by first-parent merges or committed directly, excluding merge commits themselves), fraction that are follow-up fixes: Conventional Commit type `fix` with a `Step:` trailer matching a step that already merged a branch into main earlier in that 7-day window, where this commit was not part of that earlier merge. `fix` commits without `Step:` are counted separately (`no_step`) and excluded from `fixes`.
- **Pricing**: streams Claude Code session logs modified in the last two weeks under `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`, `<session>.jsonl` and `<session>/subagents/`). Each `type: assistant` record is deduplicated by `message.id` and dated by `timestamp`. Unit prices are USD per million tokens: `input`, `output`, `cache_read`, `cache_write_5m`, `cache_write_1h`, plus optional `long` (`above` prompt-token threshold = `input + cache_read + cache_write`, with tier unit prices). Matches exact model names or names followed by `-<8-digit-date>` or `[...]`; unmatched models report total `unpriced` tokens instead of estimating; `<synthetic>` is skipped. Undifferentiated cache writes use `cache_write_5m`. Project config `prices` overrides or adds whole model entries over the built-in price table.
- **Unreadable**: if the session log directory is missing, contains no recognizable records, or has no sessions for this project in a 7-day window, the first three metrics report unreadable with the reason while fix-commit share is still computed from Git. Other agents listed in `agents` (such as Codex) are noted as excluded when not yet integrated.

`cost.week` and `cost.prev` include `step_merges` and `per_step_merge` (USD, or `null` when spend or a denominator is unavailable).

### Real Information

Repositories that will be public configure `real_info` in local `local.json` (keyed by repository name, expanding `~` and `{root}`). Whole-repo scanning and push-to-main hooks share one parser (`parse.py`: `real_info_words`, `real_info_hits`):
- One literal term per line; blank lines and lines starting with `#` at column 0 are skipped; all other lines are matched verbatim (including leading/trailing spaces), not as regexes.
- Case-insensitive substring match for ASCII letters; multiple matches on one line are all reported in list order.
- On push to `gated` branches in configured repos, pre-push scans every newly added line of every commit being pushed (after the previous remote head; merges diffed against first parent) across all files before checking stamps. Commit-by-commit scanning catches secrets added in one commit and deleted in the next.
- Any hit immediately rejects the push regardless of check stamps or `PG_PUSH_REASON`, reporting file, line number, commit, and matched term (never printing the full list). Unreadable or empty configured lists also reject with an explanation.
- Pure moves are ignored: if the matched text in an added line appears verbatim in a deleted line of the push and that entire deleted line already existed in the old remote commit (even across two commits), it does not trigger; lines added and deleted within the same push still trigger.
- Added lines are identified from `@@` hunk line counts (handling content starting with `++ ` as `+++ ` and context lines alike); hooks pin diff options (no color, external diff, or textconv; binary as text; `GIT_DIFF_OPTS` cleared) so local Git config cannot bypass scanning.
- `real_info` takes effect only when `check` is configured. Filenames and commit messages are not scanned; branch pushes are not scanned (those commits are scanned when pushed to main).
- Whole-repo scan (`pg real-info <list>`): scans tracked files, skipping files containing NUL bytes (binary) and replacing invalid UTF-8 bytes; exits 2 if the list is unreadable or empty.

### Managed Plan Store

Data lives under `${PASEO_HOME:-~/.paseo}/plugin-data/projectgarden/`:

```text
projects.json                Local index, ignored projects, auto-adopt, time zone, hooks, and sync settings
projects.lock                Index write lock
plans/<dir>/                 Dedicated Git repository per project
  PLAN.md  requirements/  steps/  inbox/  ideas/  config.json
state/<dir>/                 Persistent local project state and logs
  local.json  events/  plan.lock  req-sessions.json
  refresh.*  land-*.lock  land-failed.json  paused.json  effort.jsonl  effort-since
  land-logs/  deploy-logs/  check-logs/  health.json  loc.json  test-duration.json
machine/                     Local cross-project state
  quota/  health-times/  health-machine  health-ratio/  models-log.jsonl
config/                      Local machine and model settings
  machine.json  models.json  models.<project-slug>.json  .models.lock
cache/                       Rebuildable data
  model-list.json  <dir>/<repo>.git  <dir>/wt-<repo>  <dir>/pg-health-*/
```

- `projects.json` has `version: 1` and indexes `projects` by project key, storing stable `dir`, primary checkout absolute path `root`, and `repos` (sub-repo key to absolute path). Both index and local state use atomic temp-file replacement.
- Onboarding trims whitespace from both ends of the display name. For a missing or blank name, use the trimmed primary checkout basename, then `project` if still empty.
- The board project slug (`id`) replaces each run outside Unicode word characters, dots and hyphens in the display name with one hyphen. Strip leading and trailing dots and hyphens, falling back to `project` for an empty result.
- For a new `<dir>`, apply the same rule to the primary checkout basename using only ASCII letters, digits, dots and hyphens. Limit the stem to 244 characters, strip trailing dots and hyphens again, then append a hyphen and the first 10 hex characters of the project key's SHA-256. Existing index entries keep their directory across renames and key changes, including directories starting with a hyphen.
- Project lookup resolves the primary checkout via `git --git-common-dir`. SCP-style SSH, `ssh://`, and HTTP(S) `origin` URLs normalize to `remote:<host>[:<port>]/<path>` (lowercase host without trailing dot, default protocol ports omitted, leading/trailing slashes and `.git` stripped, GitHub paths lowercased, credentials stripped). Other repositories use `local:<UUID>` stored in primary Git config `pg.projectid`. Lookup checks remote key and local key across primary and sub-repos, then real path of the primary checkout (updating the index if the key changed). `--project <key>` targets a project from outside a repo (optional `#subdir:...` Paseo suffix may be omitted).
- `config.json` stores syncable project config. `repos[].path` is relative to the primary checkout (first repo is `.`). When the project root differs from the primary repo, `project_dir` holds the relative path from primary repo to project root for resolving `{root}` and project docs. Claiming, merging, and deploying read config from `refs/pg/validated`.
- Local `local.json` stores sync target and status, `worktrees`, project-specific `ssh_fallback`, and `real_info` (repo name to list path). `{real_info}` in check commands expands to the current repo's list path; `{plan_dir}` in `read_first` expands to the managed plan store path.
- Local `req-sessions.json` stores `{"version":2,"reqs":{"<requirement>":{"<Paseo session ID>":{"at":<Unix seconds>}}}}`. A session that created the requirement has `created: true`. If it has only created the page, it also has `created_only: true`. Editing the page or writing one of its active step files clears `created_only`, including when the same commit creates the page. A version 2 record with `created_only: true` also proves creation. Version 1 stores a numeric `at` directly under each session ID without creation evidence.
- After installing a local plan commit and before remote sync, record the current Paseo session and its latest write time for each active requirement (outside `requirements/done/`) whose page changed or is named by `req` in a changed step file still present in `steps/`. A push without paths attributes all changed requirement pages and step files to the current session. Skip new associations when the session ID is absent or bound to a project branch. Keep entries through confirmation and prune them at close-out or deletion. Writers atomically replace the file under the plan lock. Readers can use the file without holding the lock. A failed record write prints a warning and preserves the plan command's outcome.
- `projects.json` stores global `ssh_fallback` and out-of-project `hook_repos` (installed via `pg hooks --all`, or alone via `pg hooks --extras`). An entry whose shared Git directory belongs to a repository of any local project follows that project entirely, and later entries for an already listed repository are ignored. Onboarding commands maintain the project list.
- `pg plan init [--root <dir>] [--name <name>] [--language en|zh] [--init-git]` onboards a project. `pg init` uses the current checkout and accepts `--hooks`. The first `pg req add` in an unonboarded Git repo also onboards it. Onboarding detects the default branch from `origin/HEAD`, then the current local branch (including unborn branches), then `main`. A different branch is committed as `gated: ["<branch>"]` to the validated plan config.
- Existing Git repositories are onboarded as they are. For a non-Git folder, `--init-git` is required and runs `git init -b main`. Folders containing only `.DS_Store` count as empty. Empty folders also get an empty initial commit when Git identity permits it. In all other cases the initialized repository has zero commits, and the original files stay unstaged. Reserve test-health setup until after the first commit.
- `pg detach` and `pg plan detach` remove this tool's hooks and the project from the local index, then remember it in `ignored_projects`. They keep `plans/<dir>` and `state/<dir>` by default. Re-onboarding restores the retained plan in place and clears the ignore entry, including if `origin` was added since detach. The `pg.projectid` in Git config stays available for local identity. On the next index write, registered projects with a newly normalizable `origin` get a `remote:…` key in place of `local:<UUID>`, preserving `dir`.
- Retained state stores the previous checkout path in `.detached`. Re-onboarding can recover the plan at the same path after `pg plan restore` clears the ignore entry, even when the remote key has changed.
- `pg detach --purge-data` also removes the project's local plan, state, cache and clean `pg`-owned worktrees. Dirty, locked or current worktrees are kept and reported. A protected checkout within a data directory can block the purge before the project is detached. Use `--dry-run` to preview and `--json` for the [cleanup schema](#inventory-and-cleanup-json). Both detach modes preserve third-party hooks and hooks in directories shared with another registered checkout.
- `ignored_projects` defaults to `[]`. An entry has an absolute canonical `root`, an optional `remote:` `key`, and an optional `dir` when a detached plan is retained. Match by normalized remote key first, then by canonical path. `pg plan ignore <path>` adds an entry. `pg plan restore <path>` removes the ignore entry. `pg plan ignored --json` emits `{"ignored_projects":[…]}`.
- `pg plan auto-adopt [on|off] [--json]` reads or writes the machine's `auto_adopt_git` setting, default `false`. JSON output is `{"auto_adopt_git":false}` or `{"auto_adopt_git":true}`. It is a setting for the Paseo client to act on newly discovered Git projects.
- Managed plan commits accept `PLAN.md`, `config.json`, `requirements/**/*.md`, `steps/**/*.md`, `inbox/<slug>.md`, `inbox/resolved/<slug>.md`, `ideas/<id>.md`, `ideas/order.txt`, and [plan attachments](#plan-attachments). Because anyone with write access to the sync ref can edit shared check, merge, and deploy commands, share sync refs only with trusted writers.

#### Upgrading Local Data

The default worktree location is `~/.cache/projectgarden/`. The project's local `worktrees` setting controls that location. Paseo dispatch preferences still live under `plugin-settings`.

#### Sync and Body Commands

| Command | Result |
|---|---|
| `pg plan path [--json]` | Absolute path to the plan repo; JSON returns `key`, `dir`, `plan`, `inbox`, `requirements`, `steps`, `config`, `state`, `local`, `events` |
| `pg plan status [--json]`, `pg plan sync show [--json]` | Read-only local sync status |
| `pg plan sync set <local\|origin\|URL> [--ref <ref>] [--confirm-private]` | Local-only by default. `origin` pushes `refs/pg/plan` to the primary repo's `origin`; a custom private remote URL also defaults to `refs/pg/plan` (overridable). Code-repo URLs and credentials are never copied into the plan repo |
| `pg plan sync default <on\|off>` | Machine-wide default (initially `off`). When `on`, defaults new projects confirmed as `private` to `origin` hidden ref |
| `pg plan push [<path> ...] [--why "<reason>"] [--replace-remote <full-sha>]` | Acquires plan lock, validates files, format, and protected fields, scans per target, commits named files (or all working-tree edits if omitted), and pushes per sync settings. `--replace-remote` replaces the exact remote SHA after backing it up locally |
| `pg plan pull [--use-remote]` | Acquires plan lock, fetches target ref, and merges safely into local (`--use-remote` backs up local first) |
| `pg req show <slug> [--json\|--body]`, `pg step show <slug> --body` | Prints the complete Markdown file including frontmatter. Use `--body` for raw Markdown. The default requirement output includes its attachment summary when present |
| `pg req body <slug> [--file <path>]`, `pg step body <slug> [--file <path>]` | Replaces body from file or stdin while preserving frontmatter; validates, commits, and syncs like structured write commands |

- Paths passed to `pg plan push` may be relative to the plan repo or absolute paths inside it. When paths are given, only those files' working-tree contents are overlaid onto HEAD for validation and commit, leaving other uncommitted files and staged index entries intact.
- Structured writes, including `pg plan tidy`, and synchronization during writes, `pg plan pull`, and `pg refresh` preserve drafts outside the paths they need to change. A local write that would touch an unstaged, staged, untracked, or ignored draft reports the affected paths and exits 2.
- `pg plan pull --use-remote` requires a clean plan repository. `pg plan push` without paths, including with `--replace-remote`, selects the entire worktree. It refuses partially staged files and worktree changes made while preparing the commit.
- Hidden refs on `origin` are fetchable by anyone with read access to that repo. Visibility detection probes anonymous HTTP(S) Git discovery: readable refs -> `public`; auth challenge anonymously plus readable with authenticated Git -> `private`; otherwise `unknown`. HTTP(S) URLs are probed with credentials stripped; standard SSH URLs on known hosts convert to HTTPS for probing. Results, timestamps, and URLs are cached locally. `public` or `unknown` repos require explicit user confirmation before enabling `origin` sync (invalidated if the URL changes; confirmed public stays `public`). Setting a remote or pushing after a URL change verifies repository existence with a read-only Git check.
- `origin` mode scans for secrets and, if `real_info` is configured, real information (public or unconfirmed repos require a readable real-information list). Custom private remotes scan for secrets only and accept `--why` or `PG_PUSH_REASON` for false positives. Scans cover every newly added line of every outgoing commit, including lines deleted in later commits. Manual edits to protected fields are rejected against the last validated commit and cannot be bypassed by committing manually first.
- Write commands share `plan.lock` per project. Before pushing, `pg` fetches into `refs/remotes/sync/plan`, rebases in a temporary checkout, and pushes with `--force-with-lease` against the observed remote head, retrying on concurrent updates. Conflicts abort while keeping local commits and recording conflict files. With unrelated histories, an empty skeleton adopts remote history while two populated histories stop and preserve both sides. Choosing one side explicitly saves the other under `refs/pg/backup/<sha>` (stopping if the target remote SHA moved). Server ref rejections keep local commits, report the remote error, and suggest switching targets.
- If applying remote changes would touch a local draft, `pg` keeps the local commits and drafts and reports pending sync with the affected paths (`plan_sync.conflict` is false and `conflict_files` is empty). Use `pg plan push <path> …` on those files to commit the drafts and retry integration. Structured writes that saved locally exit 0 in this case, and explicit push or pull exits 3.
- When the remote is unreachable, local commits are kept and pushed on the next write, `pg plan push`, or `pg refresh`. Structured writes that saved locally exit 0 with a pending-sync notice; explicit push/pull failures, conflicts, or remote rejections exit 3. Usage, format, protected-field, scan, or sandbox-access errors exit 2 (sandbox errors explain whether read or write was blocked and advise rerunning outside the sandbox or adding `plugin-data/projectgarden/` to writable directories).
- `pg plan status --json` and `pg groups --layers` emit `plan_sync` with `mode` (`local`, `origin`, `custom`), `ref`, `url` (credential-stripped custom URL), `visibility` (`public`, `private`, `unknown`), `visibility_confirmed`, `private_default`, `pending_commits` (computed live from local vs tracking ref), `remote_head`, `conflict`, `conflict_files`, `last_synced_at`, and `last_error` (`null` when absent), plus project `key`, `root`, `name`, and template `language`. Status reads never touch the network.

#### Plan Attachments

Formal attachments are regular files with Git mode `100644` at `assets/requirements/<req-slug>/<filename>` or `assets/steps/<step-slug>/<filename>`. They join the same commit and sync ref as plan text. Reads use the committed tree. Writes preserve bytes, and conflicting changes to the same binary file preserve both versions through the usual sync conflict and backup commands.

- A filename matches `[a-z0-9][a-z0-9._-]{0,79}`. Each file can use up to 5 MiB (5,242,880 bytes). Symbolic links, hard links, and deeper directories are rejected.
- Binary types are PNG (`.png`), JPEG (`.jpg`, `.jpeg`), WebP (`.webp`), GIF (`.gif`), and PDF (`.pdf`). Their headers begin with `89 50 4e 47`, `ff d8 ff`, `RIFF` with `WEBP` at byte offset 8, `GIF8`, and `%PDF-`, respectively. Sync skips binary attachments in text diff scans and permits sending them to a confirmed private destination.
- Text types are `.svg`, `.html`, `.txt`, `.md`, `.json`, `.csv`, `.yaml`, and `.yml`. They must be UTF-8 without NUL and take the plan's normal secret and real-information scans.
- In a requirement or step body, use an inline link or image with the exact plan-root-relative path, such as `![Login](assets/requirements/account/screen.png)`. The same path works in `done/`. References in fenced code blocks and inline code are ignored. The title of a removal placeholder such as `[Login](#attachment-removed "assets/requirements/account/screen.png")` preserves the path for history lookup.

Plan checks and writes apply the following errors, all at level `red`. Type and size checks apply to current paths and metadata. Content checks read newly added or changed blobs.

| Code | Condition |
|---|---|
| `attachment-missing` | An active or archived requirement or step refers to a missing path. The finding's `path` is the document and `attachment` is the target |
| `attachment-orphan` | The file has no active or archived owner (including aliases) and no references from requirement or step bodies |
| `attachment-type` | Bad path, mode, extension, binary header, or text encoding |
| `attachment-size` | File exceeds 5 MiB |

Use these commands with `assets/…` paths or, where applicable, `draft:requirements/<slug>/<filename>` and `draft:steps/<slug>/<filename>` paths.

| Command | Result |
|---|---|
| `pg attach add (--req <req>\|--step <step>) <file> … [--name <filename>] [--replace] [--why <reason>]` | Store files in one commit and sync. Use `--name` with one file, and `--replace` to overwrite an existing attachment |
| `pg attach list [--req <req>\|--step <step>] [--drafts] [--json]` | List formal attachments or local drafts. Project-wide JSON has `attachments` and integer `total_bytes`. A requirement filter returns `attachments`. A step filter returns `attachments` and `req_attachments`, with each an array |
| `pg attach show <path> … [--json] [--out <file\|->]` | JSON returns one row per input in order. A found row has the metadata below, `found: true`, and `referenced_by` (plan-relative document paths). An absent row has only `path` and `found: false` and exits 0. `--out` needs one path and writes exact bytes. Use `--out -` by itself for raw stdout |
| `pg attach path <path>` | Print the local absolute path. A missing attachment exits 1. For a modified worktree file, use `pg attach show --out` to read the committed bytes |
| `pg attach rm <path> … [--clean-refs] [--dry-run] [--why <reason>]` | Delete in one ordinary commit. Archived references become placeholders. Active references block deletion unless `--clean-refs` rewrites them too |
| `pg attach draft add (--req <req>\|--step <step>) <file> … [--name <filename>]` | Copy files to `state/<project-dir>/draft-attachments/requirements\|steps/<slug>/`. The owner may still be unregistered. Drafts use the same path and file rules and stay on this device |
| `pg attach draft list [--req <req>\|--step <step>] [--json]`, `pg attach draft rm <draft-path> …` | List or delete local drafts. List results have the same shape as `pg attach list --drafts` |
| `pg attach promote <draft-path> … [--name <filename>] [--keep]` | Commit to the registered owners, sync, and remove the drafts after success. `--keep` retains them. A retry can reuse an identical attachment |
| `pg attach compact (--dry-run\|--confirm) [--drop-backups]` | Preview or explicitly confirm [plan history compaction](#plan-history-compaction) |

Attachment metadata consists of `path`, `name`, `owner_kind` (`req` or `step`), `owner` (directory slug), `kind` (`image` for PNG, JPEG, WebP, GIF and SVG, `mockup` for HTML, `file` otherwise), `mime` (the extension's media type), `size` (bytes), and `digest` (Git blob ID, identical for the same bytes in a draft and formal attachment).

The per-requirement and per-step records in `pg groups --layers` and `pg req show --json` expose their own `attachments`. `pg step-data` and `pg step show --json` also expose `req_attachments` for the parent requirement. These outputs omit empty fields. The human-readable `pg req show`, `pg step show`, and `pg brief` for a named or linked step list related attachment paths, byte counts and the read command. The sandbox classifies `attach list`, `attach show`, `attach path`, `attach draft list` and `attach compact --dry-run` as read-only plan commands.

`pg req rm` and `pg step rm` delete attachments belonging to the removed objects unless they still have a reference from another active object. Remaining archived references to deleted files become placeholders. Both `pg req rm --preview --json` and `pg step rm --preview --json` include `attachments: {removed, kept, placeholders}` when attachments are affected. `removed` lists file paths, `kept` contains `{path, referenced_by}` rows listing the surviving active documents, and `placeholders` lists the archived documents to update. A file retained after owner removal still needs a reference. `pg detach --purge-data` and `pg uninstall --purge-data` remove local drafts with the rest of the project data. The full `pg review` report shows a cleanup reminder once the current attachment tree reaches 100 MiB.

##### Plan History Compaction

`pg attach compact --dry-run` previews the historical attachment entries that can be removed. Confirmation takes the plan lock and requires a clean worktree, a validated head, unsigned linear history, and a matching remote head if sync is enabled. Compaction removes historical attachment entries whose blob IDs are absent from the current attachment tree. It leaves the current tree and the unaffected history prefix intact and preserves the rewritten commits' authors, committers, times, and messages.

An empty marker commit carries `Compacted-From: <old full head ID>`. With sync enabled, `pg` replaces the exact old ref using a lease, then atomically advances local HEAD and the validated ref. Other devices recognize the marker and replay only unpublished commits after their last incorporated remote history (`synced_head` in local state). A device without that state can use the old head in the marker if the old head is an ancestor of its local head. Other divergences use the ordinary conflict flow.

Local Git garbage collection reclaims unreachable objects and the command reports the before and after sizes of `.git`. Existing `refs/pg/backup/*` may keep old objects reachable. Pass `--drop-backups` with `--confirm` to remove those backup refs. The Git server manages garbage collection for its own repository.

### Local Time Zone and Project Language

- `pg timezone set <IANA|system>` updates `timezone` in local `projects.json`. Named zones are validated with `zoneinfo.ZoneInfo`; `system` stores `""` (omitted also follows the system).
- Display timestamps and calendar-day cutoffs resolve in order: `PG_TZ`, `projects.json.timezone`, local system time zone (`TZ` or OS default). `pg timezone show --json` and top-level `timezone` in `pg groups --layers` return `{configured, effective}` (`configured` is `null` when following system; `effective` is an IANA name or current UTC offset if the OS exposes only an offset).
- Plan frontmatter dates (`done`, `confirmed`, `triaged_on`) store the calendar date at write time. Deploy tags are shared across machines and always parsed from the tag name.
- Managed `config.json` `language` is `"en"` or `"zh"`. `pg init` and `pg plan init` accept `--language en|zh`; when omitted, auto-selects from `PG_LANG`, `LC_ALL`, `LC_MESSAGES`, `LANG`, defaulting to `en` (matching the first language subtag case-insensitively). Templates for requirements and inbox items prefer project `language` before falling back to the environment. Both English and Chinese plan files are always readable.

### Plan Layout

CLI commands and the board share `layout` for parsing and validating plans and deriving requirement and step states. See the sample in `fixtures/layout/sample/`.
- **Files** include `PLAN.md`, `requirements/<slug>.md`, `requirements/done/<slug>.md`, `steps/<slug>.md`, `steps/done/<slug>.md`, `inbox/<slug>.md`, `inbox/resolved/<slug>.md`, `ideas/<id>.md`, and `ideas/order.txt` in the managed plan store (`pg plan path`). In-repository plans use the same idea paths.
- **Short names** match `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` and have a maximum length of 40. Requirements, steps, inbox items, and ideas each have their own namespace. Active and archived files of the same kind share a namespace.
- **Frontmatter properties**: first line `---` through the next `---`; one `key: value` per line where `key` is lowercase letters and underscores and `value` is a string or `[a, b]` list; values and list items may be quoted with matching `"` or `'` (allowing commas and colons; no escaping). Indented lines, comments, empty values, unclosed lists/quotes, and empty list items each report `props-line`. Writing a scalar for a list key reports `bad-<key>`; `[]` counts as empty/omitted.
- **Requirement page**: keys `name` (required, matches filename), `title` (required, see title rules), `from` (required, `owner` or `session`), `who`, `confirmed` (`YYYY-MM-DD`, real calendar date), `confirmed_with` (required iff `confirmed` is present), `aliases`, and `from_idea` (optional source idea IDs on `from: owner` pages, either one short name or a list of distinct short names). Body must contain exactly five level-2 headings in the order below, using one language throughout the page, with only whitespace before the first heading and non-empty body text in each section. English headings match case-insensitively.
- **Step file**: keys `name` (required, matches filename), `title` (required, see title rules), exactly one of `req` (requirement short name) or `kind` (`fix` or `candidate`), `repos`, `branches` (`<label>:<branch>`), `scope`, `after`, `difficulty` (`easy`, `medium`, `hard`), `types` (unique values from `frontend`, `backend`, `architecture`, `docs`, `ops`, primary first), `hits` (unique question numbers 1–4), `aliases`, `done` (required inside `steps/done/`, forbidden outside). `difficulty` and `hits` must appear together. Non-empty `hits` requires `hard` and empty `hits` requires `medium` or `easy`. The first body paragraph holds the intent. It must be non-empty with weight ≤ 360, measured through the first blank line or heading, joining lines with a space except between two wide characters.
- **Candidate triage** uses three optional properties on `kind: candidate` steps. Write all three together with `pg step triage`. `triaged_on` is a calendar date (`YYYY-MM-DD`), `triage_suggestion` is `promote` or `fix`, and `triage_reason` is one nonempty line. Plan readers and `pg plan check` also accept historical `triage_suggestion: delete` records. Candidates without a record need triage. Candidates with a record need a decision.
- **Idea file** has two required properties, `name` (the ID, matching the filename) and `created_at` (the registration time, in the same format as inbox `resolved_at`). Normalize CRLF and CR to LF and trim the body's outer whitespace. The result must be nonempty and at most 500 Unicode characters, counting each LF as one character. Preserve internal lines and blank lines.
- **Idea order** is stored in the optional `ideas/order.txt`, one idea ID per line, from top to bottom. The first occurrence of an ID takes precedence. Ignore IDs whose idea files are gone. Ideas absent from the file appear above those listed, with newest first by registration time and descending ID sequence for ties.

| `section_id` | Chinese requirement heading | English requirement heading |
|---|---|---|
| `original` | 原始需求 | Original |
| `goal` | 需求目标 | Goal |
| `non_goals` | 不做范围 | Non-Goals |
| `acceptance` | 验收标准 | Acceptance Criteria |
| `approach` | 技术路线 | Approach |

- **Open questions**: extracted from a level-3 heading `待确认事项` or `Questions for Owner` under any section, or from a line inside `goal` starting with that phrase (optionally bolded) followed by a half-width or full-width colon, running from after the colon to the end of the section. Headings and labels inside fenced code blocks are ignored.
- **Step sections**: matched by full level-2 heading: `验收标准` / `Acceptance Criteria` -> `acceptance`, `参考资料` / `References` -> `references`, `边界` / `Boundaries` -> `boundaries`. Other headings keep their raw title with `section_id: null`.
- **Title rules** (requirements and steps): at least 2 non-whitespace characters and total weight ≤ 60, where Unicode East Asian Width `W` or `F` characters count 3 and all other characters count 1.
- **Prerequisite steps (`after`)**: optional list of step short names in this project in declaration order (may reference same requirement, cross-requirement, standalone fixes, or `steps/done/`). Legacy aliases are normalized to short names on read and write; `[]` equals omitted. Dependent steps are derived by machine.
- **Registered branches**: one branch named `name` per repository in `repos` (default primary repo), with any repo listed in `branches` using its explicit branch instead; ordered by `repos`, then `branches`.
- **`PLAN.md`** holds one order for active requirements. It permits an optional leading `# PLAN` and at most one `## Open` section. Each item line is `<n>. \`<req-slug>\`` plus an optional human-readable title. Other or duplicate sections report `plan-section`, and invalid item lines report `plan-line`. Duplicate requirements report `plan-dup`, and names absent from active `requirements/` report `plan-no-req`. Unlisted active requirements follow the listed ones in short-name order.
- **Project-wide checks**: per-file issues carry their path; missing step requirement reports `no-req` (`done/` requirements count); duplicate short names report `dup-name`; collisions among any step's `name`, `aliases`, and `branches` report `name-clash`; duplicate requirement titles or step `title`/`aliases` collisions report `title-clash`. Both sides of a collision are reported.

| Code | Condition |
|---|---|
| `no-props` | First line is not `---` (stops further checks) |
| `props-unclosed` | No closing `---` (stops further checks) |
| `props-line` | Unparseable frontmatter line |
| `dup-key` | Duplicate frontmatter key |
| `unknown-key` | Unrecognized key (status never belongs in frontmatter) |
| `missing-<key>` | Missing required key (`missing-intent` when step has no intent) |
| `bad-<key>` | Invalid value (`bad-name` for invalid short-name format) |
| `bad-after` | `after` is not a valid list, contains empty/invalid entries, or has duplicates |
| `after-missing` | Prerequisite short name or legacy alias does not exist in this project |
| `after-self` | Prerequisite references the step itself |
| `after-cycle` | Prerequisite cycle (reported on every step in the cycle) |
| `name-not-file` | `name` does not match the filename |
| `bad-sections` | Invalid requirement or inbox headings, order, or leading content |
| `mixed-sections` | Recognized requirement or inbox headings mix languages |
| `empty-section` | Empty requirement section, inbox request, or explicit inbox response |
| `bad-blocks` | Inbox `blocks` is not a list of unique valid short names |
| `bad-created`, `missing-created` | Invalid or absent inbox date |
| `bad-created_at` | Invalid registration timestamp on an idea or inbox item |
| `missing-created_at` | Absent idea registration timestamp |
| `idea-text` | Normalized idea body is empty or exceeds 500 characters |
| `idea-order-line` | A line in `ideas/order.txt` is an invalid short name |
| `bad-from_idea` | Source idea IDs contain an invalid or duplicate short name or appear on a requirement from a session |
| `bad-resolved_at`, `missing-resolved_at` | Invalid or absent resolution timestamp, or a timestamp present on a pending item |
| `bad-prompt_sha`, `missing-prompt_sha` | Invalid or absent request digest, or a digest present on a pending item |
| `stale-response` | The request in a resolved file differs from its recorded digest |
| `missing-response` | A resolved plain-text `ask` lacks a response heading |
| `bad-questions` | A request with a `pg-questions` fence has invalid content or belongs to a `todo` |
| `bad-answers` | A resolved question card lacks a valid `pg-answers` response |
| `dup-name` | The same short name occurs twice in one namespace. Both paths are reported |
| `inbox-blocks` | A referenced requirement or step is absent. Archived files still count |
| `hand-resolved` | A manual plan write added, changed, moved, or removed a resolved file |
| `hand-triage` | A manual plan write added, edited, or removed a candidate triage record |
| `bad-triage` | A candidate triage record is incomplete or contains an invalid date, suggestion, or reason |
| `bad-triage-kind` | A step with triage properties lacks `kind: candidate` |
| `req-or-kind` | Step sets both `req` and `kind`, or neither |
| `hits-difficulty` | `hits` disagrees with `difficulty` |
| `long-intent` | Step intent weight exceeds 360 |

- **Step cells**: `needs-details`, `ready`, `in-progress`, `merged`, `deployed`, `live`. Omit `deployed` unless both optional stages apply. Omit `merged` too when neither applies. The terminal label is Released when publishing, otherwise Deployed when deploying and Completed on merge. Candidates remain outside the track. First match wins.
  1. `live`: in `steps/done/`, or every registered branch is `live`.
  2. Once every branch has merged, use `merged` if any branch awaits deployment, else `deployed` if any branch is in that state, else `merged` awaiting release.
  3. `in-progress`: `claimed`, or at least one registered branch exists (`open`, `merged`, `deployed` or `live`).
  4. `candidate`: `kind: candidate` without start facts.
  5. `needs-details`: any of `scope`, `difficulty`, or `types` is missing.
  6. `ready`: `scope`, `difficulty`, and `types` are present.

  Requirement confirmation controls claiming through the `clarify` blocker. Positions in `PLAN.md` control ordering.
- **In-progress markers**: applied only to `in-progress` steps; first matching rule wins (branch facts consider `open` branches only):
  1. `action-needed`: a pending inbox item blocks this step or its requirement, or its session has been `waiting` for less than 24 hours.
  2. `stopped-unmerged`: the facts contain a `stopped` report.
  3. `merge-failed`: an open branch has `land_failed == head`.
  4. `session-idle` if a matched session is inactive (including a wait of at least 24 hours or a linked errored session). Use `paused` when there is no matched session. An unheld step with an active pause record matching the current branch head ignores an old same-named session.
  5. `merging`: an open branch has `merging: true`.
  6. `in-review`: an open branch has `checked` and `touches_review` without `reviewed`.
  7. `developing`: all other cases.

- A stopped-unmerged report requires a claimed Started step with an open branch, no current-head pause, and no merge in progress. Use explicit session bindings and worktree matches when available, falling back to name matches. Busy sessions (including running background work), pending approvals, and unreadable bound session sources suppress the report. Idle, closed, and missing sessions qualify when the latest known activity is **more than 600 seconds (10 minutes)** old. Use the latest runtime activity, archive time, or matching event, taking the most recent claim time as a lower bound. With only a worktree and no activity or claim timestamp, use its creation time, or modification time if the filesystem lacks creation time. This is a read-only reminder. The claim and the existing resume and reassignment rules still apply.
- **Requirement states**: `live` if in `requirements/done/` or if it has steps and all are `live`; `to-clarify` if lacking `confirmed`; `in-development` if at least one step has reached `in-progress` or later; otherwise `clarified` (including confirmed requirements with no steps yet).

#### Inbox Files and Commands

Each item is one Markdown file. The pending file lives at `inbox/<slug>.md`. Resolving it moves it to `inbox/resolved/<slug>.md`. Empty inboxes need no placeholder files.

| Property | Requirement |
|---|---|
| `name` | Required short name matching the filename |
| `kind` | Required. `ask` requests a written answer or decision, `todo` requires the Owner to do something in person |
| `blocks` | Optional list of requirement or step short names. `[]` is equivalent to omission |
| `created` | Required calendar date, `YYYY-MM-DD` in the effective local time zone |
| `created_at` | Optional registration timestamp in the same format as `resolved_at`. `pg inbox add` writes both registration fields from one local time sample. `respond`, `done`, `edit`, and `reopen` preserve the timestamp or its omission |
| `resolved_at` | Required on resolved items only. Time to the second with offset, e.g. `2026-12-01T14:03:22+08:00` or its equivalent in UTC with `Z` |
| `prompt_sha` | Required on resolved items only. First 12 lowercase hexadecimal digits of SHA-1 over the normalized request encoded as UTF-8 |

| Slot | English heading | Chinese heading |
|---|---|---|
| `prompt` | `## Request` | `## 事项` |
| `response` | `## Response` | `## 答复` |

- Use only whitespace before the request heading. The request must contain text. Inside the request, use level-three headings for subsections and close code fences. Level-two headings inside a closed fence count as text.
- A pending item contains only the request heading and body. A resolved `ask` requires a nonempty response. A resolved `todo` with no note omits the response heading.
- The response runs through the end of the file, including further headings and unclosed fences. Normalize CRLF and CR to LF and remove blank lines at the beginning and end of each body. Preserve the text of every retained line.
- English headings match case-insensitively. The file uses one heading language. `add` uses project `language`. Resolving, editing, and reopening preserve the language of the request. Before writing, the command parses its output and verifies that both bodies read back unchanged.
- Pending items sort by `created` ascending. Within a day, items without `created_at` come first in short-name order. Items with `created_at` follow in Unix-second order, with ties broken by short name. Resolved items sort by resolution time descending, then short name. `rev` is the first 12 lowercase hexadecimal digits of SHA-1 over the full file encoded as UTF-8.

##### Question cards

- A top-level fence with the info string `pg-questions` reserves the request for a question card. The whole normalized request must be one such fence with a JSON object inside and the item must be an `ask`. A resolved card's entire normalized response is one `pg-answers` fence. A plain-text item's response stays Markdown, including any fences. Compute `prompt_sha` over the normalized request as stored, including the fences and JSON formatting. Reopening a card retains that request verbatim.
- The card has `title`, optional `detail` for card-wide context, and a nonempty `questions` array. Each question has `id`, `title`, optional `detail`, and `kind` (`single`, `multi`, or `text`). Choice questions require a nonempty `options` array. Open questions may omit `options` or use `[]`. Each option has `label`, optional boolean `recommended`, and optional `reason`. IDs are unique within the card and option labels within their question. At most one option per `single` question has `recommended: true`.
- The reply has `answers` (an array) and optional `note`. Each answer has `id`, optional `choices` (an array of option labels), and optional `note`. Answer IDs must belong to the card and may appear once. Choices must be distinct labels from that question. `single` allows at most one choice and `text` allows none. At least one answer needs a choice or a note, or the reply needs an overall note. A partial reply is valid.
- Reject duplicate JSON keys, unknown fields, incorrect types, and invalid Unicode text. Titles, details, IDs, labels, reasons, and each choice are nonempty strings. Notes may be empty. CLI writes trim each string with JavaScript `String.prototype.trim` semantics, omit empty notes and choice arrays in replies, and discard answers with neither. On-disk strings must already be trimmed. CLI writes use three backticks and two-space-indented JSON in the field order above.

| Command | Result |
|---|---|
| `pg inbox add <slug> --kind <ask\|todo> [--blocks <slug,slug>]` | Register a pending item. The caller selects an unused short name |
| `pg inbox add <slug> --kind ask [--blocks <slug,slug>] --questions <path\|->` | Register a question card. Read card JSON from a UTF-8 file or stdin (`-`) |
| `pg inbox list [--pending \| --resolved] [--json]` | List pending first, then resolved. Text output includes each revision and the card title or first line of the plain request |
| `pg inbox show <slug> [--json]` | Show the full Markdown or readable question card and its revision. `--json` emits the item object |
| `pg inbox respond <slug> [--rev <revision>] [--answers <path\|->]` | Save the required response to an `ask` and move it to resolved |
| `pg inbox done <slug> [--rev <revision>]` | Mark a `todo` done with an optional note and move it to resolved |
| `pg inbox edit <slug> [--rev <revision>] [--answers <path\|->]` | Replace the response or note in place and update `resolved_at` |
| `pg inbox reopen <slug> [--rev <revision>]` | Move an item back to pending and clear the resolution fields and response |
| `pg inbox rm <slug> (--rev <revision> \| --why "<reason>")` | Remove a resolved item with its current revision, or cancel a pending item with a reason recorded in the commit |

- `add`, `respond`, `done` and `edit` accept one-line `--text "<line>"`, `--file <path>`, or stdin for full Markdown. With terminal stdin and neither option, `done` records no note and the other commands report how to provide text.
- `--answers` reads reply JSON from a UTF-8 file or stdin (`-`) for a question card. `--questions` and `--answers` each exclude `--text` and `--file`. A plain-text `respond` or `edit` on a card saves the supplied text as the overall `note` with `answers: []`.
- Each write uses the managed plan lock and one commit. `--rev` rejects a stale view when supplied. Use `pg plan push <path>` for hand edits to pending files. The resolved directory is protected against hand writes, including additions and deletions. Validation also catches a stale request digest or duplicate short name left by a Git rebase.
- `pg brief` shows related outcomes in step sessions and all outcomes in planning and fixed-role sessions. `pg take` and `pg start` print the related outcomes when the step is claimed. Text `pg status` and `pg review` list all outcomes and revisions for planning. The full request and response are quoted line by line. Card content is rendered in the file's heading language with context, numbered questions, recommendations, selected answers, and notes.

#### Whether a Step Needs Deploying

A step's `no_deploy` follows the first matching rule:
1. All branches belong to `deploy_role == 'none'` repositories -> `true`.
2. Any branch in another repository is merged and changed code-repository files (including docs, skills, and config) -> `false`.
3. All branches in other repositories are merged and all are empty-tree merges -> `true`.
4. No branch in other repositories is merged yet, and `scope` is non-empty with every entry being a plan file path recognized by [Plan Layout](#plan-layout) (using primary-repo path syntax) -> `true`.
5. Otherwise -> `false`.

Git determines branch states and dates; plan-only scope affects step detail display before merge only. Empty-tree merges reach `done` directly, never enter the deploy queue, and never trigger project deploy prompts. Prerequisite unlocking always depends on merging into main.

### Grouping

`pg groups` reads all projects in the local index (`--config <path>` or `PG_CONFIG` scopes to one project) using local Git refs, layout, sessions, and inbox items, deriving step cells, markers, and requirement states. Outputs JSON to stdout:
- `rows` holds timeline rows filterable by `project`. `projects` follows local index order, giving `id` (project slug), `name`, and `nonurgent` count (or `error` and `nonurgent: null` if unreadable).
- Each row provides `project`, `kind` (`requirement`, `fix`, `deploy`, `configure`), `stage`, `status_code`, and `action`. Requirement rows carry `title`, `req`, and `nonurgent`. Deploy and configure rows use the project name as `title`. Each unfinished requirement has one row, and each project's standalone fixes share one row. Candidates and ideas appear in `project_details[].candidates` and `project_details[].ideas` respectively.

| `stage` | Rows |
|---|---|
| `null` | Project configuration (`kind: "configure"`) |
| `promote` | Unconfirmed requirements (`to-clarify`) and confirmed requirements with no steps |
| `develop` | Confirmed requirements and unfinished standalone fixes with an unmerged step |
| `deploy` | Project deployment and fully merged groups with at least one step awaiting deployment |
| `release` | Fully merged groups with no pending deployment and at least one step awaiting release |
| `deliver` | Completed requirements and standalone fixes from today or the preceding six days in the effective time zone, with `completed` set to the last step's completion date |

- Sort rows in the table's stage order. In `promote`, requirements awaiting clarification come first, followed by confirmed requirements with no steps. Each group keeps plan order. In `deploy`, project deployment rows come first. Within a stage, waiting rows come before the others and follow the action order below. Other unfinished rows keep plan order, with project index order across projects. `deliver` sorts by `completed`, newest first. Completed items without an eligible date are omitted.
- `action` is `null` when no action applies, otherwise `{id, ...params}` where `step`/`req` are short names, `session` is the known session name (or `null`), `session_id` identifies the session to open, and inbox actions carry `inbox` (short name) and `rev`.

| Waiting condition | When | Action `id` & parameters |
|---|---|---|
| Clarify requirement | Requirement is unfinished and unconfirmed | `clarify`: `req` |
| Reply to session | An `in-progress` step's session is waiting on a question, or a standalone deploy session awaits approval/reply | `reply`: `session`, `session_id`, plus `step` when step-scoped |
| Needs response | A pending `ask` blocks an `in-progress` or `ready` step | `inbox-respond`: `inbox`, `rev` |
| Your to-do | A pending `todo` blocks an `in-progress` or `ready` step | `inbox-done`: `inbox`, `rev` |
| Reassign step | An `in-progress` step has a current-head `merge-failed` record or its latest session event is `error` with no active session handling it (ignored if any open branch has an active pause at or after the error timestamp) | `reassign`: `step`, `branches` |
| Stopped without merging | An `in-progress` step has a `stopped` report | `stopped-unmerged` with `step`, `session`, and `session_id` when a linked Paseo session can be opened |
| Deploy | Deploy modes are valid, an auto/manual repo has merged branches awaiting deploy, and no deploy is running or waiting for reply | `deploy` |
| Configure | Any repo has `unset` deploy mode or a deploy config error | `configure` |

- Requirement and fix rows include `waiting`, listing all matching waiting items in table order with `code`, `action`, and the parameters defined under [Language-Neutral Board Fields](#language-neutral-board-fields). Within each kind, pending inbox items follow the order in [Inbox Files and Commands](#inbox-files-and-commands) and steps sort by short name.
- Empty `waiting` is `[]`. Non-empty `waiting` sets `status_code: "waiting"` and `action` to the first item's action without changing `stage`. A step both blocked by an owner item and needing reassignment lists both. Waiting rows preserve project and plan order within ties.
- When deploy modes are valid and the project deploys, if a standalone deploy session has a pending Paseo approval or its latest event records a wait within 24 hours, emits a project-level `kind: "deploy"` row/waiting item with `reply` action (no `req` or `step`; `detail` holds the approval prompt or question text, or `""`).
- When no deploy reply is needed and either a standalone deploy session is running or any repo holds a deploy lock, prepends a `kind: "deploy"`, `status_code: "deploying"`, `action: null` row (with `session_id` when a Paseo deploy session is running), even if pending deploy branches are temporarily zero. Once the session stops and locks clear, projects with pending branches return to waiting for deploy.
- A pending item of either kind counts toward the project's `nonurgent` if it blocks no `in-progress` or `ready` step. Requirement and fix rows include matching `nonurgent_items` as inbox item objects. Requirement rows match items targeting the requirement or its steps. Fix rows match items explicitly referencing a fix. `resolved` entries never appear in `waiting` or `nonurgent_items`.
- Requirement and fix rows without waiting items take the first applicable row status in this order:
  1. `ready-to-resume` with the first step's `resume` action.
  2. `ready` with the first step's `start` action.
  3. `running` if any step is running.
  4. `session-idle` if any step has that marker.
  5. `paused` if any step is marked `paused`.
  6. `ready` if any Detailed step remains blocked.
  7. `needs-details` if any step needs details. Use the first available `detail` action or `null`.
  8. `merged` if any step is merged.
  9. `needs-details` with `{id: "detail", req}` for a requirement without a matching step status. For standalone work the fallback action is `null`.
- Step actions are selected in step short-name order and copied verbatim from the step evaluation. These rows always include `running_step` with the first running step in the same order (`{step, name}`) or `null`.

### Four-Layer Project Data

`pg groups --layers [--config <path>]` extends `pg groups` with `overview`, `project_details`, and local `timezone` (without `--layers`, emits only `projects` and `rows`). Both read local layout, refs, sessions, and events without fetching remotes or pruning records.

- Readable entries in top-level `projects[]` include `zero_commit` when `--layers` is set. It is true when `HEAD^{commit}` does not resolve in the primary checkout. `pg project-data` reports `test_health: "off"` for these projects to suppress the setup prompt.
- `overview.dates`: 14 calendar dates (`YYYY-MM-DD`) ending with today in the effective time zone, oldest first. Each project provides `id`, `name`, `daily_completed` (14 counts), `running_count`, and `running_steps` (`{step, name, req}`). `running_count` counts only steps with `state == "in-progress"` and session status `busy` (waiting and idle sessions excluded).
- Each step counts once on its completion date: `done` if closed out, otherwise when `live` the latest branch completion date across repos (merge date for non-deploying repos and empty-tree merges; first deploy date for deploy-only branches, final required version date for released branches). `last_completed` is the latest completion date `<= today` (may predate the 14-day window; `null` if none); `idle_days` is days elapsed since `last_completed` (or `null`).
- `overview.progress.total` counts steps under every requirement in the project, including completed and unlisted requirements. `overview.progress.done` counts steps in that set with `state: "live"`. Both counts exclude standalone fixes and candidates. `overview.progress.open_requirements` counts all unfinished requirements.
- `requirements_count` counts all requirements in the project so empty projects are distinguishable from projects with unsplit requirements.
- `overview.projects` and `overview.other_projects` sort by `waiting_count` descending, active running steps first, `last_completed` descending, then index order. Readable projects include boolean `deploying`. Projects with no waiting items, no running steps, and `deploying: false` fold into `other_projects`. Unreadable projects appear at the end of `projects` with `{id, name, error}` and have no `project_details` entry.
- `overview.waiting` lists all waiting items across projects in overview order (deploy/configure first per project, then Grouping waiting order), adding `project`, `req`, `step`, and `blocking_steps` (`null` where inapplicable). Each pending inbox item appears once per project with `blocking_steps` listing every `in-progress` or `ready` step it blocks (sorted by short name, including steps under a blocked requirement). `overview.waiting_count` is its length; per-project `waiting_count` counts that project's items (`deploying` excluded; waiting deploy reply counts as 1).
- `project_details` lists per-project `id`, `no_deploy`, `deploy_auto`, `deploy_list`, `unavailable_agents`, `requirements`, `fixes`, `candidates`, `ideas`, `nonurgent`, and `resolved`. Each requirement provides `req`, `title`, `state`, `from_idea` (list of source idea IDs, `[]` when absent), `auto` (`true` exactly when the requirement page's `confirmed_with` is `auto`, written by `pg req confirm --skill auto` after Auto-promote or Auto-clarify; the board marks such requirements AI-drafted), `progress` (`total`, `done`), `sections` (`{section_id, title, text}` in file order preserving Markdown), and `steps` (`step`, `name`, `req`, `state`, `mark`, `running`, `no_deploy`, `completed_on`, `blocked`, with `null` when absent).
- `project_details[].deploy_auto` is the project-wide `auto` boolean from [Deploy Modes](#deploy-modes).
- `project_details[].deploy_list` gives `{total, outside, outside_stages, groups}`. Projects with `no_deploy: true` have zero counts and empty lists.
  - A step qualifies when its `awaiting` is `deploy`. A partial multi-repository merge leaves the step in `in-progress`. The project-level deploy row and waiting item still follow [Grouping](#grouping).
  - Each group has `{req, title, stage, steps}` and contains at least one qualifying step. Requirement groups follow `requirements` order, followed by the miscellaneous fixes group with `req` and `title` both `null`. Each `steps` entry has `{step, name, req}` and entries are ordered by step short name.
  - A group's `stage` comes from the corresponding `kind: "requirement"` or `kind: "fix"` row. A group without a timeline row uses `deliver`.
  - `total` counts all qualifying steps. `outside` counts the qualifying steps in groups outside `deploy`. `outside_stages` lists those groups' distinct stages in timeline order (`promote`, `develop`, `deliver`).
- Each `project_details` entry includes `seats: {used, limit}` with the current number of claimed steps and the effective local parallel step limit, using the same queue values as `pg limit show --json` (`used` and `effective`).
- Each `project_details` entry includes `graph` with the full project [Step Dependency Graph](#step-dependency-graph).
- Every `StepRow` and `StepData` includes `claimed: boolean`. It is true for a Started step with a local worktree or a recorded session name on an unmerged branch, and false in the other stages.
- Each step also carries its available `action`:
  - `{id: "start", step, mode: "take", model}` for a Detailed step with no queue blockers.
  - `{id: "resume", step, model, branches, resume_kind}` for a resume candidate with no queue blockers or pending reassignment. `branches` lists open `{repo, branch}` pairs. `resume_kind` is `paused` when a pause record matches an open branch's current head and `orphan` otherwise. This kind is independent of `claimed`.
  - `{id: "detail", step}` for a step with the pre-start blocker `details`.
  - `null` for all other cases, including `session-idle`. The `model` is the primary recommendation from [Model Tables and Start Records](#model-tables-and-start-records) or `null`.
- For `ready` steps and Started steps marked `paused`, `blocked` takes the first blocker from `pg next --json` or `null`. A `candidate` has `blocked: null`.
- Every `StepRow` and `StepData` includes `blocker_codes: string[]`. For `ready` steps and Started steps marked `paused`, it lists distinct queue codes in first occurrence order (`clarify`, `after`, `overlap`, `unscoped`, `bad-scope`, `full`). An empty blocker list and all other states yield `[]`.
- `fixes` gives `{count, steps}` for all standalone steps with `kind: "fix"`, including every archived fix in `steps/done/`. The seven-day window for `deliver` applies to timeline `rows`.
- `candidates` gives `{count, steps}` for steps in `candidate` state. `ideas` gives `{count, items}`. Each item has `{id, text, created_at}`, with `created_at` in Unix seconds and the same order as `pg idea list`.
- `project_details[].candidate_triage` gives `{needs_triage, needs_decision}` alongside `candidates`. Each group is an array of `StepRow` entries in candidate list order. Each entry adds `triage`, which is `null` in `needs_triage` and `{on, suggestion, reason}` in `needs_decision`. Candidates in either group stay outside the owner action list.
- `nonurgent` gives `{count, items}` per project, including unattached items. `resolved` uses the same shape for all outcomes awaiting digestion.
- Each requirement and step row has a `resolved` array of short names in project resolved order. A step matches its own short name or its requirement. A requirement matches its own short name or any of its steps. Read the corresponding item objects from project `resolved.items`.
- Every `StepRow` and `StepData` includes `difficulty` (`"easy"`, `"medium"`, `"hard"`, or `null`), `types` (declaration order, `[]` if unset), and `hits` (list of 1–4, `[]` if none hit, `null` if unset).
- Every `StepRow` includes `waiting_after` (unmerged prerequisites in `after` order as `{step, name, req}`, `[]` if none). For a `ready` step, `clarify` takes precedence over the first `after` blocker.
- Every `StepRow` and `StepData` includes `paused_reason: string | null` and `paused_at: number | null` (Unix seconds of the newest active pause across open branches, or `null`).
- Every `StepRow` and `StepData` includes `overlapping_steps` (same item shape as `waiting_after`). For `ready` steps and Started steps marked `paused`, list the overlapping steps from the queue blockers in their given order. All other states yield `[]`.
- Every `StepRow` and `StepData` includes `detailed_by` (same shape): for `needs-details` steps, finds non-archived, non-`merged`, non-`live` steps anywhere in the project whose `scope` explicitly names `steps/<slug>.md` (exact match; `steps/` does not match), sorted by short name; `[]` otherwise.
- A `needs-details` step's `blocked` prefers unconfirmed requirements (`clarify`), then `detailed_by[0]` (`detailed-by`), `waiting_after[0]` (`after`), and missing fields (`details`).

Every `StepRow` includes `sessions`, and every project in `project_details` includes `deploy_sessions`. Clients map `running_steps` to `sessions` by project `id` and step slug. Example entry: `{"id":"sample-paseo","source":"paseo","provider":"claude","name":"Sample session","status":"busy","match":"binding"}`.
- `id`: native session ID; `source`: `paseo`, `claude`, or `codex`; `provider`: agent provider. Use `source: "paseo"` IDs to locate sessions and workspaces in client snapshots.
- `status` gives the composite value `busy`, `wait`, `idle`, `error`, or `closed`. Unarchived closed sessions stay linked. When the Paseo snapshot is unreadable, both lists return `[]` while legacy session status still derives from native adapters and events.
- `runtime_busy: true` appears on a Paseo link only when the paired native runtime supplies a busy override as defined under [Sessions](#sessions). The client can retain the busy state when its live Paseo snapshot reports idle.
- Ordered by `match` priority (`binding`, `worktree`, `name`), then `id`; a session matching multiple tiers uses its highest tier. Steps in `steps/done/` match by `binding` and `worktree` only.
- `deploy_sessions` matches the project's deploy session name (`match: "name"`), including idle sessions (`[]` if none). Deploying rows open the main session. A deploy `reply` opens the session with the pending approval.
- Each requirement provides `sessions` in the same format, with `source: "paseo"`, `match: "record"`, `at` (Unix seconds of the latest recorded write), and `created: true` when the record shows creation. It includes `created_only: true` when recorded. A `to-clarify` or `clarified` requirement links its recorded IDs present in the full local Paseo snapshot, across working directories and including closed sessions. When the snapshot is unreadable, it links every recorded ID with `provider` and `name` set to `null` and `status: "unknown"`, so clients can match their own live snapshot. Order by most recent recorded write, then by ID. `in-development` and `live` requirements give `[]`.

`pg step-data <slug|alias> [--config <path>]` returns JSON for one step (exits non-zero with stderr on unreadable config or unknown step; locates config like `pg project-data`):
- Includes `project` (`{id, name}`), `kind` (`req`, `fix`, `candidate`), `deploying`, and all `StepRow` fields. `track` lists four to six cells in stage order according to `no_deploy` and `no_release`. A step in `candidate` state has `track: []`. When `deploying` is true, merged steps omit deploy from `waiting`.
- Each `track` cell has `{state, at}`. The `at` value is the Unix second the step reached the stage. It is `null` for unreached stages, missing records, and deployment times earlier than the merge.
  - `needs-details` uses the committer time of the earliest plan commit touching the step file. Read `steps/<slug>.md` and `steps/done/<slug>.md`, including previous names listed as aliases. A file present since the root commit has no registration time.
  - `ready` uses the committer time of the oldest commit in the current uninterrupted run of versions with scope, difficulty, and types filled in, using the same rule as [Step cells](#plan-layout). Read versions in Git log order, including commits that share a timestamp. The time is `null` if the current file lacks any of the three fields or the run reaches the root commit.
  - `in-progress` uses the earliest local start record across the step's branches.
  - `merged` uses the latest branch merge time once all branches are merged. For a four-cell track, `live` uses this same time.
  - The deployment cell (`deployed`, or `live` on deploy-only tracks) has `tag`. The release cell uses the final required release time. Find each deploying branch's earliest containing deployment marker in timestamp and numeric suffix order, then use the latest branch deployment. If the selected time comes from a legacy fallback, only `deployed_on` supplies the date. The `tag` is `null` when unreached or unavailable. A recorded tag retains its name when its time precedes the merge.
- `after` (prerequisites in declaration order), `dependents` (direct dependents sorted by short name), and `detailers` (sorted by short name) all use `{step, name, req, state, no_deploy}`, add `no_release: false` when release applies and include steps in `steps/done/`. A detailer is another step whose scope explicitly lists `steps/<slug>.md`.
- `session` (`status`: `busy`/`wait`/`idle`/`none`, `name`, `last_at` in Unix seconds, `provider`, `model`, `effort`), preferring Paseo's current model/effort and filling gaps from the start record, normalizing model IDs via cached `model-list.json`, plus `unavailable_agents`. `sessions` matches `StepRow` (including closed sessions on merged/closed steps).
- `merged_on` (latest local merge date once all branches merged) and `deployed_on` (latest local deploy date once all deploying branches deployed, skipping `none` repos and empty-tree merges; `null` if none or unavailable), scanning full history for closed steps.
- `branch_commits` (`{count, last_at}`: non-merge commits vs main for open branches, or non-first-parent vs first-parent commits for merged branches, deduplicated by SHA) and `commits` (reachable commits on local main/branches with `Step:` matching slug or alias, newest first, `{sha, subject, ts, repo}`, no 14-day cap).
- `blockers` (full list matching `pg next --json` `why` for `ready` steps and Started steps marked `paused`, singleton `[blocked]` for `needs-details`, and `[]` otherwise), `waiting`, `inbox_prerequisites` (pending inbox item objects targeting this step or its requirement that are absent from `waiting`), `resolved` (related resolved item objects), raw `scope`, `intro` (Markdown before the first `##`), and `sections`.

### Step Dependency Graph

`pg graph [--json] [--req <requirement>] [--config <path>]` reads local facts using the same graph calculation as `pg groups --layers` at `project_details[].graph`. `--json` returns a language-neutral object with the fields below. Text output lists the groups, prerequisites and every overlap in the terminal language, showing up to three items per overlap and the total when there are more.

| Field | Shape and meaning |
|---|---|
| `seats` | `{used, limit}` for the project from the claim queue |
| `requirements` | `[{req, title, confirmed}]` for requirements represented in `nodes`, in `PLAN.md` order followed by unlisted requirements |
| `independent` | Step slugs with neither incoming nor outgoing hard edges and no same-wave or live-blocking overlap |
| `waves` | `[{wave, steps}]` in ascending order, with `steps` an array of step slugs and independent steps kept in their own group |
| `cycle` | Step slugs with no assignable wave due to a dependency cycle, including steps downstream of a cycle |
| `nodes` | `[{step, name, req, req_confirmed, state, mark, startable, blocker_codes, wave}]` in the order of `independent`, `waves`, then `cycle` |
| `edges` | `[{from, to, kind}]` from prerequisite to dependent, ordered by target then source in `nodes` order. `kind` is `after` or `detailed-by`. |
| `overlaps` | `[{steps: [slug, slug], same_wave, live_blocking, items}]` with each slug pair sorted and pairs in slug order. `items` are `{repo, path}` or `{machine}` in scope comparison order. |

- Start with non-archived `needs-details`, `ready` and `in-progress` steps under confirmed requirements, plus miscellaneous fixes in those cells. Follow unmerged hard prerequisites transitively. This includes reachable unconfirmed steps and candidates. Ideas, merged steps and completed steps are outside the graph.
- Hard prerequisites are the union of `waiting_after` and `detailed_by`. If both apply to the same pair, use `detailed-by`. A step's wave is 1 without prerequisites and otherwise one more than the largest prerequisite wave. An independent step still carries `wave: 1`. Cycles and their downstream steps carry `wave: null` and are listed separately with a `pg plan check` hint in text output.
- Remove a hard edge if its prerequisite is already reachable via another direct prerequisite of the same target. Retain the original incoming edges at targets without an assignable wave. Step details keep the direct dependencies.
- Compare nonempty scopes for all pairs whose steps have no ancestor relationship. Compare using [Scopes and Claiming](#scopes-and-claiming) and deduplicate the more specific overlapping items in first occurrence order. `same_wave` requires the same assigned wave. `live_blocking` requires a claimed Started step and an `overlap` queue blocker pointing to it from the other step, with no `clarify` or `after` queue blocker on that other step.
- Within each group order Started steps first, then steps that are `startable`, then the rest. Break ties by requirement order, with standalone steps last, then by slug. Within a wave, place same-wave overlap partners together where dispatch priority permits.
- `state`, `mark` and `blocker_codes` have the `StepRow` meaning. Standalone fixes and candidates have `req: null` and `req_confirmed: true`. A node is `startable` when it appears in the Ready to start queue with no blockers.
- `--req` accepts a requirement slug, exact title or alias. Keep that requirement's graph steps and all their hard ancestors. Preserve seat counts, group membership, wave numbers and relative order. Drop empty waves, unrepresented requirements and edges or overlaps with a missing endpoint.

### Language-Neutral Board Fields

- Sections retain raw `title` and `text` alongside normalized `section_id` (requirement five-section table or step sections; `null` if unrecognized).
- Row `status_code` is one of `waiting`, `running`, `ready`, `ready-to-resume`, `session-idle`, `paused`, `needs-details`, `merged`, `completed`, `deploying`. Work rows carry `running_step` as specified in [Grouping](#grouping). `waiting` pairs with `action.id`. Clients render titles for `kind: "fix"`.
- Waiting items carry `code` (equal to `action.id`), with `detail` holding the open-questions section for `clarify` (from `待确认事项` / `Questions for Owner`, or `""`), session text for `reply`, the complete request text for either inbox action, and `reasons` (`merge-failed`, `session-error`) plus nullable error text for `reassign`; `deploy` and `configure` omit `detail`. `track[].state` and `no_deploy` determine stage labels.
- In `rows[].waiting`, `overview.waiting`, and `pg step-data`'s `waiting`, an `inbox-respond` question card includes `questions` alongside the readable `detail`. Other waiting items may omit `questions`.
- A `stopped-unmerged` waiting item carries the same `stopped` object as `pg next --json`. The Paseo detail card shows the session name if known, the stop time in the board time zone, and an Open session button if the session ID is present. During an open advance, `pg_sessions.stopped` lists these objects with `step` for the project (or `null` if it cannot read the board). The planner holds those steps for the run and records the reason.
- `blocked` on `StepRow` and `StepData` holds the first structured blocker or `null`, sharing codes with `blockers[].code` and `pg next --json` `why[].code`. See [Scopes and Claiming](#scopes-and-claiming) for queue blocker parameters. Outside the queue, `detailed-by` carries `{step, name, req}` and `details` carries `missing`.
- `pg refresh --json` outputs `{skipped: false}` on completion or `{skipped: true}` when another refresh is already running.

- Inbox item objects carry `id` (short name), `kind` (`ask` or `todo`), `blocks` (the declared short names), `refs` (`{req, step, name}` objects for recognized targets), `created` (calendar date), `rev`, `prompt` (request), `response`, and `resolved_at` (Unix seconds). In `refs`, a requirement has `step: null` and a standalone step has `req: null`. If one short name identifies a requirement and a step, both appear. Pending items have `response: null` and `resolved_at: null`. A resolved `todo` without a note has `response: null`.
- Question card items have `questions` (the card object) and `answers` (the reply object or `null` while pending). For cards, `prompt` and `response` contain the readable text in the file's language. Plain-text items may omit the structured fields.
- `pg inbox list --json` and `pg inbox show --json` add `state` (`pending` or `resolved`) to each object. `pg status --json` returns `inbox: {pending, resolved}` with the two sorted item arrays. `pg plan path --json` returns the inbox directory as `inbox`.

### Project Data

`pg project-data [--config <path>]` outputs one project's JSON (locating config via current Git repo, `--project <key>`, or `PG_CONFIG`; exits non-zero on error):
- `project` holds `{id, name}`. The flags `no_deploy` and `no_release` indicate stages disabled across the project.
- `releases` lists formal versions newest first. Each record includes `{repo, target, primary, tag, version, at, commit, steps}`, with the step slugs first covered by that tag. A version with no known steps has an empty list.
- `last_review_date` is the calendar date (`YYYY-MM-DD`) in the effective time zone of the review marker with the greatest Git committer timestamp, or `null` if there are no markers. Markers are non-merge commits reachable from the managed plan's `HEAD` with the exact subject reserved in the `commit-style` skill, “Plan commits”.
- `loc`: ascending daily `{date, code, test, doc}` in effective time zone (last sample per day across the project; `[]` if no main history).
- `days` lists 7 ascending `{date, step_merges}` entries ending today in the effective time zone (see [Merge Statistics](#merge-statistics)). Quiet days have zero counts.
- `test_duration`: the [test duration series](#test-duration-history), or `null` when `test_health` is `unset` or `off`.
- `deploys`: up to 8 most recent `{ts, commit, note}` records newest first (driven by markers from all three stores, supplemented by shiplog notes and untagged legacy records; `[]` when `no_deploy`).
- `health`: metric groups per managed config with `repo`, `name`, `title`, `enabled`, `latest`, `compared_at`, `warn`, plus repo main `head` (full SHA) and `head_at` (committer Unix seconds, read from mirror or shared checkout remote ref; `null` if unreadable). Disabled or unmeasured groups have empty `warn` and `null` for `latest` and `compared_at`.
- `latest` has `{ts, commit, status, red, unmeasured, unsupported, missing, tighten}`. The status is `red` if `red` has entries, then `unmeasured` if `unmeasured` has entries, and `ok` otherwise. The comparison baseline is the last record at least one week old, falling back to the earliest record. `compared_at` is `null` if that record is identical to `latest`.
- `warn`: per metric `{metric, label, count, delta, items}` where each item has `{text, new}` (items match across changing counts or parenthetical notes; without a comparison point, `delta: 0` and `new: false`).
- `reminder_details`: housekeeping reminders aggregated by `{kind, names, limit}` (`limit` is `null` if inapplicable), rendered client-side by `kind`. Entries of `names` are strings except for `hook-git`, whose entries are `{repo, hook}` with the repository label and a Git hook name (`commit-msg`, `pre-commit`, `pre-merge-commit`, or `pre-push`).
- `merged-branch-commits` warns when an already-merged branch still has unmerged commits (scanning local worktrees and remote branches, including `steps/done/`, against full first-parent merge history; once per repo/branch) and recommends registering a standalone fix.
- `fetched_at`: oldest successful fetch timestamp across repo mirrors (`null` if no repos or any mirror unfetched). `health_at`: oldest latest-check timestamp across enabled groups (`null` if none enabled or any unchecked).
- LOC reads the saved per-commit counts, computing and saving new commits on demand; health reads results saved by `pg refresh`.

`pg review --mark [--config <path>]` records a completed review as an empty commit in the managed plan. It uses the same project discovery as the report and syncs using the plan's configured target. If a push is pending, run `pg plan push` to retry synchronization.

### Refreshing Project Data

`pg refresh [--config <path>]` locates the project like `pg project-data` and runs one background refresh pass. It updates Git mirrors, evaluates each mirror's main checkout, updates the LOC cache, and cleans stale records. Mirror fetches run at most every 120s per repo and prune remote check stamps and `refs/unchecked/*` older than two weeks after a successful fetch. LOC updates and cleanup run at most every 45s or when a mirror advances. Health evaluation uses `pg health --json` and is deduplicated by main HEAD, policy, relevant saved run IDs, and machine ratings. The first evaluation can backfill a week-old baseline. Refresh imports existing test observations and keeps scheduled ratio calibration. Use `pg health measure` to fill missing suite observations.

Only one refresh runs per project at a time; if locked, prints a skip message and exits 0. Fetch failures report repo and reason to stderr, continue remaining work, exit non-zero, and allow immediate retry. Both `block` and `warn` results are saved. Local state `refresh.json` stores the latest pass summary, per-repo fetch times/errors, and cache/cleanup timestamps.

The first refresh after upgrading removes legacy health warning candidates whose original addition in the managed plan history was made by the warning registrar. The deletion commit records the reason. Refresh leaves manually registered candidates and candidates promoted to steps in place.

### Test Duration History

`pg refresh` imports existing local timing records for enabled standard test groups, including records from squash merges and rebases. It uses clean v2 runs with a suite fingerprint that are idle and non-overlapping. For each current suite with a usable machine ratio, choose the first-parent commit with the same suite fingerprint closest to the observation time. Compute fingerprints for first-parent commits dated at or after the earliest retained run plus the immediately preceding commit by timestamp.

`state/<dir>/test-duration.json` lives beside `loc.json` and is replaced atomically under an exclusive file lock. The version 1 file stores `suite_trees` by commit and `points` by repository label, suite, and main commit. Each point has `{at, cpu, ratio, run, measured}`. Here `at` is the main commit timestamp, `cpu` is local CPU seconds, `ratio` is the calibration at import, and `run` and `measured` identify the timing record. The latest observation wins for a suite and main commit. Reimporting a saved run preserves its ratio. Retract points whose source record is marked overlapping. Keep points when their source ages out of short-term storage or their suite leaves the configuration. Initial import uses current `health-times/` records.

When `test_health` is `on`, `test_duration` has language-independent fields:

- `suites` lists `{repo, name}` for the current enabled standard test suites in repository and suite configuration order.
- `status` is `ok` when the current suites have any usable points, `uncalibrated` when there are no points and a suite lacks a ratio, or `empty` when there are no points and all suites have ratios.
- `days` lists `{date, seconds}` by effective local calendar day from the first point through today. The `seconds` array follows suite order. Take the last first-parent commit by timestamp on each day, convert local CPU seconds by dividing by the recorded ratio, and round to one decimal place. Use `null` before a suite's first point and carry the preceding value through later gaps. Both no-data statuses return `days: []`.

### Editing and Closing Out

Locate the plan repo with `pg plan path`. After editing bodies or `config.json`, run `pg plan push <edited paths>...` so `pg` validates, commits, and syncs. Inside a sandbox, read and write bodies with [Sync and Body Commands](#sync-and-body-commands). Glossary and ADR updates live in the code repository and merge with the requirement's first implementation step.

- `pg req add <slug> <title> --original <text>` creates a requirement page and appends its name to `Open` in the same commit. `--from session` confirms immediately. `pg req confirm <req> [--on <date>] [--skill <skill>]` records confirmation. The date defaults to today. For `confirmed_with`, an explicit `--skill` takes precedence over the project’s `grill_skill`. When both are absent, the command records `pg-grill`. Existing records such as `grill-with-docs` remain valid.
- `pg req add <slug> <title> --from-idea <id> [--from-idea <id> ...]` promotes ideas in one validated plan commit. It deduplicates IDs, creates one unconfirmed `from: owner` requirement, appends it to `Open`, and deletes the source files. It writes `from_idea` as a scalar for one source and a list in registration order for several. Original quotes each idea in registration order with a blank line between quotes. For a single idea, it copies the text verbatim with the same block quoting as `--original` for lines beginning with a level-two heading or code fence. Use `--from-idea` by itself or with `--from owner`. Validation failure leaves the plan unchanged. `pg req list --json` and `pg req show --json` return `from_idea` as a list, `[]` if absent.
- `pg idea add ["<text>"]` records an idea and prints its ID. The ID starts with the UTC registration date and time as `i<YYYYMMDD>-<HHMMSS>`. When that second already has IDs in the plan, including requirement source IDs, append the next sequence suffix (`-2`, `-3`, and so on).
- `pg idea list [--json]` follows the idea order in [Plan Layout](#plan-layout). Text output aligns continuation lines with the first line of the idea body. JSON returns `[{id, text, created_at}]` with the original internal line breaks and the stored timestamp string.
- `pg idea edit <id> ["<text>"]` changes the text and preserves `created_at`. For `add` and `edit`, omitting text reads the full body from stdin. Use stdin for text starting with `--`.
- `pg idea order` reads a complete proposed order from stdin, one ID per line. It reports and skips IDs whose files are gone, keeps the first occurrence of a repeated ID, and places omitted ideas first as described in [Plan Layout](#plan-layout). Under the plan lock, it writes the resulting IDs to `ideas/order.txt` in one commit when the file changes. An unchanged order exits 0 without a commit. Removing or promoting ideas leaves the order file for the next order write to clean up.
- `pg idea rm <id>` removes an idea directly. Use `git log --diff-filter=D -- ideas/` in the plan repository to find the deletion, then `git show <commit>^:ideas/<id>.md` to read the removed file.
- `pg req order <req> [--before <other> | --after <other>]` reorders the active requirements. With neither flag, the named requirement moves to the end. `pg req list --json` returns requirement state and step counts. Ordering is reflected in the list itself.
- `pg req rm <requirement> --why "<reason>" [--cascade] [--rev <revision>] [--dry-run]` removes an active requirement, whether it is awaiting clarification or confirmed. It deletes its page and removes its entry from `PLAN.md` in one structured plan commit. The commit records the required nonblank, single-line reason. Its subject is `docs(plan): Remove requirement "<title>"` (localized); if the title would exceed the subject limit, the subject uses the slug and the body preserves the full title. The local requirement-session record is removed. Ideas listed in `from_idea` stay consumed. Find the deletion with `git log --diff-filter=D -- requirements/` in the plan repository and retrieve the page with `git show <deletion-commit>^:requirements/<slug>.md`.
  - Reject an archived requirement. For an active requirement, list all owned steps already archived or started according to local or remote-tracking branches, pause records, and merge history. Also list all steps outside the requirement that depend on one of its steps, including archived dependents. Prerequisites within the requirement travel with it.
  - Confirm a cascade with `--cascade` when any steps or inbox items would change. Without this flag, print the full impact and exit 2. With it, delete all owned steps and remove inbox links to the deleted slugs in the same plan commit. A slug stays valid if another requirement or step still uses it. An item with affected links and no remaining links is deleted. An item with remaining links keeps their order and changes only its `blocks` property. This applies to pending and resolved items. The shared item's request, response, language and metadata stay intact.
  - The write takes the plan lock and refreshes code repository references before rechecking the requirement. After option and reason validation, refusals are evaluated in this order. An unknown requirement comes first, followed by blockers, a mismatched `--rev`, unconfirmed cascade, drafts overlapping any changed path, and plan layout validation. A valid `--dry-run` prints a diff and commit message using local facts and checks for drafts without fetching or writing.
- `pg step add <slug> <title>` requires one of `--req`, `--fix`, or `--candidate`, plus `--difficulty`, `--type`, and `--hit` (`--hit 0` for none, `--hit 1,3` for hits). `pg step move` accepts the same placement options. Change difficulty and types before start with `pg step detail`. Steps resolve by short name or legacy alias, including in `Step:` trailers. New short names cannot collide with branches previously merged into any repo's main.
- `pg step add --evidence "<verbatim text>"` appends the original evidence to the body as an indented code block. Use `--evidence=<text>` for text beginning with `--`.
- `pg step triage <candidate> --suggest <promote|fix> --why "<reason>"` records or updates the suggestion and one-line reason for an unstarted candidate using today's effective local date. It preserves the step body and placement. Use `promote` to suggest promoting the candidate to a requirement or `fix` to suggest a miscellaneous fix.
- `pg step move <candidate> (--fix | --req <confirmed-requirement>) --why "<reason>"` changes the placement, preserves the body, clears the candidate triage record and stores the reason in the plan commit message.
- `pg step add` accepts `--after <dep>` (repeatable or comma-separated). `pg step after <step> <dep>...` replaces prerequisites before start (`--clear` empties them), normalizing aliases to short names.
- `pg step rm <step> --why "<reason>" [--cascade] [--rev <revision>] [--dry-run]` removes an unstarted step, including a fix or candidate. The step file, inbox changes and [attachment changes](#plan-attachments) go into one plan commit. The body records the required nonblank, single-line reason. If the localized subject `docs(plan): Remove step "<title>"` would exceed 72 characters, use `docs(plan): Remove step <slug>` and append `Step title "<title>"` after the reason. Find the deletion with `git log --diff-filter=D -- steps/` in the plan repository and read the step with `git show <deletion-commit>^:steps/<slug>.md`.
  - Reject an archived step. Otherwise report any start and list every direct dependent, including steps in `steps/done/`. Removal never rewrites another step's `after`.
  - Check pending and resolved inbox items. If a requirement still uses the slug, keep all links to it. Otherwise delete items linked only to the step. For shared items, remove just that slug from `blocks`. Preserve the remaining order, line endings, body and all other properties, including `resolved_at` and `prompt_sha`.
  - Require `--cascade` only when inbox items would change. Without confirmation, print the full impact and exit 2. Attachment changes alone need no extra confirmation. Local draft attachments stay on the device.
  - The write takes the plan lock and refreshes code repository references before recomputing the [step removal preview](#step-removal-preview). Check options, then the reason, then the step reference. Next reject blockers, a stale `--rev`, a missing cascade confirmation, local drafts on affected paths and invalid plan changes, in that order. A valid `--dry-run` checks for drafts and prints the diff and commit message using local facts without locking, fetching or writing.
- `pg step list --candidate` filters by kind, and `--state candidate` filters by state. `--done` lists only `steps/done/` and `--all` lists all. For closed steps without explicit repos/branches and no matching Git branch, `pg step show` omits branches. All subcommands support `--help`.
- `pg step list` displays a difficulty-and-type column joining difficulty and types with ` · ` (multiple types separated in declaration order; omitted side hidden; `—` if both unset). `--json` keeps existing fields.
- `pg step show` displays prerequisites and dependents (including cross-requirement and closed steps); `--json` `after` and `dependents` match `pg step-data`.
- Board inbox mutations use the short name and the displayed revision. `pg inbox respond`, `pg inbox edit`, and `pg inbox done` accept Markdown via stdin. For structured card replies, `respond` and `edit` accept JSON via `--answers -`. After a planning session records an outcome in the plan, `pg inbox rm` removes the resolved file. The plan's Git history retains the request and response.
- `pg plan tidy` moves completed steps into `steps/done/`. When all steps under a requirement are complete, it moves the page into `requirements/done/` and removes its entry from `Open`. Registering or moving an active step under an archived requirement restores the page and appends the requirement to `Open` in the same commit. See [Merging](#merging) and [Deploy Command](#deploy-command) for automatic close-out.
- Every real close-out inspects active and archived step branches and safely deletes local branches whose head is in main's history, has a recognized merge on that main, and has no active worktree (even when no steps move). `--dry-run` previews only.
- `pg land` failure causes are recorded locally in `land-failed.json` keyed by `<repo>:<branch>` as `{at, head, why}` (`conflict`, `check`, `review`, `format`, `push`), cleared on merge or when the branch head moves.
- `pg pause` clears matching `land-failed.json` entries. For branches retained locally or on the remote, it writes `{at, head, why}` (Unix seconds, commit SHA, reason) to `paused.json` under `paused.lock` atomically. Deleting an empty unpushed branch in remote mode clears both records. Claiming, resuming, merging, deleting, or advancing a branch clears its pause record. State derivation surfaces `paused: {at, why}` only when the head matches. Read-only calls ignore stale records.

#### Requirement removal preview

`pg req rm <requirement> --preview [--json]` reads the committed local plan at `HEAD` and local branch facts without a lock, fetch, or write. It computes the same blockers and impact as removal. Without `--json`, it prints the same lists used in refusals. A valid preview exits 0 even when blocked. An unknown requirement exits 2. Use `--json` only with `--preview`. The preview form rejects `--why`, `--cascade`, `--rev`, and `--dry-run`.

| Field | Meaning |
|---|---|
| `req`, `name` | Requirement slug and title |
| `ok` | Boolean, true when no blocker exists |
| `blockers` | Array of `{code, steps}`. `archived` is reported alone with empty `steps`. `started-steps` lists owned steps as `{step, name}` (slug and title). `external-dependents` follows it if both apply and adds `after` to each dependent, listing only the prerequisite slugs within the requirement |
| `steps` | Owned steps to delete as `{step, name}` |
| `inbox_delete` | Items to delete as `{id, kind, resolved, prompt}`. `kind` is `ask` or `todo`. `resolved` is a boolean, and `prompt` is the request text |
| `inbox_unlink` | Shared items in the same format, with `blocks` listing the remaining slugs in their current order |
| `rev` | Opaque 12-character lowercase hex revision. Compute it like an inbox revision, over compact UTF-8 JSON with sorted object keys and unescaped Unicode. Hash the stored request for each inbox item, including the fence for question cards, while showing readable question cards in the preview |

Sort step and inbox lists by slug, including blocker steps and their `after` lists. When `ok` is false, all three impact lists are empty. To apply a preview, pass its `rev` as `--rev`. The command recomputes the preview and refuses a stale revision before applying any removal.

#### Step removal preview

`pg step rm <step> --preview [--json]` accepts a step slug or alias. It reads the committed local plan at `HEAD` and local branch facts without a lock, fetch or write. It uses the same decision as removal. Text output shows the lists used in refusals. A valid preview exits 0 even when blocked. An unknown step or invalid arguments exit 2. Use `--json` only with `--preview`. Preview rejects `--why`, `--cascade`, `--rev` and `--dry-run`.

| JSON field | Meaning |
|---|---|
| `step`, `name` | Canonical step slug and title |
| `ok` | Boolean, true when `blockers` is empty |
| `blockers` | Array of `{code, steps}`. Report `archived` alone for a step in `steps/done/`. Otherwise report `started` for a local or remote-tracking branch, pause record or merge on main, then `dependents` if any steps list this prerequisite. The first two codes have empty `steps`. For `dependents`, list all active and archived dependents as `{step, name}` in slug order |
| `inbox_delete` | Exclusive items as `{id, kind, resolved, prompt}` in slug order. `kind` is `ask` or `todo`, `resolved` is a boolean and `prompt` is the readable request |
| `inbox_unlink` | Shared items in the same format and order, with `blocks` listing the remaining slugs in their original order |
| `attachments` | Optional `{removed, kept, placeholders}` as defined in [Plan Attachments](#plan-attachments). Omit when no attachment is affected |
| `rev` | First 12 lowercase hex digits of SHA-1 over all other fields, including any attachment impact. Use compact UTF-8 JSON with sorted keys and unescaped Unicode. Hash each stored request, including question card fences, before rendering the readable `prompt` |

When `ok` is false, return empty `inbox_delete` and `inbox_unlink` arrays and omit `attachments`. To apply a preview, pass its `rev` with `--rev`. If the recomputed revision differs, removal stops before any file changes. Refresh the preview before confirming again.

### Format Checks and Push Stamps

- `pg plan check` validates the plan repo working tree. Structured write commands and `pg plan push` additionally validate changed files, newly introduced cross-file issues, and protected fields.
- Confirmation, close-out, explicit branch fields, resolved inbox files, and `PLAN.md` opening/ordering are managed by `pg`. A step counts as started if it has an existing branch, a local pause record, or a merge commit on main; started steps protect `name`, `repos`, `branches`, `difficulty`, `types`, `hits`, and normalized `after` (a start-record-only branch does not trigger protection).
- Code-repository commit hooks check big files, commit messages, and domain-doc Markdown format. Pushes to main enforce big files, real information, check stamps, and security-path reviews. `GLOSSARY.md`, `GLOSSARY-MAP.md`, and `docs/adr/` follow normal code-repository check-stamp rules.

## Built-in Test Health

- `.health.json` configures built-in test health via `standard: "test"` and `suites` (at most once per repo). Suite definitions stay separate from managed policy; `budget.class` and `budget.total` use CPU seconds, and `budget.machine` identifies the reference machine.
- `pg health run` accepts per-item timing from custom frameworks when the suite sets `runner: times` and writes a `times.schema.json` payload or JUnit XML to `{out}`. Version 1 timing artifacts remain readable. Local v2 run records also support `spawns`, `seed`, `flaky`, `alone`, and `twice`. Checks choose the latest clean record whose suite fingerprint matches HEAD. A matching ancestor takes precedence over a matching run from other local history. Flaky occurrence counts include all matching runs.
- Built-in metrics use the status order `off`, `unsupported`, `ok`, `unmeasured`, `warn`, `red` from least to most severe. A detail has a non-null `reason` only when it is unsupported. In `--json` results and cached evaluations the detail `reason` is `{text, values}`: the English message template and its values, so cached results carry no evaluation language. Readers render it in the current language; `pg health show` and `pg project-data` follow `PG_LANG`, which the Paseo plugin sets to the UI language. A plain string from an older cache is shown as is. A metric that is unsupported across all applicable suites cannot be switched to blocking. Setup with `--levels default` sets such metrics to `warn`.
- Windows records `cpu_totals` for the full process tree from the Job Object. The host sample uses busy CPU ticks from GetSystemTimes, less the suite's own CPU time, to compute `others`. The built-in unittest, pytest, Node and Go adapters keep their non-CPU observations and report `class-time` as `unsupported`. Custom timing artifacts can still supply their own per-item CPU values.
- A group's `missing` lists suites lacking observations for an enabled runtime metric or ratio statuses `missing`, `machine-changed`, or `fingerprint-changed`. A `no-base` ratio requires a reference-machine measurement. The check-only `--missing-suites` file lists observations to rerun for either `warn` or `block` when evaluation is strict or the suite has changes. When a section stamp was reused, `pg check` attempts these measurements and reevaluates health on success.
- Built-in `slow-count` baselines accept `{suite: count}` (comparing each suite separately; unregistered suites default to limit 0). Legacy single-total integers remain readable and suggest tightening only when all applicable suites are measured.
- `pg health show --json` returns `project` and `repos` (`repo`, `configured`, `groups`). A group provides `name`, `title`, `standard`, `enabled`, `budget`, `suites` (`name`, `runner`), `metrics`, `missing`, and `pending`. The latter is true when the settings differ from the last evaluated policy for that group. Metrics include `id`, `title`, `level`, `stable`, `status`, `now`, `limit`, `used`, `unit`, `suite`, `step`, and `reason`. Aggregate details without a suite by the most severe status and retain their available numeric value. A per-suite metric with no applicable suites has one row with `suite: null`.
- `pg health measure [<suite>…] [--repo <repository>] [--project <project-key>]` calibrates missing local ratios and runs missing suites in a temporary checkout of the local main ref, using the project's mirror when available. It copies required ignored files listed in `.worktreeinclude` and uses the local quota. One operation holds the project's measure lock at a time. Exit codes are 0 for success or nothing to measure, 1 for a failed or refused measurement, 2 for usage or environment errors, and 130 after cancellation. A failed test reports the suite, main commit prefix, exit code and the last 2000 characters of output on stderr.
- `pg project-data` sets top-level `test_health` to `unset` (no repo defines a standard group), `off` (all defined groups disabled or the primary checkout has zero commits), or `on` (at least one enabled and the primary checkout has a commit). `health[].warn[].step` is always `null`.
- Repositories with `check` evaluate code health after sections pass (including when section stamps are reused). Enabling any `block` health metric requires check stamps even if no `check` command is configured. Custom merge scripts that manage their own stamps invoke `pg health` to verify pass/fail.

### Cross-Machine Timing Ratios

- `budget.base` stores `{commit, total, at}` (main commit, per-suite whole-run CPU seconds, date), written to managed config by `pg health ratio` on the reference machine. Peer machines measure the same commit, taking the minimum whole-run CPU seconds across three qualifying runs divided by the reference seconds, and store per-suite ratios, measured seconds, reference machine ID, commit, date, and fingerprint locally under `machine/health-ratio/` in the [plugin data directory](#managed-plan-store) keyed by repo root-commit ID.
- Standard groups in `pg health show --json` and matching `health` entries in `pg project-data` include `machine` (`reference` boolean, `base_commit` or `null`, and per-suite `suites` with `status`, `ratio`, `at`, `reason`). Usable statuses are `reference`, `ready`, and `stale` (reuses old ratio); missing statuses are `no-base`, `missing`, `fingerprint-changed`, and `machine-changed` (`ratio`, `at`, `reason` are `null` when inapplicable).
- Standard timing `now` and `limit` are normalized to reference-machine CPU seconds. Peer machines get one-sided slack of 10% (whole run) and 50% (per class): under `block`, overruns within slack emit `warn:` and only overruns beyond slack emit `red:`. Missing ratios emit a single `note:` and do not block on timing.
- `pg health base` converts budgets and per-class baselines suite by suite and switches `budget.machine`. `budget.class_suites` overrides `budget.class` per suite; `budget.class_units` and baseline `class-time:units` track each suite's unit ratio relative to initial budgeting (default 1), allowing code baselines and managed config to update independently and still compare in common units.

## Parallel Step Limit

- Each project counts its occupied, unmerged steps on the current machine. The effective `line_limit` is the first value present in `state/<dir>/local.json`, `projects.json`, or the initial default of 4. Both local files accept an optional positive integer and reject invalid values. Managed `config.json` rejects this machine-local field.
- `pg limit set <positive-integer|default> [--project <slug>]` accepts ASCII digits matching `[1-9][0-9]*` or the literal `default`. A project slug identifies the `id` reported by `pg groups`. Without `--project`, the command writes the machine default under the index lock. With `--project`, it writes the override under the project's plan lock. `default` removes the key at the selected level. These writes use atomic file replacement and leave managed plan commits and sync untouched.
- Lowering the limit leaves occupied steps in place. The effective limit applies to future claims and resumes that would occupy another slot.
- `pg limit show [--json] [--project <slug>]` lists the machine default and the selected project or all registered projects using locally available facts. JSON returns `{initial, default, projects}`. Each readable project has `{id, key, name, override, effective, used}`. An absent override is `null`. `used` counts the same occupied steps as the claiming queue. An unreadable project has `{id, name, error}`.
- Invalid input and unknown projects exit 2 with a diagnostic on standard error. Waiting too long for a project plan lock exits 3.

## Local Machine Settings and Parallel Quota

- The parallel quota applies to local commands across projects, including runs outside managed projects. Its `quota` setting lives in `config/machine.json` in the [plugin data directory](#managed-plan-store). It is a positive integer and defaults to performance cores, then physical cores, then logical cores. Updating it preserves other keys in the file.
- `pg quota --json` returns effective `quota`, hardware `default`, and explicit `configured` (`null` when using default), plus `slots` (normal allocations, including higher indices still held after lowering quota) and `over` (over-quota allocations), each sorted by slot number with `{slot, pid, command}` (`null` when unreadable).
- `pg quota set <positive-int|default>` updates local quota for future allocations without affecting already-held slots. Paseo settings read and write exclusively through `pg` commands.
- Slot files live locally in `machine/quota/` in the [plugin data directory](#managed-plan-store): `take.lock` serializes regular allocation and config changes, while `slot-<n>` and `over-<n>` hold exclusive `flock` locks for normal and over-quota slots. Lock files record holder PID and session ID (`0` if absent) to detect nesting while preserving paths and inodes.
- `pg quota run [--max N] -- <command...>` acquires available slots, expands `{jobs}` in arguments, and sets `PG_QUOTA_JOBS`. Nested runs inherit ancestor slots (narrowable via `--max` or a positive integer env value). After waiting 15 minutes, acquires 1 over-quota slot, which descendants also inherit.
- Built-in test health timing v2 records `jobs` (acquired slots), `quota` (machine quota at acquisition), and `over` (whether over-quota). Timing starts after slot acquisition. Over-quota runs count as busy; budget sampling requires non-busy runs that acquired the suite's full quota.

## Managed Toolchain

The [plugin data directory](#managed-plan-store) contains `runtime/toolchain.json`. A valid manifest records consent and has `version: 1`, an ISO 8601 UTC `accepted_at`, the absolute skill `source`, `relay_mode` (`link` or `copy`), `directories` (absolute paths mapped to `{enabled, mode}`), and `created_dirs` (absolute paths created during setup). Installation covers all six built-in skills listed in [the toolchain fixture](fixtures/toolchain.json). The default is `~/.agents/skills`, plus `~/.claude/skills`, `~/.codex/skills`, `~/.gemini/skills` and `~/.gemini/config/skills` when each parent exists.

- `pg toolchain install --skills <directory> [--dir <directory>]…` records consent. Explicit directories select the initial destinations. `pg toolchain refresh --skills <directory>` requires prior consent. It adds new built-in skills to enabled directories and keeps recorded opt-outs. It replaces the `runtime/skills` symlink with one rename, refreshes copies, and installs into newly discovered directories. `pg toolchain dir <directory> on|off` changes a directory's selection.
- A skill link is owned when its absolute link target starts with `<runtime>/skills/`. A skill copy is owned when its directory has a regular `.installed-by-projectgarden` marker. Windows uses copies by default. Link creation errors on other platforms fall back to copies. The runtime checks the source directory for copy mode. External files, directories and links with the same names stay in place.
- `runtime/pgtool/pg.py` loads the complete payload selected by an atomically replaced `current.json`. Earlier payloads stay available to in-flight processes until uninstall. The shell entry `~/.local/bin/pg` is owned when it is a regular file whose second line is `# projectgarden：managed pg launcher`. Windows also installs `pg.cmd` with the same marker prefixed by `@rem ` for cmd and PowerShell. Both Windows entries probe Python 3.9+ from `python.exe` or `py -3`, skipping the Microsoft Store's `python.exe` alias. An external executable or symlink at the entry path stays in place.
- Git owns the hook directory location. pg cleanup recognizes regular files named `commit-msg`, `pre-commit`, `pre-merge-commit`, or `pre-push` with the existing pg or legacy commit-style marker at the top. With a missing launcher the new hook scripts let Git continue. When the managed skill source disappears, pg runs `paseo plugin ls --json` with a two-second timeout. A successful empty list confirms removal. For a nonempty list, every row must have an absolute `path` whose `paseo-plugin.json` declares a nonempty manifest ID other than `projectgarden` to confirm removal. The hook then removes marked hooks from its current repository and suggests `pg uninstall --yes`. Inconclusive checks let Git continue and preserve the hooks.

### Inventory and Cleanup JSON

`pg toolchain status --json` is read-only and returns absolute paths. The same JSON can be requested after install, refresh, or a directory change.

| Field | Contents |
|---|---|
| `state` | `absent`, `installed`, `needs-repair`, or `external` (external pg and all six external skills in a skill directory, without a manifest) |
| `runtime` | `path`, `exists`, and the `pgtool` and `manifest` paths |
| `relay` | `path`, `target`, `mode`, and `state` (`ok`, `dangling`, `missing`). Copy mode reports whether the saved source is reachable |
| `pg` | `path`, `state` (`managed`, `external`, `missing`, `stale`), managed payload `version` or `null`, and `entrypoints` with the same path, state and version fields |
| `skills` | Directory objects with `path`, `state` (`on` or `off`), `mode`, and `exists`. Their `skills` carry `name`, `path`, and `state` (`managed`, `managed-copy`, `external`, `missing`, `broken`) |
| `hooks`, `hook_repos` | Project groups with `repositories`, and standalone repositories after the `hook_repos` deduplication above. Each repository has `path`, `hooks_path` (the active hook directory), `bypassed: true` when `core.hooksPath` points elsewhere, and up to four `hooks` with `name`, `path` (or `null` for an unavailable repository), `state` (`ok`, `outdated`, `foreign`, `missing`, `no-repo`, `unreadable`), and `exempt: true` for another tool's `pre-push` in a repository without `check` or `review_paths` (every standalone repository qualifies). With `commit_msg: off`, `commit-msg` appears only while an earlier pg hook remains (`outdated`, which `pg hooks` removes) or the file is unreadable. See `hook_rows` and `standalone` in `fixtures/toolchain.json` |
| `legacy` | Settings files with obsolete pg session hook commands |
| `data` | Entries with `path`, `kind` (`plugin-data` or `worktrees`), and `exists` |
| `errors` | Paths that could not be inspected and their reasons |

Each `hooks` group includes `id` (board project slug), `key` (managed project key), `name`, `path`, `worktrees` and `repositories`. When configuration is unreadable, the checkout basename supplies the name and slug, and the index still supplies the key. See `hook_groups` in `fixtures/toolchain.json`.

Status includes prospective installation paths before consent. `pg quota --json` also reads without creating directories.

- `pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]` previews by default. Only `--yes` without `--dry-run` applies the cleanup. Preview keys are `remove`, `keep`, and `edit`, with optional inspection `errors`. Applied results use `removed`, `kept`, `edited`, and `failed`. Each row names its absolute `path`, `kind`, and a `reason` for retained or failed items. An incomplete inspection or a failed action exits 1 and reports affected paths.
- Cleanup removes managed skills, marked Git hooks, legacy pg session hook entries, marked launchers and the runtime. Created skill and launcher directories are removed when empty. `--keep-hooks` preserves Git hooks and legacy settings entries. `pg hooks --remove [--all | --extras] [--json]` removes only marked Git hooks for the selected project, all projects and standalone hook repositories, or only the standalone hook repositories. `pg hooks --extras [--check]` installs or checks only the standalone hook repositories. Combining `--all` and `--extras` is a usage error.
- Purge also removes the consolidated plugin data and eligible Git worktrees under the default or configured worktree roots. A worktree must match pg's checkout naming and local claim record, including the detached dependency checkout derived from that claim. Removal uses `git worktree remove` without force. Locked or current checkouts, local files or uncommitted changes (including ignored files), and unrecognized directories are retained and reported. Worktree branches remain in Git.

## Changes

- 146: Specify release inventory, automatic publication, remote tag verification, manual guides and the release session reading list.
- 145: Add `write-docs`, `pg-grill`, and `pg-domain-modeling` to the managed toolchain. Default `pg req confirm` to `pg-grill`.
- 144: Separate deployment scope from release mode. Derive release progress and package versions from Git and add release configuration commands.

- 143: Read the Paseo session list and approval prompts in parallel under a shared 3s deadline instead of one after the other within 0.8s.
- 142: Link auto-advance steps to their planning session in Paseo and detach unarchived steps at finish. Report detachment failures alongside archive failures.
- 141: Add the read-only `pg step rm` preview, revision checks and confirmed inbox cleanup. Include archived dependents in removal blockers.
- 140: Trim project names at onboarding, normalize board slugs and new managed directory names, match sessions with padded project names, and include project IDs and keys in hook groups.
- 139: Finish Windows merges when Git detaches a worktree but the invoking shell keeps its empty directory open. Retry directory removal during later worktree maintenance.
- 138: Record second-precision inbox registration timestamps and use them to order pending items within their registration day.
- 137: Default standing roles recognize English and Chinese names. Code volume covers more languages and ignores common generated files. The versioned line-count cache is rebuilt from Git history on first use.

- 136: Identify installed Project Garden plugins by manifest ID when checking for removal.
- 135: Use Windows Job Object and host CPU counters for full-suite test health, report built-in per-class CPU as unsupported, and enable managed Windows launchers, skill copies and Git hooks.
- 134: A requirement session record no longer makes a discussion, digest, review or other plugin session that only edited the requirement hold its clarification or detailing.
- 133: Store inbox question cards and replies in `pg-questions` and `pg-answers` fences. Add structured CLI input, card and reply fields in the inbox and waiting protocol, and readable text for previews and session context.
- 132: Keep external worktrees and local branches on pause, release their claims, and resume on the retained worktree.
- 131: Adopt the Project Garden schema, plugin ID, session label, data and worktree paths, and launcher and hook markers. Remove the pre-release local data importer and its toolchain status entries. See [ADR 0027](../docs/adr/0027-projectgarden-brand-and-hard-cut.md).
- 130: Compare test-line counts against the merge base for ratio exemptions. Drop legacy `<metric>:tests` from baseline drafts and `baseline_tests` from `pg health --json`. Ignore legacy baseline test counts when checking for loosening.
- 129: Store attachments with managed plan content, keep draft attachments on the device, and expose attachment commands and metadata.
- 128: Give auto-advance an inline deployment tool, persist its attempts across reloads, and use its live state for deployment links and mutual exclusion with manual deployment.
- 127: Emit repository labels and Git hook names as structured `hook-git` reminder entries in `pg project-data`.
- 126: Recognize English scouting titles and unchanged-approach conclusions in `pg review`. Generate manual deployment guides in the project language and accept English and Chinese section headings.
- 125: Store unsupported reasons as language-neutral `{text, values}` in detail rows and health history, and render them in the reader's language in `pg health show --json` metric `reason` and `pg project-data` `latest.unsupported`.
- 124: Allow named `pg take` to adopt an external worktree recreated after an unpublished branch was removed, keeping its previous start records.
- 123: Restrict `pg step triage` to writing `promote` or `fix` and accept historical `delete` records when reading plans. Remove the `pg step add --correction-only` option and its registration notice.
- 122: Add `project_details[].requirements[].auto`, true when the requirement page's `confirmed_with` is `auto`.
- 121: Aggregate Paseo descendants and paired native runtime activity before session matching. Preserve the main session link, target descendant approvals in `reply`, and emit `runtime_busy: true` for a local override.
- 120: Deduplicate `hook_repos` against local projects and each other, list `commit-msg` under `commit_msg: off` only for a leftover pg hook, add the repository-level `bypassed` flag and the hook-level `exempt` flag to toolchain status, and add `pg hooks [--remove] --extras`.
- 119: Add `promote`, `detail`, `retro`, and `deploy` model cells, specify their inheritance and source markers, and let the machine default table restore inheritance for those cells.
- 118: Report claimed steps that stopped without merging in `pg status`, `pg next --json`, the board, and `pg_sessions`.
- 117: Add `project_details[].deploy_list` with whole-step deployment counts, groups, and their timeline stages.
- 116: Synchronize provider availability through `pg models list-set [--snapshot]`, retain cached model names and aliases, and specify fallback results and write validation.
- 115: Refresh cached code-health wording after upgrades and clarify bilingual reminders and time-limit labels.
- 114: Specify local Git onboarding, branching and landing, the zero-commit flag, `pg detach`, the ignore list and the auto-adopt setting.
- 113: Add `pg req rm`, its cascade and revision checks, and its read-only preview protocol.
- 112: Specify the managed pg and skill runtime, toolchain inventory and uninstall JSON, and the Git hook check after plugin removal.

- 111: Consolidate pg local data under plugin-data with a one-time migration from the legacy directories.
- 110: Remove the legacy `claude_hooks` config key (ignored at runtime) and its project settings checks. Paseo dispatch prompts carry the configured startup reading list.
- 109: Match and retain observations by test suite, and backfill test duration history after squash merges and rebases. Add the `unsupported` status, `missing` and `pending` fields, and `pg health measure`.
- 108: Remove legacy custom timing metrics and manual timing submission. Code health JSON uses `unmeasured` for missing observations. Built-in test health still supports custom timing artifacts and local run summaries.
- 107: Use step merges for the daily chart and review. Remove the total merge count from project data and review JSON.
- 106: Allow clarification and idea promotion titles to include a description while retaining their planning task.
- 105: Retain the creator in requirement session records and board links after later edits.
- 104: Include all historical fixes in `project_details[].fixes`.
- 103: Distinguish requirement creation from later writes in local session records and board links. Group & Promote dispatches can select a clarification mode, and the board and dispatch guard share clarification occupancy rules.
- 102: Weekly review counts a scouting step as unnecessary when its body or a linked work document states `前提全对、做法没变` as a conclusion. Acceptance sections, quotations, and fenced examples are excluded.
- 101: Match specialist planning sessions through the unified planning role in Read First and remove the old bare specialist names.
- 100: Evaluate planning archive candidates per session, use the unified planning title, and expose `deploy_auto` in four-layer project details.
- 99: Use `规划` for the default standing planning role and for matching Chinese planning session titles in Read First.
- 98: Structured plan writes, tidy, and ordinary sync preserve drafts outside their changed paths. A draft that blocks remote checkout leaves sync pending.
- 97: Requirement session records survive confirmation and include step-file writes. Board data links them for `clarified` requirements too, adds `at`, and keeps recorded IDs with `status: "unknown"` when the Paseo snapshot is unreadable.
- 96: Place confirmed requirements with no steps in the `promote` stage after requirements awaiting clarification. Their row keeps the `needs-details` status and `detail` action.
- 95: Classified task-specific planning titles and setup sessions for Read First, limited deploy activity to deploy titles, and added local requirement session links to board data.
- 94: Removed the four board groups: `pg groups` rows no longer carry `group` and the payload no longer has `groups`. Rows are placed by `stage` alone.
- 93: Added board row stages and stage ordering, multiline idea bodies and persisted idea order, and atomic promotion from multiple ideas. Requirement JSON exposes source idea IDs as arrays.
- 92: Split `session-idle` from `paused`. Unified step claim, blocker and action evaluation, added occupied orphan steps to the resume queue, and aligned requirement row priority with step actions.
- 91: Added the step dependency graph to `pg graph --json` and `pg groups --layers`, with hard prerequisite waves and scope overlaps.
- 90: Added candidate triage records and the `candidate_triage` board groups. Candidate registration can advise a miscellaneous fix. Moving a candidate to a fix or requirement requires a reason.
- 89: Added stored ideas, `pg idea`, and atomic promotion with `pg req add --from-idea`. Project details expose ideas as `{count, items}` and include requirement source idea IDs.
- 88: Added stage timestamps, the selected deploy tag, and detailing steps to `pg step-data`.
- 87: Classified `复盘` and `review` as `plan` sessions for startup prompts.
- 86: Reduced the step track to five cells (four without deployment) and kept candidates outside it as `kind: candidate` and `state: candidate`. Unified requirement ordering in `PLAN.md`, added the `clarify` claim blocker, and added `candidates` to the project details payload.
- 85: Kept health warnings in Project Data with `health[].warn[].step` set to `null`. Refresh removes legacy automatic warning candidates.
- 84: Added `pg review --mark` and `last_review_date` in `pg project-data`, derived from the managed plan's Git history.
- 83: Counted steps across all requirements in `pg groups --layers` project progress totals and completed counts.
- 82: Removed the transitional `days[].merges` field from `pg project-data`.
- 81: Unified merge statistics for project data, weekly reviews, and cost per step merge. Added the local test duration history and its project data series.
- 80: Added project `seats` and step `blocker_codes` to the four-layer data, separated `ready-to-resume` from blocked `paused` rows, and limited `start` actions to unblocked steps.
- 79. Moved the parallel step limit to local `projects.json` and `state/<dir>/local.json` and added the `pg limit` commands.
- 78: Added the bilingual, Git-backed inbox layout, `pg inbox` commands, and language-neutral inbox projections. Replaced the local action-item completion store and added resolved outcomes to session context.
- 77: Removed legacy UI text fields from `pg groups`, `pg step-data`, `pg project-data`, `pg next`, and `pg status` JSON. Grouping, waiting items, stages, and housekeeping reminders use language-neutral codes and parameters; overlap paths use `scope_items`; start records use `hit_ids`.
- 76: Standardized bilingual plan headings, project template `language`, and local `timezone`. Deploy tags use UTC with `Z` (still reading legacy untagged UTC+8). Added semantic section slots, status/blocker codes, waiting parameters, and structured housekeeping reminders.
- 75: Added `sessions` to step rows/details and `deploy_sessions` to project details with language-neutral `source` and `match` codes, retaining multiple and closed-unarchived sessions.
- 74: Added `pg pause` and local pause records; listed resumable steps before `ready`, added `resume` action, and exposed pause timestamp/reason/blockers.
- 73: Grouped scope overlaps by started step; switched overlap paths to `items`, added `req` to `overlap`/`unscoped`, added `used`/`limit` to `full`, added `overlapping_steps`, and unified blocker wording.
- 72: Allowed per-suite `slow-count` baselines and section-checked evaluation of measured suites.
- 71: Allowed `pg plan push` to name specific files, validating the resulting commit while keeping other working-tree edits intact.
- 70: Added local `machine.json` settings, `pg quota --json`, and `jobs`/`quota`/`over` fields in timing v2.
- 69: Added reference-machine budget `base`, local ratio status, and per-suite per-class unit conversion on reference-machine switches; normalized standard timing checks to reference CPU seconds.
- 68: Added built-in test health, suites, three-level config commands, timing v2 run observations, `test_health` status, and warning-linked backlog ideas.
- 67: Added `difficulty`, `types`, `hits` to step rows/details and the difficulty/type column to `pg step list`; standardized hardness-question names with legacy read compatibility.
- 66: Added `detailed_by` to step rows/details, surfacing detailing/prerequisite blockers and omitting `detail` actions on blocked `needs-details` steps.
- 65: Treated plan-only steps as `no_deploy` before merge and empty-tree merges as directly completed and auto-closed by `pg land`.
- 64: Switched code health to `pg health`, repo `.health.json`, managed three-level policies, and v2 JSON output; required baseline reasons on metric definition changes and uncapped entry deletions.
- 63: Added per-section check stamps for `pg check`, `--all` (missing sections only), `--force` (rerun selected), dependency-tree matching during merge, and `check-stage-credentials.json`.
- 62: Blocked re-merging closed steps and new commits on already-merged branches; added `merged-branch-commits` housekeeping reminder, `deploying` state, and project-level deploy reply waiting items.
- 61: Consolidated on the managed plan store; removed in-repo plan discovery, one-off migration, in-repo plan commit hooks, and governance-doc stamp exemptions; moved machine settings into `projects.json`.
- 60: Added `pg plan migrate-external` dry-run/backup/validation and independent `project_dir` support for multi-repo managed projects.
- 59: Added managed plan store project keys, config/local state, body commands, and three-mode sync conventions.
- 58: Added step `after` prerequisites with missing/self/cycle validation, merge-gated claiming, and dependency fields in board/detail outputs.
- 57: Unified the `ready` cell and group status naming.
- 56: Removed legacy `port`, `listen`, `skill_dirs`, and `launchd_label` config keys (ignored at runtime).
- 55: Added repository main `head` and `head_at` to each health entry in `pg project-data`.
- 54: Installed session hooks and `.worktreeinclude` across sub-repositories with local exclude checks and silent exit outside projects.
- 53: Added `pg refresh`, mirror/health timestamps in `pg project-data`, and write-back LOC caching.
- 52: Bound Paseo sessions on claim/resume, prioritized Paseo in status/UI, added provider `label` in model lists, and skipped unlisted providers when cached.
- 51: Consolidated `pg project-data` housekeeping reminders by category.
- 50: Added external worktree adoption on named `pg take`, retained external worktrees on merge, cleaned merged idle local branches on tidy, read primary-checkout config for events, recognized Git worktrees in costs, and checked `.worktreeinclude` in `pg hooks`.
- 49: Switched model tables to full model IDs with automatic backup/migration and added `pg models list-set`.
- 48: Included overlapping step/requirement names in four-layer blockers and explicit error reasons in reassignment prompts.
- 47: Added automatic close-out in `pg land` for `no_deploy` projects and `land-tidy.json`.
- 46: Added `pg groups --layers` overview/project/requirement layers, `pg step-data`, and `layout/layers.json`.
- 45: Added `pg project-data` and `layout/project-data.json`.
- 44: Added `pg models show|set` and `layout/model-commands.json`.
- 43: Added `pg deploy mode` commands, `DEPLOY.md` validation, and `no_deploy` default in `pg init`.
- 42: Added `waiting`, `nonurgent_items`, and `pg owner done` (`--note`, `--undo`).
- 41: Added auto/manual/none deploy modes (project default + repo override), per-repo branch completion, and 6-cell flow for non-deploying projects.
- 40: Bound Claude Code sessions on claim/resume, showed session state in `pg next`, normalized model names against cached lists, and added `layout/start-records.json`.
- 39: Added `pg groups` and `layout/groups.json`.
- 38: Removed legacy layout migration and old plan readers; schema rejected retired keys (`plan`, `plan_done`, `block_docs`, `review_model`).
- 37: Allowed editing step details after dropping unpushed branches and reopening/unopening requirements.
- 36: Added `model-list.json` availability checks and `models-log.jsonl` table versioning.
- 35: Anchored layout repo resolution, synced doc pointers on migration, added `--done` filtering, and hid unresolved default branches on closed steps.
- 34: Added local model tables, project overrides, suggestions, and start records; removed `pg effort` and `review_model`.
- 33: Cut over CLI, board, commits, and pushes to the two-layer plan layout with confirmed-requirement gating and per-head merge-failure tracking.
- 32 (11-27): Added layout migration convention and `layout/migrate.json`.
- 31 (11-27): Added the two-layer plan layout (`requirements/`, `steps/`, `PLAN.md`, `OWNER.md`), short names, seven cells, six markers, four requirement states, and `layout/` fixtures.
- 30 (11-27): Refined `repos[].deploy` opt-in/out and `with` roles, `pg deploy --mark`, `!` exclusions in `check_stage.paths`, and active-section progress lines during `pg land`.
- 29 (11-26): Added `pg deploy`, `deploy-tags.json`, `read_first`, `session-kinds.json`, `depends_on`, long-section progress lines, and security-path reminders on claim.
- 28 (11-26): Added `check_stage` sections, `check-stages.json`, `repos[].merge_runs_check`, and pre-push format validation in `pg land`.
- 27 (11-26): Added `pg land`, `repos[].merge`, and `land_wait_minutes`.
- 26 (11-26): Added `Costs` (`costs.json`), `prices` overrides, and default standing `roles`.
- 25 (11-26): Added `Review Records` (`review-paths.json`, `review-records.json`), `repos[].review_paths`, and `rebase`/`review` history ops.
- 24 (11-26): Added `Scopes and Claiming` (`scopes.json`) and `line_limit` slot enforcement.
- 23 (11-19): Disallowed opening on add and made `--when` optional in legacy plans.
- 22 (11-19): Promoted missing spec pages on open blocks from warning to error in legacy plans.
- 21 (11-19): Added `Check Stamps` (`check-credentials.json`) and `squash`/`revert`/`check` history ops.
- 20 (11-19): Added big-file commit/push guards (`big_file_limit`, `big_file_allow`, `big-files.json`).
- 19 (11-19): Added `upstream` (`tags`, `subtrees`) to measure only own lines in derived repositories.
- 18 (11-19): Made block opening command-only in legacy plans.
- 17 (11-18): Added `skill_dirs` to local project lists (later removed in v56).
- 16 (11-18): Added `Real Information` (`real-info.json`) scanning on pushes and whole-repo checks.
- 15 (11-18): Added per-block spec pages in legacy plans.
- 14 (11-18): Added legacy plan migration and `step unbranch`.
- 13 (11-18): Enforced whole-file legacy plan checks on commit/merge/push and added `pg plan tidy`.
- 12 (11-18): Added two-tier `pg plan check` reporting with file and line numbers.
- 11 (11-18): Added structured plan-editing commands.
- 10 (11-18): Disallowed `#` prefix on step numbers and numeric-only aliases.
- 9 (11-18): Introduced structured table format for legacy plans.
- 8 (11-17): Checked newly registered items against `value + grow` vs new-item caps; treated wholly unmeasurable metrics as `red`.
- 7 (11-17): Counted raising or backfilling `<metric>:tests` on registered ratios as loosening.
- 6 (11-17): Switched busy detection to prefer `others` (> 0.75 × cores) and mean load minus 1 (> 1.5 × cores).
- 5 (11-17): Defaulted busy-detection `cpus` to performance cores instead of total cores.
- 4 (11-17): Reported overruns from all-busy 3-run medians as warn-only (`busy`).
- 3 (11-17): Added `times.schema.json`, custom timing metrics, single-value metrics, provisional new-item rerun confirmation, and `<path>::<name>` change matching.
- 2 (11-17): Added code-health config schema and engine fixtures (globs, counts, comparison, loosening, board parsing).
- 1 (11-16): Initial specification.
