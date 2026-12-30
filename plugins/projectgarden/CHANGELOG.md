# Project Garden plugin changes

## 6.12.0

- `pg-grill`: commands and text the Owner must copy go in a fenced code block inside a question's `detail` or `reason`, where the card adds a copy button.
- `projectgarden-rules`: updated `references/onboarding-and-board.md` for the question card's own image viewer (paging within an attachment group and zooming) and for the "Delete requirement" and "Delete step" links at the end of the description.

## 6.11.0

- `pg-grill`: added the built-in decision-tree grilling skill with `pg_ask` / `pg_ask_resolve` card delivery (including `assets/...` and `draft:...` attachments and native/plain-text fallbacks), automatic `pg-domain-modeling` coordination, silent auto-mode reuse, and Project Garden plan persistence.
- `pg-domain-modeling`: added the built-in domain modeling and ADR skill with `references/glossary-format.md` and `references/adr-format.md`, recording terms and qualifying ADRs in the requirement Approach during planning and updating code-repo docs during development steps.
- `write-docs`: merged into the `projectgarden` plugin (removing the standalone `plugins/write-docs/` plugin) and converted `docs-reviewer` into a cross-agent read-only reference at `skills/write-docs/references/docs-reviewer.md`.
- `dev-workflow` & `projectgarden-rules`: removed `references/questioning-and-modeling.md`, switched planning and step workflows directly to `pg-grill` and `pg-domain-modeling` by default (keeping `grill_skill` as an explicit project override with a single-sentence fallback notice to `pg-grill`), and updated confirmation defaults from `grill-with-docs` to `pg-grill`.
- `projectgarden-rules`: adopted the two-stage **Deploy** and **Release** delivery model across `SKILL.md` and `references/` (4/5/6-stage project timeline and step track, `deploy_scope` local vs. shared records, release methods and multi-target version tags, terminal-stage `pg plan tidy` rules, board release list and version pills, and updated session titles with legacy Chinese compatibility).
- `dev-workflow`: updated `SKILL.md`, `references/deploy.md`, `references/planning.md`, and `references/model-table.md` for two-stage deploy and release, clarified that auto-advance stops at deployment and never publishes releases, scoped the tear-down-production principle to internal or pre-release environments, and renamed the `deploy` session cell to Deploy & release.
- `dev-workflow`: added `references/release.md` for release sessions started from the board's **Release** button (manual: `pg release status`, version confirmation on a question card, bump merge without a step, publish, tag, `pg release --mark`; automatic: `pg release --dry-run` then `pg release`), moved “Setting the release method” there from `references/deploy.md`, and noted in `planning.md` that planning sessions never release; `commit-style` notes that `!`, `BREAKING CHANGE:`, `feat` and `fix` drive the suggested version.
- `projectgarden-rules`: documented deleting unstarted steps and requirements (`pg step rm --preview`, revision checks, history recovery, board confirmation dialog, and running-session guards) and updated `references/onboarding-and-board.md` for crisp inline image previews and Paseo's native zoomable image viewer on question cards.

## 6.10.0

- `dev-workflow`: added `references/questioning-and-modeling.md` with out-of-the-box built-in questioning (grilling) and domain-modeling fallback rules, skill selection order, a one-time fallback notice for interactive planning, and `pg req confirm --skill` confirmation rules, wired into manual/auto planning and development doc handoffs.
- `projectgarden-rules`: synced `pg req confirm --skill` confirmation rules and updated the board documentation for the Ideas management panel and its single-row project picker.

## 6.9.0

First public release. Earlier versions were developed in a private repository and are not published.

- `projectgarden-rules`: manage a project's requirements and steps in a managed plan repository kept outside the code repository. The plan records intent; status comes from Git history, branches, worktrees and agent sessions. Covers taking steps with `pg take`, merging with `pg land`, deploying with `pg deploy`, architecture and test baselines that may only improve, path-triggered review, cleanup of working files and branches, and session naming. `references/` describes the plan format, code health, agent integration, pushing to main and Git hooks, reconciliation and review, onboarding, and the Projects page in Paseo.
- `dev-workflow`: one step, one session. Covers questioning new requirements until they are clear, splitting them into steps, picking models from the model table, taking a step through to merge, deploying and setting the deploy method, path-triggered review, and what to do on an undecided question. `references/` covers planning, the model table, deployment, module boundaries and testing.
- `commit-style`: how to write commit, merge and release messages, and which fixed strings the board and `pg` read from commits.
- The skills are written in English. Sessions reply in the user's language and write plans in the project's language (English or Simplified Chinese).
