---
name: design-doc
description: Author a design doc on a map and review it through a live local or SSH connection that saves comments for the agent and answers back to the map.
---

# Author and review a design doc

A design doc is drawn from a map, and the map is the only source. The browser shows it as a document beside a live diagram, in five linked tabs. Each tab is written for a different reader, so write each part for its reader:

| Tab | What the reader learns | Written from |
| --- | --- | --- |
| Overview | What changes and why it matters, for someone with no technical background | The root node's prose and the goal nodes |
| Architecture | The end state: each part, where its data lives, its tables and columns, and the technology it uses | Element nodes |
| Workflow | A worked example of how information moves through the parts, step by step | `flows:` in the root's Design doc block |
| Plan | The numbered tasks to done, the critical path, and what is still undecided | Work, decision, and research nodes |
| Review | Questions to answer, comments, and what still blocks approval | Question nodes and saved feedback |

Every part, step, task, and question is a link, and each lists what links back to it, so the reader moves from a part to the steps that use it and the tasks that build it. A map change updates every tab while the page is open.

```mermaid
flowchart LR
    A[Agree on the design scope] --> B[Write element nodes on the map]
    B --> C[Check, then review in the browser]
    C -->|contradiction| B
    C --> D[Reviewer comments and answers]
    D --> E[Reconcile comments]
    D -->|answers resolve question nodes| F[Pick up follow-ups at the next frontier]
    F --> B
    E -->|revise| B
    E -->|ready| G[Approve the exact revision]
    G --> H[Implement, then archive the map with its reviews]
```

## Agree on the design scope

- Read the writing and visual-docs skills before authoring prose
- Inspect the source to establish current responsibilities
- Ask the user about unresolved product decisions before inventing behavior
- Distinguish existing behavior from proposed changes throughout the document
- Use `examples/design-doc/acstack/maps/acstack-design/` as the worked example

## Write the Overview for a reader with no technical background

The root node's title, summary, and body are the executive write-up. A chief executive should understand it on one read and be able to repeat its point.

- Open with a ten-second synthesis: what changes, who notices, what it costs or risks, and what needs deciding
- Use the reader's words, not the system's; name no tables, packages, or internal components
- Be concrete: numbers, names, and one short example beat adjectives ("a reviewer approves in one click instead of three emails")
- State limits and trade-offs directly; remove rhetorical framing and "X, not Y" contrast formulas
- Link to detail instead of explaining it: `[the review page](#008)` opens that part in Architecture
- Leave the step-by-step journey to the Workflow tab and the implementation detail to Architecture
- The Overview also shows the map's goal nodes as "what success looks like"; `/acstack:map` charts them

## Write element nodes on the map

A design doc belongs to one map. Use `/acstack:map` to chart it if none exists.

- Create one node per design element with `kind: element`
    - Its `label` is the name the diagram draws
    - Its `summary` is the element's standalone responsibility, not a code fragment or a list of implementation steps
    - Its body prose is the element's detail; the config block below holds its structure
- Approving the design approves every element, and an approved element is a requirement
    - The CLI's warnings and status call an approved element `locked` and an unapproved one `loose`; the viewer shows neither
    - Create elements open
    - **Never lock or approve an element on your own.** Do it only on the user's explicit instruction in conversation, after reporting what changed, with `~/.claude/acstack/bin/acstack design-review approve-element <map> <id>`
    - When the element has a mock with several variants, add `--variant <mock path>=<variant id>` for each, naming the variant the user chose (for example "approve variant 2"); its tweaks take their defaults
    - Otherwise only the user approves, by approving the design; there is no per-element lock in the viewer
    - You may edit an approved element. Approval records a digest of each element's config, title, name, summary, and detail (not the generated diagram block), so an edit unapproves the element: it shows "Changed since approval" with Re-approve and stops being a requirement
    - The tracker node stays resolved; the digest alone marks the element as changed until the user re-approves it
- Elements never appear on the frontier. Questions about them do
- Write each element for a newcomer who still needs enough detail to build it
    - Start with plain words, then give the technical names they will meet in the code
- Put the element's config in one collapsed block, so the node stays readable on GitHub:

````markdown
<details>
<summary>Design element</summary>

```yaml
kind: component        # actor | component | store | external-system
parent: "003"          # optional: the element that contains this one
channels: [cli, web]   # optional
location: PostgreSQL on Supabase  # required on a store or external system
tech: [React 19, zod]  # optional: platforms, packages, and libraries this element uses
change: added          # optional: added | changed | removed, against the current system
tables:                # optional, stores only: the database tables this store holds
    - name: orders
      summary: One row per checkout
      columns:
          - {name: id, type: uuid, key: primary}
          - {name: customer_id, type: uuid, references: customers.id}
          - {name: status, type: text, notes: "pending, paid, or shipped"}
          - {name: shipped_at, type: timestamptz, nullable: true}
connections:           # each connection declared once, on the acting element
    - to: "007"
      direction: one-way # one-way | bidirectional
      label: Reads design source
```
</details>
````

