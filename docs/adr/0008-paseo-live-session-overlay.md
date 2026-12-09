# Overlay Live Paseo Session State on the Board

`pg` is the single source for static step stages, markers, claims, blockers, and available actions. It derives them from plans, Git, agent runtimes, and events. The plugin server checks the step action from `pg` before dispatching a start, resume, or detailing session. Step stages, dependencies, and deploy completion come from `pg`.

The board uses one client overlay to join linked Paseo session IDs with live `useAgents` and `useWorkspace` snapshots. Every board view uses that result for running and idle indicators, actions, and session links. Remove the separate `sessionsRpc` polling channel. Native CLI sessions and steps without matching live snapshots use the state from `pg`. A closed session can remain linked for history and supplies no live holder.

The overlay counts host-reported background work as running using `backgroundWork.runningCount ?? backgroundWork.count`. As of Paseo CLI 0.18.2, only the SDK reports that field. The host's counter covers its background tasks and excludes asynchronous subagents. A live transition to running immediately clears stale reply and reassignment items for the step.

See [Aggregate Subagent Activity at the Work Session](0023-subagent-activity-aggregation.md) for asynchronous subagents and turn-end callbacks.

Changes between coarse live states debounce a refresh of `pg` data by 1.5 seconds and invalidate the affected step detail cache. This brings new waiting items onto the board within a few seconds without shortening the regular roughly 60-second poll of Git, plans, and agent runtimes.

`pg` links step and deploy sessions. Planning sessions match by Paseo labels. The overlay chooses the primary session in this order: waiting for approval or reply, then running or initializing, then most recently active. Merged and completed steps keep links to their unarchived sessions. See [Four-Layer Project Data](../../spec/README.md#four-layer-project-data) for the protocol.
