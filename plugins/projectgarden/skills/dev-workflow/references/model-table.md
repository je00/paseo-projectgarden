# Which model

Follow this page when opening sessions, dispatching subagents and taking a step.

## The table
- The model table maps each row to a provider, model and effort. It has rows by type and difficulty for step sessions, `review/<difficulty>` for review subagents, session rows without difficulty (listed below), and `fallback`. The machine's default table is `${PASEO_HOME:-~/.paseo}/plugin-data/projectgarden/config/models.json`. Project overrides live in `models.<project slug>.json` in the same directory. For a given cell, the project override wins.
- The Owner edits the default table or project overrides in Paseo Settings → Plugins → Project Garden → "Model table". Sessions only read it.
- Type and difficulty are those registered for the step (`planning.md` “Difficulty and types”); look up by the primary type (the first in `types`).
- This table overrides any role-model table bundled with other engineering playbooks.

## Taking a step
- `pg next`, `pg take` and `pg start` print the step's difficulty, types and the suggestions found, one line each: primary session, secondary type (…), review subagent, fallback. Use the secondary-type line only when that part can be handed to a subagent on its own. Use the fallback line when the primary suggestion is unavailable. With no table on the machine, no suggestions are printed.
- `pg take <step> --provider <provider> --model <model> [--effort <level>]`: the session reports the provider and model. `pg take` reads the effort from the session environment itself; pass `--effort` only when it can't, and failing that it records `unknown`. To resume a paused step, use `pg start <session> <branch> [--repo <repository>]` with the same three options.
- The suggested model is unavailable at start: start with the fallback line. No suggestion: start with the current session.
- When the actual setup differs from the suggestion, `pg take` warns on the spot, and `pg status` and the board flag it; none of these block. The step session states it in its final report. Only an unreadable effort is flagged "Effort unknown".

## Dispatching sessions and subagents
- Set the agent's model and effort parameters when starting a session or subagent. Step sessions use the primary-session suggestion from `pg next`.
- For other sessions, read the effective `used` value for the row in `pg models show [--project <slug>]`.
  - `dispatch` for planning, including interactive planning, automatic organization or advancement, inbox digestion, candidate triage, and plan sync conflicts.
  - `promote` for idea promotion and requirement clarification.
  - `detail` for standalone step detailing from the board.
  - `retro` for project review.
  - `deploy` (shown on the board as “Deploy & release” / 「部署与发布」) for manual or automatic deployment, release sessions, deploy/release/project/test-health configuration, and creating the initial commit.
- Verify after dispatching: for a session, check the actual model and effort recorded for the step on the board; for a subagent, check what it reports. If they differ from the table, stop it and dispatch again. If a setting can't be applied (the tool won't let you pick an effort), say so in the report.
- A multi-type step: by default the primary session does all of it. Dispatch a subagent for the secondary-type part only when that part is independently deliverable (its own file scope and acceptance method) and the "secondary type" line suggests a different model. The primary session decides whether to dispatch.
- Review subagents follow the "review subagent" line.

## When it falls short
If the model proves inadequate midway, pause with `pg pause <step> --why "<reason>"`, then open a session with the new model and resume through `pg start`.
