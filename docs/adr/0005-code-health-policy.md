# Store Code Health Levels in the Managed Plan

The code repository stores metric definitions and baselines so counting scripts and tests always run against the same commit. The managed plan stores each group's master switch and per-metric levels so collaborators share one policy and the Owner can adjust levels without committing code changes. Newly onboarded projects and unconfigured metrics default to `off`; enabling `block` is an explicit Owner decision recorded in the plan repository's commit history.
