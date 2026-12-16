# Bundle all six core skills in one plugin and make built-in skills the primary path

Unify all six core skills (`projectgarden-rules`, `dev-workflow`, `commit-style`, `write-docs`, `pg-grill`, and `pg-domain-modeling`) under `plugins/projectgarden/skills/`, remove the standalone `plugins/write-docs/` plugin, and bundle all six in the self-contained Paseo plugin toolchain ([ADR 0018](0018-plugin-toolchain-footprint-and-uninstall.md), [ADR 0030](0030-cross-platform-python-pgtool-and-bundled-plugin.md)). Users install one plugin and get out-of-the-box questioning, domain modeling, and doc writing without hunting for external skills or a second plugin.

Name the new built-in skills `pg-grill` and `pg-domain-modeling` rather than reusing third-party names (`grilling`, `domain-modeling`). The managed toolchain intentionally refuses to overwrite user-installed external skill directories, so Project Garden-owned names install cleanly alongside existing external skills and let users invoke plugin-native questioning (`pg_ask` question cards and managed plan persistence) or modeling directly in any conversation.

Convert the Claude-specific `plugins/write-docs/agents/docs-reviewer.md` subagent definition into a cross-agent reference at `plugins/projectgarden/skills/write-docs/references/docs-reviewer.md` and instruct `write-docs/SKILL.md` to dispatch a fresh read-only subagent reading that reference. Every agent provider supported by Paseo can then run the same review checklist without relying on a single-provider `agents/` directory.

Make `pg-grill` and `pg-domain-modeling` the default primary path across `dev-workflow` and `projectgarden-rules`, deleting the duplicated fallback reference `dev-workflow/references/questioning-and-modeling.md`. Stop probing for external `grilling` or `domain-modeling` skills and drop default missing-skill notices. Keep `grill_skill` strictly as an explicit project override (falling back to `pg-grill` with a single-sentence notice and `--skill pg-grill` only when the configured override is unavailable; auto modes stay silent and keep `--skill auto`), and switch `pg req confirm`'s default recorded skill from `grill-with-docs` to `pg-grill` while keeping historical `confirmed_with` values readable.

## Considered Options

- **Keep external `grilling` / `domain-modeling` as primary with built-in fallback**: left new users seeing fallback notices or hitting third-party skills that ignore `pg_ask` and edit code-repo `GLOSSARY.md` during planning, while duplicating rules in `questioning-and-modeling.md`.
- **Reuse external names `grilling` and `domain-modeling` inside the toolchain**: would collide with user-installed directories that `pg toolchain` must never overwrite, leaving stale external copies active silently.
- **Keep `plugins/write-docs/` as a separate plugin with a Claude-only `agents/docs-reviewer.md`**: required a second install step and broke review portability across non-Claude agent providers in Paseo.
- **Also bundle external engineering playbooks**: rejected to keep the core plugin lightweight, neutral, and focused on Project Garden's own planning, delivery, and documentation workflow.

## Consequences

- Existing Paseo users who already opted into the managed toolchain receive `write-docs`, `pg-grill`, and `pg-domain-modeling` automatically on the next plugin refresh, while disabled directories and external user skills remain untouched; pre-uninstall cleanup removes all six managed skills together.
- Any standalone install pointing directly at `plugins/write-docs/` or symlinking `plugins/write-docs/agents/docs-reviewer.md` is retired; `./install.sh` cleans up stale `docs-reviewer.md` symlinks pointing into this repository.
- Planning sessions no longer inspect external `grilling` or `domain-modeling` directories by default; projects that still want a custom questioning skill opt in explicitly via `grill_skill`.
- Historical requirement pages carrying `confirmed_with: grill-with-docs`, `grilling`, or `dev-workflow` remain valid and untouched; new confirmations without `grill_skill` record `pg-grill`.
