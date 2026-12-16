#!/bin/sh
# For local development: install this repository's skills for the agents on this machine, then the pgtool package (command pg).
# - Link the built-in skills into ~/.claude/skills (Claude Code) and ~/.agents/skills (Codex and other Agent Skills agents).
# - Install the package from this checkout as a standalone tool with uv (pipx if uv is missing); the command lands in ~/.local/bin/pg.
# - If Paseo is present, install the Paseo plugin tools/paseo-plugin/ by directory (it runs from this directory): install it if missing, reload it otherwise, without restarting the daemon.
# Safe to rerun: existing links are repointed; a same-named real file or directory is left alone and reported. Everyone else installs through the Claude Code or Codex plugin marketplace (see README); if you install this way, don't also install the plugins, or each skill is loaded twice.
set -e
here=$(cd "$(dirname "$0")" && pwd)
pg="$HOME/.local/bin/pg"
managed() {
  printf '%s\n' "Paseo manages $1. Run pg uninstall --yes before running ./install.sh." >&2
  exit 1
}
if [ -f "$pg" ] && [ ! -L "$pg" ] && [ "$(sed -n '2p' "$pg")" = '# projectgarden：managed pg launcher' ]; then
  managed "$pg"
fi
for skills in "$HOME/.agents/skills" "$HOME/.claude/skills"; do
  for name in projectgarden-rules dev-workflow commit-style write-docs pg-grill pg-domain-modeling; do
    path="$skills/$name"
    [ -L "$path" ] || continue
    case "$(readlink "$path")" in
      */plugin-data/projectgarden/runtime/skills/*) managed "$path" ;;
    esac
  done
done
link() {   # link <target> <link>
  if [ -e "$2" ] && [ ! -L "$2" ]; then echo "Skipped $2: a real file or directory with that name exists"; return; fi
  ln -sfn "$1" "$2"; echo "$2 -> $1"
}
# The old installer wrote an absolute link. Only retire this checkout's broken link.
reviewer="$HOME/.claude/agents/docs-reviewer.md"
if [ -L "$reviewer" ] && [ ! -e "$reviewer" ] &&
   [ "$(readlink "$reviewer")" = "$here/plugins/write-docs/agents/docs-reviewer.md" ]; then
  unlink "$reviewer"
  echo "Removed stale checkout link $reviewer"
fi
mkdir -p "$HOME/.claude/skills" "$HOME/.agents/skills"
for d in "$here"/plugins/*/skills/*/; do
  d=${d%/}; [ -f "$d/SKILL.md" ] || continue
  link "$d" "$HOME/.claude/skills/$(basename "$d")"
  link "$d" "$HOME/.agents/skills/$(basename "$d")"
done

# Clear a checkout link before installing the standalone package.
if [ -L "$pg" ]; then
  case "$(readlink "$pg")" in
    "$here"/*) rm "$pg"; echo "Removed checkout link $pg" ;;
  esac
fi
tool="$here/tools/pgtool"
if command -v uv >/dev/null 2>&1; then uv tool install --reinstall "$tool"
elif command -v pipx >/dev/null 2>&1; then pipx install --force "$tool"
else echo "Neither uv nor pipx found, pg not installed: install uv (brew install uv) and rerun"; exit 1
fi
"$pg" --version

# Paseo plugin: the daemon compiles it itself, no node_modules needed.
plugin="$here/tools/paseo-plugin"
if command -v paseo >/dev/null 2>&1; then
  if paseo plugin ls --json 2>/dev/null | python3 -c 'import json,sys; sys.exit(0 if any(p.get("id") == "projectgarden" for p in json.load(sys.stdin)) else 1)'; then
    paseo plugin reload projectgarden
  else
    paseo plugin install "$plugin"
  fi
else
  echo "No paseo command found, Paseo plugin not installed"
fi
