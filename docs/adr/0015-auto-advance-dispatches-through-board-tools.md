# Auto-advance dispatches through board tools

Auto-advance uses `pg_dispatch` so step sessions share the board’s worktree setup, model selection, permission modes and duplicate checks. Calling Paseo’s built-in creation tools from the planner would duplicate those rules in its prompt. The plugin passes the planning session’s ID as the agent’s `parent` so the Owner can open steps from Paseo’s subagent list. Step workspaces stay at the top level in the sidebar.

The board and CLI still treat each step as the root of its own activity tree, including its review agents ([ADR 0023](0023-subagent-activity-aggregation.md)). The plugin uses `pg.advance` to identify the run for callbacks, completion checks and workspace archival. Manual detachment leaves this label intact. The planner checks the dispatched sessions and `pg next --json` on each callback because work can continue after a turn ends.

`pg_finish` marks the run finished to stop callbacks and dispatch, then archives eligible workspaces. It detaches the remaining step sessions so archiving the planner later cannot cascade to unfinished work. It reports any failures so the Owner can detach those sessions before archiving the planner.
