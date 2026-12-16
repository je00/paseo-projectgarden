<p align="center"><img src="tools/paseo-plugin/assets/icon.png" width="176" height="176" alt="Project Garden"></p>

<h1 align="center">Project Garden</h1>

<p align="center">English | <a href="README.zh-CN.md">简体中文</a></p>

Take software from idea to delivery with any AI agent supported by Paseo—an open-source Agentic Development Environment (ADE)—right from its **Projects** page.

Treat a long-lived project like a garden—every idea starts as a seed, gets tended through planning, development, deployment, and release, and blooms into a thriving whole. Keep taste and decisions in your hands; hand execution to a clean, transparent, parallel pipeline.

Project Garden pairs Paseo's visual **Projects** sidebar page with the `pg` CLI and standard Agent Skills: capture thoughts in a model-free **Ideas** inbox with zero friction, clarify requirements with **Question Cards** when ready, and ship **Steps** in isolated parallel sessions—with progress computed straight from Git and live sessions.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tools/paseo-plugin/assets/projects-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="tools/paseo-plugin/assets/projects-light.png">
  <img alt="Project Garden Projects page showing the Pulse Studio project timeline, WebGL waveform & plugin canvas steps, Hot-reload protocol plugins & tuning progress, alongside FOC Drive and Plugin Registry" src="tools/paseo-plugin/assets/projects-light.png">
</picture>

*The **Projects** page in Paseo showing the simulated `Pulse Studio` project (a 50K-LOC cross-platform telemetry analysis platform, alongside `FOC Drive` embedded firmware and `Plugin Registry` in the project rail) across its **Project timeline** (adapting to 4, 5, or 6 stages with optional **Deploy** and **Release**), requirement **Steps**, and live **Step** progress. Switches automatically between light and dark themes on GitHub.*

## Why Project Garden

Stronger coding models are eager to take over everything—one vague prompt often produces a black-box run and a generic local optimum. Models can implement any path; humans decide product taste and the right production approach.

Project Garden runs inside Paseo, an open-source development environment for multiple coding agents in isolated Git worktrees. Capture ideas on desktop or mobile without starting a model. When you’re ready to plan, the built-in `pg-grill` skill asks questions and records the decisions in your project plan.

| Black-box vibe coding | Project Garden |
|---|---|
| Injecting stray ideas interrupts running chats; opening a new AI thread feels too heavy | **Model-free Ideas inbox**: jot thoughts down on desktop or mobile with zero friction; open a dedicated session to **Promote** whenever you have time. |
| Gambling on one vague prompt while the agent guesses and builds the wrong thing | **Question Cards interview you first**: a **Planning Session** locks in scope, acceptance criteria, and approach before splitting **Steps**. |
| Planning, scope changes, and coding pile into one drifting thread | **One step, one session—planning isolated from execution**: Auto-advance tracks the queue while each **Step** runs in fresh context, undisturbed by new ideas. |
| Terminal scrollback hides progress; even isolated worktrees collide at merge time | **Visual transparency + safe parallelism**: Git and live sessions drive the **Project timeline**, **Dependency Graph**, and **Needs You**; `pg take` blocks scope overlaps and **Model Table** routes each step across any Paseo agent. |
| One-shot rework; fast AI output silently erodes code and test quality | **Iterative correction + runnable-script Code Health**: post-ship ideas and misses feed straight back into planning; script-backed **Architecture Health** and **Test Health** baselines never regress, with clean-context review on security paths. |

Project Garden stays generic and public with no private project data. Skills have a single English master; sessions reply in the language you write in and write requirement pages, step bodies, and inbox items in each project's configured `language` (`en` or `zh`).

## How It Works: End-to-End Workflow

### 1. Capture ideas and follow the Project timeline

Everything starts on the **Projects** page (shown at the top). The left column lists every connected project across both large software and embedded repos with its orange **Needs You** count (for example, `Pulse Studio` with `3` items and `1 step in progress`, alongside `FOC Drive` with `1` item and `Plugin Registry`) and a `+ Add project` button at the bottom.

