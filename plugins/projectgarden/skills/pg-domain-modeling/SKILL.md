---
name: pg-domain-modeling
description: "Use when clarifying domain terms, challenging overloaded vocabulary, maintaining GLOSSARY.md or GLOSSARY-MAP.md, or deciding and writing ADRs in docs/adr/ (during Project Garden planning, records outcomes in the requirement Approach rather than editing code-repo docs)."
---

# Domain modeling and ADRs

> **Language.** Reply in the language the user writes in. Write glossary and ADR entries in the target repository's existing documentation language (or the project's `language` for requirement pages). This English text is the only master; there is no translated copy.

Actively build and sharpen the project's domain model while clarifying requirements or implementing changes. Simply reading `GLOSSARY.md` for vocabulary does not require this skill; use it when challenging terms, probing concept boundaries, or recording glossary entries and architecture decisions.

## Active modeling habits
Before accepting new terms or design claims, read existing `GLOSSARY-MAP.md` or `GLOSSARY.md`, `docs/adr/`, and relevant code:
1. **Challenge glossary conflicts immediately**: when a term contradicts an existing glossary entry, call out the conflict and ask which meaning governs.
2. **Sharpen vague or overloaded language**: when one word covers two distinct concepts (e.g. "account" meaning Customer vs. User, or "delete" meaning archive vs. permanent removal), propose one canonical term and list rejected synonyms under `_Avoid_`.
3. **Probe boundaries with concrete scenarios**: invent specific edge-case scenarios that force precise boundaries between related concepts.
4. **Cross-reference with code**: check whether existing code matches stated behavior and surface any contradiction before settling the approach.

## ADR bar
Record an ADR only when **all three** hold; skip it if any is missing:
1. **Hard to reverse**: changing the decision later carries meaningful cost.
2. **Surprising without context**: a future reader would look at the code and wonder why it was built this way.
3. **Real trade-off**: genuine alternatives existed and one was chosen for specific reasons.

## Persisting outcomes
How and where domain decisions are written depends on whether the directory belongs to an onboarded Project Garden project (`pg plan path`) and which session is running:

### Onboarded Project Garden project — planning
During planning (including when run alongside the `pg-grill` skill), edit only the managed plan repository; **never** edit code-repo `GLOSSARY.md`, `GLOSSARY-MAP.md`, or `docs/adr/`:
- Write settled terms (canonical term, 1–2 sentence definition, and `_Avoid_` synonyms) and qualifying ADRs into the requirement page's **Approach** section.
- Mark explicitly what the first implementation step must create or update in `GLOSSARY.md` (or `GLOSSARY-MAP.md`) and `docs/adr/`, pre-assigning ADR numbers when parallel requirements could collide.
- If no terms changed and no decision meets the ADR bar, note nothing to create so implementation steps do not add empty files.

### Onboarded Project Garden project — development step
In the first step implementing a requirement, or any step maintaining an ADR (the `dev-workflow` skill, “Step session” and `references/module-boundaries.md`):
- Lazily create or update `GLOSSARY.md` (or the matching context glossary from `GLOSSARY-MAP.md`) and `docs/adr/NNNN-<slug>.md` on the step's code branch.
- Merge those updates with the code branch via `pg land`.
- Do not create `GLOSSARY.md` or `docs/adr/` if there are no qualifying entries to write.

### Directory not onboarded to Project Garden
In a repository not onboarded to Project Garden, lazily create or update `GLOSSARY.md` (or `GLOSSARY-MAP.md`) and `docs/adr/` directly in the current repository using the same formats.

## Formats
- Read `references/glossary-format.md` when creating or editing `GLOSSARY.md` or `GLOSSARY-MAP.md`.
- Read `references/adr-format.md` when deciding borderline ADR cases or writing an ADR in `docs/adr/`.

## Common mistakes
- Editing code-repo `GLOSSARY.md` or `docs/adr/` directly during a Project Garden planning session instead of recording them in the requirement page's **Approach**.
- Creating an empty `GLOSSARY.md` or `docs/adr/` directory when no new term or qualifying ADR exists.
- Treating `GLOSSARY.md` as an implementation spec or filling it with general programming concepts (timeouts, error types, utility patterns) instead of project-specific domain terms.
- Writing ADRs for reversible or obvious decisions that fail any part of the three-part ADR bar.
- Colliding with ADR numbers pre-assigned to parallel requirements instead of scanning `docs/adr/` and checking active step files.
