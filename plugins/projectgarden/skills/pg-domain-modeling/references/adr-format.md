# ADR format

Read when evaluating borderline architecture decisions or writing an ADR in `docs/adr/`.

## Location and numbering
- Single-context repos store ADRs in `docs/adr/`; multi-context repos (`GLOSSARY-MAP.md`) store system-wide ADRs in root `docs/adr/` and context-specific ADRs in `<context>/docs/adr/`.
- Create `docs/adr/` lazily: only when the first qualifying ADR is written.
- Name files sequentially as `NNNN-<slug>.md` starting at `0001`. Scan existing files in `docs/adr/` and increment the highest number by one, respecting any pre-assigned numbers in active step files to avoid parallel collisions.

## Template
```markdown
# <Short decision title>

<One to three concise paragraphs covering the context, what was decided, and why.>
```

Include optional parts only when they add genuine value:
- **Status frontmatter** (before `# <title>`): `status: proposed | accepted | deprecated | superseded by ADR-NNNN` when decisions are revisited.
- **`## Considered Options`**: when rejected alternatives are worth remembering so future sessions do not re-propose them.
- **`## Consequences`**: when non-obvious downstream effects or constraints need to be called out.

Match existing ADR style in the repository when files already exist.

## What meets the three-part ADR bar
All three criteria must hold (**hard to reverse**, **surprising without context**, **real trade-off**). Skip reversible, obvious, or single-option choices.

Examples that qualify:
- **Architectural shape**: monorepo vs. multi-repo, storage layout, write/read model split.
- **Cross-context integration**: event-driven vs. synchronous calls, shared vs. isolated plan store.
- **High lock-in technology**: database, message bus, runtime, or distribution channel that is costly to swap.
- **Explicit boundaries and non-goals**: ownership lines and deliberate exclusions that prevent future drift.
- **Deliberate deviations from the obvious path**: intentional choices a future reader might otherwise try to "fix".
- **External constraints not visible in code**: platform limits, compliance rules, or compatibility contracts.
- **Non-obvious rejected alternatives**: recording why an attractive option was rejected.
