---
name: projectgarden-rules
description: "Use when managing a software project's requirements, plan, board and code health: two layers (requirements and steps), question a requirement until it is clear before splitting it into steps, status derived from git and sessions, take work with pg take, only-improve baselines for architecture and tests, on-demand review, cleanup of working files and branches, session naming. Works for any project and any coding agent (Claude Code, Codex, etc.); each project's own paths and names live in its config."
---

# Project Garden rules

> **Language.** Reply in the language the user writes in. Write requirement pages, step bodies and inbox items in the project's `language` (`zh` or `en` in the project config; `pg init` and `pg req add` generate templates in it). This English text is the only master; there is no translated copy.

Two goals: code (production and tests) does not rot, and progress stays visible and in sync. One method: **machines enforce settled rules; humans write only intent**. The eight rules below are the rules; `references/` holds the formats. The `pg` command and starter templates come with the pgtool package (“Onboarding a project”).

## Eight rules
1. **One fact, one place.** A requirement lives only on its requirement page. A step's intent and approach live only in its step file. A rule lives on one page. A baseline lives in one file. Elsewhere, cite the path and section; never copy.
2. **Never write what can be computed.** Where requirements and steps stand (confirmed or not, branch merged or not, deployed or not, released or not), who is working, what is being waited on, which version is deployed or released and which is on main: all derived from git, deploy records, version tags, the agent runtime and events. Files hold no status, and nobody marks status by hand. Humans write only: what is wanted, how to do it, the order, who does it.
3. **Only-improve baselines.** Each quality number has one baseline. When it improves, the baseline tightens; when it worsens, the merge is blocked. To relax it, add a line `<name>-baseline: <reason>` to the commit message. See `references/code-health.md`.
4. **Code health has a level per metric.** Metrics with a stable counting method may be set to block; ones still being confirmed to warn; ones not adopted to off. Levels and per-group master switches: `references/code-health.md`.
5. **Machines gate taking and merging.** `pg take` refuses a step that is not Detailed (scope or difficulty/type missing) or is blocked (requirement unconfirmed, unmerged prerequisite), refuses when occupied steps have reached the limit, and refuses when scopes overlap with them. Merging into main: pushes to main need a check stamp (“Pushes to main need a check stamp”); touching security paths also needs a review record (“How rules are enforced”); after the merge, the step follows its lifecycle in “Requirements and steps” below. No hand-written “after merging, update the plan” chores.
6. **Ask first, register next, take last.** Question the Owner's request per the `pg-grill` skill (or the project's configured `grill_skill`) until the Owner says it is right and confirm it with `pg req confirm`; only then split it with `pg step add`. Exception: when the Owner checks Auto-promote or Auto-clarify in the dispatch dialog, the planning session decides per the dev-workflow skill, `references/planning.md` “Auto promotion”, and confirms with `pg req confirm <requirement> --skill auto`. Unconfirmed requirements cannot have steps registered or taken.
7. **Converge through review.** Run a review on demand when triggered by the Owner, in a fixed order (below). Finished requirements and steps move into `done/`. Docs describe only current practice; history lives in git.
8. **Files have a lifecycle.** Every working file hangs on a step: either list its path in the step file, or start its file name with the step's short name (e.g. `login-fix-notes.md`), which needs no listing. When that step completes, the board prompts you to delete it. Delete it at closing out; first move any conclusion worth keeping into the formal docs.

## Roles
| Role | Owns | Does not own |
|---|---|---|
| Project management (one) | These rules and scripts; the plan format; code-health metrics, levels and baselines; project review; cleanup and archiving | Writing features, merging, deploying |
| Planning session | Digesting resolved inbox items; questioning the Owner's requests; splitting and registering steps (scope, difficulty, type, approach); setting the order | Writing features |
| Step session | Takes one step with `pg take`, writes and tests it, merges into main with `pg land` | Changing baselines without a reason; raising the bar of the acceptance criteria |
| Deploy session | Deploys main with `pg deploy` at set times; configures deploy or release methods | The rules themselves |
How to start each, how far each goes, who questions, which model: the dev-workflow skill.

## Where status comes from (three layers, each independent of the next)
git (required); agent runtime and events (optional). What each layer reads, what it derives, how to hook it up: `references/agent-integration.md`. When a layer cannot be read, the board shows “Unreadable” and does not guess.

