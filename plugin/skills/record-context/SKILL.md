---
name: record-context
description: Write durable records when a decision lands – an architecture decision record (ADR), a short file stating one decision and why, if the decision is hard to reverse and surprising and a real trade-off; a glossary entry if a term got settled; both, or neither. Invoke after a map node resolves or after an equivalent decision is settled in conversation. Neither is the common case; silence is a valid outcome.
---

# Record durable context

A decision just landed. Two independent tests decide what, if anything, it
leaves behind. Apply both; they share a trigger and nothing else.

## Where the records live

Both records live in the repository, in the current worktree. Each is
optional and is on only when it exists:

- ADRs: `<repo root>/.acstack/decisions/`
- Glossary: `<repo root>/.acstack/CONTEXT.md`

`<repo root>` is the path `git rev-parse --show-toplevel` prints. Write on the
current branch, so the records merge through a pull request like code.

If the directory or file is absent, that record is off: write nothing for it and
create nothing. Setup creates them when the project wants them.

## ADR – all three, or no ADR

An ADR is an architecture decision record: a short file that states one
decision and the reasoning behind it. Write one only when the decision is:

1. **Hard to reverse** – undoing it later means real rework, not an edit.
2. **Surprising without context** – a competent newcomer would ask "why on
   earth is it like this?"

3. **A real trade-off** – the decision gives something up. A choice with no
   losing side needs no record.

Most decisions meet none of these. Do not lower the bar – an ADR that records
an obvious choice buries the ones that matter.

### Writing one

- Path: `<repo root>/.acstack/decisions/NNNN-slug.md`. The number is the highest existing number plus
  one, zero-padded to four digits. Skip the ADR when the directory is absent.

    If the file for that number appeared since you scanned (a parallel teammate
    wrote one), renumber to the new highest plus one. In Team mode, coordinate
    number allocation through one owner and serialize conflicting allocations.
    Teammates can draft separate ADRs while other work continues.

- Body: a `# title` heading, then one to three sentences stating the decision
  and the why. Optional short `## Considered options` and `## Consequences`
  sections when they carry weight the summary cannot.

- Tone: per the `writing` skill.

### Example

`<repo root>/.acstack/decisions/0004-invariant-tool-path.md`:

```markdown
# One invariant path for the command line tool

Every skill calls the command line tool for ACStack as
`~/.claude/acstack/bin/acstack`. The SessionStart hook repoints that symlink
at the copy inside the current plugin cache. A version bump moves the target.
No skill file changes.

## Considered options

A bare `acstack` command reads the user's shell PATH. A subshell, a fresh
agent context and a continuous integration run each start without that PATH.

## Consequences

A skill that runs before the hook finds no symlink. An absent symlink means
the hook has not run. The fix is to restart the agent session.
```

### You generate the index

After writing any ADR, rewrite `<repo root>/.acstack/decisions/index.md` in full, with one line
per ADR. Sort the lines by number, ascending. Each line takes its number
and slug from the filename, its title from the file's first heading, and the
ADR's marker (below) in parentheses when it has one:

```markdown
- [0001](0001-one-node-type.md) – One node type for questions and work
```

Generated, never hand-edited – a derived view cannot drift from its source.
If you find hand edits in it, regenerate; the files are the truth.

When a new ADR supersedes or amends an older one, mark the older ADR. Add one
line under its heading: `Superseded by NNNN` (or `Amended by NNNN`, `Superseded
in part by NNNN`, or `Superseded by commit <sha>` when a removal with no ADR
retired it) and what changed. Its index line ends with the same marker in
parentheses, e.g. `(superseded by 0026)`.

## Glossary – when a term got settled

If the decision fixed what a word means – picked between competing names,
sharpened a fuzzy term, coined one – record it:

Terms go in `<repo root>/.acstack/CONTEXT.md`. Skip the entry when the file is absent.
If the file exists but is empty, start it with the format below.

Format: a `# Glossary` heading, then one `**term** – definition` line per
term, alphabetical, one or two sentences each. Each definition follows the
`writing` skill.

Glossary and nothing else – no implementation notes, no requirements, no scratch
content. The moment it accepts anything else it becomes another document
competing with the code and tests.

**The human wins.** A glossary records the vocabulary humans agreed on.
Nobody rewrites it to match code. If code and glossary disagree, surface the
disagreement to the user; only a human decision changes the entry.

## Neither

If the decision fails the ADR bar and settled no term, write nothing and
say nothing. The durable trail for ordinary decisions is the resolved node
and the tests.