<p align="center"><img src="docs/assets/illustrations/en/stages.png" width="760" alt="The Project timeline (4, 5, or 6 stages as needed): Ideas (plant a seed), Promote (till the soil), Develop (water it), Deploy (watch it sprout), Release (first blossom), Deliver (a garden in bloom)"></p>

Selecting a project opens its **Project timeline** (adapting to 4, 5, or 6 stages depending on whether **Deploy** and **Release** are enabled) alongside two drill-down columns:

- **Ideas**: a lightweight, model-free inbox. Jot down proposals inline (`Add an idea...` → `Save`) without interrupting active sessions; group or **Promote** them when you have time (`Export 5 s pre-fault replay bundle`).
- **Promote**: unconfirmed requirements wait here with a **Clarify** button (`Multi-tenant RBAC & audit`), and confirmed requirements stay here while their **Steps** are being planned.
- **Develop**: active requirements show live progress bars, clickable running sessions (`In progress: Build streaming ring-segment ingest`), and one-click actions (`Respond`, `Ready to resume`).
- **Deploy** *(optional)*: merged steps collect into one project deployment card (`Ready to deploy: 2 steps` → **Deploy**) above fully merged requirements (`Zero-downtime canary & OAuth rotation`). Deployment supports **Local** (machine-only, never pushed) and **Shared** (non-tag `refs/pg/deploy/` refs) scopes.
- **Release** *(optional)*: merged or deployed steps awaiting a formal version tag appear in the **Release List** (`To release: 1 step` above `Cross-platform CLI & USB-CAN bridge`) without adding to the orange **Needs You** badge; supports single- or multi-package **Release Targets** by path and tag prefix. Its **Release** button dispatches a release session that takes stock with `pg release status`, confirms versions with you on a question card, publishes, and tags; auto-advance never publishes versions automatically.
- **Deliver**: completed requirements settle here with their primary release version pill when published (`2 requirements · last Dec 14`). Projects with both **Deploy Method** and **Release Method** set to **None** finish upon merge.

Clicking a requirement (`WebGL waveform & plugin canvas`) lists its **Steps** with **Start** / **Resume** buttons and blocked reasons; clicking a **Step** (`Hot-reload protocol plugins & tuning`) opens its adaptive 4 / 5 / 6-stage track (up to **Registered → Detailed → Started → Merged → Deployed → Released**, or **Completed** on merge when neither deploy nor release applies) with its suggested model, **Difficulty**, **Step Type**, multi-language file **Scope** (`web/` and `api/`), **Depends on**, and **Needed by**.

### 2. Clarify requirements with Question Cards and Needs You

Before code is written—or whenever a session hits an undecided product choice—Project Garden surfaces a structured **Question Card** instead of burying questions in terminal scrollback.

![Question Card modal for Confirm distributed replay storage & protocol strategy with single-select and multi-select questions, Recommended badges, and Fill recommended / Submit all recommended / Discuss actions](docs/assets/screenshots/en/question-card.png)

In `Confirm distributed replay storage & protocol strategy`, each question carries context, single-choice (`Q1` hot/cold storage tiering) or multi-select (`Q2` bundled `JustFloat / FireWater` and `CANopen / OpenTelemetry` protocol plugins) options, **Recommended** tags, and an optional per-question note. You can click **Fill recommended** or **Submit all recommended**, pick individual answers, or click **Discuss** to open a **Planning Session** and talk it through. Pending questions, approvals, and in-person actions roll up into each project's orange **Needs You** badge so you always know where your input is needed.

### 3. Split into Steps and run safely in parallel with the Dependency Graph

Once confirmed, a requirement splits into **Steps** (one step, one isolated session and Git worktree), each carrying a **Difficulty**, **Step Type**, file **Scope**, and **Depends On** links. Open the **Graph** tab to see how unmerged work flows in parallel waves.

![Dependency Graph tab for Pulse Studio showing Parallel limit 1/4, Waves 1 to 3 with SVG dependency lines, Scope overlap protection, and Step detail for Merge out-of-order distributed timelines](tools/paseo-plugin/assets/projects-graph.png)

