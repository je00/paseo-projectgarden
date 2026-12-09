# Test Health Is Opt-In per Project

Test health defaults to `off`, with its master switch, per-metric levels, and budgets managed in the project's managed plan. When onboarding a project, sessions sample timings, record baselines, and enable `warn` first; the Owner explicitly enables `block` after confirming the counting rules and budgets. This keeps levels shared across collaborators while surfacing insufficient samples or cross-machine timing variance before blocking merges.