- Choose `kind` from `actor`, `component`, `store`, or `external-system`
    - An actor participates from outside the system, such as a person or an external autonomous agent
    - An agent built into the system is a component
- Give every `store` and `external-system` a `location` naming its technology and where it lives (for example "PostgreSQL on Supabase" or "Stripe API")
- List the platforms, packages, and libraries an element uses in `tech`; Architecture collects them into a stack table
- Describe a database store's tables in `tables`
    - Each column needs a `name` and `type`; add `key: primary`, `nullable: true`, `references: <table>.<column>`, and `notes` where they help
    - Table names are unique across the design, so a `references` value names one column; `--check` fails on one that names nothing
- Keep the top level to seven elements or fewer; nest related elements under a parent
- Name elements and connections with plain, specific words the reviewer already uses, such as "Order files" rather than "Persistence layer"
    - To show a sequence, start connection labels with step numbers: `1. Sends the order`
- Mark changes to an existing system with `change: added`, `changed`, or `removed`
    - The viewer then offers Changes, Before, and After views; Before fades added elements and After fades removed ones
    - Use markers for refactors and extensions, so the reviewer sees what moves; a new system needs none
- Use `parent` only for genuine containment, not dependencies or shared concerns
    - Each component represents one entity, shown as either a collapsed card or an expanded container, never both
    - Let nesting express containment without a duplicate "Contains" arrow
    - Never connect an ancestor and its descendant; nesting already expresses containment
    - Show interactions between the responsible components rather than between a container and its contents
- Declare each connection once, on the element that acts
    - Read every arrow as source → verb → target: `Checkout CLI → Reads → Order files`
    - Reading files points from the reader to the store, not along the returned data
    - Use a second connection, declared on the other element, when the opposite action needs a different label
    - Use `bidirectional` only when the same label describes both directions
- Use `channels` for software interfaces: `web`, `mobile`, `desktop`, `cli`, `agent`, `email`, `sms`, and `voice`
    - Put interface labels on the software that provides them, not on an actor that uses them
- Reference elements by node id. Quote ids so YAML keeps them as text
- Keep peer elements at comparable levels of abstraction, and model only real entities
- Put supporting explanations under nested, literal Markdown headings that name their contents
    - Each level summarizes its children; keep the opening synthesis before the first heading so it stays visible
    - The viewer folds H1-H6 sections through the next same-level or higher-level heading; skipped levels nest under the nearest parent
- Element and root prose support Markdown, GFM tables, fenced Mermaid diagrams, and nested `<details>` sections
    - Leave blank lines around Markdown inside HTML disclosure sections
    - Mermaid renders offline in an isolated frame; scripts and unsafe HTML are stripped

### Mocks on an element

Give an element concrete mocks, flows, and sample data under `mocks:` in its config block. Every element with a `web`, `mobile`, `desktop`, or `cli` channel needs one; `--check` fails without it. Read [mocks.md](mocks.md) for the entry kinds, file rules, and what to mock for each kind of element.

### Design-wide config on the root

The root's title and summary name the design, and its body is the Overview. Put worked examples and cross-element requirements in a `Design doc` block:

````markdown
<details>
<summary>Design doc</summary>

```yaml
flows:
    - id: checkout
      name: A customer places an order
      example: Priya buys two mugs and pays by card.
      steps:
          - title: Priya presses Pay
            elements: ["002", "004"]   # who acts; the diagram lights them and the arrow between them
            data: Cart with 2 mugs, total £24
          - title: The checkout service records the order
            elements: ["004", "005"]
            steps:                     # optional detail, up to three levels deep
                - title: Inserts a pending row in orders
                  elements: ["005"]
concerns:
    - id: offline-review
      name: Offline review
      elements: ["007", "008"]
      requirement: Reviewers can inspect the design without uploading project details.
      response: The server embeds validated graph data with bundled browser assets.
```
</details>
````

- Name at least two affected elements per concern
- Keep kind, concern, and channel separate: what an entity is, what requirement spans entities, and how interactions occur

### Workflow: a worked example

Each flow walks one concrete case through the design, so the reader sees every hand-off.