The header tracks your **Parallel Step Limit** (`Parallel limit 1/4 · Ready 2 · Waves 3`). In **Wave 1**, `Build streaming ring-segment ingest` is **In progress** and `Hot-reload protocol plugins & tuning` is **Ready** to run alongside it, while `Prune cold segments by time window` is automatically flagged **Scope overlap** (`engine/storage/segment.rs`) so two sessions cannot edit overlapping paths at once. Downstream in **Wave 2**, `Merge out-of-order distributed timelines` (`Hard · Architecture (primary), Backend`, with **Why hard**: `Concurrency and timing`) stays blocked until both Wave 1 prerequisites merge, and will in turn unlock `Show replay cache watermark and drop bar` in **Wave 3**.

### 4. Dispatch sessions with the Model Table and Auto-advance

You can start a single **Step** or click **Plan** to dispatch a **Planning Session** directly from Paseo using any agent provider configured in Paseo.

![Plan dispatch dialog for Pulse Studio showing Interactive, Auto-organize, and Auto-advance planning modes, Model Table assignment, permission mode, Extra instructions, and the sidebar Running Indicator](docs/assets/screenshots/en/dispatch-models.png)

The dispatch dialog offers three planning modes:

- **Interactive** (`Guided`): reviews current status and waits for your direction.
- **Auto-organize** (`Hands-off`): digests resolved inbox items, details confirmed requirements, and triages candidates immediately.
- **Auto-advance** (`Hands-off`): prepares the queue and dispatches ready **Steps** in waves up to your parallel limit, with an optional **Deploy automatically after merging** toggle (stops at **Deploy** and never auto-publishes a **Release**).

Model, effort, and permission mode pre-fill automatically from your **Model Table** (here `Claude · Opus 5.5 · High` for **Planning**, while the `Hard` Architecture/Backend step in the background suggests `GPT-6.2-Astra xhigh`), with one-click **Change** overrides and an **Extra instructions** field for one-off guidance. On Paseo's left sidebar, the **Projects** row displays live **Running Indicators** (here `1` step running) and a quick **Capture idea** shortcut.

### 5. Merge, deploy, release, and watch Project Data and Code Health

Each step session works in an isolated Git worktree, verifies changes with `pg check` (leaving a tree-matched **Commit Stamp**), runs a clean-context review if security paths changed, and lands on `main` via `pg land` using an ordinary merge commit so the **Projects** page recognizes merges automatically. Projects can configure **Deploy Method** (**Automatic**, **Manual**, or **None**, with **Local** or **Shared** scope) and **Release Method** (**None**, **Automatic**, or **Manual**, with path-based **Release Targets**) independently—even version tags created outside `pg` advance affected steps straight to **Released**. Post-ship ideas and edge cases feed straight back into **Ideas** for the next iteration.

![Project Data tab for Pulse Studio showing 51.3K Lines of code, 58.4s Test duration in CPU seconds, and Daily merges charts beside the WebGL waveform & plugin canvas step list and Hot-reload protocol plugins & tuning Description tab](tools/paseo-plugin/assets/projects-data.png)

The **Data** tab plots repository metrics derived from Git history and test runs—**Lines of code** (`Code 51.3K`, `Tests 19.8K`, `Docs 2433`), **Test duration (CPU s)** (`58.4s`), and **Daily merges**—and, further down the same tab, brings together the **Review** button, deployment and release history, **Architecture Health** and **Test Health** baselines, and housekeeping notes. On the right, switching a step to **Description** shows its **Summary**, **Acceptance Criteria**, **References**, and **Boundaries** right alongside live progress.

### 6. Follow progress on mobile and narrow screens

Because Paseo connects desktop and mobile clients to your host daemon, the **Projects** page collapses cleanly into a single-column compact layout on phones and narrow windows.

<img src="tools/paseo-plugin/assets/projects-compact.png" width="360" alt="Compact mobile view of Pulse Studio showing the full Project timeline from Ideas to Deliver and the floating Capture idea button">

