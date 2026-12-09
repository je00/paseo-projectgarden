# Aggregate Subagent Activity at the Work Session

A work session can finish its turn while a subagent still advances the work. Fold visible and hidden Paseo descendants into the main session using the host's parent labels. A session dispatched from the Projects page starts its own tree, so it retains its own lifecycle when its dispatcher goes idle. Approval takes priority over running work. Reply opens the waiting descendant, and running work keeps the main session as the entry point. An inactive descendant's error leaves the main session's state intact.

For provider-managed subagents, use the busy state reported by Claude or derived from Codex thread metadata and terminal events. Carry `runtime_busy` when an idle Paseo session has a busy runtime paired by branch binding. The live overlay can preserve that activity through an idle host update. Planning and deploy sessions without native bindings rely on provider signals exposed by the host.

The plugin owns turn-end callbacks for automatic advance. It defers the callback while any subagent is active or waiting. Once the last one stops or is archived, a short delay gives the main session time to resume. The plugin then sends one callback if the main session remains idle and the work is still open.
