# pgtool

The Project Garden CLI, `pg`, takes work from plan to merge, deployment, and release. Uses the Python standard library only and requires Python 3.9+. For the visual board, open the Projects page in the Paseo sidebar, provided by `tools/paseo-plugin/` in this repository.

## Install

Install as a standalone CLI with `uv` or `pipx` (installs `~/.local/bin/pg`):

```bash
uv tool install "git+<repository URL>@pgtool-v<version>#subdirectory=tools/pgtool"
```

From a local checkout, run `uv tool install --reinstall <checkout>/tools/pgtool` (which `install.sh` at the repository root does). `pipx install` works the same way.

Verify the installation with `pg --version`. Onboard a new project by running `pg plan init` inside the code repository or any worktree; the first `pg req add` also auto-onboards it.

## Commands

| Command | Purpose |
|---|---|
| `pg plan init [--root <dir>] [--name <name>] [--language en\|zh] [--init-git]` | Onboard a project and detect its main branch. Use `--init-git` to initialize an ordinary folder. `pg init --hooks` also installs this tool's Git hooks |
| `pg plan path/status/push/pull/sync ...` | Locate plan paths, view or configure sync, commit manual plan edits, and push/pull the plan |
| `pg detach [--dry-run] [--purge-data] [--json]` | Detach a project from Project Garden, clean up its pg Git hooks and add it to the ignore list. Keeps the local plan and state by default |
| `pg plan ignore <path>`, `restore <path>`, `ignored [--json]` | Manage the machine's onboarding ignore list |
| `pg plan auto-adopt [on\|off] [--json]` | Read or store the auto-adopt preference for the Paseo integration. Defaults to off |
| `pg req add`, `order`, `list` | Register, reorder, and list requirements. Registration appends to `PLAN.md` and confirms session-raised requirements immediately |
| `pg req confirm <requirement> [--skill <name>]` | Record the confirmation date and skill. The skill defaults to `pg-grill`. Project setting `grill_skill` overrides it, and `--skill` takes precedence. |
| `pg req add <slug> <title> --from-idea <id> [--from-idea <id> ...]` | Promote one or more ideas to one requirement in a single plan commit, keeping their text in Original |
| `pg req rm <req> --why "<reason>" [--cascade] [--rev <revision>] [--dry-run]` | Delete an unstarted requirement. Preview with `pg req rm <req> --preview [--json]`. Add `--cascade` to confirm linked changes and `--rev` to apply the preview you saw. See [Requirement removal preview](../../spec/README.md#requirement-removal-preview). |
| `pg step rm <step> --why "<reason>" [--cascade] [--rev <revision>] [--dry-run]` | Delete an unstarted step. Any dependent step, even an archived one, blocks deletion. Preview blockers, inbox changes and attachments with `pg step rm <step> --preview [--json]`. Pass the preview's `rev` with `--rev` and add `--cascade` if inbox items will change. See [Step removal preview](../../spec/README.md#step-removal-preview). |
| `pg idea add ["<text>"]` | Record an idea and print its ID. Omit the text to read the full body from stdin |
| `pg idea list [--json]` | List ideas in saved order, with unlisted ideas first by newest registration |
| `pg idea edit <id> ["<text>"]` | Edit an idea by ID. Omit the text to read the full body from stdin |
| `pg idea order` | Read one idea ID per line from stdin and save the order in one plan commit |
| `pg idea rm <id>` | Delete an idea. The plan's Git history retains the original file |
| `pg req show <req>`, `pg step show <step> --body` | Read complete plan files; replace bodies from stdin or `--file` with `pg req body <req>` or `pg step body <step>` |
| `pg step add <slug> <title> --req <req> --difficulty <level> --type <type> --hit <ids>` | Register a step under a confirmed requirement. Use `--fix` or `--candidate` for standalone work. Use `--hit 0` if none apply. Edit before start with `pg step detail` |
| `pg step list --candidate`, `pg step list --state candidate` | Filter by candidate kind or by the separate candidate state |
| `pg status [--json]`, `pg req list`, `pg step list`, `pg step show <step>` | Inspect requirements, steps, branches, and derived states; steps match by short name or migrated alias |
| `pg models show`, `pg models set '<JSON>'` | Read and update model tables for the UI (`--project <slug>` for project overrides); see [Model Table Commands](../../spec/README.md#model-table-commands) |
| `pg models list-set [--snapshot]` | Sync model lists and provider availability from JSON on stdin. A complete snapshot marks omitted providers unavailable while keeping their cached models. See [Model Table Commands](../../spec/README.md#model-table-commands). |
| `pg limit show [--json]`, `pg limit set <positive-integer\|default>` | Read or set the local parallel step limit. Add `--project <slug>` for a single project. See [Parallel Step Limit](../../spec/README.md#parallel-step-limit). |
| `pg groups [--config <path>] [--layers]` | Fetch board [grouping](../../spec/README.md#grouping) for the plugin; `--layers` adds overview, project, and requirement data |
| `pg step-data <step> [--config <path>]` | Fetch one step's sessions, dates, blockers, commits, and raw body by short name or alias; see [Four-Layer Project Data](../../spec/README.md#four-layer-project-data) |
| `pg project-data [--config <path>]` | Output code size history, daily step merges, test duration history, deployments, releases by version, code health, and housekeeping reminders. See [Project Data](../../spec/README.md#project-data) |
| `pg refresh [--json] [--config <path>]` | Push pending plan commits, update Git mirrors and code health, backfill LOC cache, and prune stale records |
| `pg timezone show [--json]`, `pg timezone set <IANA\|system>` | View or set the local time zone (follows the system by default; override per call with `PG_TZ`) |
| `pg next [--json]`, `pg take [<step>]`, `pg start <session> <branch>` | List resumable steps then ready steps; unnamed `pg take` claims the first claimable ready step, `pg start` resumes a branch; checks prerequisites, scopes, and slot limit and records model/effort |
| `pg pause <step> --why <reason>` | Pause a step and release its slot. Keeps local-mode branches and branches already pushed in remote mode |
| `pg check`, `pg reviewed`, `pg land [<step>] [--dry-run]` | Manage check stamps, security-path review records, and landing into main (merge failures tracked per branch head) |
| `pg deploy mode show`, `set`, `template` | Inspect repository deploy modes and scopes, configure project defaults or per-repo overrides (including `--local` or `--shared` scope), and generate a blank `DEPLOY.md` template (`pg deploy mode --help` for usage) |
| `pg deploy [--local \| --shared]` | Run configured deployments. Record on this machine with `--local` or share under `refs/pg/deploy/` with `--shared`. Older settings keep `deploy/*` tags |
| `pg release mode show`, `set`, `template` | Configure release tracking for the project or one repository. These commands do not publish a version |
| `pg release target set`, `rm` | Manage package paths, tag prefixes and the primary version to display |
| `pg release status [--json]` | List versions, changes, draft entries and pending steps for each target. Flag steps that still need deployment verification |
| `pg release [--repo <repo>] [--dry-run]` | Preview or run one repository's automatic release command |
| `pg release --mark <tag> [--target <name>] [--repo <repo>]` | Verify a published tag on origin and archive completed work. Safe to repeat |
| `pg plan tidy` | Archive completed steps and requirements. Steps that need a release wait for version tags on every affected package |
| `pg inbox <command>` | Register, read, resolve, reopen, or remove questions and actions. See [Inbox Files and Commands](../../spec/README.md#inbox-files-and-commands) |
| `pg plan check` | Validate plan layout and format |
| `pg brief`, `pg review`, `pg words` | Print startup brief, review report, and status vocabulary |
| `pg hooks` | Write pg hooks under `.git/hooks/`, preserve external hooks and clean old pg session hook entries. Detaching or uninstalling removes the pg hooks. `--check` inspects hooks and any required `.worktreeinclude` entry. `--all` adds every local project and the standalone `hook_repos`; `--extras` handles only `hook_repos`. `--remove [--all \| --extras]` removes marked Git hooks. |
| `pg toolchain status [--json]` | List skill directories, pg, runtime paths, Git hooks, old session hook entries, and data locations |
| `pg toolchain install --skills <directory> [--dir <directory>]…` | Consent to managed installation of `pg` and all six built-in skills. Repeat `--dir` to choose skill directories. |
| `pg toolchain refresh --skills <directory>`, `pg toolchain dir <directory> on\|off` | Add new built-in skills to enabled directories or change the selection. External skills stay in place. |
| `pg uninstall [--dry-run] [--yes] [--purge-data] [--keep-hooks] [--json]` | Preview or remove managed toolchain files. Add `--yes` to apply. |
| `pg health [<group>...]` | Run code-health checks per managed policy (`pg health --help` for options) |
| `pg health measure [<suite>…] [--repo <repository>] [--project <project-key>]` | Fill missing suite observations and local ratios in a temporary checkout of local main |

The managed plan store lives at `${PASEO_HOME:-~/.paseo}/plugin-data/projectgarden/` and is local-only by default. To sync across machines, configure a target with `pg plan sync set`. Commands resolve projects from the current repository or `--project <project-key>`. Sandboxed sessions need write access to the managed store to commit plans. File layout and sync rules: [spec](../../spec/README.md#managed-plan-store).

Git repositories can claim, pause, land and record deploys locally. When the shared checkout starts tracking main on `origin`, pg switches to remote collaboration. `--init-git` creates an empty initial commit for empty folders when Git identity is available. For folders with files and existing zero-commit repos, review `.gitignore` and make the first commit before claiming a step.

`pg take` and `pg start` accept `--provider` and `--model` to record actual usage (pass the selected model identifier, or alias if Claude Code selected one). Effort is read automatically from the session environment when available; pass `--effort` only when unreadable. Review subagent suggestions appear separately in claim output. Local table and project override formats: [Model Tables and Start Records](../../spec/README.md#model-tables-and-start-records).

## Publishing a project version

Run `pg release mode show` to check the method and tag prefixes. Use `pg release status` to review each target since its last formal version on main. If the inventory warns about stale data, reconnect to origin and run it again. Check the suggested versions against package manifests and confirm which targets to publish. Use `--json` for the [inventory fields and version rules](../../spec/README.md#release-command).

- For manual publication, start with `pg release mode template` and fill the four sections in the repository's `RELEASE.md` before running `pg release mode set manual`. Follow the guide, push a formal version tag on main, then run `pg release --mark <tag>`. Use `--target` to check the package name.
- For automation, set `pg release mode set auto --command './publish {commit} {root}'` with your own script. Run `pg release --dry-run` first. When ready, run `pg release`. If several repositories publish, add `--repo <name>` to both commands. The script runs in the clean shared checkout on main. It receives the commit and project root as shell-quoted arguments and must push the version tags to origin.

After publication, `pg` checks remote tags and runs `pg plan tidy`. Only targets with changes need new tags. If the command fails, check the log under `release-logs/` and verify what reached users before retrying. If a tag arrives later through CI, run `pg release --mark <tag>` to finish. Set `read_first.release` to list instructions for release sessions in `pg brief`.

## Projects Page

Install the Project Garden plugin on the machine running the Paseo daemon. The plugin reads onboarded projects from `${PASEO_HOME:-~/.paseo}/plugin-data/projectgarden/projects.json` and runs `pg refresh` every two minutes. Any device connected to that Paseo daemon can open the Projects page from the sidebar.

The managed toolchain includes `projectgarden-rules`, `dev-workflow`, `commit-style`, `write-docs`, `pg-grill`, and `pg-domain-modeling`. After you approve installation, the plugin refreshes enabled directories on startup and preserves external skills with matching names.

## Managed toolchain cleanup

Run `pg uninstall --dry-run` to see what will be removed, kept or edited. Run `pg uninstall --yes` to apply at the confirmed paths. The default cleanup keeps project plans and local data. To also remove consolidated data and clean pg worktrees, first preview with `pg uninstall --dry-run --purge-data`.

The managed `~/.local/bin/pg` still runs after its Paseo plugin directory is removed. It can run its own uninstall. Upgrade existing repository hooks with `pg hooks --all` to pick up the missing-launcher and plugin-removal checks. The [toolchain specification](../../spec/README.md#managed-toolchain) describes ownership, worktree protections and JSON output.

## Upgrading and Releasing

- Releasing: bump `__version__` in `src/pgtool/__init__.py`, add an entry to `CHANGELOG.md`, and tag `pgtool-v<version>` after merging into `main`.
- Upgrading locally: rerun `install.sh` at the repository root to reinstall `pg` and reload the Paseo plugin.
- Developing without reinstalling: run `PYTHONPATH=src python3 -m pgtool <command>`; do not run `pg init` against your real project list.
- Testing: run `PYTHONDONTWRITEBYTECODE=1 python3 scripts/tests.py` from the repository root. `tests/harness.py` creates isolated temporary projects with fake `HOME`, bare remotes, and stubbed `launchctl`. Add a failing test before changing behavior; spawn background processes through `Project.spawn` so `close()` cleans them all up.
