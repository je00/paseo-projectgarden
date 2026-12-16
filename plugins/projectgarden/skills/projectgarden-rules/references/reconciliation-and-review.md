# Machine reconciliation and review

Read when project management clears Housekeeping reminders, runs a review, triages candidates, decides whether to drop a discovered issue or register it as a small fix or a candidate, adjusts the parallel step limit, takes a step over the limit, or archives sessions.

## Machine reconciliation
- Sessions, branches and steps include unreadable sessions, pushed branches without a step, active steps above the parallel step limit, steps taken over the limit, and start records that differ from the model table's suggestion.
- Plan format: whatever `pg plan check` reports; follow `plan-format.md` “Format checks”.
- Main and cleanup: commits force-pushed to main without passing the check; working files not attached to a step, or attached to a finished step and due for deletion; remote branches merged more than two days ago and not deleted; project hooks that are missing, outdated, or redirected by `core.hooksPath`.
- A failed fetch from a remote is flagged separately in yellow at the top of the project page.

## Review
Triggered by the Owner on demand (to run reviews on a regular cadence, add a scheduled task in Paseo per SKILL.md “Review”). Work through the `pg review` report:
1. The report opens with finished items not yet closed out (`pg plan tidy --dry-run`). If there are any, run `pg plan tidy`. Clear the Housekeeping reminders and digest any remaining resolved inbox items (per the dev-workflow skill, `references/planning.md` “Digesting resolved inbox items”, then `pg inbox rm <slug> --rev <revision>`).
2. Read the architecture and test health warnings against the project's “Module boundaries”. Register clear fixes with `pg step add` under a requirement or as a small fix (`--fix`), and trends to watch as candidates (`--candidate`), per “Candidate triage rules” below.
3. **Triage candidates**: walk every candidate in Needs Triage and re-check every candidate in Needs Decision against the latest `main` and current rules (`pg step list --candidate`), skipping candidates currently being promoted, per “Candidate triage rules” below, top to bottom, first match wins. Execute the first three outcomes (delete, merge into requirement, move to small fix) directly without asking the Owner first; record or update a suggestion (`promote` or `fix`) and one-line reason with `pg step triage` for items that cross a red line; include a per-candidate summary (title, outcome, reason) in the report.
4. Tighten the baselines the report lists. Re-check the past 7 days' reasons for changing block-level metric definitions and relaxing baselines, and the managed config's records of lowered levels, disabled metrics and relaxed budgets.
5. Clean up unattached working files, merged remote branches, and used-up worktrees that `pg` opened. Archive finished sessions per the next section; list idle sessions you can't tell are finished for the Owner.
6. Reorder priorities. Adjust the limit per “Parallel step limit” below.
7. Compare the report by difficulty and actual model used (counted separately per model table in effect at the time). Once a group has 3 steps, list proposed model table changes for the Owner. Change the table per the dev-workflow skill, `references/model-table.md`.
8. Run `pg review --mark --config <config>` to record completion in the project plan.

When the cleanup section reports that plan attachments reached 100 MiB, use `pg attach list` to find large attachments and follow “Attachments” in `plan-format.md` to remove files that are no longer needed. Run `pg attach compact --dry-run` to assess historical space. Run `pg attach compact --confirm` only with the Owner's explicit authorization for the history rewrite. Removing backup refs also requires explicit authorization. The server reclaims remote space on its own Git garbage collection schedule.

## Candidate triage rules

### Registration gate
Before registering an issue discovered outside the current step, drop it if it is:
- a guess with no reproduction steps or concrete evidence; or
- a pure optimization or refactoring idea that causes no current pain and is clearly not urgent.

Machine test-health warnings are not registered as candidates (see `code-health.md` “Built-in test health”). Never register a session-discovered issue as an Owner idea.

### Red lines
Only issues that cross one of these six red lines belong in Needs Decision for the Owner to decide:
1. New features.
2. Changes to external protocols, data formats, or interface contracts.
3. High-risk changes (permissions, security, data deletion, spending, outbound sending, accounts, or production switchover).
4. Relaxing checks, baselines, or time limits.
5. Trade-offs among multiple approaches that affect product direction, external contracts, or are hard to revert (reversible small UI, copy, or fault-tolerance tweaks do not cross this line).
6. Large refactorings spanning multiple areas.

