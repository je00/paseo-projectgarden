# Store the Parallel Step Limit on Each Machine

Claimed steps are counted per project from local worktrees and branch claims. A limit saved in the synced plan would let collaborators overwrite a setting whose useful value depends on their own machines and workloads. Store the machine default in the managed-plan index `projects.json` and the project override in its local state file. The settings resolve as described in the [Parallel Step Limit convention](../../spec/README.md#parallel-step-limit).

## Considered Options

- A shared value in `config.json` gives collaborators one number. Each edit reaches other machines through the plan and can conflict with their edits.
- A single machine default simplifies setup but forces every project on the machine to use the same value. Project overrides let teams reflect differences in merge wait and rework.
- Sharing the parallel quota's `machine.json` would couple project registration and claim state to the quota runner. The quota allocates capacity to local commands across projects and works outside managed projects. The step limit stays with the index and state that govern claims.

## Consequences

- Plan sync carries shared project intent. Collaborators choose limits independently and can restore inheritance by clearing an override.
- A claim already in progress keeps its worktree when the limit drops. The project plan lock orders project override writes and claim checks.
- `pg limit` provides the same settings interface to the terminal and the plugin.
