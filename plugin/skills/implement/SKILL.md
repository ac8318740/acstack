---
name: implement
description: Build or change anything with clear requirements, including ready afk map nodes. Use fix to diagnose bugs and map for unsettled decisions.
argument-hint: "[map name, or the request to implement]"
---

## User input

```text
$ARGUMENTS
```

## What this skill does

- Apply the shared Implementation discipline in `orchestrator/AGENTS.md`
- Use a map node as the work item when a map exists, otherwise use the request itself
- Keep tracker claims and resolutions as the progress record
- Choose delegation for confidence or independent scopes rather than a fixed sequence

## Steps

### 1. Find the work

Resolve the project folder and read `project.yaml` under Project configuration
in `orchestrator/AGENTS.md`. When `project.yaml` exists and configures `workflow.maps.tracker`, check that
tracker for maps (the map skill's `trackers/` docs declare its operations).
Without configuration, work directly on the request without tracker writes.
If the request names a map, establish its storage prerequisite first rather
than silently ignoring it.

**Record maps**: Use `~/.claude/acstack/bin/acstack maps <name>` for ready work and `--input -` for JSON operations. Use the current revision, a fresh request ID, and the same holder for each checked write. Retry a lost response with the identical request. Never fall back to another tracker on a storage error.

1. Read the brief, inspect the repository, and check shared rules. Use `compare` to show both assumptions. Ask whether to `link` active maps before coordinating. Resolve technical differences within scope. Bring conflicting intent to the user. Only affected work waits.
2. `take` one ready task. Work solo or use AC Teams when available for independent scopes. The lead chooses a stable team holder and passes the map, task ID, holder, and generation to workers. Workers never claim or submit separately. Keep worker progress on the team board.
3. After interruption, read the live claim. A worker stop or replacement leaves it intact. Ask before reassigning. Recheck the brief on rule changes and `refresh` only after understanding the new basis.
4. Apply the implementation and verification steps below. The lead alone uses `submit` with evidence and the checked revision. Include necessary follow-ups and finish dependencies together. For Ready to integrate, retain ownership and resubmit after checking the combined result. Report remaining human checks separately.

For these maps skip legacy node commands throughout this skill. See `docs/workflows.md` for request examples.

**Legacy maps** (files or GitHub):

All `--map` examples here use the files tracker. On GitHub, follow
[the GitHub tracker](../map/trackers/github.md) for every read, claim,
release, and resolution. Pipe the full issue list into `node frontier --stdin --json`.

Query the whole frontier (open, unblocked nodes at any depth):

```bash
~/.claude/acstack/bin/acstack node frontier --map <name> --json
```

Check fog and claims separately, even when the frontier is empty. On files,
use `node list --map <name> --status fog` and repeat with `--status claimed`.
If a claim appears abandoned, ask the user before releasing it and query again.

Before claiming one, check whether the map is ready to build from:

- If any `fog` node changes the design, stop and point the user at `/acstack:map`
- When the design meets When to stop for the user in `orchestrator/AGENTS.md`, require `approval.valid: true` from `acstack design-review status <map>`; if it is invalid, return to `/acstack:design-doc` for reconciliation
- If a `fog` node needs later evidence without changing the design, leave it with its reopening trigger

Claim only `afk` nodes (work the agent can settle alone). If only `hitl`
nodes remain, return to `/acstack:map` for human decisions. If the frontier
is empty, report any remaining fog or claims and stop.

**No map**: the request in `$ARGUMENTS` is the work item. Same discipline,
no tracker writes. This is the whole quick path – a small change is just a
small unit of work, and nothing has to declare it small.

### 2. Create feature branch

Branch from the default branch, named after the map (or a short slug of the
request). If the branch already exists, ask the user whether to continue on
it or start fresh.

### 3. Orient, then claim

With a map, orient once per session before claiming:

```bash
~/.claude/acstack/bin/acstack node walk --map <name>
```

On GitHub, pipe the full issue list into `node walk --stdin`.

The walk prints the map in one pass: the root and pinned nodes in full,
everything else as a one-line gist.

The root holds the destination. Pinned nodes hold standing preferences –
style rules and constraints that apply to the whole effort.

The resolved chain above a work node – the already-answered questions it
hangs off, followed up to the root – carries its why. Read that chain before
touching code.

Claim each `afk` node as you start it:

```bash
~/.claude/acstack/bin/acstack node update <id> --map <name> --status claimed
```

Nodes describe behaviour, not paths. **Resolve paths at claim time**.

Investigate relevant source, callers, tests, and docs directly or through useful delegation.
Pass discovered paths and requirements to any delegated agents to avoid repeated searches.

- Never lock an element; only the user locks
- Keep unsettled requirements in design/map records; tests describe verified implementation

### 4. Execute within the claim

Apply the shared Implementation discipline to the claimed node or bare request.

- Choose useful checks before nontrivial edits
- Test, implement, format, and verify against requirements
- Get independent review when the shared policy requires it
- Follow the `browser-verify` skill when configured frontend files changed
- Hand frontend changes back to the user to check; delegate configured browser verification only in the skill's full mode, after the required gates pass
- Fix failures and repeat the affected checks
- Release a stalled claim (`--status open`) when the session must stop

**Decision log**: on afk nodes, append one row per decision point to
`<project folder>/decision-logs/<name>.tsv`. A decision point is a fork chosen, a
unit verified, a revert, or a blocker.

Read `decision-log.md` before the first row. It holds where the log lives and
the columns.

**Parallelism**: follow Solo and Team modes in `orchestrator/AGENTS.md`, and
`docs/concurrent-work.md` for intermediate outputs and start-versus-completion
prerequisites. Resolve only after required inputs are accepted and integrated checks
pass.

### 5. Resolve

When required verification passes, resolve the node in one call:

```bash
~/.claude/acstack/bin/acstack node update <id> --map <name> --status resolved \
  --append-body "## Answer

<what was built, which files, what the tests pin down>"
```

Write the `## Answer` text per the `writing` skill.

With no map, skip the tracker write – still invoke `record-context` when a
decision landed. With a map, then:

- Invoke `record-context` – implementation decisions can earn ADRs too.
- Classify anything the work surfaced:
    - Agent-clearable fog gets research, tests, or a throwaway prototype.
    - Design-changing fog becomes a `hitl` node and returns to `/acstack:map`.
    - Local fog that does not change the design stays inside the claim notes.
- Reopen design review when element nodes, saved comments, or questions targeting them change.
- Recompute the frontier – resolutions unblock nodes.

### 6. Completion verification

Follow Build verification in `orchestrator/AGENTS.md`: focused checks per node,
full completion checks once at the end of the request or parent effort.

### 7. Completion

Repeat step 1 until no `afk` nodes are ready. The map clears only when the
frontier is empty and no fog or claims remain. With no map, stop when required verification passes.

Report: nodes resolved, tests passing, lines added/removed. Remind the user:
`/acstack:commit` to commit.

## Key rules

- **Resume is a query** – picking up where you left off means asking the
  tracker what is workable now, not reconstructing history. A fresh session
  runs the frontier query and continues. Never re-read an effort end to end
  to find where it stopped.
