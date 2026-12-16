---
name: dev-workflow
description: "Use when developing a project with AI sessions: question new requirements; one step, one session (planning, taking a step to merge, deploying, and setting deploy or release methods); pick models from the model table; path-triggered review; undecided questions; what to do without asking."
---

# One step, one session

> **Language.** Reply in the language the user writes in. Write requirement pages, step bodies and inbox items in the project's `language` (`zh` or `en` in the project config; `pg init` and `pg req add` generate templates in it). This English text is the only master; there is no translated copy.

For a planning session, follow its scenario or task in `references/planning.md`. For a step session, follow “Step session” below. For a deploy session or for setting up the deploy method, follow `references/deploy.md`; for a release session or for setting up the release method, follow `references/release.md`. Read status from `pg` and git. Use the plan and inbox for handoffs. Auto-advance resumes on the board callback described in `references/planning.md`. Record anything the Owner must answer or do with `pg inbox add`. The project's config and style page govern local practices. Follow the projectgarden-rules skill, “What each project writes itself”, for where to write them. Where they conflict with this skill, the project wins.

## Principles
- A change that breaks `references/module-boundaries.md`: fix it before merging. Don't leave it for later.
- Before public release, switch straight to a new approach once it works: no compatibility layer, transition commands or rollback switches; delete the old approach once it's retired. After public release, follow compatibility, deprecation and patch conventions for versions shipped to external users.
- For internal or pre-release environments, production can be torn down: when it breaks, fix forward and don't split a deploy into several for a smooth switch. For versions already released to external users, preserve compatibility and ship patches instead. Always accept "stopped", never "sent wrongly": run the guard tests for outbound messages, spending and account changes before every merge, even when untouched.
- Don't raise the acceptance bar: the step file's criteria are the whole bar. Nobody adds checks or review rounds. Block only for "this fails on this commit" or "a bug users will hit". For anything else, follow the projectgarden-rules skill, `references/reconciliation-and-review.md` “Candidate triage rules” (registration gate and registration split) to drop it, register directly as a small fix (`pg step add … --fix`), or register as a candidate (`pg step add … --candidate`).

## When the Owner asks for something
Anything the Owner asks for, however small, is a requirement (the projectgarden-rules skill, “Requirements and steps”).
Extra instructions (what the Owner wrote when dispatching the session, appended to its start prompt) count as the Owner's words: follow them, and where they conflict with the step file, they win. Write any change they make to the approach into the plan; a request in them beyond this session's task is a new requirement, handled as below.
- Step session: record the original words only, `pg req add <slug> "<title>" --original "<original text>"`. Don't question on the spot; carry on with your step.
- Any other session: question on the spot until the Owner says it's right, then split into steps and register them. Follow `references/planning.md` “Questioning” and “Splitting into steps”.

## Which model
Look it up in the model table; `pg take` prints the suggestion for the step. Dispatching sessions and subagents, review subagents, multi-type steps, what to do when a model falls short: `references/model-table.md`. This table overrides any role-model table bundled with other engineering playbooks.

## Step session
1. Take the named step with `pg take <step> --provider <provider> --model <model>`. If none is named, take the first claimable Detailed step under "Ready to start" in `pg next`. Resume a paused step with `pg start` (`references/model-table.md` “Taking a step”). Work in the worktree the command prints ("(already here)" means the current directory). If refused or nothing is claimable, end the session. Name the session `<project> <step title>`. Read only the project root rules, the "Read before starting" list in the start prompt, this step's step file and the requirement page it hangs on. In a session opened directly in a terminal, get the list with `pg brief --step <step>`. If the start prompt, `pg brief`, `pg take` or `pg start` includes undigested Owner responses or notes (`inbox/resolved/`) for this step or its requirement, follow the Owner's words as written—where they conflict with the step file or requirement page, the Owner's words win; leave those items for planning and do not run `pg inbox rm`.
2. Work per “Within a step”. The first step implementing a requirement writes the terms and architecture decisions settled in the requirement's "Approach" into the code repo's `GLOSSARY.md` and `docs/adr/`, following the `pg-domain-modeling` skill, merged with the code branch. Submit body edits through `pg plan push`, per the projectgarden-rules skill, `references/plan-format.md` “Editing the plan”. Include offline tests (`references/testing.md`), and do one real run with the project's verification skill. Commit in small steps per the commit-style skill. Write anything to do outside the repo (config, manual commands) into the last commit message. Record anything the Owner must answer or do with `pg inbox add`.
3. If you touched security paths, pass “Review” and run `pg reviewed` first. Then merge into main with `pg land` (it merges main in, checks, merges, pushes and cleans up; if someone else is merging, it queues; a worktree Paseo opened stays after the merge and is deleted when its workspace is archived). If it stops, do the next step it prints.
4. Change old practices in rules, skills and deploy notes in the same step. Once merged, report the result; don't archive yourself (who archives: the projectgarden-rules skill, “Session naming”). When one change ripples to several places (a cross-package or cross-service switch), one session sees it through. For anything installed on another machine, first check that machine for missing dependencies.
- **Ending without merging**: if the session ends without merging for any reason (blocked after claiming, an unfixable failing check, `pg land` stopping, waiting on an Owner decision, or told to stop), first run `pg pause <step> --why "<reason>"` or `pg inbox add <slug> --kind ask|todo --blocks <step>`—never leave a claimed step with an idle session. Leave no record only when the step is already merged or was never claimed.
- **Blocked** (checks or tests red, hook refused):
  - Caused by this step: fix what the check guards against. Don't rewrite to silence it (moving strings, padding line counts, splitting files, squeezing wording). If you think the check is wrong, follow “Candidate triage rules” to register a small fix (`--fix`) or a candidate (`--candidate`); relaxing a check crosses a red line and never qualifies for `--fix`. A step session never lowers a level, turns off a metric or raises a budget itself.
  - Unrelated to this step and reproducible every time: keep running the check and register it with `--evidence "<verbatim error line>"` as a small fix (`--fix`) or a candidate (`--candidate`) per “Candidate triage rules”. If you can't wait, stop per “Ending without merging” and report truthfully. Forcing a push is only for production incidents.
  - Flaky red: it counts as passed only after a rerun passes; register it as in the previous bullet. A second flaky red on the same check counts as broken: fix it in this step if it's in scope, otherwise as in the previous bullet.
  - `pg land` itself errors and can't merge: register a small fix (`--fix`) or a candidate (`--candidate`) per “Candidate triage rules”, with `--evidence` carrying the error. Merge this step by hand (merge main into the branch, `pg check`, `git merge --no-ff` and push main; if the push is rejected, merge main in again and retry), then run `pg land` to clean up.
