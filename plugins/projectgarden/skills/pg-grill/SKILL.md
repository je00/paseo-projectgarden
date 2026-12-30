---
name: pg-grill
description: "Use when grilling or clarifying a requirement, idea, plan, step, inbox item, or deploy/release choice until every open branch is settled (for Project Garden projects, delivers questions via pg_ask and writes outcomes to the managed plan)."
---

# Grilling and clarifying decisions

> **Language.** Reply in the language the user writes in. Write requirement pages, step bodies and inbox items in the project's `language` (`zh` or `en` in the project config; `pg init` and `pg req add` generate templates in it). This English text is the only master; there is no translated copy.

Interview the Owner relentlessly until every open decision is settled and the Owner confirms the shared understanding. Do not act on or confirm a requirement while any branch remains assumed.

## Decision-tree loop
1. **Map open decisions as a dependency tree**: separate the **frontier** (decisions whose prerequisites are settled and can be asked now) from downstream branches that depend on unanswered questions.
2. **Verify project facts yourself**: inspect code, config, docs, and tools before asking—dispatch a fresh read-only subagent for codebase or environment lookups. Never ask the Owner for facts you can verify yourself. Do not block the whole round on a running lookup: hold only the questions downstream of it and ask the rest of the frontier now.
3. **Ask the full ready frontier in one round**: ask every open decision whose prerequisites are settled; defer questions that depend on an open question in this round. Number each question, give concrete options when applicable, and state one recommended answer with a brief reason, phrased so "yes" or "go with the recommendations" accepts it.
4. **Re-evaluate after each reply**: update the tree from the Owner's answers and ask the next unblocked round. No cap on questions or rounds; question small requests too.
5. **Stop only on confirmation**: stop when the frontier is empty and the Owner explicitly confirms the shared understanding. Do not launch a subagent to double-check.
6. **Stay within Owner decisions**: in Project Garden projects, ask only about intent and approach. Decide step scope, splitting, difficulty, type, and order yourself; never ask the Owner for those.

## Question delivery
Use the highest-priority channel available in the current session:

1. **Plugin question card (`pg_ask` / `pg_ask_resolve`)**: preferred whenever `pg_ask` is available (the tool name may have an MCP prefix; search for it if needed).
   - Put all questions, options, and recommended answers with reasons into `pg_ask`. Do not repeat the card's questions in chat; end your turn and wait for the Owner's reply.
   - **Attachments**: when the Owner needs to inspect an image, mockup, or reference file to decide, pass its path in the round or question `attachments`—formal plan attachments as `assets/...` (from `pg attach list`) or device-local drafts as `draft:...` (from `pg attach draft list`). Drafts show only on the device where they were saved; once a choice is settled, promote the chosen draft with `pg attach promote`.
   - **Commands to copy**: put any terminal command or text the Owner must copy in a fenced code block inside a `detail` or `reason`; the card adds a copy button. Titles and option labels stay plain text.
   - **Chat interjections and replies**: a chat message leaves the card open. If the Owner asks for clarification about a question, answer in chat and leave the card open. If the Owner answers in chat and no follow-up is needed, call `pg_ask_resolve` before continuing. If the answers open another branch, send the next round with `pg_ask`.
2. **Agent-native structured question tool**: when `pg_ask` is unavailable, use the agent's built-in structured question tool. Give local file paths in chat when referencing images or mockups.
3. **Plain text**: when neither `pg_ask` nor a native structured question tool is available, write the numbered round in chat as below, give local file paths for any attachments, and end your turn to wait:
   ```markdown
   1. **<Question title>**: <question and options>
      Recommendation: <recommended answer and brief reason>
   ```

## Domain modeling during grilling
Run the `pg-domain-modeling` skill automatically alongside every grilling session:
- Read existing `GLOSSARY-MAP.md` or `GLOSSARY.md`, `docs/adr/`, and relevant code before accepting terms.
- Challenge conflicting or overloaded terms on the spot and probe boundaries with concrete edge-case scenarios.
- Test settled design choices against the three-part ADR bar in `pg-domain-modeling`.
- In an onboarded Project Garden project, record settled terms and qualifying ADRs only in the requirement page's **Approach** (marking what the first implementation step must add); never edit code-repo `GLOSSARY.md` or `docs/adr/` during planning.

## Auto-promote and Auto-clarify
When the opening prompt runs Auto-promote or Auto-clarify (the `dev-workflow` skill, `references/planning.md` “Auto promotion”), walk the same decision-tree loop, read-only fact-lookup discipline, and `pg-domain-modeling` checks, deciding every open branch yourself without asking:
- Never call `pg_ask`, never use a native question tool, and never add inbox items.
- Record every AI-drafted decision under **Original**, save the five-section requirement page, and confirm with `pg req confirm <requirement> --skill auto`.

## Persisting outcomes
Check whether the current directory belongs to an onboarded Project Garden project with `pg plan path`.

### Onboarded Project Garden project
Whether dispatched from the board or invoked directly in an ordinary chat session, always follow Project Garden's planning workflow and never edit code repositories during planning:
- **New or unconfirmed requirement**:
  1. Register the requirement with `pg req add <slug> "<title>" --original "<original text>"` if it has no page yet (or promote ideas per the `projectgarden-rules` skill, `references/plan-format.md` “Ideas”).
  2. Grill until the Owner confirms the shared understanding.
  3. Fill all five sections of the requirement page (**Original**, **Goal**, **Non-Goals**, **Acceptance Criteria**, **Approach**—including settled glossary terms and qualifying ADRs for the first implementation step) in the project's `language`.
  4. Save via `pg plan push <path>` (or `pg req body <requirement>` inside a sandbox).
  5. Confirm with `pg req confirm <requirement>` (omit `--skill` normally; pass `--skill pg-grill` if falling back from an unavailable project `grill_skill`; pass `--skill auto` in auto modes).
  6. Split and register steps immediately per the `dev-workflow` skill, `references/planning.md` “Splitting into steps”.
- **Other planning work**: reuse the same decision-tree loop and question delivery when detailing steps, digesting or discussing inbox items (the `dev-workflow` skill, `references/planning.md`), or configuring deploy and release methods (the `dev-workflow` skill, `references/deploy.md`).

### Directory not onboarded to Project Garden
If `pg plan path` reports no onboarded project (or `pg` is unavailable), do not create plan files or modify unrelated directories. Summarize the settled decisions, non-goals, and next steps directly in chat, and note that the Owner can onboard the folder with `pg init` or **Add project** in Paseo to persist requirements and steps.

## Common mistakes
- Repeating `pg_ask` card questions or options in chat text instead of ending the turn with the card alone.
- Asking the Owner for repository, config, or tool facts instead of dispatching a read-only subagent to check.
- Asking a downstream question in the same round as the prerequisite question it depends on.
- Asking the Owner to decide step scope, splitting, difficulty, type, or requirement ordering.
- Editing `GLOSSARY.md`, `docs/adr/`, or product code during planning instead of recording domain decisions in the requirement page's **Approach**.
- Leaving a `pg_ask` card unresolved after the Owner answers in chat with no follow-up needed, or calling `pg_ask` during Auto-promote / Auto-clarify.
