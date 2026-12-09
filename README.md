English | [简体中文](README.zh-CN.md)

# Project Garden <img src="tools/paseo-plugin/assets/icon.png" width="48" height="48" alt="">

Take software from idea to delivery with AI agents such as Claude Code and Codex, right from Paseo's **Projects** page.

Project Garden pairs a visual **Projects** sidebar page in Paseo with the `pg` CLI and Agent Skills so plans hold only intent, progress is computed straight from Git and live sessions, and parallel AI sessions ship safely without stepping on each other.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tools/paseo-plugin/assets/projects-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="tools/paseo-plugin/assets/projects-light.png">
  <img alt="Project Garden Projects page showing the Field Notes project timeline, Trail journal steps, and Filter entries by trail and date progress" src="tools/paseo-plugin/assets/projects-light.png">
</picture>

*The **Projects** page in Paseo showing the simulated `Field Notes` project across its five-stage **Project timeline**, requirement **Steps**, and live **Step** progress. Switches automatically between light and dark themes on GitHub.*

## Why Project Garden

Running several AI coding sessions on one repository quickly gets messy. Project Garden replaces ad-hoc prompts and hand-updated checklists with machine-checked structure:

| Common multi-session pain point | How Project Garden handles it |
|---|---|
| Ideas scattered across chats and bloated planning docs | **Two-layer plan for intent only**: capture raw **Ideas** first, then turn them into **Requirements** and independently deliverable **Steps**. Humans write intent; nobody maintains status checkboxes by hand. |
| Agents guessing requirements and building the wrong thing | **Clarify first with Question Cards**: a **Planning Session** asks structured questions with recommended options and confirms the requirement before splitting **Steps**. |
| Parallel sessions editing the same files and colliding | **Declared scopes, Dependency Graph, and Parallel Step Limit**: each **Step** lists its file scope and **Depends On** prerequisites, runs in its own Git worktree, and `pg take` refuses claims when scopes overlap, prerequisites haven't merged, or the parallel limit is full. |
| Losing track of what is running, blocked, merged, or live | **Status computed from Git and Paseo**: requirement stages, step progress, **Needs You** badges, and sidebar **Running Indicators** come directly from Git history, ordinary merge commits, deploy tags, and live sessions. |
| Fast AI output silently eroding code and test quality | **Only-improve Code Health**: **Architecture Health** and **Test Health** hold one **Baseline** per **Metric**. Improvements tighten baselines automatically, regressions block merges into `main` without an explicit reason, and security-path edits require a clean-context review. |

Project Garden stays generic and public: it does not cover business operations or on-call work, and holds nothing specific to any company or project. Machine-local details, accounts, and conventions live in each project's own style page. Skills have a single English master; sessions reply in the language you write in and write requirement pages, step bodies, and inbox items in each project's configured `language` (`en` or `zh`).

## How It Works: End-to-End Workflow

### 1. Capture ideas and follow the Project timeline

Everything starts on the **Projects** page (shown at the top). The left column lists every connected project with its orange **Needs You** count (for example, `Field Notes` with `3` items and `1 step in progress`) and a `+ Add project` button at the bottom.

Selecting a project opens its five-stage **Project timeline** alongside two drill-down columns:

- **Ideas**: jot down proposals inline (`Add an idea...` → `Save`) and group or **Promote** them when ready (`Dark-sky stargazing forecast for camps`).
- **Promote**: unconfirmed requirements wait here with a **Clarify** button (`Elevation & weather alerts`), and confirmed requirements stay here while their **Steps** are being planned.
- **Develop**: active requirements show live progress bars, clickable running sessions (`In progress: Render contour overlays`), and one-click actions (`Respond`, `Ready to resume`).
- **Deploy**: merged steps collect into one project deployment card (`Ready to deploy: 2 steps` → **Deploy**) above fully merged requirements (`Camp gear checklist`). Projects with **Deploy Method** set to **None** finish upon merge.
- **Deliver**: completed requirements settle here (`2 requirements · last Dec 5`).

