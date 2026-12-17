# pgtool changes

## 28.3.0

- Convention version 143: fetches Paseo session lists and pending approval prompts in parallel under a shared 3-second deadline instead of sequentially within 0.8 seconds.
- Convention version 144: separates deployment scope (`deploy_scope`: `local`, `shared` via `refs/pg/deploy/`, or legacy `deploy/*` tags) from release mode, adds `pg release mode` and `pg release target` configuration commands, derives multi-target release progress and package versions from Git, and recognizes external version tags and shared deploys from other machines on `pg refresh`.
- Convention version 145: manages all six built-in skills (`projectgarden-rules`, `dev-workflow`, `commit-style`, `write-docs`, `pg-grill`, and `pg-domain-modeling`) in `pg toolchain`, defaults `pg req confirm` to `pg-grill`, and checks conflicts across all six skills during installation.
- Convention version 146: adds `pg release status` to inventory changed targets, pending steps awaiting deployment or release, suggested next versions, and changelog drafts; adds `pg release` automatic publishing and `pg release --mark <tag>` with remote tag verification before archiving; validates four-section `RELEASE.md` guides and supports an independent `read_first.release` reading list for release sessions.

## 28.2.3

- Quota allocation reads each holder record in one operation and ignores incomplete records. Previously, a reader could combine bytes from two records during a slot handoff and mistake another process for an ancestor.
- Convention version 141: `pg step rm --preview` shows blockers and affected items. Removal checks the preview revision when supplied, requires confirmation for inbox changes and respects archived dependents.
- The board distinguishes a missing Codex sessions directory from one it cannot read.

## 28.2.2

- Convention version 139: on Windows, `pg land` completes the merge even when the invoking shell holds the detached worktree's empty directory open, and later worktree maintenance and uninstall cleanup retry removing that empty directory.
- Convention version 140: onboarding trims leading and trailing whitespace from project display names, normalizes leading and trailing hyphens and dots in board slugs and new managed plan directory names while keeping session matching compatible with older configs, and includes project IDs and keys in hook groups.

## 28.2.1

- Convention version 138: `pg inbox add` records the time an item was added in `created_at`, and inbox items added on the same day are listed in that order. Items without the field keep their short-name order.
- Windows: creating managed directories no longer fails on the drive root, uninstalling through `pg.cmd` returns Python's exit code instead of 1, and the managed launchers run Python in UTF-8 mode so piped input and output stay UTF-8 under any code page.

## 28.2.0

First public release. Earlier versions were developed in a private repository and are not published.

- `pg`, the Project Garden command line, implements convention version 137 in `spec/`. It uses only the Python standard library and runs on Python 3.9 or later on Windows, Linux and macOS, with messages in English or Simplified Chinese.
- Onboarding: `pg init` and `pg plan init` register a project and create its managed plan repository outside the code repository. `pg plan` locates, checks, tidies, pushes, pulls and optionally syncs the plan with a Git remote. `pg detach` and the ignore list remove a project and keep its local data by default.
- Plans: `pg req`, `pg step`, `pg idea`, `pg inbox` and `pg attach` edit requirements, steps, ideas, inbox items with question cards, and attachments in plan commits.
- Status: `pg status`, `pg next`, `pg graph` and `pg brief` derive progress from Git history, branches, worktrees, deploy tags and Paseo sessions, with model suggestions from the model table (`pg models`) and a local parallel step limit (`pg limit`).
- Steps through to deployment: `pg take` claims a step and opens a branch and worktree, `pg pause` and `pg start` hand work over, `pg land` merges main in, runs the project's checks, merges, pushes and cleans up, and `pg deploy` runs the configured deploy method, tags `deploy/*` and closes out deployed steps.
- Checks and code health: `pg check` records check stamps, `pg reviewed` records reviews of security paths, `pg health` measures architecture and test health against baselines that may only improve, `pg quota` shares local CPU slots, `pg real-info` scans tracked files for forbidden terms, and `pg review` reports time, rework and cost per step.
- Git hooks: `pg hooks` installs and checks the `commit-msg`, `pre-commit`, `pre-merge-commit` and `pre-push` hooks, with a per-project commit message policy (warn, block or off).
- Paseo integration: `pg groups`, `pg project-data`, `pg step-data` and `pg refresh` supply the Projects page. `pg toolchain` manages the launcher and skills installed by the Paseo plugin, and `pg uninstall` previews and applies cleanup.
- Windows: file locks, managed path traversal, atomic writes and process trees go through a standard-library OS adapter. Test health collects full-suite CPU time through Job Objects and host load through `GetSystemTimes`; per-class CPU time is reported as unsupported. The managed toolchain installs `pg` and `pg.cmd` launchers and marked copies of the skills, and hooks run under Git for Windows.