## Requirements and steps
Only two layers (Owner 11-27):
- **Requirement**: everything the Owner asks for is a requirement, however small. A group of work a session finds on its own is also registered as a requirement, without questioning, and counts as confirmed at once. One page per requirement, five sections written in the project's language. Headings and order follow `references/plan-format.md` “Requirement page”:

  | zh | en |
  |---|---|
  | 原始需求 / 需求目标 / 不做范围 / 验收标准 / 技术路线 | Original / Goal / Non-Goals / Acceptance Criteria / Approach |

- **Step**: always registered by a session; a requirement splits into one or more steps. A single-step small fix a session finds may stand without a requirement (`--fix`). When a session discovers an issue, follow `references/reconciliation-and-review.md` “Candidate triage rules” to decide whether to drop it, register a small fix (`--fix`), or register a candidate (`--candidate`); never register an Owner idea.
- **Idea**: a short proposal recorded by the Owner before promotion. For recording, ordering, and promoting ideas, follow “Ideas” in `references/plan-format.md`.
- **Files**: each project's plan and `config.json` live in the managed plan repository under `plugin-data`. `pg plan path` prints its path. `PLAN.md` only orders active requirements; `ideas/` holds Owner ideas before promotion; `inbox/` holds pending questions (`ask`) and in-person actions (`todo`) for the Owner, moving to `inbox/resolved/` once handled until planning digests and deletes them; `requirements/` and `steps/` hold one page each, and finished ones move into their own `done/`. Format, how status is derived, editing commands: `references/plan-format.md`; start with `pg init`, which copies the templates.
- **Status is derived entirely by machine**: requirement states, step cells and Started markers follow `references/plan-format.md` “Status”.
- **Change properties and order through `pg`**: after editing a body, run `pg plan push`; inside a sandbox, read and write bodies with `pg` commands. Commands and validation: `references/plan-format.md` “Editing the plan” and “Format checks”.
- **Run commands before reading**: taking work, planning and reviews start with `pg next`, `pg req list`, `pg step list`, `pg step show <step>`, `pg inbox list`, `pg idea list`, not with reading files (Owner 11-18: “the tool must be able to list the steps”).

A step's lifecycle, who does each stage and with what:
1. **Register**: the questioning or planning session runs `pg step add` with the requirement, scope, difficulty, which hardness questions hit, and type; the last three follow the dev-workflow skill, `references/planning.md` “Difficulty and types”.
2. **Take**: the step session starts with `pg take <step>`. If it cannot go on, it pauses with `pg pause <step> --why "<reason>"`, which frees its seat. A pushed branch is resumed with `pg start`.
3. **Merge**: the step session runs `pg land`.
4. **Deploy** (optional): the deploy method is one of three (auto, manual, none; dev-workflow skill, `references/deploy.md`). Auto runs `pg deploy`; manual follows `DEPLOY.md`, then `pg deploy --mark <commit>` records it. Deploy records follow `deploy_scope`: `local` stays on this machine only, `shared` writes non-tag `refs/pg/deploy/` refs, and legacy configs without a scope keep `deploy/*` tags.
5. **Release** (optional): the release method is one of three (none by default, auto, manual; dev-workflow skill, `references/release.md`), with one or more release targets mapped by path and version tag prefix. A person starts each release session, from the board's “Release” or by hand; it takes stock with `pg release status`, confirms versions with the Owner, publishes, then runs `pg release --mark <tag>` (manual) or runs `pg release` (auto). A step counts as released once a formal version tag (no prerelease) covers its merge for every affected target, including tags created outside `pg`; steps touching no target paths skip release. Auto-advance never publishes versions.
6. **Close out**: `pg plan tidy` archives a step only after it reaches its terminal stage (Merged when neither deploy nor release applies, Deployed when release is off or skipped, Released when release applies). `pg land` (when deploy is off) and `pg deploy` run it automatically; external release tags close out on the next `pg land`, `pg deploy`, or `pg plan tidy`; reviews are the backstop (`references/plan-format.md` “Closing out”).

## Parallel step limit
Each project counts steps claimed on this machine until they merge or pause. The machine default starts at 4, and projects can override it locally. `pg take` refuses new claims when the count reaches the effective limit. Read `references/reconciliation-and-review.md` “Parallel step limit” to adjust it during a review or take urgent work over the limit.

