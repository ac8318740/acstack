#!/usr/bin/env bash
# Guards the lead-session check that opens the handoff and compact-and-continue
# skills.
#
# Handoff and compact-and-continue refuse to run outside the lead session,
# because both write state the lead alone owns: the context-pressure quiet
# marker, keyed on CLAUDE_CODE_SESSION_ID, and the shared <project folder>/HANDOFF.md
# anchor.
#
# The first version of that check read an environment variable, and the variable
# does not mean what it looked like it meant (#146). Claude Code sets
# CLAUDE_CODE_CHILD_SESSION=1 in EVERY Bash tool subprocess, lead or child - it
# marks "spawned by Claude Code", nothing more. So the check answered "child" in
# every session and neither skill could run. An in-process child is measurably
# indistinguishable by environment: it shares the lead's
# CLAUDE_CODE_SESSION_ID, CLAUDE_PID and CLAUDE_CODE_ENTRYPOINT.
#
# What does distinguish them is on disk. A lead's transcript is
# <project>/<session>.jsonl; a subagent's or teammate's is
# <project>/<session>/subagents/agent-*.jsonl. So an agent that puts a unique
# mark in its own command can ask which transcript holds it.
#
# The host writes the record carrying that command WHILE the command runs,
# roughly four seconds in, so the check polls rather than greps once. That is
# the property most at risk from a well-meaning simplification, and Case 3
# below is what catches its removal.
#
# Both skills point at one copy of the command, in skills/handoff/lead-check.md.
# The checks extract it - the block after the <!-- lead-check --> marker - and RUN it against fixture transcript layouts, so
# they drive the real control flow rather than reading the prose and hoping.
#
# Run it:  bash tests/test-skill-gates.sh
# Exit code is 0 when every check passes, 1 otherwise.

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${SCRIPT_DIR}/../plugin"
HANDOFF="${ROOT}/skills/handoff/SKILL.md"
COMPACT="${ROOT}/skills/compact-and-continue/SKILL.md"
LEADCHECK="${ROOT}/skills/handoff/lead-check.md"

for f in "$HANDOFF" "$COMPACT" "$LEADCHECK"; do
  [ -f "$f" ] || { echo "FATAL: missing $f" >&2; exit 1; }
done

pass=0
fail=0
ok() { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass + 1)); }
no() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail + 1)); }
check() { if eval "$2"; then ok "$1"; else no "$1"; fi; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

MARK="acstack-whoami-9d3b7a1f"

# The real check waits up to ten seconds for its own record to appear. Stub
# sleep away so the loop still runs its full twenty turns and the suite still
# finishes in milliseconds. Stubbing rather than shortening the loop keeps the
# extracted command byte-identical to what ships.
STUB="$WORK/bin"
mkdir -p "$STUB"
SLEEPS="$WORK/sleeps"
: > "$SLEEPS"
printf '#!/bin/sh\necho >> "%s"\nexit 0\n' "$SLEEPS" > "$STUB/sleep"
chmod +x "$STUB/sleep"

# Pull the fenced bash block that follows the <!-- lead-check --> marker, with
# the skill's <nonce> placeholder replaced by this suite's mark. The marker is
# an HTML comment, so it is invisible where the skill renders and stable to
# grep. It names this file, so an editor who moves it knows what breaks.
extract_check() {
  awk '
    /<!-- lead-check/       { seen = 1 }
    seen && /^```bash$/     { inblock = 1; next }
    inblock && /^```$/      { exit }
    inblock                 { print }
  ' "$1" | sed "s/acstack-whoami-<nonce>/$MARK/g"
}

# Build a fake ~/.claude/projects tree at $1 for session $2, under project
# directory $3, then place the mark where the remaining arguments say:
#
#   lead          the mark goes in <session>.jsonl, where a real lead's own
#                 record lands
#   agent:<name>  the mark goes in subagents/agent-<name>.jsonl, where a real
#                 subagent's or teammate's record lands
#   decoy:<name>  an agent transcript WITHOUT the mark, so the grep has files
#                 to walk past
#   meta:<name>   the mark goes in subagents/agent-<name>.meta.json, the
#                 sidecar the host writes beside every agent transcript. The
#                 agent-*.jsonl glob must never read it
#
# Records carry the mark inside a tool_use command, which is the shape the host
# actually writes. The check is a plain substring grep, so the shape does not
# change today's result - it stops the fixture teaching a future reader a
# record layout that does not exist.
make_home() {
  local home="$1" session="$2" repo="$3"; shift 3
  local proj="$home/.claude/projects/$repo"
  mkdir -p "$proj/$session/subagents"
  : > "$proj/$session.jsonl"
  local spec name
  for spec in "$@"; do
    name="${spec#*:}"
    case "$spec" in
      lead)       record "$MARK" >> "$proj/$session.jsonl" ;;
      agent:*)    record "$MARK" >> "$proj/$session/subagents/agent-$name.jsonl" ;;
      decoy:*)    record "nothing-to-see" >> "$proj/$session/subagents/agent-$name.jsonl" ;;
      meta:*)     printf '{"agentType":"general-purpose","description":"%s"}\n' "$MARK" \
                    > "$proj/$session/subagents/agent-$name.meta.json"
                  record "nothing-to-see" > "$proj/$session/subagents/agent-$name.jsonl" ;;
      *)          echo "FATAL: unknown fixture spec '$spec'" >&2; exit 1 ;;
    esac
  done
}

