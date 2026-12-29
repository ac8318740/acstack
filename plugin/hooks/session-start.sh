#!/usr/bin/env bash
# ACStack SessionStart hook.
#
# Three symlinks get refreshed on every session start:
#
#   1. ~/.acstack/bin/acstack – the **agent-facing** invariant path. Every
#      skill and agent in this plugin invokes the CLI through this exact path.
#      It is referenced by absolute path (no PATH, no env-var propagation, no
#      shell-rc setup), and the hook re-resolves it to the current plugin cache
#      version on every session start, unless another host (pi, Codex) already
#      linked a newer one. Survives version bumps; survives stale
#      caches; survives subshell PATH inheritance issues.
#
#   2. ~/.local/bin/acstack – the **human convenience** symlink. Lets users type
#      `acstack` at a terminal if ~/.local/bin is on PATH. Not load-bearing for
#      agents – if it breaks, nothing in the plugin breaks.
#
#   3. ~/.claude/acstack/bin/acstack – the agent-facing path in 0.82.0 and earlier,
#      kept for open sessions and user scripts that still call it.
#
# All of them point at ${CLAUDE_PLUGIN_ROOT}/cli/bin/acstack.js, which is a
# tiny node wrapper that loads ../dist/index.mjs.

set -u

plugin_root="${CLAUDE_PLUGIN_ROOT:-}"
troubleshoot="${plugin_root}/docs/troubleshooting.md"
cli_wrapper="${plugin_root}/cli/bin/acstack.js"
cli_dist="${plugin_root}/cli/dist/index.mjs"
claude_md="${plugin_root}/orchestrator/AGENTS.md"

# Print one part of the orchestrator policy as this hook's output.
# Args: $1 = part number, from 1.
inject_policy() {
  local project_folder
  [ -n "$plugin_root" ] || return 0
  # Without its built output the CLI can only print a stack trace. Checked through
  # the wrapper's real path, which is where the wrapper loads it from.
  if [ ! -f "$(dirname "$(readlink -f "$cli_wrapper")")/../dist/index.mjs" ]; then
    echo "acstack: CLI not built (cli/dist missing); skipping orchestrator injection" >&2
    return 0
  fi

  # Fails outside Git or when the CLI names a fix; its message reaches the user on stderr.
  project_folder=$("$cli_wrapper" project-data path) || return 0

  if [ ! -r "$claude_md" ]; then
    echo "acstack: could not read orchestrator/AGENTS.md (CLAUDE_PLUGIN_ROOT=${plugin_root})" >&2
    return 0
  fi

  # SessionStart reaches the lead session, so it keeps the lead block and drops the delegated one.
  node "${plugin_root}/hooks/lib/orchestrator.mjs" "$project_folder" "$plugin_root" "$1"
}

# hooks.json runs this script once per policy part, because Claude Code shows the
# model only a 2 KB preview of a longer hook output. Part 1 also does the setup
# below and reports problems, so the other parts stay quiet.
if [ "${1:-1}" != 1 ]; then
  inject_policy "$1" 2>/dev/null
  exit 0
fi

# Symlink $link to point at $src, unless it already reaches a newer install.
# Reports linked / updated / kept; silent when unchanged.
# Args: $1 = source target, $2 = link path, $3 = human label for the log message.
# Echoes a one-line status to stderr when a change happens or a warning fires.
link_cli() {
  local src="$1"
  local link="$2"
  local label="$3"
  local dir
  dir=$(dirname "$link")

  if [ ! -e "$link" ] && [ ! -L "$link" ]; then
    mkdir -p "$dir" 2>/dev/null
    if ln -s "$src" "$link" 2>/dev/null; then
      echo "acstack: linked ${label} at ${link} -> ${src}" >&2
    else
      echo "acstack: failed to create symlink at ${link} – see ${troubleshoot} (section: command not found)." >&2
    fi
  elif [ -L "$link" ]; then
    local current
    current=$(readlink "$link")
    if [ "$current" != "$src" ]; then
      if node "${plugin_root}/hooks/lib/cli-link.mjs" "$link" "$src" 2>/dev/null; then
        echo "acstack: kept ${label} at ${link} -> ${current} (newer than this install)" >&2
      elif ln -sfn "$src" "$link" 2>/dev/null; then
        echo "acstack: updated ${label} at ${link} -> ${src}" >&2
      else
        echo "acstack: failed to update stale symlink at ${link} (was: ${current}) – see ${troubleshoot} (section: stale symlink)." >&2
      fi
    fi
  elif [ -e "$link" ]; then
    echo "acstack: ${link} exists but is not a symlink – not overwriting. See ${troubleshoot} (section: command not found)." >&2
  fi
}