Clicking a requirement (`Trail journal`) lists its **Steps** with **Start** / **Resume** buttons and blocked reasons; clicking a **Step** (`Filter entries by trail and date`) opens its five-stage track (**Registered → Detailed → Started → Merged → Live**) with its suggested model, **Difficulty**, **Step Type**, file **Scope**, **Depends on**, and **Needed by**.

### 2. Clarify requirements with Question Cards and Needs You

Before code is written—or whenever a session hits an undecided product choice—Project Garden surfaces a structured **Question Card** instead of burying questions in terminal scrollback.

![Question Card modal for Confirm offline map cache strategy with single-select and multi-select questions, Recommended badges, and Fill recommended / Submit all recommended / Discuss actions](docs/assets/screenshots/en/question-card.png)

In `Confirm offline map cache strategy`, each question carries context, single-choice (`Q1`) or multi-select (`Q2`) options, **Recommended** tags, and an optional per-question note. You can click **Fill recommended** or **Submit all recommended**, pick individual answers, or click **Discuss** to open a **Planning Session** and talk it through. Pending questions, approvals, and in-person actions roll up into each project's orange **Needs You** badge so you always know where your input is needed.

### 3. Split into Steps and run safely in parallel with the Dependency Graph

Once confirmed, a requirement splits into **Steps** that each carry a **Difficulty**, **Step Type**, file **Scope**, and **Depends On** links. Open the **Graph** tab to see how unmerged work flows in parallel waves.

![Dependency Graph tab for Field Notes showing Parallel limit 1/4, Waves 1 to 3 with SVG dependency lines, Scope overlap protection, and Step detail for Compute offline trail turn-by-turn](tools/paseo-plugin/assets/projects-graph.png)

The header tracks your **Parallel Step Limit** (`Parallel limit 1/4 · Ready 1 · Waves 3`). In **Wave 1**, `Render contour overlays` is **In progress** and `Filter entries by trail and date` is **Ready** to run alongside it, while `Download map packs by region` is automatically flagged **Scope overlap** so two sessions cannot edit overlapping paths at once. Downstream in **Wave 2**, `Compute offline trail turn-by-turn` (`Hard · Architecture (primary), Backend`, with **Why hard**: `Concurrency and timing`) stays blocked until both Wave 1 prerequisites merge, and will in turn unlock `Show pack freshness and storage bar` in **Wave 3**.

### 4. Dispatch sessions with the Model Table and Auto-advance

You can start a single **Step** or click **Plan** to dispatch a **Planning Session** directly from Paseo using whichever agent providers you have configured (Claude Code, Codex, and others).

![Plan dispatch dialog for Field Notes showing Interactive, Auto-organize, and Auto-advance planning modes, Model Table assignment, permission mode, Extra instructions, and the sidebar Running Indicator](docs/assets/screenshots/en/dispatch-models.png)

The dispatch dialog offers three planning modes:

- **Interactive** (`Guided`): reviews current status and waits for your direction.
- **Auto-organize** (`Hands-off`): digests resolved inbox items, details confirmed requirements, and triages candidates immediately.
- **Auto-advance** (`Hands-off`): prepares the queue and dispatches ready **Steps** in waves up to your parallel limit, with an optional **Deploy automatically after merging** toggle.

Model, effort, and permission mode pre-fill automatically from your **Model Table** (here `Claude · Opus 5.5 · High` for **Planning**, while the `Hard` Architecture/Backend step in the background suggests `GPT-6.2-Astra xhigh`), with one-click **Change** overrides and an **Extra instructions** field for one-off guidance. On Paseo's left sidebar, the **Projects** row displays live **Running Indicators** (here `1` step running) and a quick **Capture idea** shortcut.

### 5. Merge, deploy, and watch Project Data and Code Health

