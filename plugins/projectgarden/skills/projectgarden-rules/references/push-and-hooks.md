# Check stamps and hooks

Details for SKILL.md “Pushes to main need a check stamp” and “Hooks”. Read when you configure checks for a repository, install hooks, or a push to main or a commit is rejected.

## Pushes to main need a check stamp
- When every selected section passes or has a section stamp, `pg check` records `refs/checks/<commit>` locally. It publishes a copy for other machines when the repository tracks main on `origin`.
- Commit stamps match by tree. If a pushed commit has no stamp of its own, look for a stamped commit in its history. Accept it only if its tree and the tree of every commit in between are identical. Same-tree merge commits made by `pg land` and `--no-ff`, and empty commits added after the check, qualify. Edge cases: spec `fixtures/check-credentials.json`.
- Each section that ran leaves a section stamp. The next `pg check` matches by the section's definition, content, dependency checkout and history, and reuses checked sections. `--force` reruns the selected sections. When you write `paths`, list every repository file the section reads; matching rules: `spec/README.md` “Check Sections”.
- `pg hooks` (also called by `pg init --hooks`) installs pre-push in each repository's `.git/hooks/` and preserves other tools' hooks. Detaching or uninstalling removes the hooks installed by this tool. In a repository with `check`, a push to a `gated` branch requires a stamp locally or on the remote.
- The code repository's glossary and decision records follow the same stamp rules. Plan commits go through `pg plan push` instead; see `plan-format.md` “Editing the plan”.
- For a repository that will be public, set `real_info` in the local `local.json` to the path of the real-information list, per repository name; `~` and `{root}` are expanded. On a push to main in a repository with checks, the hook scans the added lines commit by commit before matching stamps. A hit, or an unreadable list, rejects the push; a force-push reason does not let it through. To check the whole repository, run `pg real-info <list>`.
- A force-push reason is recorded on the remote as `refs/unchecked/<commit>` (if it cannot be recorded, the push is rejected). The board reads it from the remote and flags it; reviews go over it.
- `pg refresh`, when updating mirrors, removes remote stamps and force-push records older than two weeks.
- When a repository contains upstream code it was derived from, content scans in `check` (secrets, real information and the like) scan only your own added lines. Do not scan all of upstream (too many false positives get the scan loosened), and do not exclude it entirely. Comparison points:
  - Whole-repository fork: the latest upstream version tag.
  - A directory pulled in with `git subtree --squash`: exclude it from the main scan and compare it against its own latest squash commit (the one with `git-subtree-dir` and without `git-subtree-mainline`). Keep the trailers git generates on `subtree pull`.
  - No comparison point found counts as failed; never pass silently.
  - Code health uses the same comparison points to measure only your own code: write `upstream` in `.health.json` (`code-health.md` “Derived repositories: measure only your own”).
- A merge command (`repos[].merge`, with `merge_runs_check` set) that, after merging, runs a check no weaker than the repository's `check` before pushing main may leave a stamp named by tree hash. List that directory (or several) in `check_stamps` and the hook accepts it without a separate `pg check`. These stamps match the tree only, not history. Never write stamps into these directories from a check weaker than `check`.

## Hooks
Install four kinds of Git hooks.

