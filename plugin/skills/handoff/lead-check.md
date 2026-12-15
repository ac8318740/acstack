# The lead check and the quiet marker

`handoff` and `compact-and-continue` both run the lead check first and write
the quiet marker last. This file holds the one copy of each command.

## Run the lead check

An agent that another agent launched stops here. One Bash call tells you
whether you are one. Replace `<nonce>` with eight random hex characters, picked
fresh, and never with a value already used in this session:

<!-- lead-check: tests/test-skill-gates.sh extracts and runs the block below -->

```bash
n=acstack-whoami-<nonce>
s="${CLAUDE_CODE_SESSION_ID:-none}"
p="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects"
case "${PI_SESSION_FILE:-}" in
  */run-[0-9]*/session.jsonl|*/forks/*.jsonl) echo "child: $PI_SESSION_FILE"; exit 0;;
  ?*) [ -z "${CLAUDE_CODE_SESSION_ID:-}" ] && { echo "lead"; exit 0; };;
esac
for _ in $(seq 1 20); do
  m=$(grep -lF "$n" "$p"/*/"$s"/subagents/agent-*.jsonl 2>/dev/null </dev/null | head -1)
  [ -n "$m" ] && { echo "child: $m"; exit 0; }
  grep -qF "$n" "$p"/*/"$s".jsonl 2>/dev/null </dev/null && { echo "lead"; exit 0; }
  sleep 0.5
done
echo "lead"
```

`lead` means carry on. `child: <path>` means stop, and tell whoever launched
you that this skill runs only in the lead session. Report your state upward
instead – in your final message, or through your host's agent-messaging tool
(`SendMessage` on Claude Code). The lead then hands off or compacts.

## Why the check looks like this

Read this section before you change the command, or when its answer looks
wrong.

The reason to stop is the quiet marker. Each skill's last step writes that
marker, which silences the lead's context-pressure nudge. Inside a child
session `CLAUDE_CODE_SESSION_ID` names the lead, so its marker silences a nudge
the lead still needs.

Five facts sit behind that command, measured on Claude Code 2.1.241. Each one
names a way the command has already been got wrong:

- **No environment variable answers this.** `CLAUDE_CODE_CHILD_SESSION` holds
  `1` in every Bash subprocess, lead or child. It marks "spawned by Claude
  Code", nothing more. An in-process child session shares the lead's
  `CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID` and `CLAUDE_CODE_ENTRYPOINT`.

- **The command hunts for its own record, so it waits.** The host writes that
  record while the command runs, roughly four seconds in. One grep with no loop
  runs too early, finds nothing and answers `lead` for everyone. Never flatten
  the loop.

- **The nonce must be yours alone.** Reuse one, or take one from a prompt, and
  another agent's transcript answers for you. The angle brackets make an
  unsubstituted copy a bash syntax error. That beats a silent match on whatever
  agent read this file before you, so never soften `<nonce>` to a bare word.

- **`<session>.jsonl` can only ever say `lead`.** Your own mark lands there
  whether you are the lead or not. So the loop reads the agent transcripts
  first, and treats that file as an early exit rather than evidence of a child.

- **No evidence means lead.** The old gate read a variable that is always set.
    It answered `child` in every session, and neither skill could run (#146).

    Ten seconds with no matching transcript answers `lead` instead. A teammate
    running as its own top-level session lands here, and rightly: it owns its
    own marker.

- **pi answers from the session file path.** pi exports the session file as
    `PI_SESSION_FILE`, and a `pi-subagents` child keeps it in one of two layouts:

    - `<parent session>/<run id>/run-<n>/session.jsonl` for a fresh child
    - `<parent session>/forks/<file>.jsonl` for a child with forked context

    A matching path means `child` at once. Any other path, with
    `CLAUDE_CODE_SESSION_ID` unset, means `lead` at once, with no wait.

    A child's `PI_SESSION_ID` is its own id, never the parent's, so the id
    alone cannot tell the two apart. The path layout comes from `pi-subagents`,
    checked by hand on 2026-10-11. Recheck it when `pi-subagents` changes how it
    stores child sessions.

## Write the quiet marker

The context-pressure Stop hook reads the marker and stays silent for the rest
of this session, because the work has already moved on or the compaction is
arranged:

```bash
d="${ACSTACK_CONTEXT_PRESSURE_DIR:-${TMPDIR:-/tmp}/acstack-context-pressure}"
sid="${CLAUDE_CODE_SESSION_ID:-${PI_SESSION_ID:-}}"; [ -n "$sid" ] && mkdir -p "$d" && : > "$d/$sid.quiet" || true
```

`CLAUDE_CODE_SESSION_ID` (`PI_SESSION_ID` on pi) is this session's own id. The
lead check ruled out child sessions, so the marker lands where the hook looks.
If the variable holds nothing, skip this step and say so in the report. The
hook then keeps nudging, which is noisy but harmless.

### When the quiet marker clears

The hook clears the marker when the session compacts, because it resets its
state on `SessionStart` with `source: compact`. So the nudge can return once the
context grows again.
