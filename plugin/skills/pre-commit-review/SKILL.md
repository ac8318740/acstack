---
name: pre-commit-review
description: Review uncommitted changes in a clean context, on request or before a nontrivial commit. Auto-fix never authorizes a commit.
argument-hint: "[--auto-fix] [scope description]"
---

# Pre-commit review

Review before commit in `orchestrator/AGENTS.md` owns the protocol: when review runs, what the reviewer sees, and who filters. This skill is the procedure.

## User input

```text
$ARGUMENTS
```

## Mode

- **Auto-fix**: use for `--auto-fix`, an explicit fix-all request, or autonomous work within the user's authorization. Auto-fix never grants permission to commit or expand scope
- **Interactive** (default): consult the user in all other cases, including when in doubt

## Step 1: Collect the review surface

```bash
git diff HEAD
git status --short
~/.claude/acstack/bin/acstack shape
```

Include untracked files the change adds. Gather the requirements: the user's request, the map node or task acceptance criteria, and any brief you worked from.

Check the mandatory review cases in Review before commit first. If none apply and the change is trivial (typos, formatting, other nonbehavioral edits), say so and stop.

## Step 2: Launch the reviewer

Launch the `reviewer` agent (see `docs/host-tools.md` in the plugin root). Give it only:

- The diff and the list of changed paths
- The `acstack shape` output
- The requirements, quoted as written
- Known risks and any check results you already have, with the command and revision

Do not send your plan, your reasoning, or the conversation; a clean context is the point.

If no reviewer can launch:

- For any mandatory case in Review before commit, report the block. Self-review cannot clear it
- Otherwise use `agents/reviewer.md` yourself and disclose that the review lacked a clean context

## Step 3: Filter the findings

You know what the user asked; the reviewer does not. For each finding:

- **Keep** it when it is a real defect or affects what the user asked for
- **Decline** it with a one-line reason when it is wrong or outside the request
- **Ask** the user when keeping it would change what they asked for

A REJECT ruling on an added table, endpoint, or package is not yours to decline. Move the behavior into the unit the reviewer named, or ask the user. Record each unit the reviewer or the user accepted, with the reason they gave:

```bash
~/.claude/acstack/bin/acstack shape accept "<unit>" --by reviewer --reason "<their reason>"
```

For a user ruling, replace `--by reviewer` with `--by user`.

Adjacent cleanup stays advisory and needs the user's approval before any edit, in both modes.

## Step 4: Fix

Fix kept findings under the shared Implementation discipline in `orchestrator/AGENTS.md`, using focused checks for each fix. One verification owner gathers final completion evidence under Build verification, reusing valid results; do not repeat every completion command per finding. Approved adjacent work may run in parallel in its own checkout (Team mode), without blocking the main change.

### Auto-fix mode

Work through the kept findings, MUST first, then SHOULD, then CONSIDER. If a fix breaks something, revert only your own conflicting change and try another approach.

### Interactive mode (the default)

Present the kept findings in **waves of up to 4** using the question tool (AskUserQuestion on Claude Code); on a host without one, use a numbered list in chat. Group related findings. "Fix all" never includes the advisory list. Format each wave like:

```
I found these issues in your changes. For each, choose: FIX / SKIP / DISCUSS

1. [MUST | HARDCODE] `path/to/file.py:42`
   Hardcoded timeout value `30` – should use config constant.
   Suggested fix: Move to config, reference from there.

2. [SHOULD | SSOT] `path/to/api/client.ts:15`
   Duplicated error handling pattern – same try/catch in 3 functions.
   Suggested fix: Reuse the existing handler in client.ts.

3. [SHOULD | READABILITY] `path/to/component.tsx:88`
   The new helper exposes parsing state its caller should not need.
   Suggested fix: Return the parsed result and keep parsing state internal.

4. [SHOULD | EDGE-CASE] `path/to/manager.py:120`
   No null check on response before accessing `.status`.
   Suggested fix: Add guard clause with appropriate error.

Reply with numbers to fix (e.g., "1,2,4") or "all" or "skip all", and any notes on approach.
```

Fix the selected items, then present the next wave. Continue until every in-scope finding is addressed or the user says "done" or "skip the rest".

### Report

Report the reviewer's verdict, the findings you kept and the fixes made, the ones you declined with reasons, check evidence, any blockers, and the advisory list.
