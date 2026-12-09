# Keep project onboarding local and reversible

Reuse Paseo’s native project creation and folder selection. Project Garden discovers those projects and keeps automatic onboarding off by default. Store plans outside code checkouts and install Git hooks only by request, preserving hooks owned by other tools. The primary checkout’s `.worktreeinclude` only needs maintenance when its `CLAUDE.local.md` exists.

Use the same Git lifecycle for local and remote repositories. The local main ref and tags support claiming, landing and deploying until the shared checkout tracks main on `origin`. Initialize ordinary folders only by explicit request and make an empty initial commit only for an empty folder. Staging the contents of an existing folder would turn unreviewed personal files into Git history.

Keep the plan and local state when a project is detached so re-onboarding can pick up the same work. Remember the ignored project across Paseo project IDs. An explicit purge removes the managed data and protects worktrees that contain local changes.
