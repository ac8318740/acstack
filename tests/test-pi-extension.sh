#!/usr/bin/env bash
# Local test harness for pi/extension.ts, the pi port of the hooks.
#
# tests/pi-extension-harness.mjs loads the extension with a stub pi API and
# drives each handler: the CLI symlinks, the pi-subagents warning, the
# orchestrator injection, the skills listing, the writing style injection, the context-pressure
# ladder, the handoff reload, and the subagent-child guard. The writing-style
# reminder, the nudges and the handoff message are each checked against the
# Claude hook's own output.
#
# Node loads the TypeScript directly by stripping the types, which needs Node
# 22.18 or later. On an older Node every check is skipped, not failed. CI runs
# this suite on Node 22 in its own job.
#
# Run it:  bash tests/test-pi-extension.sh
# Exit code is 0 when every check passes, 1 otherwise.

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HARNESS="${SCRIPT_DIR}/pi-extension-harness.mjs"
CHECKS=187

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "Testing: ${SCRIPT_DIR}/../dist/package/pi/extension.ts"
echo "Workdir: $WORK"
echo ""

if [ "$(node -p 'process.features.typescript || ""' 2>/dev/null)" != "strip" ]; then
  echo "  SKIP node $(node --version 2>/dev/null || echo missing) cannot strip TypeScript types"
  echo ""
  echo "----------------------------------------"
  printf 'Result: 0 passed, 0 failed, %d skipped\n' "$CHECKS"
  exit 0
fi

mkdir -p "$WORK/home" "$WORK/tmp" "$WORK/projects"

# A PATH with node and the basics, and no acstack, so the human symlink is ours
# to create.
node_dir="$(dirname "$(command -v node)")"
out="$(
  HOME="$WORK/home" TMPDIR="$WORK/tmp" PATH="${node_dir}:/usr/bin:/bin" \
    ACSTACK_HOME="$WORK/home/.acstack" XDG_CONFIG_HOME= XDG_DATA_HOME= \
    ACSTACK_TEST_WORK="$WORK/projects" PI_CODING_AGENT_DIR= ACSTACK_CONTEXT_PRESSURE_DIR= HERDR_ENV= \
    PI_SUBAGENT_CHILD= PI_SUBAGENTS_HERDR_BRIDGE= AC_TEAMS_MEMBER= ACSTACK_AGENT_ROLE= \
    node --no-warnings "$HARNESS" 2>&1
)"
status=$?

# Bun's compiled pi (Pi-Bolt) puts a virtual path in argv[1], and its
# process.execPath is pi itself. The extension must still import, register its
# commands, and run the bundled CLI with node from PATH.
PKG="${SCRIPT_DIR}/../dist/package"
git init -q "$WORK/repo"
bun_out="$(cd "$WORK/repo" && HOME="$WORK/home" ACSTACK_HOME="$WORK/home/.acstack" PKG="$PKG" node --no-warnings --input-type=module -e '
  process.argv[1] = "/$bunfs/root/pi";
  process.execPath = "/bin/false";
  Object.defineProperty(process.versions, "bun", { value: "1.3.0" });
  const ext = await import(process.env.PKG + "/pi/extension.ts");
  const commands = [];
  ext.default({ on() { return () => {}; }, registerCommand: (n) => commands.push(n), registerTool() {}, registerMessageRenderer() {}, getAllTools: () => [], sendMessage() {}, sendUserMessage() {} });
  const { projectFolder } = await import(process.env.PKG + "/hooks/lib/cli.mjs");
  console.log(commands.length > 0 ? "registered" : "unregistered", projectFolder(process.cwd()) ? "cli-ran" : "cli-failed");
' 2>&1)"
for want in registered cli-ran; do
  name="under Bun's argv[1] and execPath, the extension $([ "$want" = cli-ran ] && echo "runs the bundled CLI with node" || echo "imports and registers commands")"
  if [[ " $bun_out " == *" $want "* ]]; then out+=$'\nok '"$name"; else out+=$'\nnot ok '"$name: $bun_out"; fi
done

# Every Node spawn goes through NODE, so Pi-Bolt never runs a script with itself.
stray="$(grep -rln 'process\.execPath' "${SCRIPT_DIR}/../plugin" | grep -v '/hooks/lib/runtime\.mjs$')"
if [ -z "$stray" ]; then out+=$'\nok only hooks/lib/runtime.mjs reads process.execPath'; else out+=$'\nnot ok only hooks/lib/runtime.mjs reads process.execPath: '"$stray"; fi

# The same entry-point check still runs a hook invoked directly or through a symlink.
ln -s "$PKG" "$WORK/linked"
for via in "$PKG" "$WORK/linked"; do
  how=directly; [ "$via" = "$PKG" ] || how="through a symlink"
  if node "$via/hooks/lib/orchestrator.mjs" "$WORK/projects" "$PKG" 1 2>&1 | grep -q additionalContext; then
    out+=$'\nok orchestrator hook runs when invoked '"$how"
  else
    out+=$'\nnot ok orchestrator hook runs when invoked '"$how"
  fi
done

pass=0
fail=0
while IFS= read -r line; do
  case "$line" in
    "ok "*)     printf '  \033[32mPASS\033[0m %s\n' "${line#ok }"; pass=$((pass + 1)) ;;
    "not ok "*) printf '  \033[31mFAIL\033[0m %s\n' "${line#not ok }"; fail=$((fail + 1)) ;;
    *)          [ -n "$line" ] && printf '  %s\n' "$line" ;;
  esac
done <<<"$out"

# A crash part-way, or a check that never ran, is a failure too.
if [ "$status" -ne 0 ] || [ $((pass + fail)) -ne "$CHECKS" ]; then
  printf '  \033[31mFAIL\033[0m harness ran %d of %d checks (exit %d)\n' $((pass + fail)) "$CHECKS" "$status"
  fail=$((fail + 1))
fi

echo ""
echo "----------------------------------------"
printf 'Result: %d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