if [ -n "$plugin_root" ] && [ -f "$cli_wrapper" ]; then
  if [ ! -f "$cli_dist" ]; then
    echo "acstack: CLI is missing its built output (${cli_dist})." >&2
    echo "acstack: this should not happen for a published version – see ${troubleshoot} (section: ERR_MODULE_NOT_FOUND)." >&2
  else
    # Agent-facing invariant path. Skills/agents invoke this directly.
    link_cli "$cli_wrapper" "${HOME}/.acstack/bin/acstack" "agent CLI"
    link_cli "$cli_wrapper" "${HOME}/.claude/acstack/bin/acstack" "old agent CLI path"

    # Human-convenience path. Only useful when ~/.local/bin is on PATH.
    #
    # Defer to any other acstack that already owns the name. The usual one is a
    # global `npm install -g acstack-cli`, which people install to drive a
    # project from outside Claude Code. Two managers pointing one command name
    # at different copies is a silent PATH race: whichever directory sorts
    # first wins, and it can differ per machine. Better to let the one the user
    # installed deliberately win, and say so.
    #
    # The agent path above is never affected. It is absolute, so it always
    # reaches this plugin's own CLI no matter what is on PATH.
    human_link="${HOME}/.local/bin/acstack"
    on_path=$(command -v acstack 2>/dev/null || true)
    if [ -n "$on_path" ] && [ "$on_path" != "$human_link" ] &&
       [ "$(readlink -f "$on_path" 2>/dev/null)" != "$(readlink -f "$human_link" 2>/dev/null)" ]; then
      echo "acstack: \`acstack\` on PATH comes from ${on_path} – leaving it alone." >&2
      echo "acstack: agents and skills are unaffected – they use ~/.acstack/bin/acstack directly." >&2
    else
      link_cli "$cli_wrapper" "$human_link" "human CLI"
    fi

    if [ -L "$human_link" ]; then
      case ":${PATH}:" in
        *":${HOME}/.local/bin:"*) ;;
        *)
          # The human symlink exists but PATH won't pick it up. This only affects
          # humans typing `acstack` at a terminal – agents are unaffected because
          # they use the absolute ~/.acstack/bin/acstack path.
          rc_hint="~/.profile"
          case "${SHELL:-}" in
            */zsh) rc_hint="~/.zshrc" ;;
            */bash) rc_hint="~/.bashrc (Linux) or ~/.bash_profile (macOS)" ;;
            */fish) rc_hint="~/.config/fish/config.fish" ;;
          esac
          echo "acstack: ~/.local/bin is not on PATH – typed \`acstack\` won't work. Add this to ${rc_hint} and restart the shell:" >&2
          echo "  export PATH=\"\$HOME/.local/bin:\$PATH\"" >&2
          echo "acstack: agents and skills are unaffected – they use ~/.acstack/bin/acstack directly. See ${troubleshoot} for details." >&2
          ;;
      esac
    fi
  fi
fi