You get the full **Project timeline** (up to `Ideas` → `Promote` → `Develop` → `Deploy` → `Release` → `Deliver`), the `Requirements` / `Graph` / `Data` tabs, one-tap **Clarify**, **Respond**, and **Deploy** actions, and a floating **Capture idea** button in the bottom-right corner that writes straight to your model-free **Ideas** inbox on the go.

## Quick Start

**Platforms & prerequisites:** Windows, Linux, and macOS. Your Paseo host needs **Paseo 0.18.2+**, **Python 3.9+**, **Git**, and at least one agent provider configured in Paseo (every agent Paseo supports works out of the box).

### Install the Paseo plugin

Install **Project Garden** from Paseo's plugin marketplace, or install it directly on your Paseo host:

```sh
# From npm
paseo plugin install npm:paseo-projectgarden

# Or from the public Git repository
paseo plugin install https://github.com/je00/paseo-projectgarden --path tools/paseo-plugin
```

### Get running in 3 steps

1. **Enable Projects in the sidebar**: Open **Settings > Sidebar** in Paseo and turn on **Projects**.
2. **Install the managed toolchain**: Open **Projects** and use the first-run setup dialog to preview and install the managed `pg` command (`~/.local/bin/pg`, plus `pg.cmd` on Windows) and all six built-in skills (`projectgarden-rules`, `dev-workflow`, `commit-style`, `write-docs`, `pg-grill`, and `pg-domain-modeling`). You can browse the **Projects** page and add projects even before installing the toolchain.
3. **Add your first project and start planning**: Click **+ Add project** to connect a Git repository (or initialize Git for a plain folder), then jot down your first idea in **Ideas** or click **Plan** to clarify requirements, split steps, and dispatch sessions.

