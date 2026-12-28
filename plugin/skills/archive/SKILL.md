---
name: archive
description: Close a map after its last node resolves or on request. Stop and ask if work, fog, or claims remain. Also archive legacy changes/ directories.
argument-hint: "[map or legacy change name]"
---

## User input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

Archive verifies tested behavior and durable decisions before preserving the map's history.

## Record maps

Use `~/.claude/acstack/bin/acstack maps <name> --input -` with the requests in `docs/workflows.md`. Skip all legacy disposal steps for record maps.

1. Check scope against the repository. Resolve outstanding claims and feedback. Verify tasks and use `prove` for each outcome, children first, against the final revision. Reuse a check only where it proves the stated behavior.
2. Verify that the lasting tests, decisions, and guidance exist in the repository. Name them in `artifacts`. Report remaining limits and unpublished work.
3. Ask before `close`. Use `achieved` only with verified results. For obsolete work, offer `abandoned` and give the reason. Report the snapshot path. On failure preserve the open effort and investigate. Never delete records or use an archive as current guidance.

## Legacy tracker maps

## Step 1: Locate the map

ACStack keeps project data in the project folder, the path
`~/.claude/acstack/bin/acstack project-data path` prints.

If `$ARGUMENTS` names a map, use it. Otherwise list maps on the configured
tracker (`workflow.maps.tracker`): `ls "$(~/.claude/acstack/bin/acstack project-data path)/maps/"` on the files backend,
`gh label list --search "map:" --json name` on GitHub.

If exactly one, use it. If several, ask. If `$ARGUMENTS` names a legacy
`<project folder>/changes/` directory instead, jump to Legacy below.

## Step 2: Verify no open work remains

A map counts as cleared when nothing remains to work – no open nodes, no
fog, no claims. Check all three on the files backend:

```bash
~/.claude/acstack/bin/acstack node list --map <name> --status open --json
~/.claude/acstack/bin/acstack node list --map <name> --status fog --json
~/.claude/acstack/bin/acstack node list --map <name> --status claimed --json
```

On GitHub, compose the same checks per `trackers/github.md` in the map skill.
`gh issue list --label "map:<name>" --state open` must come back empty, or
hold the issue labelled `root-node` alone. Any other open issue is open, fog
or claimed, and all three fail the gate.

Never run the files commands against a GitHub-tracked map. They come back
empty because the directory does not exist, so the gate would pass on no
evidence.

All three must come back empty, apart from the root.

The root is the map's one node with no `answers`, and on GitHub it carries the
`root-node` label. It stays open until Step 4 closes it. Ignore it in all
three lists – a list holding the root alone still passes the gate.

Count open nodes directly rather than through the frontier query, because the
frontier only lists nodes with no unresolved blockers. Two nodes that block
each other show an empty frontier while both questions stay open. An empty
frontier is therefore no proof of a cleared map.

If anything remains, stop and list the fog, open questions, or claims.
Ask the user to resolve them or explicitly mark dropped scope out of scope before retrying.
Do not dispose of an uncleared map.

For a map whose design needed the user's approval (When to stop for the user
in `orchestrator/AGENTS.md`), or that has a `<project folder>/design-reviews/<map>/`
folder, run:

```bash
~/.claude/acstack/bin/acstack design-review status <map>
```

- Require `approval.valid: true` for the current exact revision tuple when the design needed approval
- Require completed reconciliation of saved feedback
- Approval locks every element, so a loose element means the design was never approved
- Return invalid approval or unresolved reconciliation to `/acstack:design-doc`
- Recheck after element nodes, saved comments, or questions targeting them change
- Never promote historical approval during archive

## Step 3: Extract the residue

Walk the resolved nodes – read them in order, root first, then each node that
hangs off it. On the files backend, run `acstack node walk --map <name> --full`.
On GitHub, compose the walk per `trackers/github.md`.

Check each resolution left what it should have:

1. **Tests** – behaviour the effort built should have tests that pin it.
   Spot-check against source and verification evidence, not proposals copied from map nodes.
   Behaviour with no test has no record once the nodes go; add the test or report the gap.

2. **ADRs and glossary** – apply `record-context`'s existing tests to unrecorded decisions.
   An ADR requires a hard-to-reverse, surprising decision with a real trade-off.
   A glossary entry requires an agreed term; neither is the common outcome.

   Each record is on only when it exists in the current worktree (`.acstack/decisions/` or `.acstack/CONTEXT.md` at the repository root); skip one that is off.
   Write them on the current branch; they merge like code.

3. **Scope and provenance** – record dropped scope, unresolved limits, and reopening conditions before disposal.
   Keep durable node identities and their provenance with the affected decision records.

   Preserve enough context to trace implemented behavior back to its decisions without retaining proposals as requirements.
   Stop if unresolved scope still needs a decision rather than an explicit out-of-scope resolution.

4. **The decision log** – read `<project folder>/decision-logs/<name>.tsv`
   if it exists.

    afk runs append one row per decision an agent made alone. Hand each
    lasting decision to `record-context`. A later row supersedes an earlier
    one it contradicts.

## Step 4: Close the root

The root carries no status of its own – it stays open while any node below it
still needs work. Step 2 proved nothing does. Resolve the root now.

```bash
# files backend
~/.claude/acstack/bin/acstack node update <root id> --map <name> --status resolved

# github backend
gh issue close <root issue number> --reason completed
```

A root the map already resolved or closed stays that way. Never reopen it.

## Step 5: Preserve legacy history

Keep the originals and reviews. Archive requests never imply deletion. If the user separately requests disposal, name each affected path and wait for explicit confirmation. Never include a record map in legacy disposal.

`workflow.maps.persist` suggests the legacy action only after permission:

| Value             | Action                                                       |
| ----------------- | ------------------------------------------------------------ |
| `false` (default) | delete `<project folder>/maps/<name>/`                                 |
| `true`            | move the nodes to `<project folder>/archive/[YYYY-MM-DD]-[name]/nodes/` |

Closed issues retain their own history. Preserve `<project folder>/design-reviews/<name>/` independently of tracker settings.

Retain these records:

- Authored design entries and referenced source files
- Imported legacy history and original `<project folder>/alignment-packs/` artifacts
- `<project folder>/decision-logs/<name>.tsv` files
- Handoffs that contain provenance not retained elsewhere

Never recursively delete alignment, decision-log, or handoff directories as archive cleanup.
Do not invoke a cleanup helper that erases those records.

If a retained source record sits inside a proposed disposal path, stop and resolve its safe retention first.
Never change the Git index or force-add records to commit them.

## Step 6: Report

- Nodes resolved / out-of-scope counts
- Residue: tests spot-checked, ADRs and glossary entries written
- History: original or archive paths, reviews, and retained provenance
- Reminder: commit with `/acstack:commit`

## Legacy: archiving a `<project folder>/changes/` directory

The pre-map workflow created changes that hold proposal.md, design.md and
tasks.md. They still archive the old way, so an upgrade never strands work:

1. Read the change's artifacts and write a `delta.md` into the change
   directory, stating what the feature added, modified or removed.

    Then run the CLI's `acstack archive <name>`. It moves the artifacts,
    delta included, to `<project folder>/changes/archive/[YYYY-MM-DD]-[change-name]/`.
    It also removes the change from `<project folder>/changes/`.
