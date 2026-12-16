# Project Garden

The Projects page shows requirements, work steps, check results, and the Paseo sessions working on them. Use the board to open plans, dispatch planning, development, deploy or release sessions, and follow progress through merge, deployment, and versioned releases.

The plugin combines local project plans, Git history, and Paseo session activity. The board recognizes a step’s merge when an ordinary merge commit on the main branch names the step’s branch. This requires a merge commit, so squash, rebase, and fast-forward merges leave the step open.

## Setup

Project Garden supports Windows, Linux, and macOS. The Paseo host needs Paseo 0.18.2 or later, Python 3.9 or later, and Git. Session dispatch uses the agent providers already configured in Paseo.

You can browse the board and register projects before installing the optional toolchain. The setup dialog previews the files it will write. The toolchain provides the managed `pg` command and six built-in skills. Use `pg-grill` to clarify requirements, `pg-domain-modeling` to define terms and record decisions, and `write-docs` to write and review instructions. The other skills cover project rules (`projectgarden-rules`), planning and development (`dev-workflow`), and commit messages (`commit-style`).

When Git hooks are enabled, the commit message hook warns by default and allows the commit. Change the policy to Warn, Block, or Off per project in General settings.

## Capabilities and data

- In `plugin-data/projectgarden` under the Paseo home, the plugin reads and writes managed plans, settings, caches, and the toolchain runtime. Paseo stores dispatch preferences separately under `plugin-settings` in the Paseo home.
- Under `~/.cache/projectgarden`, `pg` can create and manage worktrees for steps, unless the project sets a different worktree directory. The `attachment-preview` subdirectory stores read-only copies when you open plan attachments in Paseo file tabs.
- The optional toolchain creates `~/.local/bin/pg` if the path is available. On Windows it also creates `~/.local/bin/pg.cmd`. When the managed launcher is installed, Paseo adds its directory to the path of new agent sessions on Windows. For external Windows terminals, the setup page shows how to add the directory to your path.
- The toolchain links bundled skills into the directories you select. On Windows it copies the skills and marks the managed copies for cleanup. It preserves existing skills and commands that it does not manage. After you approve the toolchain, upgrades add new skills to enabled directories and install the skills for newly detected agents. Disabled directories stay off.
- The plugin reads Git metadata and files in registered repositories. When you enable Git hooks, it manages hooks in each repository’s shared Git hooks directory, usually `.git/hooks/`. Installing the toolchain alone creates no global hooks.

The plugin refreshes project data in the background. It periodically runs `git fetch` against configured Git remotes and runs configured code health checks when needed. Plan synchronization uses the remote configured for each project when sync is enabled. Paseo sends the task brief and relevant project context to the selected agent provider when you dispatch a session. The board previews attachments read-only. HTML previews run in an isolated frame without network access.

Before removing the plugin, use **Pre-uninstall cleanup** in General settings or run `pg uninstall` to preview cleanup and `pg uninstall --yes` to apply it. On Windows, do this first to remove the managed skill copies. Cleanup keeps local plan data by default. Select it explicitly to remove it, or choose to keep the repository hooks. If the plugin has already been removed, the managed `pg` can still clean up its remaining files.
