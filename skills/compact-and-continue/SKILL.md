---
name: compact-and-continue
description: Anchor the session's load-bearing state so it survives an imminent context compaction, then hand the user a /compact line steered at the work. Writes only what nothing on disk holds – the next action, decisions already made, blockers, file ownership – and references everything else. Invoke before compacting a long session, when the context window is filling and the work must stay in THIS session rather than move to another agent. Model-invocable, because the agent is the only party that can see its own context filling.
argument-hint: "[focus note – what must not be lost]"
---

## User input

```text
$ARGUMENTS
```

Treat the argument as the focus for the session after compaction – the thing
that must survive above all else.

# Compact and continue

Compaction replaces the conversation with a summary. The summary carries the
narrative better than any template, but it is lossy.

A handful of items are too load-bearing to risk losing. This skill writes
those items to an anchor file. A SessionStart hook re-injects the file the
moment the session resumes, so the work continues here rather than moving to
a fresh agent.

## Only the lead session runs this

Run the lead check in [`../handoff/lead-check.md`](../handoff/lead-check.md)
before anything else. A child session stops there.

A child session would write the lead's quiet marker and the shared
`<project folder>/HANDOFF.md` anchor, where the project folder is the path
`~/.claude/acstack/bin/acstack project-data path` prints. Both belong to the lead alone.

## What the anchor carries

Read [`../handoff/anchor.md`](../handoff/anchor.md) and follow it: reference state rather than copying it, carry the five things only an anchor can, and redact secrets. The anchor lands in the project folder.

## Write the anchor

Write `"$(~/.claude/acstack/bin/acstack project-data path)/HANDOFF.md"`. The frontmatter is **mandatory and machine-read**.
The hook ignores any file without the marker, so it never touches a user's own
unrelated `HANDOFF.md`.

Set `map` to the name of the active map, or to `ad-hoc` when none is active.
Set `created` to the current time, in ISO 8601 UTC. The title repeats the
`map` value.

**Example** – the anchor for a session working the `tracker-backend` map:

```markdown
---
acstack_handoff: 1
map: tracker-backend
created: 2026-08-22T14:05:00Z
---
# ACStack handoff – tracker-backend

## Next action
Fix the two `node frontier` cases in `cli/src/lib/frontier.test.ts` that fail
on a map with no resolved nodes.

## Decisions made
- The files backend ships first. It needs no network, so a fresh clone works
  offline.
- One node type covers both questions and work. Node 14 holds the reasoning.

## Open questions / blockers
- Node 21 waits on the user. Does a resolved node keep its `blocked-by` links?

## Agent-team plan
- Scope A – cli-nodes-opus – own worktree – files: `cli/src/lib/frontier.ts`, `cli/src/lib/frontier.test.ts`
- Scope B – hooks-sonnet – own worktree – files: `hooks/session-start-handoff.mjs`
- Shared interface: the `node frontier --json` output shape; Scope A tells Scope B before changing it
- Integration: the lead merges both worktrees and checks CLI and hook wiring before acceptance

## Suggested skills
- implement – the frontier holds three work nodes an agent can settle alone
- record-context – node 14 settled a term the glossary does not hold yet

## References
- Map state: `~/.claude/acstack/bin/acstack node walk` and `~/.claude/acstack/bin/acstack node frontier`
- Files in flight: `git status --short`
```

## Silence the context-pressure nudge

With the anchor written, write the quiet marker per
[`../handoff/lead-check.md`](../handoff/lead-check.md).

## Hand over the compact line

A skill cannot run `/compact` itself. Write the user a `/compact` line steered
at this work. Name the next action, and anything they flagged in the focus
note.

Tell them to run that `/compact` line, then to type `continue`. The hook
re-injects the anchor and retires it, so the anchor never loads twice.

`<project folder>/HANDOFF.md` holds conversation content. It sits outside the
repository, so Git never sees it.

## Notes

- **The reload fires only when the session start source is `compact`**. It
  does not fire on a fresh start, on resuming an earlier session, or after
  clearing the context.

    A stale anchor therefore never leaks into unrelated work. The `handoff`
    skill moves the work to a genuinely new session

- **Consume-once.** The hook retires the anchor as it injects it, moving it to
  `<project folder>/handoffs/<map>/<created>.md` (legacy
  `<project folder>/changes/<name>/handoffs/` when that directory still exists).
  Collisions get a `-2` suffix

- **Subagents and teammates have isolated context.** This protects the
  orchestrator's coordination state, which is the long-lived part. Per-scope
  work does not need it

- The best defence against the compaction wall is delegating aggressively so
  the orchestrator's context window stays lean. This is the backstop
