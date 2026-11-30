#!/usr/bin/env bash
# Tests the shape gate hook, hooks/shape-gate.mjs: a `git commit` is denied
# while the change adds a table, endpoint, or package with no recorded ruling,
# and everything else passes. What counts as a unit, and the ruling ledger, are
# covered by cli/src/commands/shape.test.ts. The Pi handler is covered by
# tests/test-pi-extension.sh.
#
# Needs the built CLI (cd cli && npm run build).
#
# Run it:  bash tests/test-shape-gate.sh
# Exit code is 0 when every check passes, 1 otherwise.

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${SCRIPT_DIR}/.."
HOOK="${ROOT}/hooks/shape-gate.mjs"
CLI="${ROOT}/cli/bin/acstack.js"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export ACSTACK_HOME="$WORK/home"

pass=0
fail=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass + 1)); }
no()   { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail + 1)); }
check() { if eval "$2"; then ok "$1"; else no "$1"; fi; }

# Run the hook for one Bash command in a directory. $1 command, $2 cwd, $3 hook path.
run_hook() {
  CMD="$1" DIR="$2" node -e 'console.log(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", cwd: process.env.DIR, tool_input: { command: process.env.CMD } }))' \
    | node "${3:-$HOOK}"
}

REPO="$WORK/repo"
git init -q "$REPO"
mkdir "$REPO/db"
echo 'create table users (id int);' > "$REPO/db/0001.sql"
git -C "$REPO" add .
git -C "$REPO" -c user.name=t -c user.email=t@example.com commit -qm base
echo 'create table notes (id int);' > "$REPO/db/0002.sql"

out="$(run_hook 'git commit -m "add notes"' "$REPO")"
check "a commit that adds an unruled table is denied" '[[ "$out" == *"\"permissionDecision\":\"deny\""* ]]'
check "the denial names the unit and how to record a ruling" '[[ "$out" == *"table:db#notes"* && "$out" == *"acstack shape accept"* ]]'
check "git -C <path> commit is recognised" '[[ "$(run_hook "git -C . commit -m x" "$REPO")" == *deny* ]]'
check "a commit after another command is recognised" '[[ "$(run_hook "git add . && git commit -m x" "$REPO")" == *deny* ]]'
check "git --no-pager commit is recognised" '[[ "$(run_hook "git --no-pager commit -m x" "$REPO")" == *deny* ]]'

# A CLI that cannot load exits 1 too. That is a failure of the gate, so the commit passes.
mkdir -p "$WORK/broken/hooks" "$WORK/broken/cli/bin"
cp "$HOOK" "$WORK/broken/hooks/"
cp "$CLI" "$WORK/broken/cli/bin/"
check "a commit passes when the CLI crashes" '[ -z "$(run_hook "git commit -m x" "$REPO" "$WORK/broken/hooks/shape-gate.mjs" 2>/dev/null)" ]'

for command in 'git status' 'git log --grep commit' 'git commit-tree HEAD^{tree}' 'echo commit' 'ls'; do
  check "passes: $command" '[ -z "$(run_hook "$command" "$REPO")" ]'
done

ln -s "$ROOT" "$WORK/plugin-link"
check "the hook still runs when the plugin is reached through a symlink" '[[ "$(run_hook "git commit -m x" "$REPO" "$WORK/plugin-link/hooks/shape-gate.mjs")" == *deny* ]]'

( cd "$REPO" && node "$CLI" shape accept 'table:db#notes' --by user --reason 'own retention rule' >/dev/null )
check "the same commit passes once the unit has a ruling" '[ -z "$(run_hook "git commit -m x" "$REPO")" ]'

mkdir "$WORK/plain"
check "a commit outside a repository passes" '[ -z "$(run_hook "git commit -m x" "$WORK/plain")" ]'
check "unreadable hook input passes" '[ -z "$(echo "not json" | node "$HOOK")" ]'
check "hooks.json runs the gate before Bash" 'node -e "const h = require(process.argv[1]).hooks.PreToolUse; process.exit(h.some((e) => e.matcher === \"Bash\" && e.hooks.some((x) => x.command.includes(\"shape-gate.mjs\"))) ? 0 : 1)" "$ROOT/hooks/hooks.json"'

echo ""
echo "----------------------------------------"
printf 'Result: %d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