# One transcript record carrying $1 inside a Bash tool_use, as the host writes it.
record() {
  printf '{"parentUuid":null,"isSidechain":true,"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"Bash","input":{"command":"n=%s"}}]}}\n' "$1"
}

# Run an extracted check with HOME and CLAUDE_CODE_SESSION_ID pointed at a
# fixture, CLAUDE_CONFIG_DIR set to $CFG_DIR and PI_SESSION_FILE to $PI_FILE
# (each empty unless a case sets it), and with the sleep stub ahead of the
# real one. Sets OUT to its
# stdout, with trailing newlines stripped by the command substitution, and RC
# to its exit status.
run_check() {
  local script="$1" home="$2" session="$3"
  OUT="$(PATH="$STUB:$PATH" HOME="$home" CLAUDE_CONFIG_DIR="${CFG_DIR:-}" CLAUDE_CODE_SESSION_ID="$session" \
    PI_SESSION_FILE="${PI_FILE:-}" bash "$script" 2>/dev/null)"
  RC="$?"
}

every_check() { echo "lead-check:$H_CHECK"; }

# ---------------------------------------------------------------------------
# Case 1: no skill BRANCHES on CLAUDE_CODE_CHILD_SESSION
# ---------------------------------------------------------------------------
# The variable is set in every Bash subprocess, so a skill that branches on it
# has written a branch that can only go one way. Naming it in prose is fine and
# wanted - that is how the next reader learns not to reach for it - so the rule
# is about the runnable blocks: extract every fenced bash block from every
# skill and let none of them mention it.
echo "Case 1: no runnable skill block reads CLAUDE_CODE_CHILD_SESSION"
bash_blocks() {
  awk '
    /^```bash$/ { inblock = 1; next }
    inblock && /^```$/ { inblock = 0; next }
    inblock { print }
  ' "$1"
}
offenders=""
for f in "$ROOT"/skills/*/SKILL.md; do
  if bash_blocks "$f" | grep -q 'CLAUDE_CODE_CHILD_SESSION'; then
    offenders="$offenders $(basename "$(dirname "$f")")"
  fi
done
if [ -n "$offenders" ]; then
  no "a runnable block still reads CLAUDE_CODE_CHILD_SESSION:$offenders"
else
  ok "no runnable block reads CLAUDE_CODE_CHILD_SESSION"
fi

# The old gate's exact shape, in case someone reinstates it outside a fenced
# block - the original lived in a prose sentence, not a code block.
if grep -rqE '\[ -[nz] "\$\{?CLAUDE_CODE_CHILD_SESSION' "$ROOT/skills"; then
  no "a skill still tests CLAUDE_CODE_CHILD_SESSION with [ -n ] or [ -z ]"
else
  ok "no skill tests the variable with [ -n ] or [ -z ]"
fi

# ---------------------------------------------------------------------------
# Case 2: every gated skill carries an extractable lead check
# ---------------------------------------------------------------------------
echo "Case 2: every gated skill carries a runnable lead check"
H_CHECK="$WORK/handoff-check.sh"
extract_check "$LEADCHECK" > "$H_CHECK"
check "lead-check.md carries a <!-- lead-check --> block"     '[ -s "$H_CHECK" ]'
check "handoff runs the check from lead-check.md"             'grep -qF "](lead-check.md)" "$HANDOFF"'
check "compact-and-continue runs the same copy"               'grep -qF "](../handoff/lead-check.md)" "$COMPACT"'
# Without this, a renamed placeholder makes sed a no-op, Case 3 still passes
# for the wrong reason and Case 4 fails pointing at the wrong thing.
check "the <nonce> placeholder was substituted"               'grep -q "$MARK" "$H_CHECK"'
check "the block names the session-id variable"               'grep -q CLAUDE_CODE_SESSION_ID "$H_CHECK"'

# Nothing below can mean anything if the blocks did not extract. This fatal
# path prints a Result line, unlike the missing-file one at the top of the
# file, so run-all.sh reports a failed check rather than a broken suite.
if [ ! -s "$H_CHECK" ]; then
  printf '\nResult: %d passed, %d failed\n' "$pass" "$((fail + 1))"
  echo "FATAL: no lead-check block to run; skipping the behavioural cases" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Case 3: the check waits for its own record instead of grepping once
# ---------------------------------------------------------------------------
# The host writes the record carrying the command WHILE the command runs. A
# single grep runs before that record exists, finds nothing and answers "lead"
# for everyone - which is the shape of the bug this whole check replaced. The
# loop is therefore load-bearing, and nothing else in this suite would notice
# its removal, because every fixture below has its mark on disk already.
echo "Case 3: the check polls rather than grepping once"
check "the block loops"                       'grep -qE "^for |^while " "$H_CHECK"'
check "the loop sleeps between attempts"      'grep -q "sleep" "$H_CHECK"'
check "the loop runs more than one attempt"   'grep -qE "seq 1 ([2-9]|[1-9][0-9])" "$H_CHECK"'

# Two properties of the command that no fixture can exercise, because both are
# about shells this suite does not run under.
#
# A user profile with `shopt -s nullglob` deletes an unmatched glob, and grep
# with no file arguments then reads stdin: it blocks on an open pipe, or worse,
# answers from whatever stdin holds. </dev/null is what keeps a missing
# subagents directory answering "lead" instead of hanging.
check "every grep closes its stdin"  '[ "$(grep -c "grep .*</dev/null" "$H_CHECK")" -eq "$(grep -c "grep " "$H_CHECK")" ]'

# The placeholder is angle-bracketed on purpose. `n=x-<nonce>` is a bash syntax
# error, so an agent that pastes the block without substituting gets a loud
# parse failure. A bare token such as NONCE would run, and would match every
# transcript in the session that had already read this file - which is a real
# lead being told "child", the exact shape of #146.
raw_block() { extract_check_raw "$1" | grep -m1 '^n='; }
extract_check_raw() {
  awk '
    /<!-- lead-check/   { seen = 1 }
    seen && /^```bash$/ { inblock = 1; next }
    inblock && /^```$/  { exit }
    inblock             { print }
  ' "$1"
}
check "the nonce placeholder is angle-bracketed"          '[ "$(raw_block "$LEADCHECK")" = "n=acstack-whoami-<nonce>" ]'
check "no gated skill keeps a second copy of the check"   '! grep -q "acstack-whoami" "$HANDOFF" "$COMPACT"'
check "an unsubstituted block is a bash syntax error"     '! bash -n <(extract_check_raw "$LEADCHECK") 2>/dev/null'

# ---------------------------------------------------------------------------
# Case 4: a lead is recognised as a lead
# ---------------------------------------------------------------------------
# The case the old gate got wrong, and the only one users actually hit: an
# ordinary interactive session, whose mark lands in its own session transcript
# and in no agent transcript.
echo "Case 4: a lead session is recognised as the lead"
SESS="sess-lead"
make_home "$WORK/h-lead" "$SESS" -fixture-repo lead decoy:aaa decoy:bbb
for pair in $(every_check); do
  label="${pair%%:*}"; script="${pair#*:}"
  run_check "$script" "$WORK/h-lead" "$SESS"
  check "$label reports lead for a lead session"       '[ "$OUT" = "lead" ]'
  check "$label exits 0 for a lead session"            '[ "$RC" -eq 0 ]'
done

# ---------------------------------------------------------------------------
# Case 5: a child is recognised as a child
# ---------------------------------------------------------------------------
echo "Case 5: a subagent or teammate is recognised as a child"
SESS="sess-child"
make_home "$WORK/h-child" "$SESS" -fixture-repo agent:ce443a decoy:aaa
for pair in $(every_check); do
  label="${pair%%:*}"; script="${pair#*:}"
  run_check "$script" "$WORK/h-child" "$SESS"
  check "$label reports child for an agent transcript"  'case "$OUT" in child:*) true ;; *) false ;; esac'
  check "$label names the transcript it found"          'case "$OUT" in *agent-ce443a.jsonl) true ;; *) false ;; esac'
done

# ---------------------------------------------------------------------------
# Case 6: the agent transcripts win over the session transcript
# ---------------------------------------------------------------------------
# A mark can reach the session transcript as well - a launcher that wrote the
# nonce into a prompt records it there. The agent transcripts must decide, and
# the verdict must stay a single line naming a single file.
echo "Case 6: the verdict comes from the agent transcripts"
SESS="sess-both"
make_home "$WORK/h-both" "$SESS" -fixture-repo lead agent:ce443a
for pair in $(every_check); do
  label="${pair%%:*}"; script="${pair#*:}"
  run_check "$script" "$WORK/h-both" "$SESS"
  check "$label still reports child when both hold the mark"  'case "$OUT" in child:*) true ;; *) false ;; esac'
  check "$label reports exactly one line"                     '[ "$(printf "%s\n" "$OUT" | wc -l)" -eq 1 ]'
  check "$label never names the session transcript"           'case "$OUT" in *"$SESS.jsonl"*) false ;; *) true ;; esac'
done

# ---------------------------------------------------------------------------
# Case 7: one mark, many neighbouring files
# ---------------------------------------------------------------------------
# A busy lead accumulates a transcript per agent it launched, plus a
# .meta.json sidecar beside each one. Only the transcript holding this agent's
# own mark may answer, and the sidecars must stay unread however they read.
echo "Case 7: decoys and .meta.json sidecars do not confuse the verdict"
SESS="sess-busy"
make_home "$WORK/h-busy" "$SESS" -fixture-repo decoy:aaa meta:bbb agent:ccc decoy:ddd
run_check "$H_CHECK" "$WORK/h-busy" "$SESS"
check "the mark's own transcript is the only answer" \
  '[ "$OUT" = "child: $WORK/h-busy/.claude/projects/-fixture-repo/$SESS/subagents/agent-ccc.jsonl" ]'

SESS="sess-metaonly"
make_home "$WORK/h-metaonly" "$SESS" -fixture-repo meta:bbb
run_check "$H_CHECK" "$WORK/h-metaonly" "$SESS"
check "a mark in a .meta.json sidecar alone never says child"  '[ "$OUT" = "lead" ]'

# ---------------------------------------------------------------------------
# Case 8: one session id, two project directories
# ---------------------------------------------------------------------------
# A session that changes working directory writes under a second project
# directory for the same session id, and acstack ships new-worktree, so this is
# an ordinary flow here. A check that resolved one directory and searched only
# that one would pick whichever sorts first and report "lead" for a real child.
echo "Case 8: a session id under two project directories still resolves"
SESS="sess-moved"
make_home "$WORK/h-moved" "$SESS" -aaa-first-repo decoy:aaa
make_home "$WORK/h-moved" "$SESS" -zzz-second-repo agent:ccc
run_check "$H_CHECK" "$WORK/h-moved" "$SESS"
check "the child is found in the later project directory" \
  '[ "$OUT" = "child: $WORK/h-moved/.claude/projects/-zzz-second-repo/$SESS/subagents/agent-ccc.jsonl" ]'

# ---------------------------------------------------------------------------
# Case 9: no evidence means lead
# ---------------------------------------------------------------------------
# Transcript saving off, a host that writes none, an unset session id: the
# check finds nothing and the skill proceeds. Failing closed is what produced
# #146 - a check with no real evidence answered "child" and made both skills
# unrunnable everywhere - so absence of evidence must read as "lead".
echo "Case 9: with no transcript on disk, the check says lead"
mkdir -p "$WORK/h-empty"
for pair in $(every_check); do
  label="${pair%%:*}"; script="${pair#*:}"
  run_check "$script" "$WORK/h-empty" "sess-missing"
  check "$label reports lead when no project tree exists"  '[ "$OUT" = "lead" ]'
  check "$label exits 0 when no project tree exists"       '[ "$RC" -eq 0 ]'
done

SESS="sess-nosid"
make_home "$WORK/h-nosid" "$SESS" -fixture-repo agent:ccc
run_check "$H_CHECK" "$WORK/h-nosid" ""
check "an unset session id reports lead, not a stray match"  '[ "$OUT" = "lead" ]'

# ---------------------------------------------------------------------------
# Case 10: the quiet marker still gets written
# ---------------------------------------------------------------------------
# The lead check exists to protect this write. A fix that removed the write
# instead of the broken gate would pass every case above and still leave the
# context-pressure hook nudging forever.
echo "Case 10: both skills still write the context-pressure quiet marker"
check "lead-check.md keys the marker on the session id"  'grep -qF "sid=\"\${CLAUDE_CODE_SESSION_ID:-\${PI_SESSION_ID:-}}\"" "$LEADCHECK" && grep -qF "\$sid.quiet" "$LEADCHECK"'
check "lead-check.md reads ACSTACK_CONTEXT_PRESSURE_DIR" 'grep -q ACSTACK_CONTEXT_PRESSURE_DIR "$LEADCHECK"'
for pair in "handoff:$HANDOFF" "compact:$COMPACT"; do
  label="${pair%%:*}"; f="${pair#*:}"
  check "$label writes the marker per lead-check.md"   'grep -q "quiet marker per" "$f"'
done

# ---------------------------------------------------------------------------
# Case 11: a moved config folder
# ---------------------------------------------------------------------------
# CLAUDE_CONFIG_DIR moves Claude Code's whole config folder, transcripts
# included. A check that only searched $HOME/.claude found nothing there and
# fell back to "lead", so a teammate ran a lead-only skill.
echo "Case 11: the check follows CLAUDE_CONFIG_DIR"
SESS="sess-cfgdir"
make_home "$WORK/cfg-root" "$SESS" -fixture-repo agent:ccc
mkdir -p "$WORK/h-cfg-home"
CFG_DIR="$WORK/cfg-root/.claude"
for pair in $(every_check); do
  label="${pair%%:*}"; script="${pair#*:}"
  run_check "$script" "$WORK/h-cfg-home" "$SESS"
  check "$label finds the child under CLAUDE_CONFIG_DIR"  'case "$OUT" in child:*) true ;; *) false ;; esac'
done
CFG_DIR=""

# ---------------------------------------------------------------------------
# Case 12: pi answers from PI_SESSION_FILE
# ---------------------------------------------------------------------------
# pi writes no Claude transcript, so the loop could only time out into "lead".
# A pi-subagents child is told apart by where its session file lives, in one
# of two layouts, and any other pi session is the lead with no wait at all.
echo "Case 12: pi sessions answer from the session file path"
mkdir -p "$WORK/h-pi"
for pair in $(every_check); do
  label="${pair%%:*}"; script="${pair#*:}"
  PI_FILE="/home/u/.pi/agent/sessions/--repo--/2026_parent/a1b2c3/run-0/session.jsonl"
  run_check "$script" "$WORK/h-pi" ""
  check "$label reports child for a fresh pi-subagents child"   '[ "$OUT" = "child: $PI_FILE" ]'

  PI_FILE="/home/u/.pi/agent/sessions/--repo--/2026_parent/forks/2026_fork.jsonl"
  run_check "$script" "$WORK/h-pi" ""
  check "$label reports child for a forked pi-subagents child"  '[ "$OUT" = "child: $PI_FILE" ]'

  PI_FILE="/home/u/.pi/agent/sessions/--repo--/2026_parent.jsonl"
  : > "$SLEEPS"
  run_check "$script" "$WORK/h-pi" ""
  check "$label reports lead for a pi lead session"             '[ "$OUT" = "lead" ]'
  check "$label answers a pi lead without waiting"              '[ ! -s "$SLEEPS" ]'
done
PI_FILE=""

echo "Case 13: Python profiles report one test count and preserve collection failures"
printf '%s\n' '#!/bin/sh' 'echo "$SUMMARY"' 'exit "$STATUS"' > "$STUB/pytest"
chmod +x "$STUB/pytest"
run_collect() {
  OUT=$(PATH="$STUB:$PATH" SUMMARY="$1" STATUS="$2" sh -c "$collect" 2>"$WORK/collect.err")
  RC=$?
}
for profile in python fullstack-python; do
  collect=$(cd "$ROOT/.." && node -e '
    const source = require("node:fs").readFileSync(process.argv[1], "utf8");
    console.log(require("yaml").parse(source).commands.test_collect);
  ' "plugin/profiles/$profile.yaml") || exit 1
  run_collect '42 tests collected in 0.38s' 0
  check "$profile ignores timing digits" '[ "$RC" = 0 ] && [ "$OUT" = 42 ]'
  run_collect '1 test collected in 0.01s' 0
  check "$profile counts a single test" '[ "$RC" = 0 ] && [ "$OUT" = 1 ]'
  run_collect '3/5 tests collected (2 deselected) in 0.02s' 0
  check "$profile reports only selected tests" '[ "$RC" = 0 ] && [ "$OUT" = 3 ]'
  run_collect 'no tests collected in 0.02s' 5
  check "$profile reports zero for an empty suite" '[ "$RC" = 0 ] && [ "$OUT" = 0 ]'
  run_collect '3 tests collected, 1 error in 0.01s' 2
  check "$profile rejects partial collection" '[ "$RC" = 2 ] && [ -z "$OUT" ] && grep -q "1 error" "$WORK/collect.err"'
done

echo "Case 14: implementation sees human decisions and review records one ruling"
frontier=$(bash_blocks "$ROOT/skills/implement/SKILL.md" | grep ' node frontier ')
check "implementation queries the whole frontier" '[[ $frontier == *" node frontier "* && $frontier != *--mode* ]]'

# Run the example against a stub: a pipe between the two roles splits the command.
accept=$(bash_blocks "$ROOT/skills/pre-commit-review/SKILL.md" | grep ' shape accept ')
mkdir -p "$WORK/.claude/acstack/bin"
printf '%s\n' '#!/bin/bash' 'printf "%s;" "$@"' > "$WORK/.claude/acstack/bin/acstack"
chmod +x "$WORK/.claude/acstack/bin/acstack"
for role in reviewer user; do
  OUT=$(HOME="$WORK" bash -c "${accept/--by reviewer/--by $role}")
  check "one complete ruling by $role" '[[ $OUT == "shape;accept;<unit>;--by;$role;--reason;<their reason>;" ]]'
done

# ---------------------------------------------------------------------------
# Case 15: handoff opens a visible tab in Herdr App
# ---------------------------------------------------------------------------
# A terminal launched without the space label, or as this session's child, runs
# where the user cannot see it or ends with the sender.
echo "Case 15: handoff recognizes Herdr App and labels the launch"
APP="${ROOT}/skills/handoff/launch-herdr-app.md"
extract_block() { awk -v m="<!-- $1:" 'index($0,m){f=1} f&&/^```$/{exit} f&&b{print} f&&/^```bash$/{b=1}' "$2"; }
mkdir -p "$WORK/hcbin"
cat > "$WORK/hcbin/hc" <<'HCEOF'
#!/usr/bin/env bash
case "$1" in
  get) [ -z "${FAKE_DOWN:-}" ] || exit 1; printf '{"labels":{%s}}\n' "${FAKE_LABELS:-}" ;;
  run) printf '%s\n' "$@" > "$HC_ARGS" ;;
esac
HCEOF
chmod +x "$WORK/hcbin/hc"
extract_block handoff-host "$HANDOFF" > "$WORK/host.sh"
extract_block handoff-app-launch "$APP" |
  sed 's/<name>/auth-bug-1-1/g; s/<agent command>/claude/; s/<opener>/open me/' > "$WORK/launch.sh"
host() { env -u HERDR_ENV -u HC_TERMINAL_ID PATH="$WORK/hcbin:$PATH" "$@" bash "$WORK/host.sh"; }
LABEL='"herdr.space":"sp1"'
check "a labelled hc terminal is Herdr App"      '[ "$(host HC_TERMINAL_ID=t1 FAKE_LABELS="$LABEL")" = herdr-app ]'
check "an unlabelled hc terminal has no tab"     '[ "$(host HC_TERMINAL_ID=t1)" = none ]'
check "HERDR_ENV=0 does not hide Herdr App"      '[ "$(host HERDR_ENV=0 HC_TERMINAL_ID=t1 FAKE_LABELS="$LABEL")" = herdr-app ]'
check "an unreachable hc server has no tab"      '[ "$(host HC_TERMINAL_ID=t1 FAKE_DOWN=1)" = none ]'
check "a herdr pane is the multiplexer"          '[ "$(host HERDR_ENV=1 HC_TERMINAL_ID=t1 FAKE_LABELS="$LABEL")" = herdr-tui ]'
check "a plain terminal has no herdr"            '[ "$(host)" = none ]'
HC_ARGS="$WORK/hc-args" HC_TERMINAL_ID=t1 FAKE_LABELS="$LABEL" PATH="$WORK/hcbin:$PATH" bash "$WORK/launch.sh" > "$WORK/launch.out"
check "the launch joins this session's space"    'grep -qx "herdr.space=sp1" "$WORK/hc-args"'
check "the launch outlives this session"         'grep -qx -- "--no-parent" "$WORK/hc-args"'
check "the app may show the terminal"            '! grep -qx -- "--rm" "$WORK/hc-args"'
check "the watcher gets the agent session id"    'grep -q "^session=$(grep -xA1 -- --session-id "$WORK/hc-args" | tail -1) " "$WORK/launch.out"'
check "the opener reaches the agent whole"       'grep -qx "open me" "$WORK/hc-args"'

printf '\nResult: %d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
