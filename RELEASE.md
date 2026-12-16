# Release instructions

Start a release session from **Release** on the Projects page (or by hand) and follow the `dev-workflow` skill, `references/release.md` “Manual release session”. This guide adds what is specific to this repository. `pg release mode show` lists the tracked targets and `pg release status` shows which have changed.

| Target | Published as | Tag prefix | Paths |
|---|---|---|---|
| `paseo-projectgarden` (primary) | npm package | `paseo-projectgarden-v` | `tools/paseo-plugin/`, `tools/pgtool/src/pgtool/`, `plugins/projectgarden/skills/` (bundled by `prepack`) |
| `pgtool` | the `pg` command | `pgtool-v` | `tools/pgtool/` |
| `plugins/projectgarden` | marketplace plugin | `projectgarden--v` | `plugins/projectgarden/` |

The `projectgarden` plugin includes `write-docs`. A tracked `plugins/write-docs` entry refers to the retired standalone plugin and its existing `write-docs--v` tags; it normally shows no changes.

The primary target's paths include the `pgtool` source and the built-in skills because the npm package bundles them. A step touching those paths counts as Released only once every affected target has a version tag on a `main` commit that contains its merge. Steps that touch none of these paths finish at deployment. Local skill links pick up changes immediately; marketplace and npm installs need a new version.

## Pre-release checks
1. Run `pg release status` and release only the changed targets. Deploy any listed step still awaiting deployment first (`pg deploy` in the shared checkout).
2. Compare each target's current version with its manifest:
   - `paseo-projectgarden`: `version` in `tools/paseo-plugin/package.json`.
   - `pgtool`: `__version__` in `tools/pgtool/src/pgtool/__init__.py`.
   - `plugins/projectgarden`: `version` in `plugins/projectgarden/.claude-plugin/plugin.json`.
3. The npm package bundles `pg`: when `pgtool` changed, release it together with `paseo-projectgarden`.
4. After the Owner confirms versions and targets, bump each version and add an entry to that target's `CHANGELOG.md` (`tools/paseo-plugin/`, `tools/pgtool/`, `plugins/projectgarden/`) in one `chore(release): …` commit, and merge it into `main` as the skill describes.
5. Wait until CI on the release merge commit passes on all three platforms.

## Build and verification
1. Export the release merge commit into an empty directory with `git archive <commit> | tar -x -C <directory>`, then run `npm pack` in its `tools/paseo-plugin/`; `prepack` bundles `pg` and all built-in skills. Packing the same tree twice gives byte-identical tarballs. Record the file count, SHA-256 and `integrity`.
2. `python3 scripts/check-plugin-package.py` passes. The tarball holds `pg` at the new `pgtool` version, all built-in skills, `LICENSE`, both `OVERVIEW` files and the icons and screenshots named in the manifest, and no `node_modules`, `tests` or `__pycache__`.
3. Install that same tarball in an isolated Paseo instance (temporary `HOME` and `PASEO_HOME`, the tarball served from a local read-only npm registry); never touch the real Paseo home:
   - The plugin installs and runs. Installing the plugin alone writes no skills, `pg` launcher or hooks.
   - Installing the toolchain from the plugin puts the built-in skills in place and `pg --version` prints the new version.
   - Onboard a temporary project and check the pages this release changed.
   - Pre-uninstall cleanup followed by removing the plugin leaves no skills, `pg` launcher, runtime or hooks behind.
4. Stop the processes you started by their recorded IDs and delete the temporary directories by explicit absolute path.

## Release procedure
1. Publishing to npm needs the Owner's two-factor authentication. Ask with a question card giving `npm publish <absolute path of the verified tarball> --access public` and the tarball's SHA-256. If it can't be done within minutes, record an inbox to-do with the same command and end the turn.
2. Once published, `npm view paseo-projectgarden@<version> version dist.integrity` matches the verified tarball and `latest` points to it.
3. Tag the release merge commit for each released target: `paseo-projectgarden-v<version>`, `pgtool-v<version>`, `projectgarden--v<version>`. Push each tag by name with `git push origin <tag>`. Never run `git push --tags`.
4. Run `pg release --mark <tag>` for each tag.

## Post-release verification
1. `git ls-remote --tags origin` lists the new tags on the release merge commit, and only version tags.
2. `npm view paseo-projectgarden version` shows the new version.
3. The `getpaseo/plugins` registry opens its own update pull request for each new npm version, often hours later. Record an inbox to-do to follow it until it merges and `plugins.paseo.sh` shows the new version; it doesn't hold back `pg release --mark`. If the review asks for changes, ask the Owner.
4. Refresh the Projects page: the released steps show the new version in the Deliver stage, and Release history on the Project data page lists the release.
