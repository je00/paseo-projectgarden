---
name: write-docs
description: Use when writing or editing rules, skills or prompts that AI sessions read (CLAUDE.md, AGENTS.md, SKILL.md, scheduled-task prompts, shared rules, repository docs); also when turning a correction from the conversation into a rule or a new skill.
---

# Writing rules, skills and prompts

> **Language.** Reply in the language the user writes in. Write the rules, skills and prompts you produce in the target project's language (its style page or existing docs decide). This English text is the only master; there is no translated copy.

The reader is another AI session (the model may change later: the text never names which model it or you are; copy identifiers such as account and author verbatim). It is smart and has common sense, but does not know the people, IDs, tools here or what the user has decided. Write only what it does not know.

## Find the project's style page first
The style page named in the project's shared rules (`CLAUDE.md`, `AGENTS.md`, or the page they point to) governs: what goes where, how skills are hooked up, prompt skeletons, commit message format, how corrections are recorded. It wins over this page on conflict.

## Principles
1. Precise and unambiguous: state under what condition, what to do, and where to stop. Always use the same name for the same thing (tool names, session names, IDs verbatim).
2. Plain and brief: one thing per sentence; a list instead of a paragraph where possible; no background, narrative, pleasantries, or empty words like “note” or “be sure to”. Ask of each sentence: if it were deleted, would the next session get it wrong? If not, delete the whole sentence. When unsure, have a subagent try the task with the cut draft and see whether it goes wrong; don't argue it out.
3. Write by class, not by case: “situation → action”, with the situation as a criterion one can judge reliably. Ticket numbers, people and dates appear only as an example at the end of the item, “e.g. …”, at most one per item. If an item of the same class exists, edit it; don't add another.
4. Current practice only: delete what is outdated; history lives in git. Never write “used to… now…” or “deprecated”. A rule the user set may end with “(user MM-DD)” so readers know not to change it casually. Facts that expire get “as of YYYY-MM-DD”.
5. Each thing in one place only: elsewhere, give the path and section name (“follow `common.md` “Sending messages””); don't copy it.
6. Write what to do, not why. Add a half-sentence reason only when without it a smart reader would “improve” the rule away.
7. Write full times with a time zone, or in the project's agreed time zone, e.g. `2026-10-21 09:30`.
8. Always-loaded places hold only what every session uses: shared rules and skill descriptions are read in full by every session. Put everything else in the skill body or `references/`, and leave one pointer in the always-loaded place saying when to read it (“read X when …”), not “see X for details”.
9. Lead terms: give a recurring practice a short name (e.g. “one step, one session”), explain it in half a sentence on first use, then use only that name for it. Use phrases the model already knows (e.g. “red then green”) as they are; don't coin new ones.

## Where it goes (default when the project has no style page)
| Content | Where |
|---|---|
| What every session must follow | The project's shared rules file (`CLAUDE.md` / `AGENTS.md` or the page they point to), short |
| How to do one kind of task | A skill |
| What one scheduled task does each run | That task's own prompt file |
| Business data, ledgers, contacts | The repository they live in, updated in place |
| Work in progress spanning days | The project's plan or issue system, not rules |
| Tool usage | The tool repository's README or `docs/` |
| Drafts, screenshots, logs, one-off reports | The working directory, not git |

## Writing skills
- Location: `<skills dir>/<slug>/SKILL.md`. The slug is lowercase English with hyphens, unique within the scope where it is visible. Put it in a skills directory that agents and assistants read (e.g. `.claude/skills/`, `.agents/skills/`); if the style page says otherwise, follow it.
- `description` (the session decides whether to use the skill from this alone): one sentence on what it does and when to use it. Trigger on tasks, not roles. Include keywords that will appear in the conversation. State any boundary in one parenthesis. At most 100 characters in Chinese, 300 in English. E.g. `Use when a customer needs an invoice, when drafting the invoice request text, or when reissuing or voiding and reissuing one.`
- Body:
  - Write steps in the order the work is done; write commands so they run as is.
  - Match detail to risk: for sending outside, changing records or touching money, fix the steps, templates and checks; for looking up, reading or organizing, give only the goal and key points.
  - For text sent outside, give a template plus one real example (from something sent before).
  - Steps that send outside or touch money, and any other step that needs the user's approval first, point to the “ask the user first” section of the shared rules; don't invent separate levels.
  - A “Common mistakes” section: one class of mistake per item, which judgment goes wrong and where to look.
  - Body at most 3,000 characters in Chinese, 9,000 in English. Put long references (lookup tables, platform page notes) in `references/<topic>.md` in the same directory and leave a pointer in the body, per principle 8. Reference only one level down from SKILL.md; a referenced file over 100 lines starts with a table of contents.
  - Over the limit: move content into `references/` first; don't compress wording or drop conditions to fit. After moving, do the trial run from principle 2.
  - Deterministic operations that can be scripted become a script in the repository; the skill says only how to run it and what it outputs.

## Writing scheduled-task prompts
Prompts are always loaded too (principle 8). Use this skeleton, 40 lines or fewer:
1. One line of identity: “You are in `<dir>` doing “<task name>”.”
2. Start: read the shared rules, then which skill and which files (for big files, which part).
3. This run: goal, scope, where to stop; how to finish on weekends or when there is nothing to do.
4. Boundaries: read-only or may edit. For anything that needs the user's approval first, write whom to hand it to and how; don't wait in this session.
5. Wrap-up: restore any shared resources used. Put the result in the final reply, conclusion first then details; list separately what the user must do or approve.
- Write full paths; don't rely on the working directory.
- The title is the task name, no prefix.

## Turning corrections into rules
When the user says “you didn't…”, “next time…”, “don't…” or “write it down”:
1. Fix the case at hand first.
2. Work out which class of practice they mean, not just this one case.
3. Find where it goes, preferring to edit what exists: a section of the shared rules → a skill → a prompt. Create a new skill only if none fits and it is a recurring class of task.
4. Write it in the fewest words, following the principles above.
5. Verify: take the example the user corrected and think through (or have a subagent try under the new rule) whether it would still go wrong; if so, edit again. If you deleted a whole passage or rewrote a section, dispatch a fresh read-only subagent instructed to follow `references/docs-reviewer.md` to compare old and new (run `git diff` yourself and put it in the brief).
If the style page says where corrections are recorded (a portal, a corrections table), record it there first, then follow the steps above.

## Wording
- One H1 per file, then `##`, `###`; one thing per table cell.
- Links: within a repository, use relative paths; across repositories, write “`<path>` in <org>/<repo>”. Put commands and paths in backticks; write placeholders as `<name>`.
- Commit messages follow the commit-style skill.

## Never write
- Passwords, tokens, private keys, cookies, PINs, verification codes, QR code contents.
- Login identifiers (customer numbers, operator numbers, certificate names, etc.); write “see the matching password manager entry”.
- Business data such as bank account numbers, customer records and invoices lives only in its master repository; elsewhere, give the path.

## Self-check
- [ ] The description tells at a glance when to use it and has keywords
- [ ] Every sentence is something the next session doesn't know and would get wrong without
- [ ] Always-loaded places hold only what is always used; each pointer says when to read it
- [ ] No passage duplicates the shared rules or another skill
- [ ] One name for each thing throughout; paths and commands work as is
- [ ] Anything sent outside or touching money has a template and points to the “ask the user first” section
- [ ] No outdated people or processes; no self-reference to a model name
