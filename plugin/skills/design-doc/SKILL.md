---
name: design-doc
description: Write or review a map's design document, reconcile comments, or check approval locally or over SSH.
---

# Author and review a design doc

Start with what people will be able to do. Let reviewers trace one example from the brief through workflows, architecture, code, and the plan. The map supplies the design and receives the reviewer's answers.

For a new design, find the map and start with the [three-file example](#write-a-small-design-on-the-files-tracker). For an existing draft, [check the design](#check-then-review-in-the-browser) or [reconcile feedback](#reconcile-feedback-and-approve).

## Agree on the design scope

- Before drafting or revising, read [writing](../writing/SKILL.md) and [visual-docs](../visual-docs/SKILL.md) and load the shared writing standard
- Inspect entry points, data owners, and failure handling. Separate verified behavior from proposals and unknowns
- Agree on the outcome, scope, and decisions the review must settle. Keep open choices visible. Never invent behavior to complete a diagram

## Find the map before writing

Run these commands in the target checkout. If Git cannot find the repository, change to the correct checkout. Do not initialize one for the user.

```sh
git rev-parse --show-toplevel
~/.claude/acstack/bin/acstack project-data path
```

Read `project.yaml` in the printed folder. All worktrees share it. Stop on resolution or configuration errors.

- If the file is absent, draft in conversation and ask for `/acstack:setup` before saving. `config set` needs an existing `project.yaml`.
- If `workflow.maps.tracker` is unset, follow [map](../map/SKILL.md) to confirm the tracker first.
- **files**: List `<project folder>/maps/`. Inspect the map with `~/.claude/acstack/bin/acstack node walk --map <name> --full`. Follow the [files tracker](../map/trackers/files.md). Keep maps outside Git.
- **github**: Check `gh` authentication and run `gh label list --search "map:" --json name`. Follow the [GitHub tracker](../map/trackers/github.md) and use [collapsed blocks](map-config.md#github-and-existing-maps) in issue bodies. Never substitute a local copy.

Use the named map or the only map. Ask if several fit. If none exists, use `/acstack:map` to agree on a new one. The CLI uses `node` commands for map operations.

## Write a small design on the files tracker

For a new `book-search` map, save these files under `<project folder>/maps/book-search/`. In an existing map, extend its root and use free node numbers. Never overwrite existing nodes with the example.

`001-search.md` gives the brief and one workflow:

```markdown
---
kind: destination
label: Book search
summary: Readers can find books by title without knowing the author.
design:
  workflows:
    - id: search
      title: Find a book
      summary: Readers see matching titles and authors, or a message if nothing matches.
      example: Jo searches for Dune and sees Dune by Frank Herbert.
      steps:
        - {id: request, title: Search by title, from: reader, to: catalog, via: lookup}
        - id: results
          title: Show matching books
          from: catalog
          to: reader
          summary: The catalog lists matching books.
          mechanism: It keeps books whose titles contain the search text and pairs each title with its author.
          outcome: Jo can tell which author wrote each book.
          exceptions: If no title matches, Jo sees a prompt to try a shorter phrase.
---

Jo can [check the author](#results) before choosing a book.
```

`002-reader.md` names the person who starts the search:

```markdown
---
kind: element
label: Reader
summary: Chooses a book from the search results.
design:
  kind: actor
  alias: reader
  connections:
    - {to: catalog, direction: one-way, label: Searches}
---
```

`003-catalog.md` names the service that answers:

```markdown
---
kind: element
label: Catalog
summary: Finds books whose titles contain the search text.
design:
  kind: service
  alias: catalog
  interfaces: [{id: lookup, name: Search by title}]
  connections:
    - {to: reader, direction: one-way, label: Shows results to}
---
```

Run `~/.claude/acstack/bin/acstack design-doc book-search --check`. Expect a warning about missing work until you [plan the work](#plan-the-work-on-the-map).

The YAML between `---` lines is frontmatter. With `design:`, the title defaults to `label`, status to `open`, and mode to `hitl` (human decision). An element without `answers` points to the sole root. Other node kinds still need normal tracker fields and a `# Title`.

## Describe the components

Give the root `summary` a ten-second explanation of who benefits, what changes, and the main trade-off. Put supporting arguments in the body and success criteria in goals.

Create one open `kind: element` node per component. Use its diagram name as `label`, its responsibility as `summary`, and its Markdown body for detail. Follow [elements.md](elements.md) for roles, aliases, connections, interfaces, and tables. Read [mocks.md](mocks.md) for interfaces the design builds or retains.

An approved (locked) element is a requirement. **Never approve an element on your own.** Report changes first. Only on explicit user instruction, run `~/.claude/acstack/bin/acstack design-review approve-element <map> <id>`. For each mock with several variants, pass `--variant <mock path>=<variant id>` with the user's choice. Tweaks take their defaults.

Editing an approved element's configuration, title, name, summary, or detail invalidates its approval until the user re-approves it. The tracker node stays resolved. Decorative icons and generated diagrams do not affect approval.

## Connect workflows and code to the architecture

Add a root `design.workflows` entry per outcome. Put the concrete case in `example`. The flowchart and architecture walkthrough use the same steps. The viewer does not scan the repository.

For each substantive step, explain the action (`summary`), how it works (`mechanism`), and what changes for the recipient (`outcome`). Use plain text. Include relevant `exceptions`, `alternatives` with trade-offs, and `technicalDetails`. Omit inapplicable fields.

- [Group steps and show parallel work](map-config.md#group-steps-and-show-parallel-work). Check the overview with groups closed, then follow each branch to its next shared result.
- [Explain failure and recovery](map-config.md#explain-failure-and-recovery). Show what the person sees and can do next.
- [Compare before and after](map-config.md#compare-before-and-after). Check both versions independently.
- [Link code and shared requirements](map-config.md#link-code-and-shared-requirements). In `summaries.code`, explain how the affected packages and modules work together.

Always show the full path from the target Git root to every `structure` entry, including unchanged parent directories and packages. Omit unrelated branches. Verify existing paths against the checkout and proposed paths against the design, even in a monorepo.

[Describe each affected module](map-config.md#describe-each-affected-module): responsibility and limits, links to elements and steps, dependencies and reasons, caller contract and failure behavior, then implementation and rationale. Never infer dependencies from a shared step. See the [worked map](../../examples/design-doc/acstack/maps/acstack-design/001-acstack-design-review.md).

## Plan the work on the map

```sh
~/.claude/acstack/bin/acstack node create --map book-search --kind work \
  --title 'Check search results' --label 'Check search results' --mode afk \
  --answers 003 --summary 'Check that Jo can find Dune by title.'
```

- Use `kind: goal` for a distinct outcome. State expected behavior. Use `## Hypothesis` for an assumption to test and `## Done when` for a concrete check.
- Create a `kind: work` node per task. Point `answers` at its goal or element. Add `estimate` in hours when known.
- Only `blocked-by` sets prerequisites. Task numbers show reading order. Leave independent work parallel and update the map as unknowns clear.

## Link pages and find gaps

Use readable labels and link by ID: `[server](#007)`, `[save the answer](#resolve)`, or `[tracker module](#tracker)`. Use node numbers for elements in prose and `answers`, even when the design uses aliases.

Check each handoff. What does the receiver validate? How does the sender know it worked? Who handles invalid input, concurrent edits, or a lost response after a write? What prevents loss or duplication?

### Questions for the reviewer

Elements never appear on the frontier. Questions do. Point `answers` at the responsible element, including for steps or modules. For a connection, choose one endpoint. Questions targeting the root do not target the design.

- Verify factual gaps against source or create `kind: research`, `mode: afk` nodes for agents to settle. Open research blocks approval without a reviewer form.
- For a product choice, explain its impact in the affected summary. Create a `kind: decision`, `mode: hitl` node with proposed behavior and a recommendation. See the [confirmation question](../../examples/design-doc/acstack/maps/acstack-design/020-answer-confirmation.md).
- Omit the `Design question` block for free text. Otherwise give 2–12 unique choices. The viewer adds Other. Quote each highlight exactly once in the target element's prose.

````markdown
<details>
<summary>Design question</summary>

```yaml
choices: [Refresh the preview, Keep the stale preview]
multiple: false  # true for select all that apply
highlights: ["Refreshes the preview after a conflict"]
```
</details>
````

## Required writing checks

Make all three passes before sharing and after every revision. Fix the map so the browser and Markdown agree.

1. **Check the order.** From the title, summary, and first heading, can a newcomer tell who uses the product, what they normally do, and what they get? Lead with ordinary use. Start with an exception only if solving it is the design's purpose. Explain choices where they matter.
2. **Read the titles, labels, and summaries aloud with details closed.** Use short literal names ("Review server"). Explain the action in the summary ("The server rejects answers from an outdated page"). Name the actor, define unfamiliar terms, and replace checklist shorthand with what happens to one person. Distinguish reviewers from users. Specify which device, account, app, or file a limit applies to and what happens if it changes. Avoid repeating questions or goals the viewer already lists.
3. **Follow one example through the design.** Keep the same person, object, and action. Link the promised result in the brief to a step, as in `[check the author](#results)`. Use links in Markdown, never plain summaries.
    - Read consecutive steps aloud. Explain why the next action follows, what changes hands, and what happens on failure.
    - Match component names across diagrams and prose. Connect technical names to the example and explain what the code owns.
    - Trace the result to the component, code, and planned check, then back. Fix missing `elements`, `steps`, or `answers` links without inventing relationships.
    - Close the diagram. Can a newcomer still explain the result and its main limit? Cut competing examples and repeated introductions.

Run the writing skill's prose lint where available. Review warnings in context. Neither lint nor `--check` can judge whether a newcomer understands the decision.

## Check, then review in the browser

```sh
~/.claude/acstack/bin/acstack design-doc <map> --check
~/.claude/acstack/bin/acstack design-doc <map> --markdown /tmp/design-review.md
```

- `--check` only validates. Fix errors at the source and rerun before review. Check the named step's direction and `via` against endpoint interfaces. Unapproved stores and external systems need a `location`. Unapproved interfaces the design builds need mocks for `web`, `mobile`, `desktop`, and `cli` channels.
- Review warnings for missing outcomes, repeated text, unexplained terms, unreferenced components, incomplete mocks, or missing work. Never invent behavior to silence a warning.
- The second command writes a Markdown copy and starts live review. Use a new path to protect existing files. Keep the server running. Use `--port <port>` or `--orientation left-to-right` to change the port or default top-to-bottom layout.
- Open the printed localhost URL. On separate devices, run the printed SSH forwarding command on the browser's device first.
- Local edits rebuild the page. Invalid edits leave the last good version visible. For GitHub, run `~/.claude/acstack/bin/acstack design-review refresh <map>` after each `gh` write and to pick up others' changes.

## Review the design and saved feedback

- Review through the live server. Expand a diagram and select a node. Esc returns to the document. Ctrl+← and Ctrl+→ follow sidebar order or move between full-screen flow or trace steps. Ctrl+Shift+← toggles navigation and Ctrl+Shift+→ toggles review.
- Follow a step to its architecture and code. Read each link as source → verb → target. Compare previous and proposed responsibilities, interfaces, success paths, and failures.
- Open Questions or select an element's question indicator. Saving writes `## Answer` and resolves the node. Change answer appends a dated section. Check the frontier for follow-ups.
- Send to agent finishes pending saves and copies a prompt. Read its `review.json` and revise the map. The server rejects stale writes. The prompt covers only the latest review. Earlier comments still need reconciliation, even after restart.
- Comments never approve a design or authorize implementation.

## Reconcile feedback and approve

Run `~/.claude/acstack/bin/acstack design-review status <map>` for open questions, blockers, warnings, and `pendingFeedback`. Handle every entry, including earlier versions.

1. Read its `reviewPath`. Run `~/.claude/acstack/bin/acstack design-review status <map> --review-file <reviewPath>` for the current revision values.
2. Write JSON with `sourceRevision`, `reviewRevision`, `commentsDigest`, `mapInputsDigest`, and `decisions`. Each decision needs `comments`, `outcome`, and a nonempty `rationale`. Cover each zero-based comment index exactly once. Use `applied`, `retained`, or `needs-human`.
3. Run `~/.claude/acstack/bin/acstack design-review reconcile <map> --review-file <reviewPath> --input <json-file>` per file. Recheck status. Finish `missing` or `stale` records. Ask the user about each `needs-human` choice. Require `pendingFeedback: []` before requesting approval. Element approvals do not settle comments.

Unresolved questions and decisions targeting elements block approval, including research and fog. Settle actionable research and record findings in the elements before resolving it. Never close a node just to clear a gate. Report missing evidence or decisions and label blocked reviews as drafts. Open work shows progress and never blocks approval.

Present the resulting revision. Stop for approval when the plan decides something the user has not, or changes an approved contract or module boundary. Otherwise show the plan and proceed. An implementation request cannot clear blockers or authorize agent approval. Research resolution does not prove runtime safety.

- The user re-approves changed elements and chooses variants for unapproved mocks with several variants. Never choose for them. Approve this version locks every remaining loose element.
- Changed responsibilities, links, goals, workflows, summaries, saved comments, and new, changed, or settled questions and decisions targeting elements reopen review. Work status and code renames alone do not. Keep `id` stable when changing `name`.
- Leave `workflow.design_review` unchanged. It controls the separate frontend design pass. `/acstack:archive` removes the map's reviews from `<project folder>/design-reviews/<map>/`.
