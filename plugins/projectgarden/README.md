# Project Garden

Three skills for taking AI-built software from idea to delivery.

| Skill | When to use |
|---|---|
| `projectgarden-rules` | Managing a project's requirements, plan, board and code health: two layers (requirements and steps), the plan records only intent, status is derived from git, deploy records, version tags and sessions, take steps with `pg take`, merge with `pg land`, deploy with `pg deploy`, track releases with `pg release`, baselines that may only improve, on-demand review, cleanup, session naming. `references/`: plan format, code health, agent integration, push to main and hooks, reconciliation and review, onboarding and the board |
| `dev-workflow` | Developing a project with AI sessions: question the Owner's requests on the spot, one step per session (planning, taking a step through to merge, deploying, and setting deploy or release methods), look up the model in the model table, review triggered by path, follow the engineering handbook within a step, save context. `references/`: planning (digesting resolved inbox items, questioning, splitting into steps, step file body, scouting, difficulty and types), model table, deploy (deploy methods and scopes, release methods and targets, setting them up, working out how to deploy), module boundaries, writing tests |
| `commit-style` | Writing commit, merge and release messages; which markers the board and scripts read from commits |

Install the [pg command](../../tools/pgtool/README.md) and the [Projects page for Paseo](../../tools/paseo-plugin/OVERVIEW.md) separately. Each project's check, merge and deploy commands go in `config.json` in its managed plan repository. Machines, accounts and conventions go in the project's style page.

Installation and releases: see the README at the repository root.

Inspect a Paseo-managed installation with `pg toolchain status`. Preview the skill, CLI and hook cleanup with `pg uninstall --dry-run`. See [managed toolchain cleanup](../../tools/pgtool/README.md#managed-toolchain-cleanup).