## Pushes to main need a check stamp
- Each repository sets `check` in the config (the checks to pass before pushing to main). `pg check` runs it and, on success, leaves a stamp for the current commit, matched by tree. `pg land` checks on the branch after merging main into it; merging into main needs no rerun.
- Push branches freely: archiving, sending for review and running checks on another machine all need a push first. Only entering main affects others.
- When it cannot wait (production outage): force with `PG_PUSH_REASON="<reason>" git push`; the cases that still get refused are on the page named in the next bullet.
- Everything else (where stamps live, how tree matching works, how hooks block, real information, forced-push records, upstream code, merge marks): when configuring checks or after a push to main is refused, read `references/push-and-hooks.md` “Pushes to main need a check stamp”.

## Session naming
- Name a step session `<project> <step title>`, a deploy session `<project> deploy` / `<project> 部署`, a deploy setup session `<project> deploy setup` / `<project> 配部署方式`, and a release setup session `<project> release setup` / `<project> 配发布方式`. Legacy Chinese titles `<project> 上线` and `<project> 配上线方式` remain recognized for backward compatibility. Roles that exist once per machine (project management, ops and the like) take no project name.
- Name board planning sessions `<project> planning | <task>` / `<项目> 规划｜<具体事项>`, including project-level scenarios and specialist tasks. The Owner can open a bare `<project> planning` / `<项目> 规划` by hand.
- For projects with a standing planning role, only the bare title and `planning | interactive` / `规划｜当面规划` are standing planning sessions. Review can list each idle task-based planning session for archival.
- A finished session (merged, paused, or delivered its result) does not archive itself; the session that dispatched it archives it (Owner 11-28). What to verify before archiving, who archives sessions nobody dispatched, how to report afterwards: `references/reconciliation-and-review.md` “Archiving sessions”.

## How rules are enforced
A rule a check can block is not also written as text. Drop blocking metrics and rules that found no problem for a quarter. Add a blocking metric after a real incident. The table lists only rules a machine blocks:
| Rule | Blocked by |
|---|---|
| Pushes to main pass the checks | The push hook accepts `pg check` stamps |
| Touching security paths needs review | Config `review_paths`; the push hook accepts review records written by `pg reviewed` |
| Occupied steps have a limit; scopes do not overlap | `pg take` refuses |
| No steps registered or taken under an unconfirmed requirement; registering a step needs difficulty, hit hardness questions and type | `pg step add` and `pg take` refuse |
| Commit messages comply | The commit-msg hook |
| Plan format and protected fields | `pg plan push` and the structured write commands. Pre-check the format with `pg plan check` |

## Machine reconciliation
Open the project's “Project data” in Paseo and look at “Housekeeping”. What it checks: `references/reconciliation-and-review.md` “Machine reconciliation”.

## Review (on demand, fixed order)
Run on demand when triggered by the Owner (the “Review” button at the top of a project's “Project data” in Paseo starts a review session): first run `pg review --config <config>`, then follow the checklist in `references/reconciliation-and-review.md` “Review”. To triage candidates on their own, follow `references/reconciliation-and-review.md` “Candidate triage rules”. To run reviews on a regular cadence, add a scheduled task in Paseo: run `paseo schedule create --cron "<cron>" --cwd <project-dir> --no-archive-on-finish "<prompt>"` (or create a recurring schedule in Paseo with `create_schedule` and `archiveOnFinish: false`).

## Onboarding a project
Install pgtool, run `pg init`, adjust the default config: follow `references/onboarding-and-board.md` “Onboarding a project”.

## What each project writes itself
How to check, merge and deploy goes into `config.json` in the managed plan repository. Editing it and machine-local settings: `references/onboarding-and-board.md` “Project config”. The style page (the page the project root rules name) holds what the config cannot: machines, accounts, conventions, decisions and judgments the Owner has made (e.g. the verification skill, the rollback method).

## Hooks
Install and check repository Git hooks with `pg hooks`. On a new machine or fresh clone, first confirm the code repository is onboarded, then install hooks with `pg hooks --all`. Which hooks exist, repositories outside a project, `core.hooksPath` moved elsewhere: `references/push-and-hooks.md` “Hooks”. Commits and pushes to main both block big files over the limit; if blocked, or to change the limit or write an allow list: same page, “Blocking big files”.

## Board
Track progress on the Projects page in the Paseo sidebar. To find each page's entry point and the machine's project list, read `references/onboarding-and-board.md` “Board”.