- commit-msg: in every repository; commit messages follow the commit-style skill. Config `commit_msg`: start with `warn` (warn only), switch to `block` once settled.
- pre-commit, pre-merge-commit: in every repository; block big files (“Blocking big files” below). Project repositories also check the format of changed domain docs.
- pre-push: in every repository; blocks big files on pushes to main. Repositories with `check` also require a stamp (“Pushes to main need a check stamp” above).
- Repositories outside any project (on-call, tools and the like) go in `hook_repos` of the local managed index `projects.json`. `pg hooks --all` installs commit-msg and the three big-file hooks in them, after the projects; `pg hooks --extras` handles only these, and `pg hooks --remove --extras` removes only theirs. An entry for a repository that already belongs to a project follows the project entirely and is skipped; a repeated entry for the same repository counts once.
- `pg hooks` checks and maintains `.worktreeinclude` only when the primary checkout has `CLAUDE.local.md`. It removes legacy `pg hook claude` entries from existing settings in project checkouts and worktrees.
- See missing or outdated hooks for a project under “Project data” → “Housekeeping”. Check `hook_repos` outside projects with `pg hooks --extras --check`.
- Same-named hooks from other tools are left alone and reported. Exception for pre-push: in a repository without `check` that already has a pre-push from another tool (Git LFS and the like), do not replace or chain it. `pg hooks` installs only the two commit-time hooks; `--check` notes that this repository lacks the push-to-main big-file fallback, and does not count the hooks as wrong. In an LFS repository only small pointers enter the repo; a broken hook replacement would block every push, which costs more than one missing fallback. A repository with `check` still counts as wrong: the stamp check would not run either.
- Hook tools shipped by an upstream repository (husky, lefthook and the like) point `core.hooksPath` at their own directory when dependencies are installed. From then on git skips pg's hooks and the push-to-main stamp check silently stops working. `pg hooks` and the board report it; pg does not undo it for the project. The project picks one: if it does not want those hooks, unset `core.hooksPath` and disable the tool on dependency install (e.g. `HUSKY=0`); if it keeps them, call pg from its hooks — `pg hooks` prints the lines to add.

## Blocking big files
A program file of tens of MB committed by mistake stays in history even after deletion, and every clone carries it. So block it at commit time; do not rely on `.gitignore` or review.
- **What is blocked**: files added or changed in this commit that exceed the limit (the staged version). The rejection prints file and size and three ways out:
  - Generated or downloaded: add to `.gitignore`; if already staged, first `git rm --cached <file>`.
  - Needs keeping: move it out of the repository (cloud drive, artifact store, release attachment).
  - Really belongs in the repository: add it to the allow list.
- **Limit and allow list**: per repository, in that repository's entry in the project config `repos[]`; for `hook_repos`, in its local entry.
  - `big_file_limit`: default `"1 MB"`; the unit is required (`"500 KB"`, `"2 MB"`, base 1024).
  - `big_file_allow`: list of strings, `.gitignore` syntax. A pattern without `/` matches a name at any level (`*.psd`); one with `/` matches the full path from the repository root (`assets/fonts/*.woff2`). `*` does not cross `/`, `**` crosses levels, `[ab]` matches one character; a directory name (`vendor`, `vendor/`) covers everything under it. `!` negation is not supported.
  - Unrecognised values (limit without unit, list not a list of strings) fall back to the default and block, with a note saying where to fix it.
  - Matching examples: spec `fixtures/big-files.json`.
- **Not counted as new**: content already in the repository before this commit is not blocked again.
  - Moving or copying an existing file.
  - Content that is or was at the same path on main (`gated`, local and every remote-tracking copy): merging someone's branch, `git pull`, syncing upstream, restoring a deleted file — none are blocked.
  - Merges not on main (merging main into a branch, finishing a conflict resolution): identical to the same path in any parent.
  - Deleting a big file is not blocked.
- **Warn only**: binary files under the limit (as git decides). Images, fonts and similar assets do enter repositories; print one line naming the file, do not block. Merges are not warned.
- **Push-to-main fallback**: pre-push checks each pushed commit for new over-limit files.
  - It catches three cases: commits that skipped hooks (`--no-verify`), commits made in a clone without hooks, and fast-forward merges (no merge commit, so pre-merge-commit does not run).
  - Repositories whose pre-push is held by another tool lack this fallback (“Hooks” above).
  - A file added in one commit and deleted in a later one is still blocked: once pushed, it is in history. Way out: rewrite the unpushed commits (rebase to edit that commit, or reset and recommit), or add it to the allow list and push again.
  - The force-push reason `PG_PUSH_REASON` does not let big files through.
  - Commits already on main of any remote are not checked (syncing upstream or pushing to a new remote does not re-block). Content that is or was on main does not count. A merge commit counts only what differs from every parent.
- **If the hook itself errors** (git error): allow and say so. **If config cannot be read** (project config, local list): warn, do not block — without the allow list a block is most likely wrong. A wrong block stops everyone's commits; anything missed is caught by the push-to-main fallback. Exception: in a project repository whose pre-push cannot read config, pushes to main are still refused (stamps cannot be matched); pushes to branches are unaffected.
