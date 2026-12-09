# Store Plans Externally Under plugin-data and Sync via Hidden Repo Refs

The original layout committed `PLAN.md`, `OWNER.md`, `requirements/`, `steps/`, and project configuration on each code repository's `main` branch. Plan edits changed the tree hash, invalidating check stamps during `pg land` and forcing plan-only exceptions in the Git hooks. The layout also exposed plans in code repositories and required manual path and repository configuration.

Each project's plan and configuration live under `${PASEO_HOME:-~/.paseo}/plugin-data/projectgarden/` in a local Git repository keyed by the project's Git identity. Newly onboarded projects run locally by default. When enabled, remote sync pushes to `refs/pg/plan` on the code repository's `origin` or on a configured private remote. That ref stays out of working trees, branches, tags, and pull requests. `GLOSSARY.md` and `docs/adr/` stay in the code repository and are updated by implementation steps via `pg land`.

## Considered Options

- **Keep plans on `main` and share the `pg land` merge lock with `pg plan push`**: reduces merge collisions, but still pollutes code history and directory trees, cannot hide internal plans in public repos, and preserves `pre-push` plan exemptions.
- **Require users to create a separate private plan monorepo with manual path mappings**: isolates code repositories, but imposes a rigid directory layout and manual setup incompatible with zero-config onboarding (rejected by the Owner).
- **Worktree-less hidden refs inside the code repository (like `git-bug`)**: avoids extra directories, but hides plain Markdown files from humans and AI editors, is fragile under shallow clones or re-clones, and still exposes fetched refs on public repositories.
- **Local Git plan repository under `plugin-data` plus optional sync to `refs/pg/plan` (chosen)**: keeps plain Markdown files, full Git history, and cross-worktree sharing locally with zero-config local safety; private repos sync through existing `origin` credentials with zero working-tree pollution, while public repos warn about visibility and allow a custom private remote.

## Consequences

- Code working trees and `main` carry zero plan files and zero plan commits, physically isolating planning from `pg land`; plan-only exemptions in `pre-commit`/`pre-push` and legacy in-repo plan parsing are removed after migration.
- Hidden refs on a public code repository remain fetchable over Git, so remote sync defaults to off; enabling sync to `origin` on a public repo requires explicit warning plus real-information and secret scanning, with a custom private remote recommended for confidential plans.
- Some Git hosts enforce strict policies on custom refs and may reject `refs/pg/plan`; `pg` must surface clear errors and support falling back to local-only mode or a custom remote.
- Sandboxed coding agents that cannot write outside the code repository must use `pg` body read/write commands and `pg plan push` rather than editing files in `plugin-data` directly.
