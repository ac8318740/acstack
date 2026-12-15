#!/usr/bin/env bash
# ACStack pi setup: installs pi, then ACStack and the pi packages it works
# with, and writes the pi settings named in ~/.acstack/pi-setup.yaml.
#   setup.sh status     what is installed into pi
#   setup.sh apply      install and configure pi; with pi.enabled false, take it back
#   setup.sh outdated   which pi packages and tools have a newer release
#   setup.sh upgrade    update whatever outdated reported, or the names given
#   setup.sh disable    write pi.enabled: false, then apply
#   setup.sh uninstall  take back what apply added; pi itself stays
#
# It shares the terminal workspace's config readers and installers.
set -uo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]:-$0}")" && pwd)"
TW_DIR="$(dirname "$SCRIPT_DIR")/terminal-workspace"

ACSTACK_ROOT="${ACSTACK_HOME:-$HOME/.acstack}"
CFG="${ACSTACK_PI_CONFIG:-$ACSTACK_ROOT/pi-setup.yaml}"
# What apply changed in pi, so taking it back undoes that and nothing else.
PI_OWNED="$(dirname "$CFG")/pi-setup.json"
# Where pi lived before it had a skill of its own. Read only to move from.
TW_CFG="${ACSTACK_TW_CONFIG:-$ACSTACK_ROOT/terminal-workspace.yaml}"
TW_OWNED="$(dirname "$TW_CFG")/terminal-workspace.pi.json"
BIN="${ACSTACK_TW_BIN:-$HOME/.local/bin}"
PATH="$BIN:$HOME/.local/bin:$PATH"
# pi keeps every config file under one agent directory, and honours an
# override for it.
PI_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
PI_SETTINGS="$PI_DIR/settings.json"
PI_KEYBINDINGS="$PI_DIR/keybindings.json"
PI_QUESTION_BRIDGE="$PI_DIR/extensions/acstack-question-blocked.ts"
PI_SUBAGENT_CFG="$PI_DIR/extensions/subagent/config.json"
# agentic-retro install-pi picks its own directory, from $PI_HOME rather than
# pi's override, so look where it writes.
PI_RETRO_EXT="${PI_HOME:-$HOME/.pi}/agent/extensions/agentic-retro.ts"
PI_ACSTACK="npm:acstack"
PI_ACSTACK_GIT="git:github.com/ac8318740/spechub"
PI_BILLION="npm:billion-context"
BILLION_CONFIG="$HOME/.config/billion-context/billion-context.json"
PI_SLASH_ANYWHERE="npm:pi-slash-anywhere"
PI_ZENTUI="npm:pi-zentui"
PI_ZENTUI_CFG="$PI_DIR/zentui.json"
PI_THEME_DIR="$PI_DIR/themes"
PI_THEME="$PI_THEME_DIR/alex-mid-grey.json"
PI_LENS_CFG="$HOME/.pi-lens/config.json"
# A line starting with # is a heading in markdown, and the model reads it. An
# HTML comment carries the same marker and renders as nothing.
# The marker keeps its old name, so blocks written before the move still match.
PI_MD_BEGIN="<!-- >>> acstack terminal-workspace >>> -->"
PI_MD_END="<!-- <<< acstack terminal-workspace <<< -->"
PI_DELEGATION="When an ACStack skill or the ACStack orchestrator says to launch a subagent, you may delegate to it."

. "$TW_DIR/lib/core.sh"
. "$TW_DIR/lib/versions.sh"
. "$SCRIPT_DIR/lib/pi-state.sh"
. "$SCRIPT_DIR/lib/pi-packages.sh"
. "$SCRIPT_DIR/lib/commands.sh"

if [ "${ACSTACK_TW_NO_MAIN:-0}" != "1" ] && [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  acstack_pi_main "$@"
fi