- Make `example` a real case with names and values, not a category ("Priya buys two mugs", not "a user makes a purchase")
- Give each step a plain `title` that names who does what, the `elements` that act, and the `data` that moves
- Keep the top level to the steps a newcomer needs; nest the mechanics under `steps`
- Steps are numbered by position, so link to one as `#<flow>.<n>`, for example `[payment](#checkout.2)`
- Add a flow for each journey a reviewer would ask about; one good flow beats three thin ones

## Plan the work on the map

The Plan tab lists the map's work nodes in dependency order, numbered from the first to start to the last. An approved design should leave a plan an implementer can start on: every task named, ordered, and tied to the part it builds.

- Create a `kind: work` node for each task, answering the element or goal it delivers
- Record order with `blocked-by`, and give each node an `estimate` in hours when you can; the Plan marks the critical path and sums the hours left
- A decision or research node that blocks work shows in the Plan as still to decide, and a fog node as not yet clear
- Update the map as fog clears; the Plan renumbers itself

## Link between tabs

- Link to any map node with its id, `[text](#007)`, and to a workflow step with its id, `[text](#checkout.2)`
- The viewer opens the tab that owns the target: an element in Architecture, a step in Workflow, a task in Plan, a goal in Overview, a question in Review
- Backlinks are automatic: an element lists the steps that name it, the tasks that answer it, and its questions
- `--check` fails on a link to nothing
- Readers see labels, never node ids; the Plan alone shows an id, beside the label. So give every node a label a reader understands, and write link text that reads well on its own

### Questions for the reviewer

A question targets an element when its `answers:` parent is that element node.

- A hitl question that targets an element shows beside it in the viewer
- Agent work (afk), including research, is settled on the map; the viewer lists it as an approval blocker, without a reviewer answer form
- Implementation work is a `kind: work` node that answers its element
    - Each element shows a badge for its work (To do, In progress, Done, or Blocked, with a done count), and its Architecture section lists the items; both update live
    - Work is progress only; see the gate rules below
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

## Check, then review in the browser

```sh
~/.claude/acstack/bin/acstack design-doc <map> --check
~/.claude/acstack/bin/acstack design-doc <map> --markdown /tmp/design-review.md
```

- `--check` validates the design and prints warnings without serving it
- The build fails on contradictions:
    - an element without a config block, or a config block on another kind
    - an unknown, out-of-scope, or self connection, or the same connection declared twice
    - a containment cycle, or a connection between an ancestor and its descendant
    - an element with no connection or parent, unless it is the only element
    - a concern, highlight, flow step, or prose link that names nothing on the map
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
    - a design with no flows, or a map with no work nodes
    - a reader-facing node whose label is only digits or repeats its id
    - a prose link to a node no tab shows, such as a settled decision, which reads as plain text
    - more than seven elements at the top level
- Fix contradictions before asking the user to review
- Keep the command running while the reviewer works
- The open page updates live: the server watches the map folder, element folders, and fixtures, and pushes each rebuild
    - The tab, the split, selection, the diagram's viewport, drafts, and open modals stay; mock frames reload with their scroll and state
    - On the GitHub tracker, run `~/.claude/acstack/bin/acstack design-review refresh <map>` after each `gh` write; edits by other people show on a manual refresh
    - A contradiction mid-edit keeps the last good page and shows why it stopped updating
- Open the printed localhost URL when the browser and agent share a device
- On separate devices, run the printed SSH forwarding command from the browser's device, then open the localhost URL
- Options: `--port <port>` selects another review port; `--orientation left-to-right` switches the default `top-to-bottom` flow
- The Markdown companion derives from the same nodes; use a new path to protect existing files
- The tracker comes from `workflow.maps.tracker`; GitHub maps need `gh` authenticated against the repo

## Review the design and saved feedback

- Review through the running server rather than an exported HTML file
- The reading pane and the diagram share the screen; drag the divider, or press Ctrl+Shift+→ to widen the pane and Ctrl+Shift+← to widen the diagram. The steps are full pane, three quarters pane, half, three quarters diagram, and full diagram
- Ctrl+← and Ctrl+→ move to the previous and next tab from anywhere outside a text field
- Select a card to see that element's relations in the current tab; Architecture holds its responsibilities, tables, technology, mocks, and questions
- Read every relationship aloud as source → verb → target
- Answer questions inline in Architecture or in the Review tab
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
- Approval holds for the exact revision: an edit to the design doc, a saved comment, or a new, changed, or settled question or decision node targeting an element reopens the gate
    - Creating, claiming, or resolving work nodes never reopens it
- Keep `workflow.design_review` unchanged; it controls the separate frontend design pass
- Canonical reviews live in `<project folder>/design-reviews/<map>/` and belong to their map; `/acstack:archive` removes them with the map
