# Glossary format

Read when creating or editing `GLOSSARY.md` or `GLOSSARY-MAP.md`.

## Repository layout
Create files lazily: only when the first domain term is settled. Match existing headings and conventions when files already exist.

- **Single-context repository (default)**: one `GLOSSARY.md` at the repository root, alongside `docs/adr/`.
- **Multi-context repository**: when `GLOSSARY-MAP.md` exists at the root, follow its context paths (`<context>/GLOSSARY.md` and `<context>/docs/adr/` for context-specific decisions; root `docs/adr/` for system-wide decisions). Infer which context the topic belongs to; ask if unclear.

## `GLOSSARY.md` template
```markdown
# <Context Name>

<One or two sentences describing what this context is and why it exists.>

## Language

**Order**:
<One or two sentences defining what the term is.>
_Avoid_: Purchase, transaction

**Invoice**:
A request for payment for an **Order**, sent to its **Customer** after delivery.
_Avoid_: Bill, payment request
```

## Rules
- **One canonical term per concept**: pick the best name and list rejected synonyms under `_Avoid_` (omit `_Avoid_` when none are needed).
- **Tight definitions**: 1–2 sentences max; define what the concept *is*, not implementation steps or code structure.
- **Bold referenced terms**: when a definition mentions another glossary term, bold it (e.g. `**Order**`) and let the sentence state their relationship.
- **Project-specific domain concepts only**: exclude general programming concepts (timeouts, retries, error types, utility patterns) and implementation details. Never use `GLOSSARY.md` as a spec or scratch pad.
- **Group with `###` subheadings** when natural clusters emerge; keep a flat list under `## Language` when all terms belong to one area.

## `GLOSSARY-MAP.md` template
```markdown
# Glossary Map

## Contexts
- [Ordering](./src/ordering/GLOSSARY.md): receives and tracks customer orders
- [Billing](./src/billing/GLOSSARY.md): generates invoices and processes payments

## Relationships
- **Ordering -> Billing**: Ordering emits `OrderPlaced` events; Billing creates invoices from them
```
