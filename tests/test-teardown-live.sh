#!/usr/bin/env bash
# Runs `acstack teardown` against real Herdr Core and herdr servers.
#
# Both servers run in a scratch home with their own sockets, so the user's
# terminals are never listed or touched. The logic itself is covered with fake
# tools in src/teardown/teardown.test.ts. This suite checks that the real tools
# still answer the way that logic expects, and skips a tool that is not
# installed. Needs the built CLI (npm run build).
#
# Run it:  bash tests/test-teardown-live.sh
# Exit code is 0 when every check passes, 1 otherwise.

set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(cd "$(mktemp -d)" && pwd -P)"
CLI="node $ROOT/bin/acstack.js teardown"
MAIN="$WORK/repo"
mkdir -m 700 "$WORK/home" "$WORK/run"

# Every command below runs in the scratch home, with no marker of the real session.
iso() { env -i PATH="$PATH" HOME="$WORK/home" XDG_RUNTIME_DIR="$WORK/run" SHELL=/bin/bash TERM=xterm-256color GIT_CONFIG_GLOBAL=/dev/null "$@"; }
cleanup() {
  command -v herdr-core >/dev/null && iso herdr-core server stop >/dev/null 2>&1
  command -v herdr >/dev/null && iso herdr server stop >/dev/null 2>&1
  rm -rf "$WORK"
}
trap cleanup EXIT

pass=0
fail=0
skipped=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass + 1)); }
no()   { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail + 1)); }
check() { if eval "$2"; then ok "$1"; else no "$1"; fi; }
# Wait up to 20 seconds for a condition.
until_true() { for _ in $(seq 100); do eval "$1" && return 0; sleep 0.2; done; return 1; }

iso git init -q --bare -b dev "$WORK/origin.git"
iso git clone -q "$WORK/origin.git" "$MAIN" 2>/dev/null
iso git -C "$MAIN" checkout -q -b dev
iso git -C "$MAIN" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m base
iso git -C "$MAIN" push -q -u origin dev
# A merged worktree at $1 on a branch that is also on origin.
worktree() {
  iso git -C "$MAIN" worktree add -q "$1" -b "$2" origin/dev
  iso git -C "$MAIN" push -q origin "$2"
}
# What a session does in its own checkout: plan, then apply the printed command.
cat > "$WORK/session.sh" <<EOF
echo \$\$ > "$WORK/\$1.pid"
$CLI plan > "$WORK/\$1.plan" 2>&1
$CLI apply \$(grep 'teardown apply' "$WORK/\$1.plan" | cut -d' ' -f6-) > "$WORK/\$1.apply" 2>&1
echo done > "$WORK/\$1.done"
exec sleep 300
EOF

