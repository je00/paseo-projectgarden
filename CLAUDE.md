# Project Garden

This repository maintains the Project Garden skills, the `pg` command and the Projects page for Paseo.

## Getting Started
1. Read the `projectgarden-rules` skill (`plugins/projectgarden/skills/projectgarden-rules/SKILL.md`); before editing any skill, read its `SKILL.md` and `references/`. See `README.md` "Layout" for the directory structure.
2. Run `pg groups --layers` to list projects onboarded on this machine. Inside a project's code repository, run `pg plan path --json` to locate its managed plan repository and project config.
3. Before editing a project's files, read its `CLAUDE.md` or `AGENTS.md`. Push plan edits with `pg plan push`, and commit code repositories following each project's rules.
4. Track progress on the **Projects** page in the Paseo sidebar, or check status from the CLI with `pg status` (inside the code repository or worktree).
5. Machine-local details (which projects are managed, where each lives, service names) live in `CLAUDE.local.md` (not committed).

## Editing This Repository
- This managed plan tracks development of this repository. Each onboarded project records its code-health settings and review decisions in its own plan.
- Skills live inside plugins at `plugins/<plugin>/skills/<skill>/` in Agent Skills format: only `SKILL.md`, `references/`, and self-contained helper scripts that read only files in their own directory; `name` matches the directory name. Skills cite each other by name (e.g. "follow the `write-docs` skill"), never by path, so a single skill directory works standalone. Plugin `README.md`, `CHANGELOG.md`, hooks, and subagents live at the plugin root.
- When adding, renaming, or removing a skill or plugin, update `.claude-plugin/marketplace.json` and run `claude plugin validate .`; Codex reads the same marketplace manifest.
- When releasing plugin changes, bump `version` in `<plugin>/.claude-plugin/plugin.json`, record changes in its `CHANGELOG.md`, and tag `<plugin>--v<version>` after merging into `main`, for example `projectgarden--v6.0.0`. Local skill links pick up changes immediately. Marketplace installs need the version bump.
- Machine-verifiable conventions and fixtures for plans, commits, merges, and config live in `spec/`: before changing `pgtool` parsing or derivation, update the fixtures there (red first), then update the code; bump the convention version in `spec/README.md` when semantics change. Add every newly read config key to `spec/projectgarden.schema.json` (checked by tests).
- Standalone tools live in `tools/<name>/`: `tools/pgtool/` provides the versioned `pg` command, and `tools/paseo-plugin/` provides the **Projects** page in Paseo. Skills reference tools by command name. Repository maintenance scripts live in `scripts/`.
- Never include real project names, personal names, machine names, or internal addresses: this repository is generic and public. Project-specific details belong in each project's style page. Run `scripts/check <real-info-list>` before pushing (`pg check` runs it).
- This repository is the single master copy: local installs symlink from here (`install.sh`), and releases package by commit without committing downstream copies.
- `pg take` claims a step and opens a branch/worktree under `~/.cache/projectgarden/` (for steps whose worktree Paseo already opened, `pg take` adopts it and leaves it until the workspace is archived); after testing, `pg land` merges into `main` (merges `main` in, runs `pg check`, merges, pushes, and cleans up the branch and worktree). Leave no uncommitted changes in the shared checkout: `pg deploy` runs there.
- Write commit messages per the `commit-style` skill (this repository sets `commit_msg: block`, so the `commit-msg` hook installed by `pg hooks` rejects non-compliant messages).
- Before changing `tools/pgtool/` behavior, add a failing test in `tools/pgtool/tests/`, then make it pass. For pure parsing or derivation, put cases in `spec/fixtures/` and feed them directly to functions (fast tests). Use `Project` from `tests/harness.py` only when Git, files, or subprocesses are required (slow tests). `scripts/check` runs all tests. Use temporary projects for manual testing; never `pg init` into the real project list.
- When releasing `tools/pgtool/`, bump `__version__` in `tools/pgtool/src/pgtool/__init__.py`, record changes in `tools/pgtool/CHANGELOG.md`, and tag `pgtool-v<version>` after merging into `main`.
- When releasing the npm package `paseo-projectgarden` (`tools/paseo-plugin/`), bump `version` in its `package.json` and record changes in its `CHANGELOG.md`. After merging into `main`, run `npm publish` in `tools/paseo-plugin/` from that merge commit (`prepack` bundles `pg` and the three core skills), then tag the commit `paseo-projectgarden-v<version>`. The `getpaseo/plugins` registry opens its own update PR for each new npm version.
- Deploy with `pg deploy`. It runs `./install.sh` in the shared checkout to reinstall `pg` and install or reload the Paseo plugin, then tags the deploy and closes out completed steps. Symlinked skills take effect immediately, and still deploy after merging into `main`.
