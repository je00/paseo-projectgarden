English | [简体中文](README.zh-CN.md)

# Project Garden <img src="tools/paseo-plugin/assets/icon.png" width="48" height="48" alt="">

Take software from idea to delivery with AI agents such as Claude Code and Codex. Skills guide planning and development, `pg` runs each project's checks, merges, and deployments, and the Projects page in Paseo brings progress and sessions together. Machines, accounts, and conventions go in each project's style page.

It does not cover business operations or on-call work, and it holds nothing specific to any company or project. Products that use it reference this repository by version instead of keeping a copy downstream.

## Layout
```
.claude-plugin/marketplace.json   Plugin marketplace (read by both Claude Code and Codex)
plugins/
  projectgarden/                  Plugin: planning rules, multi-session development, commit messages
    .claude-plugin/plugin.json
    skills/projectgarden-rules/   Plans hold intent, Git and sessions supply status, and checks cover claims, pushes, and code health
    skills/dev-workflow/          One step, one session: planning, taking a step through to merge, deploy, path-triggered review
    skills/commit-style/          How to write commit, merge and release messages, and which literals the board and scripts read
  write-docs/                     Plugin: writing rules, skills and prompts for AI sessions
    skills/write-docs/
    agents/docs-reviewer.md       Read-only review subagent
tools/pgtool/                     Tool: the pg command (onboarding, taking steps, check stamps, status, review reports), installed separately, versioned
tools/paseo-plugin/               Paseo plugin: the Projects sidebar page, the model table and "How it works"
spec/                             Conventions and fixtures: JSON Schemas for config, fixtures for how plans, commits and merges are read; pgtool and downstream implementations test against them
scripts/check                     Checks for maintaining this repository; run before pushing to main
install.sh                        Local development install
```
Skills use the Agent Skills format (`SKILL.md` plus `references/`), so a single skill directory works on its own. Skills refer to each other by name, never by path.

## Install
Install the plugins for your agent.
```
# Claude Code
/plugin marketplace add https://github.com/je00/paseo-projectgarden
/plugin install projectgarden@projectgarden
/plugin install write-docs@projectgarden

# Codex
codex plugin marketplace add https://github.com/je00/paseo-projectgarden
codex plugin add projectgarden@projectgarden
codex plugin add write-docs@projectgarden
```
### Paseo

Project Garden supports Windows, Linux, and macOS. The Paseo host needs Paseo 0.18.2 or later, Python 3.9 or later, and Git.

Once the listing is available, open Paseo's plugin marketplace, find **Project Garden**, and install it. Once the npm package is published, you can also install it directly on your Paseo host:

```sh
paseo plugin install npm:paseo-projectgarden
```

You can also install the plugin from the public Git repository.

```sh
paseo plugin install https://github.com/je00/paseo-projectgarden --path tools/paseo-plugin
```

After installation, enable the **Projects** item in **Settings > Sidebar**. Use the setup dialog there if you want to install the managed `pg` command and skills. See the [plugin overview](tools/paseo-plugin/OVERVIEW.md) for setup and cleanup. For standalone `pg`, see the [pgtool README](tools/pgtool/README.md).

### Local development

On Linux and macOS, use the local development script to pick up skill edits immediately.
```bash
git clone https://github.com/je00/paseo-projectgarden ~/Projects/projectgarden
~/Projects/projectgarden/install.sh
```
`install.sh` links the skills into `~/.claude/skills/` and `~/.agents/skills/`, links the subagents into `~/.claude/agents/`, then installs `~/.local/bin/pg` from this checkout. If Paseo is present, it installs or reloads the Project Garden Paseo plugin. Rerun it after moving the repository or upgrading the package. If Paseo manages your `pg` or one of these skill links, the script stops before editing files and directs you to clean up first. With the skills linked this way, don't also install them from the agent marketplace.

For a Paseo-managed toolchain, run `pg toolchain status` to inspect the local footprint and `pg uninstall --dry-run` to preview cleanup. See [managed toolchain cleanup](tools/pgtool/README.md#managed-toolchain-cleanup).

## Releases
- Plugins: the version lives in each plugin's `.claude-plugin/plugin.json` and changes go in its `CHANGELOG.md`. After merging into main, tag `<plugin>--v<version>` (the form Claude Code uses to resolve plugin dependencies). Without a version bump, people who installed the plugin get no update. When adding, renaming or removing a skill or plugin, update `.claude-plugin/marketplace.json` and run `claude plugin validate .`.
- Package: the version lives in `tools/pgtool/src/pgtool/__init__.py`, changes go in `tools/pgtool/CHANGELOG.md`, tag `pgtool-v<version>`. Others install with `uv tool install "git+<URL>@pgtool-v<version>#subdirectory=tools/pgtool"`.
- Conventions and fixtures (`spec/`): when how something is read changes (a fixture's expected result changes), bump the convention version in `spec/README.md` and add an entry. Downstream takes this directory by commit and runs its own implementation against it.
- Giving someone a single skill: `git subtree split --prefix=plugins/<plugin>/skills/<skill> -b <skill>-only` and push it to a read-only mirror. Changes go back into this repository; this is the only master copy.

## Before pushing
`scripts/check <real-info list>`: the list has one forbidden string per line (personal names, machine names, internal addresses, project-private terms) and is never committed. It also checks that scripts compile, the package runs from source and its tests pass, manifests and hooks are valid JSON, skill names match their directories, the commit-style examples pass, and lists plugins that changed without a release.

## License
Apache-2.0; full text in `LICENSE`.