Each step session works in an isolated Git worktree, verifies changes with `pg check` (leaving a tree-matched **Commit Stamp**), runs a clean-context review if security paths changed, and lands on `main` via `pg land` using an ordinary merge commit so the **Projects** page recognizes merges automatically.

![Project Data tab for Field Notes showing Lines of code, Test duration in CPU seconds, and Daily merges charts beside the Trail journal step list and Filter entries by trail and date Description tab](tools/paseo-plugin/assets/projects-data.png)

The **Data** tab plots repository metrics derived from Git history and test runs—**Lines of code** (`Code`, `Tests`, `Docs`), **Test duration (CPU s)**, and **Daily merges**—and, further down the same tab, brings together the **Review** button, deploy history, **Architecture Health** and **Test Health** baselines, and housekeeping notes. On the right, switching a step to **Description** shows its **Summary**, **Acceptance Criteria**, **References**, and **Boundaries** right alongside live progress.

### 6. Follow progress on mobile and narrow screens

Because Paseo connects desktop and mobile clients to your host daemon, the **Projects** page collapses cleanly into a single-column compact layout on phones and narrow windows.

<img src="tools/paseo-plugin/assets/projects-compact.png" width="360" alt="Compact mobile view of Field Notes showing the full Project timeline from Ideas to Deliver and the floating Capture idea button">

You get the full **Project timeline** (`Ideas` → `Promote` → `Develop` → `Deploy` → `Deliver`), the `Requirements` / `Graph` / `Data` tabs, one-tap **Clarify**, **Respond**, and **Deploy** actions, and a floating **Capture idea** button in the bottom-right corner for capturing ideas on the go.

## Quick Start

**Platforms & prerequisites:** Windows, Linux, and macOS. Your Paseo host needs **Paseo 0.18.2+**, **Python 3.9+**, **Git**, and at least one agent provider already configured in Paseo.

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
2. **Install the managed toolchain**: Open **Projects** and use the first-run setup dialog to preview and install the managed `pg` command (`~/.local/bin/pg`, plus `pg.cmd` on Windows) and the three bundled core skills (`projectgarden-rules`, `dev-workflow`, `commit-style`). You can browse the **Projects** page and add projects even before installing the toolchain.
3. **Add your first project and start planning**: Click **+ Add project** to connect a Git repository (or initialize Git for a plain folder), then jot down an idea or click **Plan** to clarify requirements, split steps, and dispatch sessions.