if command -v herdr-core >/dev/null; then
  echo "Herdr Core"
  TREES="$WORK/home/.herdr/worktrees/repo"   # where herdr would have put them
  worktree "$TREES/own" feat/own
  worktree "$TREES/busy" feat/busy
  worktree "$TREES/free" feat/free
  iso herdr-core run --bg --no-parent --name busy --cwd "$TREES/busy" -- sleep 300 >/dev/null
  iso herdr-core run --bg --no-parent --name moved --cwd "$TREES/busy" -- bash -c 'cd / && exec sleep 300' >/dev/null
  PLAN="$(cd "$MAIN" && iso $CLI plan --all)"
  check "names both terminals opened in a checkout" '[ "$(grep "  busy: in use by" <<< "$PLAN" | grep -o "Herdr tab" | wc -l)" -eq 2 ]'
  check "offers the unused checkout"                'grep -q "  free: merged into origin/dev" <<< "$PLAN"'
  OUT="$(cd "$MAIN" && iso $CLI apply "$TREES/busy@x" "$(grep -o "$TREES/free@[0-9a-f]*" <<< "$PLAN")")"
  check "keeps the used checkout and removes the free one" '[ -d "$TREES/busy" ] && [ ! -e "$TREES/free" ] && grep -q "busy: KEPT" <<< "$OUT"'

  # A Herdr App layout with one space for this checkout and one for the main one. The session waits for it.
  core_rpc() { printf '{"jsonrpc":"2.0","id":1,"method":"%s","params":%s}\n' "$1" "$2" | iso herdr-core connect; }
  address() { iso herdr-core get "$1" --json | grep -o '"address": *"[^"]*"' | cut -d'"' -f4; }
  space() { printf '{"id":"%s","name":"","folder":"%s","tabs":[{"id":"tb-%s","name":"","root":{"id":"tb-%s","type":"row","children":[{"id":"p-%s","type":"block","content":{"terminal":"%s"}}]}}]}' "$1" "$2" "$3" "$3" "$3" "$(address "$3")"; }
  iso herdr-core run --bg --no-parent --name main --cwd "$MAIN" -- sleep 300 >/dev/null
  iso herdr-core run --bg --no-parent --name own --cwd "$TREES/own" -- \
    bash -c "until [ -e '$WORK/layout.ready' ]; do sleep 0.1; done; exec bash '$WORK/session.sh' core" >/dev/null
  core_rpc doc.set "{\"name\":\"herdr-app\",\"version\":0,\"value\":{\"spaces\":[$(space sp-own "$TREES/own" own),$(space sp-main "$MAIN" main)]}}" >/dev/null
  touch "$WORK/layout.ready"
  until_true '[ -e "$WORK/core.done" ]'
  check "a session removes its own checkout"        '[ ! -e "$TREES/own" ] && grep -q "removed, deleted branch feat/own here and on origin" "$WORK/core.apply"'
  check "both copies of its branch are gone"        '[ -z "$(iso git -C "$MAIN" branch --list feat/own)" ] && [ -z "$(iso git -C "$MAIN" ls-remote origin feat/own)" ]'
  check "the session is still running"              'kill -0 "$(cat "$WORK/core.pid")"'
  check "all four terminals are still live"         '[ "$(iso herdr-core ls --json | grep -o "\"state\": *\"live\"" | wc -l)" -eq 4 ]'
  LAYOUT="$(core_rpc doc.get '{"name":"herdr-app"}' | grep '"id":1')"
  check "its tab joined the main checkout's space"  'grep -q "tb-main.*tb-own" <<< "$LAYOUT" && ! grep -q sp-own <<< "$LAYOUT"'
  iso herdr-core server stop >/dev/null 2>&1
else
  echo "  SKIP herdr-core is not installed"; skipped=$((skipped + 1))
fi

if command -v herdr >/dev/null; then
  echo "herdr"
  (iso setsid herdr server >/dev/null 2>&1 &)
  until_true 'iso herdr pane list >/dev/null 2>&1'
  # Create a worktree through herdr on branch $1. Prints "<path> <pane id>".
  herdr_worktree() {
    iso herdr worktree create --cwd "$MAIN" --branch "$1" --base origin/dev --label "$1" --no-focus |
      node -e 'const r = JSON.parse(require("fs").readFileSync(0, "utf8")).result; console.log(r.worktree.path, r.root_pane.pane_id)'
  }
  read -r SHARED _ <<< "$(herdr_worktree feat/shared)"
  read -r OWN OWN_PANE <<< "$(herdr_worktree feat/pane)"
  check "a pane blocks its checkout"                '(cd "$MAIN" && iso $CLI plan "$SHARED") | grep -q "in use by herdr pane"'
  iso herdr pane run "$OWN_PANE" "exec bash $WORK/session.sh herdr" >/dev/null
  until_true '[ -e "$WORK/herdr.done" ]'
  check "a session moves out and removes its own checkout" '[ -n "$OWN" ] && [ ! -e "$OWN" ] && grep -q "removed, deleted branch feat/pane" "$WORK/herdr.apply"'
  check "the session is still running"              'kill -0 "$(cat "$WORK/herdr.pid")"'
  check "the other pane and checkout are untouched" '[ -d "$SHARED" ] && iso herdr pane list | grep -qF "\"$SHARED\""'
  iso herdr server stop >/dev/null 2>&1
  until_true '! iso herdr pane list >/dev/null 2>&1'
  check "a stopped server leaves its checkout to Git" '(cd "$MAIN" && iso $CLI plan "$SHARED") | grep -q "Can go:"'
else
  echo "  SKIP herdr is not installed"; skipped=$((skipped + 1))
fi

for log in core herdr; do [ "$fail" -eq 0 ] || cat "$WORK/$log.plan" "$WORK/$log.apply" 2>/dev/null; done
printf '\nResult: %d passed, %d failed, %d skipped\n' "$pass" "$fail" "$skipped"
[ "$fail" -eq 0 ]