- **Hitting an undecided question**: decide anything reversible yourself and write it into the step file. For things that are "ask the Owner first", register them with `pg inbox add <slug> --kind ask` (questions; a question card when there are options, a recommendation or several questions, per the projectgarden-rules skill, `references/plan-format.md` “Inbox”) or `--kind todo` (actions) and `--blocks <step>`, saying how far you got. If a premise of the approach doesn't hold, write what you found into the step file. In those last two cases, pause with `pg pause <step> --why "<reason>"` and end the session. If the step you took has pending inbox items, pause the same way.

## Review
- Triggered by path only: the project config `review_paths` lists security paths (credentials, guards on outbound sending, spending and account changes, isolation and privilege escalation, signature trust, externally exposed interfaces). A branch that touches them can't be pushed to main without a review record.
- The step session starts a review subagent with a clean context itself (model and effort from the model table's review row), giving it only the code and the step file. It reports only what it can reproduce: each finding with the command or failing test, the actual output and the expected output. After fixes, at most one re-review, of the delta only. Once the re-review's findings are fixed, run `pg reviewed`; no further re-review.
- A branch that only picked up the latest main, with its security-path patch unchanged, is not re-reviewed. Before first wiring up real credentials, real payments or real outbound sending, review once more, and ask the Owner first as usual.

## Within a step
With the pstack engineering playbook installed, follow the `playbooks/` of its poteto-mode skill: bug-fix for fixing bugs, feature for adding features, refactoring for changing structure without changing behavior, investigation for looking without changing, session-pickup for continuing someone else's work, pause-safely for stopping midway. Except for the rows below:
| pstack says | We do |
|---|---|
| Feature code must go to subagents or a multi-way contest (arena) | Write small changes yourself; use arena only for steps that change storage schema, permissions or external interfaces |
| opening-a-pr, babysit, shipping, autopilot (GitHub PR flow) | `pg land` merges straight into main |
| Default model config | The model table (“Which model”) |
| Writing-style skills | The write-docs and commit-style skills |
Without pstack, keep the floor: reproduce a bug and find its root cause before fixing; run it for real when done; commit in small steps.

## Saving context
- Keep only failing command output. Hand log reading, big-file reading and exploration to subagents; take back only the conclusion.
- Hand rework and re-review to a fresh subagent with the original requirements and the previous report; don't wake the old session. After your context was compacted, check the actual state (where the branch is, whether it merged) before going on.

## Authority
- Don't over-guard: do reversible things directly and report afterwards.
- A requirement's intent and approach: the Owner decides during questioning. Exception: when the Owner checks Auto-promote or Auto-clarify in the dispatch dialog, the planning session decides per `references/planning.md` “Auto promotion” and confirms with `pg req confirm <requirement> --skill auto`. Finer details (scope, splitting, difficulty and type, order): the planning session decides without asking; write them into the requirement page's "Approach" or the step file, ending the item with (planning MM-DD). Terms and architecture decisions go into the code repo per “Step session”. Questions hit during a step follow "Hitting an undecided question". When the Owner answers "go with all the recommendations", follow the recommendations and end the item with (Owner MM-DD).
- Pushing branches, merging into main, deploying to our own environments: don't ask. Publishing a formal release to external users is never triggered by auto-advance; follow the project's release rules or ask the Owner first.
- Business actions (outbound sending, spending, account changes, deleting data, touching credentials and security settings): follow the project rules' "ask the Owner first" list.
- Things the Owner must do in person (privileged commands, logins, QR scans): record them with `pg inbox add <slug> --kind todo` during planning, with the command, link and reason.

## Telling the Owner
- Give the project name and the requirement or step title. No numbers, no slugs (Owner 11-27: "I can't make sense of the numbers at all"). Example: "The shop's “New login page style” is merged."
- Lead with the conclusion; state plainly what you didn't verify. When asking whether to do something, say in the same sentence what doing it gets and what not doing it costs.

## Common mistakes
- Trusting the state described by the plan or the last report: check the actual state before acting.
- Stopping processes by name: stop only those whose IDs you recorded.
- Cleaning up temporary files with broad or unresolved targets: use explicit absolute paths for the files you created. Keep globs, variables and command substitutions out of deletion targets. Include this constraint in cleanup and verification subagent briefs.
- Committing everything in a shared directory: commit only your own files (`git commit <path>`).
- Fixing only this occurrence: for a failure the Owner spotted first, add an automated check or alert after fixing it.
