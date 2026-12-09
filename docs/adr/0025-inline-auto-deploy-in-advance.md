# Auto-advance performs automatic deployments

Auto-advance runs automatic deployments from its own terminal and records each attempt with `pg_deploy` in its Paseo session metadata. This removes the separate session startup and callback for each release while keeping the deployment checks, approvals and logs in the planning session's context. Step dispatch still follows [ADR 0015](0015-auto-advance-dispatches-through-board-tools.md).

An independent deploy session isolates the work but repeats model startup and handoff. Running deployment commands inside the plugin would move the checks and permissions out of the planner's context and couple execution to the plugin that a deployment can reload. Keeping the commands in the planning session lengthens that turn and queues step callbacks until it finishes. Persisted attempts let the reloaded plugin read the same record, and an unfinished record requires the planner to close the attempt before dispatching further work or finishing the run.
