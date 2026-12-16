# Release instructions

This repository publishes four release targets. `pg release mode show` lists them with their tag prefixes and paths:

| Target | Published as | Tag prefix | Paths |
|---|---|---|---|
| `paseo-projectgarden` (primary) | npm package | `paseo-projectgarden-v` | `tools/paseo-plugin/`, `tools/pgtool/src/pgtool/`, `plugins/projectgarden/skills/` (bundled by `prepack`) |
| `pgtool` | the `pg` command | `pgtool-v` | `tools/pgtool/` |
| `plugins/projectgarden` | marketplace plugin | `projectgarden--v` | `plugins/projectgarden/` |
| `plugins/write-docs` | marketplace plugin | `write-docs--v` | `plugins/write-docs/` |

A step counts as Released once every target it touches has a version tag on a `main` commit that contains its merge. Steps that touch none of these paths finish at deployment. Local skill links pick up changes immediately; marketplace and npm installs need a new version.

## Preparation
1. For each target, list the changes since its last tag: `git log <last tag>..main -- <paths>`. Release only the targets with changes.
2. Bump each version and record the changes in the target's `CHANGELOG.md`:
   - `paseo-projectgarden`: `version` in `tools/paseo-plugin/package.json`.
   - `pgtool`: `__version__` in `tools/pgtool/src/pgtool/__init__.py`.
   - Plugins: `version` in `plugins/<plugin>/.claude-plugin/plugin.json`.
3. Merge the bumps into `main` with `pg land`.

## Publication
1. In `tools/paseo-plugin/`, run `npm publish` from the merge commit that carries the new `package.json` version. `prepack` bundles `pg` and the three core skills.
2. Tag the merge commit where each new version first appears: `paseo-projectgarden-v<version>`, `pgtool-v<version>`, `projectgarden--v<version>`, `write-docs--v<version>`.
3. Push each new tag by name with `git push origin <tag>`. Never run `git push --tags`.

## Verification
1. `git ls-remote --tags origin` lists the new tags and only version tags.
2. `npm view paseo-projectgarden version` shows the new version. The `getpaseo/plugins` registry opens its own update PR for each new npm version.
3. Refresh the Projects page: the released steps show the new version in the Deliver stage, and Release history on the Project data page lists the release.
