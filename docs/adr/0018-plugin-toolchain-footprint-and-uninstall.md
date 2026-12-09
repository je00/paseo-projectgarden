# Minimize and remove the plugin toolchain footprint

Paseo supplies live session state ([ADR 0008](0008-paseo-live-session-overlay.md)), and dispatch prompts carry the configured startup reading list. Remove the Claude Code session hooks and their `claude_hooks` setting. Keep Paseo lifecycle hooks in memory and manage repository Git hooks explicitly with `pg hooks`. Existing project settings can be cleaned when the Git hooks are installed, and pre-uninstall cleanup will reuse that operation.

Link the three core Project Garden skills through a stable pointer to the active Paseo plugin installation. Updating the pointer keeps skill links valid across upgrades, and removing a managed installation breaks the links. Sync a separate copy of pgtool into the plugin data directory so `pg uninstall` can still run after the plugin directory is gone. The package uses only Python’s standard library and ships inside the Paseo plugin.

Paseo has no uninstall callback. The settings page will offer [pre-uninstall cleanup](../../GLOSSARY.md#installation) using the same logic as `pg uninstall`. When a Git hook’s managed launcher is missing, the hook will let Git continue. If the skill pointer loses its target, verify removal with the unfiltered `paseo plugin ls --json`. A successful listing missing the plugin ID permits cleanup of this tool’s hooks in the current repository. A failed lookup or a listed plugin allows Git to continue without cleanup. The filtered list command uses the same failure status for removal and lookup errors. Distribute the managed toolchain through the Paseo plugin, leaving npm-managed installs outside the design. Development installs use explicit cleanup because removing a local plugin leaves its source directory in place.

## Session consequences

- Pending Paseo approvals still appear on the board. An idle deploy session that asked a plain-text question loses the automatic “Waiting for your reply” indication.
- Claude Code sessions opened outside Paseo lose automatic “Waiting for your reply” and the event-based fallback for “Working”. Run `pg brief` in terminal sessions for startup instructions.
