# Agent integration

Board status comes from three layers. The git layer is the same for every agent and person and needs no integration. The rest of this page covers the other two: the agent runtime (who is alive, who is busy) and events (latest line, waiting for a human). Both are optional; if one can't be wired up, only that layer is missing.

## Three layers
Each layer is independent of the next:
1. **git** (always present, agent-agnostic): whether the step's registered branch is open, whether it is merged, whether the merge commit is covered by the latest deploy record (local state under `deploy_scope: local`, non-tag `refs/pg/deploy/` refs under `deploy_scope: shared`, or legacy `deploy/*` tags), whether formal version tags cover every affected release target, and whether this machine has a worktree for the step → the Started, Merged, Deployed, and Released cells of the step's four-to-six-cell track (`plan-format.md` “Status”).
2. **Agent runtime** (optional): one adapter per agent type reads its session list and knows which step has a running session (a step with none shows “Paused”).
3. **Events** (optional): explicit events from `pg event` and completion events from an optional Codex CLI adapter.

## Opening a session
Paseo adds the matching project `read_first` list to the opening prompt. For a session opened directly in a terminal, run `pg brief` for the project instructions.

## Runtime adapters
`"agents": ["claude", "codex"]` in the config lists which agent types the project uses. pgtool's `agents.py` has one function per type returning `[{agent, id, name, busy, cwd}]`:
| Agent | What it reads | Session name |
|---|---|---|
| Claude Code | `claude agents --json` (official interface; research preview) | Session title, written as “<project> <step title>” |
| Codex CLI | Session logs under `~/.codex/sessions`: the first line has the cwd; ending in `task_complete` means idle | None; matched by cwd |

To add a type: write `<name>(now)`, register it in `ADAPTERS`, return `None` when it can't read. A session matches a step when its name is “<project> <step title>” or its cwd is inside the step's worktree.

## Events
`pg plan path --json` gives the project's events directory. One file per session, `<agent>-<session>.jsonl`, one record per line: `{"ts","agent","session","cwd","kind","text"}`, where kind is `start`, `stop`, `waiting` or `error`. Simplest: have the hooks call `pg`; don't build the JSON yourself.

### Codex CLI (`~/.codex/config.toml`)
Codex has a single `notify` (called at the end of each turn with a JSON argument). If another notify is already set, write a small script that calls both:
```toml
notify = ["<full path to pg>", "hook", "codex", "--config", "<config>"]
```
`notify` doesn't go through a shell, so `~` isn't expanded. Use the path `command -v pg` prints.
It records one stop event with the last line. Codex has no “waiting for a human” event, so this layer lacks that one.

### Other agents
To record an event from an agent integration, call `pg event <kind> --agent <name> --session <id> --text <line>`.
