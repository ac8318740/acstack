---
name: design-doc
description: Write or review a map's design document, reconcile comments, or check approval locally or over SSH.
---

# Author and review a design doc

Start with what people will be able to do. Let reviewers trace it from the brief through architecture, workflows, code, and the implementation plan. The map supplies the whole design and receives the reviewer's answers.

For a new design, find the map and start with the [three-file example](#write-a-small-design-on-the-files-tracker). For an existing draft, [check the design](#check-then-review-in-the-browser) or [reconcile feedback](#reconcile-feedback-and-approve).

## Agree on the design scope

- Before drafting or revising, read the [writing](../writing/SKILL.md) and [visual-docs](../visual-docs/SKILL.md) skills and load the shared writing standard
- Inspect entry points, data owners, and failure handling. Distinguish verified behavior from proposals and unknowns
- Agree on the outcome, scope, and decisions the review must settle. Keep open choices visible. Never invent behavior to complete a diagram

## Find the map before writing

Run these commands inside the target Git checkout. If Git cannot find the repository, change to the correct checkout. Do not initialize a repository for the user.

```sh
git rev-parse --show-toplevel
~/.claude/acstack/bin/acstack project-data path
```

Read `project.yaml` in the printed folder. All worktrees share that folder. Stop on resolution or configuration errors.

- If the file is absent, draft in conversation and ask for `/acstack:setup` before saving. `config set` needs an existing `project.yaml`.
- If `workflow.maps.tracker` is unset, follow [map](../map/SKILL.md) to confirm the tracker first.

- **files**: List `<project folder>/maps/`. Inspect the chosen map with `~/.claude/acstack/bin/acstack node walk --map <name> --full`. Use the [files tracker](../map/trackers/files.md) and the example below. Keep map files outside Git.
- **github**: Check `gh` authentication and run `gh label list --search "map:" --json name`. Follow the [GitHub tracker](../map/trackers/github.md) for issue headers, labels, links, and writes. Use [collapsed blocks](map-config.md#github-and-existing-maps) in issue bodies. Never create a local copy as a substitute.

Use the named map or the only map. Ask if several fit. If none exists, use `/acstack:map` to agree on a new one. This is a skill. The CLI uses `node` commands for map operations.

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

## Write for a first-time reviewer

Answer one question at each level. Give readers enough to stop there: the conclusion, how it works, its main limits, and any open choice. Aim for a ten-second summary.

| Page | Reader's question | What to write |
| --- | --- | --- |
| Design brief | What changes, who benefits, and what must we decide? | Give a nontechnical executive the whole proposal and its main trade-off in the root `summary`. Use everyday words and a concrete example. Put supporting arguments in the body and success criteria in goal nodes. |
| Architecture | Who owns each result? | Give each element a responsibility a product lead can understand. Link to interfaces, technology, tables, and mocks for detail. |
| Flows | What happens in practice? | Walk an operations lead through a real case. Name each actor, action, handoff, and result in time order. |
| Code structure | Where does the system enforce the promise? | Give an engineering lead the relevant packages and directories. Connect modules to elements, steps, and constraints. |
| Plan | What can we start, and what must wait? | Give implementers the tasks, goals, dependencies, and open decisions on the map. |

## Describe the components

- Create one node per design element with `kind: element`
    - Its `label` is the name the diagram draws
    - Its `summary` is the element's standalone responsibility, not a code fragment or a list of implementation steps
    - Put supporting detail in the Markdown body. Use `design.kind` for the role, `alias` for a stable reference, and `connections` for actions between elements
- Approving the design approves every element, and an approved element is a requirement
    - The CLI's warnings and status call an approved element `locked` and an unapproved one `loose`; the viewer shows neither
    - Create elements open
    - **Never lock or approve an element on your own.** Do it only on the user's explicit instruction in conversation, after reporting what changed, with `~/.claude/acstack/bin/acstack design-review approve-element <map> <id>`
    - When the element has a mock with several variants, add `--variant <mock path>=<variant id>` for each, naming the variant the user chose (for example "approve variant 2"); its tweaks take their defaults
    - Otherwise only the user approves, by approving the design; there is no per-element lock in the viewer
    - Editing an approved element's config, title, name, summary, or detail changes its approval digest. The element stops being a requirement and shows "Changed since approval" with Re-approve. The generated diagram and decorative icon do not affect approval
    - The tracker node stays resolved; the digest alone marks the element as changed until the user re-approves it
- Elements never appear on the frontier. Questions about them do
- See [elements.md](elements.md) for roles, connections, interfaces, and tables. Read [mocks.md](mocks.md) for interfaces this design builds or retains

## Connect workflows and code to the architecture

Extend the root's `design` with one `workflows` entry per outcome. Put the concrete case in `example`. The same steps drive the flowchart and the walkthrough on Architecture. The viewer does not scan the repository to fill gaps.

For each substantive step, explain the action (`summary`), how it works (`mechanism`), and what changes for the recipient (`outcome`). Use plain text. Include relevant failures and recovery in `exceptions`, other choices and their trade-offs in `alternatives`, and implementation specifics in `technicalDetails`. Omit inapplicable fields. Never invent details to fill them.

- [Group steps and show parallel work](map-config.md#group-steps-and-show-parallel-work). Read the overview with groups closed, then check each branch through its next shared result.
- [Explain failure and recovery](map-config.md#explain-failure-and-recovery). Show what the person sees and what they can do next.
- [Compare before and after](map-config.md#compare-before-and-after). Check both versions independently.
- [Link code and shared requirements](map-config.md#link-code-and-shared-requirements). Trace each changed module back to the outcome it supports.

For every code design, write a short overview in `summaries.code`. Explain how the affected packages and modules work together.

Always show the full path from the target repository root to every entry in `structure`. Include all parent directories and packages, even when nothing changes. Omit unrelated branches. In a monorepo, start at the Git root even if the design covers only one package.

Then [describe each affected module](map-config.md#describe-each-affected-module) in this order:

1. State its responsibility, where that responsibility ends, and the rules it must preserve.
2. Show its role through links to the relevant elements and workflow steps. Name the other modules it needs and why. Never invent links or infer dependencies from a shared step.
3. Give the caller's contract, including which interfaces exist today, possible results, and failure behavior. Then explain the implementation and why it fits.

Include every applicable detail. Check existing behavior against the code, mark proposals explicitly, and raise unresolved choices on the map.

For a larger example, follow `answer` to `resolve` in the [worked map](../../examples/design-doc/acstack/maps/acstack-design/001-acstack-design-review.md), then to the [server](../../examples/design-doc/acstack/maps/acstack-design/007-review-command-and-server.md) and `design-map.ts`.

## Plan the work on the map

The Plan orders work by dependency. Task numbers give a reading order. Only a dependency makes one task wait for another.

For example, on the files tracker, add a check for the catalog (`003`) to the small design:

```sh
~/.claude/acstack/bin/acstack node create --map book-search --kind work \
  --title 'Check search results' --label 'Check search results' --mode afk \
  --answers 003 --summary 'Check that Jo can find Dune by title.'
```

- Use `kind: goal` for a distinct outcome. Name what people can do and put the expected behavior in the summary. Skip goals that repeat the brief
    - Use `## Hypothesis` only for an assumption that needs testing. Use `## Done when` for a concrete check. The reader sees these as "Why this matters" and "How to verify it". Progress comes from the work beneath each goal
- Create a `kind: work` node for each task. Point `answers:` at the element or goal it delivers
- List only real prerequisites in `blocked-by`. Leave independent tasks parallel
    - In the worked map, preparing steps and deciding how to group tasks can proceed together. [Checking both views](../../examples/design-doc/acstack/maps/acstack-design/021-check-both-views.md) waits for both implementations
- Add `estimate` in hours when you can judge effort. The critical path marks the longest chain of outstanding dependencies
- A decision or research node that blocks work shows in the Plan as still to decide, and a fog node as not yet clear
- Update the map as fog clears; the Plan renumbers itself

## Link pages and find gaps

- Give each node a readable label. Link by ID: `[server](#007)`, `[save the answer](#resolve)`, or `[tracker module](#tracker)`. Use node numbers for elements in prose and `answers`, even when the design uses aliases
- Trace each promise from the brief through the responsible elements, steps, and code. At each handoff, what does the sender provide, what does the receiver check, and how does the sender know it worked?
- What happens if input is invalid, someone else acts first, or a connection fails after a write? Who notices, retries, or repairs it? What prevents loss or duplication?
- Check factual gaps against the source or create `kind: research`, `mode: afk` nodes. For a product choice, state the impact in the affected summary and create a `kind: decision`, `mode: hitl` node

### Questions for the reviewer

Point `answers:` at the responsible element, even for a question about a step or module. The [confirmation question](../../examples/design-doc/acstack/maps/acstack-design/020-answer-confirmation.md) targets the browser because the choice changes what the reviewer sees after a save.

- A hitl question that targets an element shows beside it in the viewer
- Agents settle `afk` research on the map. The viewer lists open research targeting an element as an approval blocker without a reviewer answer form
- Work nodes show progress only. Each element lists the work that answers it and shows a live progress badge
- Questions answering the root do not target the design
- For a connection, target one of its endpoints
- State the proposed behavior and your recommendation in the body; do not ask for judgment without showing what the reviewer would accept
- Choose the answer format in an optional `Design question` block; omit it for free text:

````markdown
<details>
<summary>Design question</summary>

```yaml
choices: [Refresh the preview, Keep the stale preview]  # 2–12 unique labels; the viewer adds Other
multiple: false                                         # true for select all that apply
highlights: ["Refreshes the preview after a conflict"]  # passages quoted from the target element's prose
```
</details>
````

- Each highlight must appear exactly once in the target element's prose; quote a longer passage when it repeats

## Required writing checks

Make all three passes before sharing a draft and after every revision. Fix the map itself so the browser and Markdown copy agree.

1. **Check the order.** Read just the title, summary, and first heading. Can a newcomer say who the product is for, what they normally do, and what result they get?
    - Walk through ordinary use before exceptions, recovery, or implementation. Lead with an exception only if solving it is the purpose of the design.
    - Explain choices where they affect the reader's understanding. Never promote an edge case to the opening just because it is the only unresolved decision.
2. **Explain the design in plain language.** Read the titles, labels, and summaries with details closed.
    - Use short, literal titles and labels ("Review server"). Put the explanation in the summary ("The server rejects answers from an outdated page").
    - Name the person or system taking each action. Read the summary aloud. If it sounds like a checklist, explain what happens to one person and why it matters.
    - Define unfamiliar terms on first use. Replace internal shorthand with what the reviewer sees, including what can go wrong and what each choice would change.
    - Check every "you", "here", and "this". Distinguish the person reviewing the proposal from the person using the product. Name the app, device, account, or file a limit applies to and what happens if it changes.
    - The viewer lists open questions and goals. Explain the trade-off once, without repeating the question.
3. **Follow one example through the design.** Pick a result the brief promises. Start with what someone does and end with what they see. Keep the same person, object, and action as you explain how it works.
    - In the brief, link the words that describe the result to the relevant workflow or step. Use `[the checkmark survives a reload](#restore-task)` rather than "Learn more". Use real IDs from this map in Markdown fields, never in plain summaries.
    - Read consecutive steps aloud. The result of one should explain why the next happens. Name who acts, what changes, and what the next person or component receives. Explain the consequence of failure where it happens.
    - Use the same component names on the diagram and in prose. Introduce a technical name by connecting it to the example: "The task list shows a checkmark when `tasks.finished` is true." Explain what the code owns rather than repeating its path.
    - Check the links in both directions. From the result, find the step, responsible component, code, and planned check where they exist. From the check, can a reader tell which promise would break? Fix missing links in `elements`, `steps`, or `answers` at the source. Never invent a connection to complete the chain.
    - Close the diagram. Can a newcomer still explain the result and its main limit? Cut repeated introductions and competing examples.

Run the writing skill's prose lint where available. Review warnings in context. Neither lint nor `--check` can tell you whether a newcomer could explain the decision.

## Check, then review in the browser

```sh
~/.claude/acstack/bin/acstack design-doc <map> --check
~/.claude/acstack/bin/acstack design-doc <map> --markdown /tmp/design-review.md
```

- `--check` only validates the design and prints warnings. The second command writes a Markdown copy and starts the live review server
- The build fails on contradictions:
    - an element without design settings, `design` on the wrong node kind, or frontmatter and a collapsed design block on the same node
    - an unknown, out-of-scope, or self connection, or the same connection declared twice
    - a containment cycle, or a connection between an ancestor and its descendant
    - an element with no connection or parent, unless it is the only element
    - a concern, highlight, flow step, or prose link that names nothing on the map
    - duplicate or reserved page IDs, or a workflow step missing its directed connection or named interface
    - a code entry with a broken parent, path, or link
    - `tables` on an element that is not a store, a duplicate table or column, or a `references` value that names no column
    - a mock file that is missing or outside its element folder, an unknown OpenDesigner design or page, or a fixture over 20 KB or not matching its schema
    - an element changed since the user approved it, until it is re-approved
- `--check` also fails on missing clarity on a loose element (a locked one only warns):
    - a store or external system without a `location`
    - an element this design builds with a `web`, `mobile`, `desktop`, or `cli` channel and no mock
- It warns on oddities:
    - a fog element, a locked element inside a loose one, or an open question on a locked element
    - a loose element's mock with fewer than two variants
    - a locked element with only illustrative mocks
    - inline HTML while OpenDesigner is installed
    - a mock file over 5 MB
    - a store with neither `tables` nor a mock of its structure
    - a design with neither workflows nor flows, or a map with no work nodes
    - a reader-facing node whose label is only digits or repeats its id
    - a prose link to a node no page shows, such as a settled decision, which reads as plain text
    - more than seven elements at the top level
- For a workflow error, find the named step. Check the connection direction and `via` against the listed endpoint interfaces. Fix the source and rerun `--check` before asking for review
- Review clarity warnings about repeated text, unexplained terms, missing outcomes, or unreferenced components. Fix unclear prose and missing links without inventing behavior
- Keep the command running while the reviewer works
- The open page updates live: the server watches the map folder, element folders, and fixtures, and pushes each rebuild
    - Selection, the diagram's viewport, drafts, and open modals stay; mock frames reload with their scroll and state
    - On the GitHub tracker, run `~/.claude/acstack/bin/acstack design-review refresh <map>` after each `gh` write; edits by other people show on a manual refresh
    - A contradiction mid-edit keeps the last good page and shows why it stopped updating
- Open the printed localhost URL when the browser and agent share a device
- On separate devices, run the printed SSH forwarding command from the browser's device, then open the localhost URL
- Options: `--port <port>` selects another review port; `--orientation left-to-right` switches the default `top-to-bottom` flow
- The Markdown companion derives from the same nodes; use a new path to protect existing files
- The tracker comes from `workflow.maps.tracker`; GitHub maps need `gh` authenticated against the repo

## Review the design and saved feedback

- Review through the running server rather than an exported HTML file
- Read each diagram with its explanation. Select Expand diagram to fill the window. Select a node, then Exit full screen to read about that node
    - Ctrl+← and Ctrl+→ move through pages in sidebar order. In a full-screen flow or architecture trace, they move between steps. Esc returns to the document.
    - Ctrl+Shift+← toggles navigation and Ctrl+Shift+→ toggles review.
- Check every file tree path against the repository root from `git rev-parse --show-toplevel`. Verify existing paths against the checkout and proposed paths against the design. Restore any missing parents before review.
- Follow a step to its architecture and code. Check success and failure paths. Compare previous and proposed responsibilities, interfaces, and links
- Read every relationship aloud as source → verb → target
- Open Questions or select a question indicator on the affected element
- Saving an answer writes `## Answer` on the question node and resolves it through the tracker
    - Pick up follow-ups at your next frontier recompute
- An element changed since approval shows Re-approve in its Architecture section and in the approval blockers
- Answered questions stay under Answered with the answer; Change answer appends a dated `## Answer (changed YYYY-MM-DD)` section on the node, so its history stays readable
- Choose Send to agent to finish pending saves and copy the feedback prompt
- Read the prompt's `review.json` file, resolve each comment against the map, and revise element nodes
- Comments do not approve a design or authorize implementation
- A design change moves new comments to the new revision; comments on the earlier one stay listed in Comments, tagged with the change (for example, "On an earlier version, before App changed"), and still need reconciling, even after a restart. The handoff prompt names only the latest review; `design-review status` lists earlier ones under `pendingFeedback`
- The page refuses writes made against a design it no longer shows

## Reconcile feedback and approve

- Read `~/.claude/acstack/bin/acstack design-review status <map>` for the exact revision tuple, open questions, `blockers`, `pendingFeedback`, and warnings
- `pendingFeedback` lists every feedback file still blocking approval, including older versions
    - `missing`: the agent has not recorded how it handled this file's comments
    - `stale`: the design, map inputs, or comments changed after that record
    - `needs-human`: a recorded decision needs the reviewer's answer
- For each entry, read its `reviewPath` and run `~/.claude/acstack/bin/acstack design-review status <map> --review-file <reviewPath>` for that file's current tuple
- Write reconciliation input with `sourceRevision`, `reviewRevision`, `commentsDigest`, and `mapInputsDigest`
- Add a `decisions` array with `comments`, `outcome`, and a nonempty `rationale` in each decision
    - Reference each zero-based comment index exactly once
    - Choose `applied`, `retained`, or `needs-human`; `needs-human` keeps approval blocked
- Run `~/.claude/acstack/bin/acstack design-review reconcile <map> --review-file <reviewPath> --input <json-file>` for each file
- Check status again before asking the user to approve
    - Finish every `missing` or `stale` entry; handling only the newest feedback leaves older comments blocking approval
    - Ask the user the specific question for any `needs-human` entry; do not mark it settled yourself
    - Require `pendingFeedback: []` before asking for final approval; element approvals do not settle comments
- Unresolved question and decision nodes targeting an element block approval, including afk research and fog. Zero human questions does not mean ready for approval
    - Work nodes never block approval: open work is the plan, shown as progress on its element
    - Settle actionable afk research before requesting approval. Record findings in the affected elements before resolving it; never close a node merely to clear the gate
    - Report missing decisions or unavailable evidence when blocked. Label an unapprovable review as a draft
    - Present the resulting revision for approval after research. A request to implement does not remove blockers or authorize agent approval; research resolution does not prove runtime safety
- Changed elements block approval; the blocker list offers Re-approve for each
- Approval also waits while a loose element has a mock with several variants
    - The user chooses one by locking the element while that variant is on screen; never choose for them
- The user chooses Approve this version; approval locks every loose element
    - While anything blocks approval, the viewer lists each blocker and links to its element (and answer form for a reviewer question)
- Stop for the user's approval only when the plan decides something the user has not, or changes an element's contract or module boundary; otherwise show the plan in the design doc and proceed
- Changes to responsibilities, links, goals, workflows, or summaries reopen review. So do saved comments and new, changed, or settled questions and decisions targeting an element
    - Renaming a code entry alone preserves approval. Keep its `id` and change only `name`
    - Creating, claiming, or resolving work nodes never reopens it
- Keep `workflow.design_review` unchanged; it controls the separate frontend design pass
- Canonical reviews live in `<project folder>/design-reviews/<map>/` and belong to their map; `/acstack:archive` removes them with the map
