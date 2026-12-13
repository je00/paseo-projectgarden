# Questioning and domain modeling

Contents: Skill selection · Built-in questioning · Domain modeling

Use this page when choosing questioning and domain-modeling skills during planning, or when `grilling` or `domain-modeling` is unavailable in the current session.

## Skill selection

Choose skills only from what is discoverable and readable in the current session. Never download skills, probe the network, or ask the Owner to install missing ones.

- **Questioning** (try in order, skipping duplicates):
  1. Project config `grill_skill`, when configured and available.
  2. `grilling`, when available.
  3. “Built-in questioning” below.
  - `grill-with-docs` is the default recorded when `grill_skill` is unset and `--skill` is omitted; it is not an external skill to search for.
- **Domain modeling** (chosen independently of questioning):
  1. `domain-modeling`, when available.
  2. “Domain modeling” below.

### Fallback notice

- When the primary questioning choice (configured `grill_skill`, or `grilling` if unset) and `domain-modeling` are both available, follow them with no notice.
- In a live planning session, when either or both fall back, state in one brief sentence on the first fallback what is unavailable and what you are using instead, then continue immediately without waiting. If both are missing, combine them into that one sentence. Give this notice at most once per session.
- In Auto-promote and Auto-clarify (`planning.md` “Auto promotion”), fall back silently—no notice, no questions, no waiting.

### Confirming a requirement

Run `pg req confirm <requirement>` with `--skill` set from the questioning path actually used:

| Questioning path used | Command |
|---|---|
| No fallback (configured `grill_skill` used, or `grilling` used when unset), even if domain modeling fell back | `pg req confirm <requirement>` |
| Configured `grill_skill` unavailable, fell back to `grilling` | `pg req confirm <requirement> --skill grilling` |
| Fell back to “Built-in questioning” | `pg req confirm <requirement> --skill dev-workflow` |
| Auto-promote or Auto-clarify (`planning.md` “Auto promotion”) | `pg req confirm <requirement> --skill auto` |

## Built-in questioning

Use when neither `grill_skill` nor `grilling` is available.

1. **Map open decisions as a dependency tree**: separate decisions you can ask now from downstream decisions that depend on answers not yet received.
2. **Verify project facts yourself**: check code, config, docs, and tools (using a fresh read-only subagent for broad lookups) before asking. Never ask the Owner for facts you can verify yourself. If a lookup is still running, hold only the questions that depend on it and ask the rest of the current round.
3. **Ask the full ready frontier in one round**: ask every open decision whose prerequisites are settled; defer questions that depend on open questions in this round. Number each question, list concrete options when applicable, and give one recommended answer phrased so a simple “yes” or “go with the recommendations” accepts it.
4. **Deliver through the available channel**: follow `planning.md` “Questioning” (`pg_ask`, then the agent's native structured question tool, then plain text). In plain text, format each question as below and end the turn to wait for a reply:
   ```markdown
   1. **<Question title>**: <question and options>
      Recommendation: <recommended answer>
   ```
5. **Re-evaluate after each reply**: update the tree from the Owner's answers and ask the next unblocked round. Stop only when no undecided branch remains and the Owner explicitly confirms the shared understanding; only then confirm the requirement and split it into steps.
6. **Auto mode reuse**: in Auto-promote and Auto-clarify, walk the same dependency tree and fact-lookup discipline, deciding every open branch yourself per `planning.md` “Auto promotion” without asking or waiting.

## Domain modeling

Use when `domain-modeling` is unavailable—during planning, in the first step implementing a requirement, or in any step maintaining an ADR.

### Clarifying during planning

- Read existing `GLOSSARY-MAP.md` or `GLOSSARY.md`, `docs/adr/`, and relevant code before accepting terms.
- Challenge conflicts and overloaded terms on the spot (for example, whether “delete” means archive or permanent removal, or when a term contradicts `GLOSSARY.md` or existing code). Probe boundaries with concrete edge-case scenarios until one canonical term and behavior are settled.
- Record settled terms (canonical name, 1–2 sentence definition, and terms to avoid) and any qualifying architecture decisions in the requirement page's **Approach**, marking what the first implementation step must add to `GLOSSARY.md` and `docs/adr/`. Planning sessions edit only the plan, never code-repo domain docs.

### ADR bar

Record an ADR only when all three hold; skip it if any is missing:
1. **Hard to reverse**: changing the decision later carries meaningful cost.
2. **Surprising without context**: a future reader would wonder why it was built this way.
3. **Real trade-off**: genuine alternatives existed and one was chosen for specific reasons.

State the context, the chosen option, rejected alternatives worth remembering, and non-obvious consequences.

### Updating code-repo domain docs

The first implementation step (or a step maintaining an ADR) updates the code repository on its branch and merges via `pg land`:

- **Create lazily**: if there are no new or changed terms, do not create `GLOSSARY.md`; if no decision meets the ADR bar, do not create `docs/adr/` or an empty document.
- **Match existing layout and format**:
  - Single-context repo: root `GLOSSARY.md` and `docs/adr/`.
  - Multi-context repo (`GLOSSARY-MAP.md` at root): follow the map's context paths (`<context>/GLOSSARY.md`, `<context>/docs/adr/` for context-specific decisions, root `docs/adr/` for system-wide decisions).
  - Match existing headings and conventions when files already exist.
- **`GLOSSARY.md`** (project-specific domain concepts only; no implementation details): start with `# <Context Name>`, a brief context summary, and `## Language` (grouped under `###` subheadings when helpful). Write each term as `**Term**:` followed by a 1–2 sentence definition (bold other glossary terms referenced inside it) and an optional `_Avoid_: <synonyms>` line.
- **`docs/adr/`**: name files sequentially as `NNNN-<slug>.md` (incrementing the highest existing number from `0001`). Start with `# <Short decision title>` (optional `---` frontmatter with `status` before the heading) and a non-empty body covering context, choice, alternatives, and consequences.