### Registration split
Once an outside-step issue passes the registration gate:
- Register directly as a small fix (`pg step add … --fix`) when it is verified (carries verbatim evidence via `--evidence "<verbatim text>"`, explicit `--scope`, `--difficulty` of `easy` or `medium`, and `--hit 0`) and crosses no red line. Use `--evidence=<text>` when text starts with `--`.
- Register as a candidate (`pg step add … --candidate`) when it is `hard`, needs verification against `main`, needs scope investigation, or crosses a red line. Pass `--evidence` whenever evidence is available.

### Triaging candidates
- **Scope of a pass**:
  - Manual **Triage / Re-triage** from the Candidates page and step 3 of a review inspect all candidates in Needs Triage and re-check all candidates in Needs Decision against the latest `main` and current rules, skipping candidates currently being promoted.
  - **Auto-organize** and **Auto-advance** inspect only Needs Triage and leave Needs Decision untouched.
- Walk each candidate in scope (`pg step list --candidate`), checking top to bottom and acting on the first row that matches:

| Order | Outcome | Condition | Command |
|---|---|---|---|
| 1 | Delete | Re-running the evidence on `main` no longer reproduces; the referenced file or feature no longer exists; already resolved by another requirement or change (obsolete); verified not to belong to this repository; lacks reproduction steps and concrete evidence on verification; is a non-urgent pure optimization idea excluded by the registration gate; or duplicates an existing step or candidate (merge any useful body text into the existing one first) | `pg step rm <candidate> --why "<reason>"` |
| 2 | Merge into requirement | Its scope overlaps an unstarted step under an active confirmed requirement and is outside that requirement's Non-Goals | `pg step move <candidate> --req <requirement> --why "<reason>"` |
| 3 | Move to small fix | A clear bug, minor UI/copy defect, or engineering/test defect that crosses no red line (any difficulty `easy`/`medium`/`hard`, user-visible or internal, single file or directory; when the original scope names only a directory or is incomplete, verify and fill it in with `pg step scope` before moving) | `pg step move <candidate> --fix --why "<reason>"` |
| 4 | Leave for Owner | Crosses a red line (moves to or stays in Needs Decision) | `pg step triage <candidate> --suggest <promote\|fix> --why "<reason>"` |

- Act directly on rows 1–3 without asking the Owner first. Delete every candidate judged for deletion directly; never leave one in Needs Decision with a deletion suggestion.
- On row 4, record or update `--suggest` (`promote` to a requirement or `fix` to schedule as a small fix) and a one-line reason naming the red line crossed.
- Always pass `--why "<reason>"` on moves and deletions; reasons are saved in the plan commit message, and deleted candidates remain recoverable from the plan repository's Git history (`git log --diff-filter=D -- steps/`).
- End with a per-candidate summary listing each candidate's title, outcome, and reason.

## Parallel step limit
- For work that cannot wait, run `pg take <step> --over-limit "<reason>"`. Review the flagged start during a review.
- Use the report's “Past 7 days” figures for median merge wait and the share of branches that merged main in before landing. Raise the limit by one when wait and rework are low. Lower it by one when either is high. Record the reason during the review.
- Adjust it in the plugin's General settings or run `pg limit set <positive-integer|default>`. Add `--project <slug>` to set an override or clear it with `default`. Existing claims stay in place when the limit drops.

## Archiving sessions
Finished sessions are development sessions that were merged or deliberately paused, and planning, deploy, release and research sessions that delivered their result.
- A session never archives itself. The session that dispatched it reads its result, verifies the merge, then archives the session and the workspace it owned alone. A worktree Paseo opened stays after the merge; Paseo deletes it when it archives the workspace.
- Auto-advance archives the merged workspaces it dispatched through `pg_archive`. Follow the dev-workflow skill, `references/planning.md` “Auto-advance”.
- Sessions nobody dispatched (opened by the Owner, or whose dispatcher is gone): project management archives them during a review.
- Before archiving, verify the worktree has nothing uncommitted or unmerged. Don't ask the Owner first; report it during the review afterwards.
