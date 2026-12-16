---
name: commit-style
description: Use when writing git commit, merge or release messages; also covers the fixed strings the board and scripts read from commits (type, step, baseline reason, the requester's own words).
---

# Commit messages

> **Language.** Reply in the language the user writes in. Write requirement pages, step bodies and inbox items in the project's `language` (`zh` or `en` in the project config; `pg init` and `pg req add` generate templates in it). This English text is the only master; there is no translated copy.

Follow Conventional Commits 1.0 plus git trailers. A human sees at a glance what changed; the board, the merge command and the code-health checks read only the fixed strings below. Write anything else freely. The project's style page may set the language, scope names and extra trailers; it wins on conflict.

## Regular commits
```
<type>(<scope>): <what it is like after the change, one sentence>

<why; which places changed; how it was verified. A few lines, a list where possible>

Step: login-ui
Requested-by: Owner 11-15 “project management must work across machines”
arch-baseline: relax before splitting the file, tighten in the next step
```
- First line (subject):
  - `<type>` is only one of the lowercase English words in the table below. `<scope>` is a module, package, skill or directory name; pick from the project style page's list if it has one; omit it if none fits (`docs: …`).
  - Use ASCII colon and parentheses; one space after the colon.
  - Describe the result, not the steps taken. Use the project's language (if the style page is silent, match the existing repository). The whole line (type and scope included) is 72 characters or fewer. No trailing period.
  - For an incompatible change, put `!` before the colon: `feat(portal)!: …`, and add the trailer `BREAKING CHANGE: <what others must change>`. `pg release status` reads both, with `feat` and `fix`, to suggest the next version.
- Body: one blank line after the subject. Write the why and what others cannot see in the diff (what was verified, what was not, actions needed outside the repository). No narrative, no pleasantries.
- Trailers: one blank line after the body; one `Key: value` per line; keys exactly as in the table below (case, ASCII colon plus space); no blank lines between them.

| Type | Use for |
|---|---|
| `feat` | New capability, command or page |
| `fix` | Bug fix |
| `docs` | Only docs, rules, skills or prompts |
| `refactor` | Rewrite, move or split files without changing behavior |
| `perf` | Only for speed or resource savings |
| `test` | Only tests |
| `build` | Build, dependencies, packaging, install scripts |
| `ci` | Config for checks, code health, hooks |
| `chore` | Other housekeeping; releases use `chore(release)` |
| `revert` | Revert a commit: subject `revert: <original subject>`, body `This reverts commit <sha>.` |

| Trailer | When | Read by |
|---|---|---|
| `Step: <step>` | Which step this commit belongs to (several allowed, comma-separated). Write the step's short name (`Step: login-ui`); old numbers and aliases (pre-migration numbers, names before a rename) are accepted too. No `#` | The board attaches the commit to that step |
| `Requested-by: <who> <MM-DD> “<their words>”` | The change was asked for in someone's own words (an Owner correction or instruction) | Humans tracing the origin; the “(Owner MM-DD)” stamp in rules follows it |
| `<group>-baseline: <reason>` | You relaxed a quality baseline or changed the definition of a block-level metric (e.g. `arch-baseline`, `test-baseline`). All lowercase; put it in the commit that changes the baseline file | Code-health checks |
| `Refs: <repo>#<number>` / `Fixes: <repo>#<number>` | Relates to or fixes a ticket | Humans, future ticket integration |
| `BREAKING CHANGE: <what others must change>` | When the subject has `!` | Release notes |
| `Co-authored-by: <name> <email>` | Attribution an agent or tool requires | The hosting platform |
| `Compacted-From: <full commit ID>` | Written by `pg attach compact` in its empty plan history marker | Plan synchronization |

## Plan commits

Save body and config edits to the managed plan with `pg plan push`; structured write commands commit by themselves. Planning writes to the managed plan repository. The implementation session carries glossary and decision-record (ADR) changes into the code branch, writes `Step:`, and merges with `pg land`.

`pg review --mark` writes an empty plan commit with the fixed subject `chore(plan): record project review`. Project data reads this subject to find the latest review.

## Merges
- A branch merge's subject is always git's default `Merge branch '<branch>'`. Do not rewrite it; put explanations in the body. `pg land` creates exactly this. If it fails, merge by hand with `git merge --no-ff <branch>`; project merge commands use the same subject too. The board and close-out recognize “merged” only by this subject; a fast-forward merge cannot be detected afterwards.
- Sync main with `git pull --ff-only`. If it has diverged, use `git merge origin/main` (subject `Merge remote-tracking branch 'origin/main'`); the board does not count it as a branch merge.
- Platform merges (GitHub's `Merge pull request #<number> from <user>/<branch>`) are recognized too; leave them as they are.

## Releases
- The commit that bumps versions and edits CHANGELOG: `chore(release): <package> <version>`. When releasing several packages, list as many as fit in the subject and end with how many remain (e.g. `and 9 more`); the whole subject stays within 72 characters. Body: one line per package `- <package> <old version> -> <new version>`, then the trailer `Branches: <branch>, <branch>` listing the branches this release carries. A project's release script writes it; without one, the release session writes it in the same form (the dev-workflow skill, `references/release.md`).

## Never write
- Secrets, tokens, passwords, credentials inside internal addresses. For login identifiers write “see the password manager”.
- Empty subjects like “changed some things”, “update”, “wip”. One commit does one thing; if it did two, split it.
- A whole explanation stuffed into the subject.

## Checks
- Machine check: pgtool's `pg hook commit-msg <file> [--warn]` checks the subject, trailer key spelling and `Step:` without `#` as above; git's commit-msg hook calls it. `--warn` only warns and does not block. A project warns only for two weeks first, then switches to block.
- Installing hooks: `pg hooks` installs into each repository per the project config (`commit_msg`: `warn`, `block`, `off`). Record repositories outside a project under `hook_repos` in the machine's managed index `projects.json`; `pg hooks --all` installs them together. Existing commit-msg hooks installed by other tools are not overwritten.
- Without pgtool, check the above by hand.