**Clean uninstall:** Before removing the Paseo plugin, use **Pre-uninstall cleanup** in **General** settings—or run `pg uninstall --dry-run` to preview and `pg uninstall --yes` to remove managed toolchain files cleanly (local plans are kept by default). See the [plugin overview](tools/paseo-plugin/OVERVIEW.md) for data paths and permissions, and the [pgtool README](tools/pgtool/README.md) (including [managed toolchain cleanup](tools/pgtool/README.md#managed-toolchain-cleanup)) for full CLI details.

---

## Advanced Usage & Repository Maintenance

### Standalone CLI and agent plugin marketplaces

You can use `pg` and the skills without Paseo. Install the CLI separately. The `projectgarden` plugin on the Claude Code and Codex marketplaces includes all six skills.

```sh
# Standalone pg CLI (requires Python 3.9+ and uv or pipx)
uv tool install "git+https://github.com/je00/paseo-projectgarden@pgtool-v<version>#subdirectory=tools/pgtool"
```

```sh
# Claude Code
/plugin marketplace add https://github.com/je00/paseo-projectgarden
/plugin install projectgarden@projectgarden

# Codex
codex plugin marketplace add https://github.com/je00/paseo-projectgarden
codex plugin add projectgarden@projectgarden
```

See the [pgtool README](tools/pgtool/README.md) for the complete command reference.

### Local development

On Linux and macOS, use `./install.sh` to pick up local skill edits immediately:

```bash
git clone https://github.com/je00/paseo-projectgarden ~/Projects/projectgarden
~/Projects/projectgarden/install.sh
```

`install.sh` links the skills into `~/.claude/skills/` and `~/.agents/skills/` and installs `~/.local/bin/pg` from this checkout via `uv` (or `pipx`). If `paseo` is present, it installs or reloads the `projectgarden` plugin without restarting the daemon. Rerun it after moving the repository or upgrading. If Paseo already manages your `pg` or one of those skill links, the script stops before editing files and directs you to run `pg uninstall --yes` first. With skills linked this way, do not also install them from the agent marketplace.

For a Paseo-managed toolchain, run `pg toolchain status` to inspect installed paths and `pg uninstall --dry-run` to preview cleanup (see [managed toolchain cleanup](tools/pgtool/README.md#managed-toolchain-cleanup)).

### Layout

```text
.claude-plugin/marketplace.json   Plugin marketplace manifest (read by Claude Code and Codex)
plugins/
  projectgarden/                  Single agent plugin with six built-in skills
    .claude-plugin/plugin.json
    skills/projectgarden-rules/   Plans hold intent, Git and sessions supply status, checks cover claims, pushes & health
    skills/dev-workflow/          One step, one session: planning, taking a step to merge, deploy/release setup, path-triggered review
    skills/commit-style/          Commit, merge, and release message format and machine-read trailers
    skills/write-docs/            Rules, skills, and prompts for AI sessions
      references/docs-reviewer.md Cross-agent review checklist
    skills/pg-grill/              Clarify requirements and record decisions in the managed plan
    skills/pg-domain-modeling/    Define shared terms and document architecture decisions
tools/pgtool/                     Standalone Python CLI (pg): project setup, taking steps, stamps, status, health, review
tools/paseo-plugin/               Paseo plugin (paseo-projectgarden): Projects sidebar page, Model Table, "How it works"
spec/                             Conventions, JSON Schemas, and fixtures tested by pgtool and downstream implementations
scripts/check                     Repository check suite (real-info, tests, lint, plugin); run before pushing to main
GLOSSARY.md                       Shared bilingual terminology (English and Simplified Chinese)
docs/                             Architecture decision records (docs/adr/) and README screenshots (docs/assets/screenshots/)
install.sh                        Local development install script (Linux and macOS)
```

Skills use the Agent Skills format (`SKILL.md` plus `references/`), so a single skill directory works on its own. Skills cite each other by name, never by path. Shared UI and workflow terminology lives in [GLOSSARY.md](GLOSSARY.md).

### Releases

Follow [RELEASE.md](RELEASE.md): a release session takes stock with `pg release status`, publishes the changed targets, and closes out with `pg release --mark <tag>` (the `dev-workflow` skill, `references/release.md`). Per package:

- **Agent plugins** (`plugins/<plugin>/`): bump `version` in `<plugin>/.claude-plugin/plugin.json`, record changes in its `CHANGELOG.md`, and tag `<plugin>--v<version>` after merging into `main` (the tag form Claude Code uses to resolve plugin dependencies). When adding, renaming, or removing a skill or plugin, update `.claude-plugin/marketplace.json` and run `claude plugin validate .`.
- **CLI package** (`tools/pgtool/`): bump `__version__` in `tools/pgtool/src/pgtool/__init__.py`, record changes in `tools/pgtool/CHANGELOG.md`, and tag `pgtool-v<version>` after merging into `main`. Install by tag with `uv tool install "git+<URL>@pgtool-v<version>#subdirectory=tools/pgtool"`.
- **Paseo plugin npm package** (`tools/paseo-plugin/`): bump `version` in `tools/paseo-plugin/package.json` and record changes in `tools/paseo-plugin/CHANGELOG.md`. After merging into `main`, run `npm publish` in `tools/paseo-plugin/` from that merge commit (`prepack` bundles `pg` and all six built-in skills), then tag `paseo-projectgarden-v<version>`.
- **Conventions and fixtures** (`spec/`): whenever parsing or derivation semantics change, update fixtures first, bump the convention version in [spec/README.md](spec/README.md), and record the entry.
- **Sharing a single skill**: run `git subtree split --prefix=plugins/<plugin>/skills/<skill> -b <skill>-only` and push it to a read-only mirror. Changes go back into this repository, which remains the single master copy.

### Before pushing

Run `scripts/check <real-info-list>` before pushing to `main` (or `scripts/check --ci` in public CI without a private list). The private list has one forbidden string per line—personal names, machine names, internal addresses, project-private terms—and is never committed.

`scripts/check` runs four sections (`real-info`, `tests`, `lint`, `plugin`): real-information scanning, Python syntax checks, `pgtool` tests and **Architecture Health**, neutral-naming and retired-branding checks, JSON validation, skill directory-name checks, `commit-style` examples, release reminders, plus Paseo plugin typecheck, tests, overview compliance, and cross-platform UI checks.

## License

Apache-2.0; full text in [LICENSE](LICENSE).
