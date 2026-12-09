# write-docs (plugin)

General guidance for writing rules, skills and prompts for AI sessions.

- `skills/write-docs/`: use when writing or editing CLAUDE.md, AGENTS.md, SKILL.md, scheduled-task prompts or repository docs, and when turning corrections into rules. A project's own conventions (what goes where, how skills are hooked up, commit messages) belong on its style page; the skill looks for it first.
- `agents/docs-reviewer.md`: read-only review subagent. Reviews against one principle at a time and outputs only “original → new” sentences; dispatch it to compare old and new versions after a major rule rewrite.

Contains no information about any project, person or machine. For installation and releases, see the README at the repository root.
