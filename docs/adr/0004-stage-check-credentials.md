# Record Per-Section Check Stamps Separately from Commit Stamps

Merging selects check sections based on changed paths, while deploying must verify any remaining sections. `pg check` writes a separate section stamp for each passing section, matched against the section's definition, covered tree content, dependency checkout, and commit history. Pushes to `main` continue to verify commit stamps by tree in the push hook.

## Considered Options

- **Embed section names inside commit stamps**: changes how push hooks read stamps and requires scanning all commit stamps to find a prior pass for a section's content.
- **Verify per-section stamps directly in the push hook**: couples push hooks to check configuration and rejects already-merged commits whenever a section stamp expires.
- **Match section stamps by content hash alone**: treats squashed commits or add-then-revert sequences as already checked, bypassing the code-health engine's inspection of commit history for baseline-relaxation reasons.
