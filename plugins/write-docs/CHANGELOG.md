# write-docs plugin changes

## 1.2.1

First public release. Earlier versions were developed in a private repository and are not published.

- `write-docs` skill: principles for writing and editing rules, skills and prompts that AI sessions read (`CLAUDE.md`, `AGENTS.md`, `SKILL.md`, scheduled-task prompts, shared rules and repository docs), and for turning a correction from a conversation into a rule or a new skill. Sessions reply in the user's language and write docs in the target project's language.
- `docs-reviewer` subagent: read-only review against one principle at a time. It outputs only “original → new” sentences; dispatch it to compare old and new versions after a major rule rewrite.