# --- Codex subagents: keep ${CODEX_HOME:-~/.codex}/agents current with the plugin ---
# Codex cannot ship agent definitions inside a plugin - its plugin manifest has
# no agent field - so they have to be installed as files. This reconciles them
# on every session, the same way the CLI symlink above is reconciled, so a
# plugin upgrade heals them instead of leaving stale copies behind.
#
# Copies rather than symlinks: Codex is known to refuse symlinked skill
# directories and manifests, and the agent loader's behaviour there is
# unverified. A copy is boring and works.
#
# Only ever overwrites files this generator wrote. A file without the generated
# marker is someone's own agent that happens to share a name, and clobbering it
# would be unforgivable.
codex_home="${CODEX_HOME:-${HOME}/.codex}"
if [ -n "$plugin_root" ] && [ -d "$codex_home" ]; then
  codex_src="${plugin_root}/agents/codex"
  codex_dst="${codex_home}/agents"
  # gen-agents.mjs still writes the old generator name so installed files stay recognized.
  generated_agent() {
    local header
    [ ! -L "$1" ] && [ -f "$1" ] || return 1
    IFS= read -r header < "$1" || return 1
    header=${header%$'\r'}
    [[ "$header" == '# by scripts/gen-codex-agents.mjs' ||
       "$header" =~ ^#\ Generated\ from\ agents/[a-zA-Z0-9_-]+\.md\ by\ scripts/gen-codex-agents\.mjs\.$ ]]
  }

  if [ -d "$codex_src" ] && [ ! -L "$codex_dst" ]; then
    mkdir -p "$codex_dst" 2>/dev/null
    for src in "$codex_src"/*.toml; do
      [ ! -L "$src" ] && [ -f "$src" ] || continue
      dst="${codex_dst}/$(basename "$src")"

      if [ -L "$dst" ] || { [ -e "$dst" ] && ! generated_agent "$dst"; }; then
        echo "acstack: ${dst} was not written by acstack - leaving it alone." >&2
        continue
      fi

      if ! cmp -s "$src" "$dst" 2>/dev/null; then
        if cp "$src" "$dst" 2>/dev/null; then
          echo "acstack: installed Codex agent $(basename "$src" .toml)" >&2
        else
          echo "acstack: could not write ${dst}" >&2
        fi
      fi
    done

    # Remove agents an earlier version generated that this version no longer ships.
    for dst in "$codex_dst"/*.toml; do
      [ -f "${codex_src}/$(basename "$dst")" ] && continue
      generated_agent "$dst" || continue
      rm -f "$dst" && echo "acstack: removed retired Codex agent $(basename "$dst" .toml)" >&2
    done
  fi
fi

# --- Playwriter bridge: keep deployed scripts current with the plugin cache ---
# The bridge runs as OS scheduled tasks (Windows) and an on-demand helper (VM)
# that live outside the plugin, so a plugin update alone never reaches them.
# Reconcile them here, the same way the CLI symlink above is reconciled. Both
# branches no-op unless the bridge is actually present on this machine.
if [ -n "$plugin_root" ]; then
  case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*)
      # Windows: copy changed bridge scripts out of the cache and restart only
      # the affected tasks. sync.ps1 self-gates on "bridge installed".
      sync_ps1="${plugin_root}/assets/playwriter-bridge/sync.ps1"
      if [ -f "$sync_ps1" ] && command -v powershell.exe >/dev/null 2>&1; then
        win_root=$(cygpath -w "$plugin_root" 2>/dev/null || printf '%s' "$plugin_root")
        win_sync=$(cygpath -w "$sync_ps1" 2>/dev/null || printf '%s' "$sync_ps1")
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_sync" -PluginRoot "$win_root" >&2 2>&1 || true
      fi
      ;;
    Linux|Darwin)
      # VM / macOS: vm-free-port.sh is invoked on demand, so a symlink to the
      # cache copy keeps it current with no copy and no restart - mirrors the
      # agent-facing CLI symlink. Skips silently if the helper is not shipped.
      vmfp_src="${plugin_root}/assets/playwriter-bridge/vm-free-port.sh"
      vmfp_link="${HOME}/.acstack/bin/vm-free-port.sh"
      if [ -f "$vmfp_src" ]; then
        link_cli "$vmfp_src" "$vmfp_link" "vm-free-port.sh"
        link_cli "$vmfp_src" "${HOME}/.claude/acstack/bin/vm-free-port.sh" "old vm-free-port.sh path"
      fi
      ;;
  esac
fi

inject_policy 1
exit 0
