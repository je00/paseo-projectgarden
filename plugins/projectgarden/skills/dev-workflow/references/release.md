# Release

Releasing publishes versions (packages, app builds, tagged releases) to users. It is optional and separate from deploying. Each repo has one of three release methods; see them with `pg release mode show`:
- **auto**: a release command is configured; `pg release` runs it.
- **manual**: the release guide `RELEASE.md` at the repo root says how; a release session follows it.
- **none**: no release stage. A project without a `release` setting doesn't release.

A person always starts a release. Auto-advance never releases, and planning sessions never run `pg release` or `pg release --mark` (`pg release status` only reads).

## Release session
The Owner opens it from “Release” on the Release stage card or the release list (one per project), or opens a session by hand. Name it `<project> release` (`<project> 发布` in a Chinese-language project). The model and permissions come from the model table's “Deploy & release” cell.
- A release session takes no step: don't run `pg take`, `pg pause` or `pg land`, don't register a requirement or step for the release, and make no empty-tree commits.
- Read the project's release read-first list (`read_first.release`) and, for manual repos, `RELEASE.md`.
- Ask the Owner with the `pg_ask` question card. The answer comes back to the same session, which carries on.
- Waiting on the Owner:
  - Done within minutes (two-factor codes, logins): ask with `pg_ask`, giving the exact command or page. Check the result once they answer.
  - Takes hours or more (store review, marketplace pull requests): record it with `pg inbox add <slug> --kind todo`, writing what the Owner must do and the commands to run afterwards, then end this turn. The Owner replies in this session when done, or dispatches a new release session; `pg release status` shows where the release stopped.

## Manual release session
1. Inventory with `pg release status` (`--json` for every field). For each target it shows whether it changed since its last version tag, the current version, the pending steps (marked when still awaiting deployment), breaking changes, the suggested next version and a changelog draft. Unchanged targets are skipped. If it reports problems in `RELEASE.md`, register a small fix (`pg step add … --fix`) and stop.
2. Steps still awaiting deployment: deploy them first (`references/deploy.md` “Deploy session”), or ask the Owner whether to release without them.
3. Check that each target's package manifest holds the version the inventory calls current; ask the Owner if they differ.
4. Confirm with one `pg_ask` question card: the version for each changed target (recommend the suggested one) and which targets go out this time (recommend all changed ones).
5. Bump versions and update each target's `CHANGELOG.md` from the draft, then merge into main without `pg land` (the branch belongs to no step):
   1. Create a branch from the latest `origin/main` in a separate worktree, then commit the bump with the subject `chore(release): <package> <version>` (commit-style skill, “Releases”).
   2. Merge the latest `origin/main` into the branch and run `pg check` there.
   3. In the shared checkout on main, run `git pull --ff-only`, `git merge --no-ff <branch>` and `git push origin main`; the push hook accepts the check stamp. If the push is rejected, merge `origin/main` into the branch again and repeat from step 2.
   4. Remove the worktree and the branch.
6. Build and verify per `RELEASE.md` “Build and verification”, then publish per “Release procedure”. Wait on the Owner as in “Release session” above.
7. Before tagging, confirm the published artifacts are available (`RELEASE.md` “Post-release verification”).
8. Tag the merge commit on main that brought in each new version, `<prefix><version>`, and push each tag by name with `git push origin <tag>`. Never run `git push --tags`.
9. Run `pg release --mark <tag>` for each tag. It verifies the tag on the remote and archives steps that are now released. A follow-up after publishing, such as a registry pull request, doesn't hold back `--mark`; record it as an inbox to-do.
10. Report to the Owner each target's version, the tags pushed and any to-dos left.

## Automatic release session
1. Preview with `pg release --dry-run` (add `--repo <repo>` when several repos release). It prints the command and the inventory without publishing.
2. Confirm the targets with one `pg_ask` question card.
3. Run `pg release`. It takes the merge lock, checks the shared checkout, runs the command, verifies the new version tags on the remote and archives released steps.
4. On exit 1, check `git ls-remote --tags origin` before anything else. If the new tags are there and the artifacts are available, run `pg release --mark <tag>` instead of rerunning; otherwise fix the cause and rerun. This avoids publishing the same version twice. If archiving alone failed, run `pg plan tidy`.
5. Report as in the manual flow.

## Version numbers
`pg release status` suggests the next version from the commit subjects (commit-style skill): `!` or a `BREAKING CHANGE:` trailer gives major (minor below 1.0), `feat` gives minor, anything else gives patch. The package manifest and the Owner's answer decide the actual version.

## Setting the release method
An unset release method never shows "Needs setup": the Owner opens this session from "Set up releases" under Release history on the Project data page. Name it `<project> release setup` (`<project> 配发布方式` in a Chinese-language project). Change settings only with `pg release mode set` and `pg release target set|rm`; never edit the config by hand. Configuring runs nothing and publishes nothing.
1. See the current settings with `pg release mode show`.
2. For each repo, look for evidence already in the repo: version tags, a publish job in CI, a release section in docs. Ask the Owner "Does this project publish versions?", recommending the answer the evidence supports:
   - No: `pg release mode set none [--repo <repo>]`.
   - By a command: `pg release mode set auto --command "<command>" [--repo <repo>]`. Only a person-started release runs it.
   - By hand: save `pg release mode template` as `RELEASE.md` at the repo root and fill in all four sections (Pre-release checks, Build and verification, Release procedure, Post-release verification; the template uses the project's language and validation accepts the English and Chinese headings). Merge it with `pg land`, then run `pg release mode set manual [--repo <repo>]`; it refuses a missing or incomplete guide.
3. Without targets, a repo is one target covering the whole repository with tag prefix `v`. Where a repo publishes several things, set one target each with `pg release target set <name> --prefix <tag prefix> [--path <path>]… [--primary] [--repo <repo>]` (a `!` path excludes; `--primary` picks the version shown on the board) and remove one with `pg release target rm <name> [--repo <repo>]`. Prefixes are literal and unique, and don't start with `deploy/`.
4. A step counts as released once, for every target it touches, a formal version tag (`<prefix>` then digits and dots, no prerelease) sits on a main commit that contains its merge; tags created outside `pg` count, show as Released on the board right away, and archive on the next `pg land`, `pg deploy`, `pg release --mark` or `pg plan tidy`. Steps touching no target paths skip release.
5. Verify with `pg release mode show`, then tell the Owner each repo's method, targets and evidence.
