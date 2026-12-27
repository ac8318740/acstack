---
name: handoff
description: Transfer work to a new or running visible agent on request or when context runs low. Use compact-and-continue to stay in this session.
argument-hint: "[focus note – what the receiving agent must not lose]"
---

## User input

```text
$ARGUMENTS
```

Treat the argument as the focus for the receiving agent.

# Hand the work over

A handoff moves work to another agent the user can see. The work stays yours
until that agent accepts it. To continue in this session after compaction, use
`compact-and-continue`.

## 1. Check that you may hand off

- Run the lead check in [`lead-check.md`](lead-check.md) before anything else. A child session stops there
- If the user did not ask for this handoff, run `~/.claude/acstack/bin/acstack config get workflow.handoff.self_invoke`
    - `false`: stop, say why a handoff looks warranted, and ask permission
    - Unset or `true`: proceed

## 2. Choose where the work goes

Look at the agents already running before you launch one. `claude agents --json`
lists Claude sessions and needs no terminal. In Herdr App, `hc ls` also lists
other agents.

| The work                                      | Goes to                                      |
| --------------------------------------------- | -------------------------------------------- |
| suits an agent already running                | that agent, by message                       |
| continues what this session is doing          | a new agent in this checkout                 |
| needs isolation or runs beside another writer | a new agent in a new worktree                |

Ask the user when the case is ambiguous.

## 3. Write the handoff file

Read [`anchor.md`](anchor.md) for what the file carries, its sections, and
redaction.

- Write it to `${TMPDIR:-/tmp}/acstack-handoff-<slug>-<timestamp>.md`. It is conversation content, so keep it out of the repository
- Use a file-writing tool. Without one, use a quoted heredoc (`<<'EOF'`), because an unquoted one runs backticked commands inside the note
- Make this its first line, with `<handoff-file>` replaced by its own absolute path:

```text
Acknowledge before any other tool call. Run ~/.claude/acstack/bin/acstack handoff ack accept --file <handoff-file> "<one-line reason>", or ack decline --file <handoff-file> "<one-line reason>". The command writes <handoff-file>.ack, which the sender watches.
```

That line never goes into `<project folder>/HANDOFF.md`, the
`compact-and-continue` anchor, which must start with `---` frontmatter.

## 4. Launch or message the agent

Read [`watch.md`](watch.md) first: some targets need a value captured before the
launch. For an agent already running, follow
[`running-agent.md`](running-agent.md). For a new agent, find what hosts this
session:

<!-- handoff-host: tests/test-skill-gates.sh extracts and runs the block below -->

```bash
if [ "${HERDR_ENV:-}" = 1 ]; then echo herdr-tui
elif [ -n "${HC_TERMINAL_ID:-}" ] &&
  hc get "$HC_TERMINAL_ID" 2>/dev/null | jq -e '.labels["herdr.space"] // empty' >/dev/null 2>&1
then echo herdr-app
else echo none; fi
```

| Result      | This session runs in                         | Follow                                                 |
| ----------- | -------------------------------------------- | ------------------------------------------------------ |
| `herdr-app` | a tab of Herdr App, the desktop app          | [`launch-herdr-app.md`](launch-herdr-app.md)           |
| `herdr-tui` | a pane of herdr, the terminal multiplexer    | [`launch-herdr-tui.md`](launch-herdr-tui.md)           |
| `none`      | neither                                      | [`launch-without-herdr.md`](launch-without-herdr.md)   |

The two herdr products have separate servers and commands. A failing `herdr`
command says nothing about Herdr App.

Launch the agent and model the user named. Otherwise use
`workflow.handoff.agent` (default `claude`).

### The opening prompt

The launch files write `<opener>` where this line goes. Copy it verbatim,
replace `<handoff-file>`, and escape its inner double quotes inside a shell
string. Keep it on one line, because `herdr agent start` rejects newlines and
tabs.

> Before any other tool call, acknowledge this handoff by running ~/.claude/acstack/bin/acstack handoff ack accept --file <handoff-file> "<one-line reason>", or ack decline --file <handoff-file> "<one-line reason>". You may read <handoff-file> first to judge whether the work suits you, and nothing else until the command has run – the sender watches for the file it writes and cannot report this work as yours until it exists. Then continue that work.

## 5. Watch for the acknowledgement

Run `acstack handoff watch` in the background with the flags
[`watch.md`](watch.md) gives for your target, so the user can keep talking. When
it exits, act on the result per [`outcomes.md`](outcomes.md).

## 6. Finish

Write the quiet marker per [`lead-check.md`](lead-check.md), which silences the
context-pressure nudge. Then report:

- the target, by the name the user sees on screen
- the handoff file path and the next action the agent takes
- where the handoff stands, in the terms of [`outcomes.md`](outcomes.md): accepted, declined (with the objection), proceeding without acknowledgement, or unacknowledged

Never describe the work as the target's until the target accepts it. Never call
an agent visible until the launch file's check shows it on screen.
