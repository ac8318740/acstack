---
name: writing
description: Read before writing or editing durable artifacts, including decisions, map nodes, handoffs, docs, and pull requests.
---

# Writing

Write durable artifacts so a reader outside the conversation can understand the current answer and act on it.

## Load the shared standard

Read `../../output-styles/ac-writing-style.md` relative to this skill directory before writing your first artifact in a session.
Read `examples.md` beside this skill for examples of applying that standard.

The marked communication block in the output style is the canonical source for both chat and durable prose.
Claude Code loads the output style and its hook extracts that block on user turns.
The pi extension injects the style and extracts the same block.
Read the file even when your host does not inject it; a reference alone does not load its instructions.

## Make the artifact stand alone

- State the current behavior, decision, or requested action before its supporting detail
- Include the context a future reader cannot recover from the conversation
    - Name relevant files, commands, actors, and constraints
    - Explain unfamiliar project terms before relying on them
    - Keep necessary trade-offs, failure conditions, and evidence
- Explain consequential choices where readers encounter them. Lead with the choice and its effect, then give the constraint that tipped the balance and the trade-off. Group supporting facts under the claim they explain
    - If a reasonable alternative would change the outcome, show how. Skip routine conventions unless they prevent a likely misunderstanding
    - Distinguish a documented reason from a proposed justification. If the reason is unknown, say so when it matters. Never invent intent from the code
- Put decision history in a separate section when it helps explain the current answer
- Read `../visual-docs/SKILL.md` for longer explanations or relationships that need a diagram, if you have not read it this session
- Keep the shared standard in its canonical file instead of maintaining copies here

## Review for meaning before mechanics

- Read the opening and headings as an adult with no project context: can they say what is proposed, what each section covers, and what still needs deciding?
- Reject headings that need interpretation; name the actual contents in ordinary words
- Turn separate responsibilities or options into a list; bold labels inside a paragraph do not make it scannable
- Give a design reviewer the guarantees and choices needed for approval; keep validation checklists in implementation records
- Check that terms, identifiers, and links match the source being described
- Read `vocabulary.md` for common simpler alternatives and punctuation conventions
    - Treat word suggestions in context; a technical term or quotation can need the original wording
- Run `~/.acstack/bin/acstack lint-prose <paths>` when available
    - The command warns and never blocks
    - Its sentence, paragraph, passive-voice, and vocabulary checks identify wording to review
    - Review each warning; preserve wording when changing it would lose meaning or accuracy

ACStack uses plain-language techniques from ASD-STE100 (Simplified Technical English). Its licensed dictionary and mandatory length limits are outside this standard.
