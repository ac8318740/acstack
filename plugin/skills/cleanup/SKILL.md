---
name: cleanup
description: "Audit an existing directory of a repository against ACStack's Implementation discipline, propose a target shape with fewer units, and implement it once the user approves. Use when the user asks to clean up, consolidate, or simplify existing code, says an area has sprawled or is messy, or wants a repository brought in line with ACStack's principles. The audit changes nothing, and anything that would lose behavior or data is the user's decision. For an uncommitted change, use pre-commit-review instead."
argument-hint: "[directory to clean up]"
---

# Cleanup

Bring an existing directory in line with Implementation discipline in `orchestrator/AGENTS.md`, and keep every behavior the user wants.

This skill adds a procedure and no design rules, so a new rule reaches it with no edit here:

- The rules are every section of Implementation discipline, plus the repository's own instructions
- The checks are the review categories in `agents/reviewer.md`
- The units are the kinds `acstack shape` counts: the rows of `orchestrator/shape-units.yaml`, plus the project's own rows

## User input

```text
$ARGUMENTS
```

## Step 1: Measure the directory

```bash
~/.claude/acstack/bin/acstack shape totals <directory> --units
```

- With no directory named, run it at the repository root without `--units`, show the table, and ask which directory to clean up. `.` names the working directory
- The table has a row per subdirectory and a column per unit kind. Run the command on a row to see inside it
- `--units` names each unit that would need a ruling if a change added it today
- Keep the output: it is the count before

## Step 2: Audit, changing nothing

Launch `reviewer` agents (see `docs/host-tools.md` in the plugin root). A reviewer rules only on code it has read, so split a large directory along the rows of the table:

- One reviewer per part
- One reviewer for the named units, taken as a set across the parts

Give each reviewer:

- Its directory, and the `acstack shape totals` output for it
- This instruction: review the directory as though one uncommitted change had just added everything in it
    - Every review category then applies to code that already exists
    - Each named unit gets an ACCEPT or a REJECT, and a REJECT names the unit that should hold it
- What must stay: the user's words, and the directory's purpose as the repository's own docs state it
- Two additions to its report
    - For each finding and each REJECT: the units it removes, and what it would lose (a behavior, stored data, or a caller), or the evidence that it loses nothing
    - Each repository instruction that tells agents to add where Implementation discipline says to extend, as a finding against its file

If no subagent can launch, audit the directory yourself against `agents/reviewer.md`, one row of the table at a time. Say that the audit was not clean-context.

## Step 3: Propose the target shape, then stop

Check the decisive evidence behind each finding you keep. Decline a wrong one with a one-line reason.

Write one proposal, with the answer first:

- The count per kind: before, and under the target
- The target shape: the units that remain, and what each one holds
- The changes that reach it, the largest reduction first, each marked
    - **Lossless**: every behavior, stored value, and contract stays. Name the test or check that proves it
    - **Lossy**: something a user or a caller can observe goes away. Name it
- The repository instructions that push against the discipline, with the wording you would change
- What you did not audit

Stop here. The user approves the target shape, and rules on each lossy change and each instruction. Edit nothing before that.

## Step 4: Implement the approved target

The approved target is the destination.

- Chart it with `/acstack:map` when it needs decisions or outlasts the session. Otherwise run `/acstack:implement` on it
- Before you merge or delete a path, find the test that would catch a lost behavior. Where none exists, write it first and watch it pass on the old code
- Make only the lossy changes the user approved. A step that drops or rewrites stored data needs the review that Review before commit in `orchestrator/AGENTS.md` requires
- Stop and return to the user when a step marked lossless turns out to lose something. Do the same before you run a migration against a database that holds real data
- A unit the approved target adds has the user's ruling. Record it when the commit gate asks:

```bash
~/.claude/acstack/bin/acstack shape accept "<unit>" --by user --reason "<the reason in the approved target>"
```

## Step 5: Report the count

Run the Step 1 command again, and `~/.claude/acstack/bin/acstack shape --base <base branch>` for the units the branch added and removed.

Report:

- The count per kind: before, under the target, and now
- Each unit the target removed that is still there, with the reason
- The lossy changes made
- The checks run, with their results
