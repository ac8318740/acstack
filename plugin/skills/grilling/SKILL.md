---
name: grilling
description: Interview the user in rounds to settle unclear requirements or human decisions, with or without a map.
---

# Grilling

Grilling settles open decisions by asking the user a whole round of questions
at once. One technique at two scales.

The frontier is the set of questions ready to ask – every open question with
settled prerequisites.

In conversation you work it out as you go. On a map – a stored graph of
question and work nodes – you ask the tracker for it. You limit it to `hitl`
nodes, meaning the ones a human must answer rather than an agent.

On the files backend:

`~/.claude/acstack/bin/acstack node frontier --map <name> --mode hitl`

The map skill's `trackers/` docs declare other backends. Same structure
either way – the only difference is whether the frontier outlives the
session.

## The round

1. **Compute the frontier.** Every question with settled prerequisites,
   nothing else. Never ask a question whose answer depends on one still open.

2. **Facts are your job, never the user's.** Skip a question that an
   environment fact would answer.

   Investigate directly or through useful delegation under the shared
   Implementation discipline in `orchestrator/AGENTS.md`. Fold the evidence
   into the round.

3. **Run it before you ask it.** Check whether running something could answer
   the question – behaviour, timing, output, or performance. If it could,
   build a throwaway prototype directly or through useful delegation:
    - Build it in `/tmp/acstack-proto/<node-id>/`, or
      `/tmp/acstack-proto/<short-slug>/` with no map
    - Import repo code by absolute path, and never create a prototype
      file inside the repo
    - Record the answer and its evidence, then delete the folder
    - Keep the evidence on the node, or in the conversation with no map

    Questions of taste, product, or preference still go to the user. No
    prototype code is ever copied into the repo – the real build goes
    under the shared Implementation discipline in `orchestrator/AGENTS.md`.

4. **Number the questions.** Attach a recommended answer to each, with one
   line of reasoning. A question you cannot recommend an answer for is usually
   two questions. Write each question and option label so the user can answer
   it easily after they read it once: explain in simple terms what is being
   decided and what the user or product would see under each option, as When
   to stop for the user in `orchestrator/AGENTS.md` requires.

   Start from what the user has shown they understand. If a choice depends
   on something only you mentioned or discovered, put the missing fact in
   the question. For example, replace "Is another transfer acceptable?"
   with "Starting a new workspace uploads the whole file again. Is that
   delay acceptable?" Skip the recap if the user already explained the trade-off.

5. **Present the whole round at once** (see Presentation). One round, one
   message. Never trickle questions one at a time.

6. **Record each answer.** If no option matches, the reply itself is the
   answer, never the nearest option.

7. **Recompute the frontier.** Answers surface new questions and unblock old
   ones. Derive the next round fresh. Never continue down a list planned in
   advance.

## Presentation

`~/.claude/acstack/bin/acstack config get workflow.grilling.questions` picks the mode.

| Value            | Behaviour                                                                            |
| ---------------- | ------------------------------------------------------------------------------------ |
| `tool` (default) | the host's question tool (AskUserQuestion on Claude Code), one call per round        |
| `inline`         | questions as prose in the reply – also what `tool` means on a host with no such tool |

**`tool` falls back to inline** for any round it cannot hold: more than 4
questions, or any question with no discrete options. Never split one round
across two tool calls – a round is the whole frontier, and splitting it
reintroduces the ordering the frontier exists to prevent. In tool mode, put
the recommended option first with "(Recommended)".

**Inline format**: number the questions. Use a table when it helps compare
options. Below each question and its options, write **My recommendation:**
followed by the choice and a one-line reason. Prose follows the `writing` skill.

Whichever mode runs, an open answer survives: if the user types something no
option covers, that text is the answer.

## Stop condition

Stop when the frontier is empty, or the user signals stop ("stop", "done",
"proceed").

There is no question cap. Settled prerequisites already bound the
frontier, and provenance keeps it narrow. Every question hangs off the
answer that surfaced it, so nothing unrelated can join the round.

A cap would be a blunt proxy for a guarantee the frontier definition
provides.

## On a record map

Use the checked `answer` action for the current question. Keep earlier answers. A rewritten question needs a fresh answer. Use `edit` to add questions and name the items they affect. See `docs/workflows.md` for the request format.

## On a legacy map

When the questions are map nodes, each answer is a resolution – all through
the tracker's `update` and `create` operations:

1. Append the answer to the node body under `## Answer`. Mark the node
   resolved. On the files backend, one `acstack node update` call does both.

    Write the answer per the `writing` skill.

2. Create a node for each new question the answer surfaced, with `answers`
   naming the node that surfaced it. Mark precise questions `open`; mark the
   rest `fog`. If fog does not change the design, write the
   evidence or event that reopens it.

3. Invoke the `record-context` skill for each resolution – it decides whether
   the decision earns an ADR, a glossary term, both, or neither.

4. Recompute the frontier with the tracker's query and present the next
   round.

**Example** – the `## Answer` body of a node asking whether map nodes
belong in git:

```markdown
## Answer

On the files backend, map nodes live under `<project folder>/maps/`, outside the repository.
On the GitHub backend they are issues. Only record maps support a designated repository checkout.

The durable output is the tests, the architecture decision records and
the glossary. The `record-context` skill extracts each one as a node
resolves, so nothing of lasting value leaves with the nodes.
```
