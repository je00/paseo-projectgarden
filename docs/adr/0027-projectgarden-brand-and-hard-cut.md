# Adopt Project Garden before public release

Project Garden takes AI-built software from idea to delivery. Use `projectgarden` for the marketplace, plugin IDs, data and worktree roots, session labels, and ownership markers. The core rules skill becomes `projectgarden-rules`. Keep the `pg` command and `pgtool` package so existing command invocations and versioned installs use the same entry point.

The CLI, Paseo plugin, skills, and specification switch in one commit. Serving both identities would split the plan store and make ownership of hooks and launchers ambiguous. Before deploying the new version on an existing host, move the plan and cache data once, repair Git worktree links, and switch plugin registrations, skill links, and repository hooks in the same maintenance window. The shipped code uses the new paths and markers directly.
