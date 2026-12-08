#!/usr/bin/env bash
# ACStack terminal workspace setup.
#   setup.sh status     what is installed and enabled
#   setup.sh apply      install and configure everything enabled in the config
#   setup.sh outdated   what has a newer version, and what components are new
#   setup.sh upgrade    reinstall whatever outdated reported
#   setup.sh disable <component>   set its enabled key false, then apply
#   setup.sh uninstall  turn every component off, keep the binaries
#
# pi is set up separately, by assets/pi-setup/setup.sh.
#
# Layout map:
#   config readers and shared helpers
#   installers and embedded acstack-* helper scripts
#   per-tool config writers
#   version, status, apply, upgrade, disable, and uninstall commands
#
# Idempotent. Only ever edits between managed markers, so hand-written config
# around it survives.
set -uo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]:-$0}")" && pwd)"

# ACStack's machine-wide root. An empty ACSTACK_HOME counts as unset.
ACSTACK_ROOT="${ACSTACK_HOME:-$HOME/.acstack}"
CFG="${ACSTACK_TW_CONFIG:-$ACSTACK_ROOT/terminal-workspace.yaml}"
# The old home is never read, only named, so a move is one command away.
[ ! -e "$CFG" ] && [ -e "$HOME/.config/acstack/terminal-workspace.yaml" ] \
  && echo "acstack: config is still at ~/.config/acstack; run ~/.claude/acstack/bin/acstack project-data migrate" >&2
BIN="${ACSTACK_TW_BIN:-$HOME/.local/bin}"
# Everything installs into $BIN, and the config steps then ask `have <tool>`
# whether it worked. On a fresh machine $BIN is not on PATH yet, so without
# this every tool installs and every config step is skipped.
# herdr's own installer always targets ~/.local/bin, which is only the same
# as $BIN when ACSTACK_TW_BIN is left alone. Cover both.
PATH="$BIN:$HOME/.local/bin:$PATH"
HERDR_CFG="$HOME/.config/herdr/config.toml"
GHDASH_CFG="$HOME/.config/gh-dash/config.yml"
# LazyVim loads every file under lua/plugins, so a file of our own is a
# complete plugin spec. Nothing of the user's is edited to install it.
NVIM_PLUGIN="$HOME/.config/nvim/lua/plugins/acstack.lua"
NVIM_MARK="Written by acstack terminal-workspace"
BEGIN="# >>> acstack terminal-workspace >>>"
END="# <<< acstack terminal-workspace <<<"
# Rex reads Lua, where a comment starts with --.
REX_INIT="$HOME/.config/rex/init.lua"
REX_BEGIN="-- >>> acstack terminal-workspace >>>"
REX_END="-- <<< acstack terminal-workspace <<<"
# herdr's pi reporter lives in pi's agent directory, which honours an override.
PI_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"


. "$SCRIPT_DIR/lib/core.sh"
. "$SCRIPT_DIR/lib/apply-herdr.sh"
. "$SCRIPT_DIR/lib/apply-tuicr.sh"
. "$SCRIPT_DIR/lib/apply-yazi.sh"
. "$SCRIPT_DIR/lib/apply-tools.sh"
. "$SCRIPT_DIR/lib/apply-ghdash.sh"
. "$SCRIPT_DIR/lib/versions.sh"
. "$SCRIPT_DIR/lib/commands.sh"

if [ "${ACSTACK_TW_NO_MAIN:-0}" != "1" ] && [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  acstack_tw_main "$@"
fi