**Clean uninstall:** Before removing the Paseo plugin, use **Pre-uninstall cleanup** in **General** settings—or run `pg uninstall --dry-run` to preview and `pg uninstall --yes` to remove managed toolchain files cleanly (local plans are kept by default). See the [plugin overview](tools/paseo-plugin/OVERVIEW.md) for data paths and permissions, and the [pgtool README](tools/pgtool/README.md) (including [managed toolchain cleanup](tools/pgtool/README.md#managed-toolchain-cleanup)) for full CLI details.

---

## Advanced Usage & Repository Maintenance

### Standalone CLI and agent plugin marketplaces

You can use the `pg` CLI and skills without Paseo, or install the skills directly from the Claude Code and Codex plugin marketplaces:

```sh
# Standalone pg CLI (requires Python 3.9+ and uv or pipx)
uv tool install "git+https://github.com/je00/paseo-projectgarden@pgtool-v<version>#subdirectory=tools/pgtool"
```

```sh
# Claude Code
/plugin marketplace add https://github.com/je00/paseo-projectgarden
/plugin install projectgarden@projectgarden
/plugin install write-docs@projectgarden

# Codex
codex plugin marketplace add https://github.com/je00/paseo-projectgarden
codex plugin add projectgarden@projectgarden
codex plugin add write-docs@projectgarden
```

See the [pgtool README](tools/pgtool/README.md) for the complete command reference.

### Local development

On Linux and macOS, use `./install.sh` to pick up local skill edits immediately:

```bash
git clone https://github.com/je00/paseo-projectgarden ~/Projects/projectgarden
~/Projects/projectgarden/install.sh
```

`install.sh` links the skills into `~/.claude/skills/` and `~/.agents/skills/`, links subagents into `~/.claude/agents/`, installs `~/.local/bin/pg` from this checkout via `uv` (or `pipx`), and—if `paseo` is present—installs or reloads the `projectgarden` Paseo plugin without restarting the daemon. Rerun it after moving the repository or upgrading. If Paseo already manages your `pg` or one of those skill links, the script stops before editing files and directs you to run `pg uninstall --yes` first. With skills linked this way, do not also install them from the agent marketplace.

For a Paseo-managed toolchain, run `pg toolchain status` to inspect installed paths and `pg uninstall --dry-run` to preview cleanup (see [managed toolchain cleanup](tools/pgtool/README.md#managed-toolchain-cleanup)).

### Layout

```text
.claude-plugin/marketplace.json   Plugin marketplace manifest (read by Claude Code and Codex)
plugins/
  projectgarden/                  Plugin: planning rules, multi-session workflow, commit messages
    .claude-plugin/plugin.json
    skills/projectgarden-rules/   Plans hold intent, Git and sessions supply status, checks cover claims, pushes & health
    skills/dev-workflow/          One step, one session: planning, taking a step to merge, deploy, path-triggered review
    skills/commit-style/          Commit, merge, and release message format and machine-read trailers
  write-docs/                     Plugin: writing rules, skills, and prompts for AI sessions
    skills/write-docs/
    agents/docs-reviewer.md       Read-only review subagent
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

- **Agent plugins** (`plugins/<plugin>/`): bump `version` in `<plugin>/.claude-plugin/plugin.json`, record changes in its `CHANGELOG.md`, and tag `<plugin>--v<version>` after merging into `main` (the tag form Claude Code uses to resolve plugin dependencies). When adding, renaming, or removing a skill or plugin, update `.claude-plugin/marketplace.json` and run `claude plugin validate .`.
- **CLI package** (`tools/pgtool/`): bump `__version__` in `tools/pgtool/src/pgtool/__init__.py`, record changes in `tools/pgtool/CHANGELOG.md`, and tag `pgtool-v<version>` after merging into `main`. Install by tag with `uv tool install "git+<URL>@pgtool-v<version>#subdirectory=tools/pgtool"`.
- **Paseo plugin npm package** (`tools/paseo-plugin/`): bump `version` in `tools/paseo-plugin/package.json` and record changes in `tools/paseo-plugin/CHANGELOG.md`. After merging into `main`, run `npm publish` in `tools/paseo-plugin/` from that merge commit (`prepack` bundles `pg` and the three core skills), then tag `paseo-projectgarden-v<version>`.
- **Conventions and fixtures** (`spec/`): whenever parsing or derivation semantics change, update fixtures first, bump the convention version in [spec/README.md](spec/README.md), and record the entry.
- **Sharing a single skill**: run `git subtree split --prefix=plugins/<plugin>/skills/<skill> -b <skill>-only` and push it to a read-only mirror. Changes go back into this repository, which remains the single master copy.

### Before pushing

Run `scripts/check <real-info-list>` before pushing to `main` (or `scripts/check --ci` in public CI without a private list). The private list has one forbidden string per line—personal names, machine names, internal addresses, project-private terms—and is never committed.

`scripts/check` runs four sections (`real-info`, `tests`, `lint`, `plugin`): real-information scanning, Python syntax checks, `pgtool` tests and **Architecture Health**, neutral-naming and retired-branding checks, JSON validation, skill directory-name checks, `commit-style` examples, release reminders, plus Paseo plugin typecheck, tests, overview compliance, and cross-platform UI checks.

## License

Apache-2.0; full text in [LICENSE](LICENSE).
