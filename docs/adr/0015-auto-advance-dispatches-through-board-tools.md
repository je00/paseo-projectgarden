# Auto-advance dispatches through board tools

Auto-advance uses board tools that dispatch through the same server path as the board buttons. That path applies the model table and permission modes, creates and labels the worktree and session, and checks for duplicate dispatches. The plugin records which run dispatched each session so it can authorize archival of those workspaces.

Paseo's built-in creation tools attach agents to the caller's subagent tree. Using them for step dispatch would require duplicating the board's launch rules in every planning session's prompt, including worktree setup, labels and duplicate checks. The plugin keeps step sessions in the same workspace structure as board-dispatched steps and tracks their association with the run independently.

The plugin queues an internal wake-up after each dispatched session's turn ends. A turn can end with background work pending, so the planning session checks `pg next --json` and the dispatched sessions before advancing. The run's finish marker stops subsequent turn notifications and dispatch.
