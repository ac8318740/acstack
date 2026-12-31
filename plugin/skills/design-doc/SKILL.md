---
name: design-doc
description: Write or review a map's design document, reconcile comments, or check approval locally or over SSH.
---

# Author and review a design doc

Start with what people will be able to do. Let reviewers trace one example from the Overview through workflows, architecture, code, and the plan. The map supplies the design and receives the reviewer's answers.

For a new design, find the map and start with the [three-file example](map-config.md#write-a-small-design-on-the-files-tracker). For an existing draft, [check the design](#check-then-review-in-the-browser) or [reconcile feedback](#reconcile-feedback-and-approve). For a record map, go to [Write and review a record map](#write-and-review-a-record-map).

## Agree on the design scope

- Before drafting or revising, read [writing](../writing/SKILL.md) and [visual-docs](../visual-docs/SKILL.md) and load the shared writing standard
- Inspect entry points, data owners, and failure handling. Separate verified behavior from proposals and unknowns
- Agree on the outcome, scope, and decisions the review must settle. Keep open choices visible. Never invent behavior to complete a diagram

## Write and review a record map

For new maps and maps with a `records/` directory, use `~/.acstack/bin/acstack maps <name> --input -` and the requests in `docs/workflows.md`. Skip only the tracker, YAML, and command instructions in the legacy sections below. Their content rules still apply: the first two paragraphs of [Write the Overview](#write-the-overview), the handoff questions in [Link pages and find gaps](#link-pages-and-find-gaps), and the [Required writing checks](#required-writing-checks).

Write `design` records, one `view` per page. Omit unaffected pages. Carry one example through the design. [Write each record for a reviewer](../map/SKILL.md#write-each-record-for-a-reviewer): put the takeaway in `summary` and the reasoning in `body`. Use these prompts when they explain a choice, never as required headings:

| Page (`view`) | Write | A reviewer can |
| --- | --- | --- |
| Overview (`overview`) | One record: today's problem, the change, who benefits, the main cost, what is excluded | Say what they are approving after reading only this |
| Flows (`flow`, `step`) | One `flow` with its `example`. Two to nine `step` records with `home` set to the flow, `after` for order, `from` and `to` naming components, what it `carries`, the `outcome`, and `exceptions` on each step that can fail. Explain why the action happens then, what users see, and how they recover | Follow the story from step titles alone, including one failure |
| UI mocks (`mock`) | One record per preview, with a `path` naming a standalone HTML file and a `summary` saying what to try. Link it from the flow or the specific step it illustrates | Try the interaction before approving it |
| Architecture (`architecture`) | One record per component: `role` (`person`, `application`, `component`, `store`, `external-system`), its responsibility in `summary`, and `connections` with a verb-led `label`. Put a part inside its application with `home`. Why does this part own the rule? What happens if it is unavailable? | Say which part owns each rule and where it runs |
| Code structure (`code`) | One record per affected module: full `path`, responsibility in a one-line `summary` (the page lists it beside the path; a `path` ending in `/` describes a folder), `interfaces` with their `results`, `failures`, and `references` to the components and steps it serves. Explain why the logic belongs here, which callers rely on it, and what a non-obvious name distinguishes | Say which file owns each rule without opening it |

- Give an `application` its `platform` and `technology`, and an `external-system` its `platform` (who provides it). Give a `store` all three plus `place`, and lay out its `tables` (columns with `type`, `key`, `references`) or `objects` (`path`, `format`, `holds`). Explain what must persist, for how long, and who can read or change it. Say why this location and this technology fit those needs, including any trade-off. Hosting alone does not establish access
- Declare a connection once, on the component that acts. Its reverse is a second connection. Nesting already connects a part to its application
- Mark what differs from today with `change` (`added`, `changed`, `removed`). For `changed`, say in `before` what it does today
- Name every record that has a `change` in the `implements` of the task that makes the change. A task that names its whole or one of its parts does not count
- Use `references` for secondary links and `variants` for alternatives. Put an open choice in a `question` with `affects`. Never invent behavior to pass the check

### Make each decision stand alone

Ask one question in the user's words (`title`). Give a concrete scenario in `summary`, such as reconnecting after 6 of 10 export batches. Can a reviewer understand the choice in 10 to 15 seconds without following a link?

- `body`: Compare the choices in that same scenario. Use a short Markdown table (Option | What the user experiences) or short bullets. For an open question, explain what the answer changes. If justified, end with **Recommendation:** followed by the choice and reason. Never prefill an answer.
- When sequence matters, start `body` with a short path and bold the decision point: `Connection lost → Back online → **Retry?** → Export complete`.
- Link affected steps in `affects` and relevant mocks or flows in `references`. The viewer folds `investigation` under **More context**. Keep costs and risks visible in `summary` or `body`.

### Show the proposed UI before building it

Set `ui: true` on each design record that changes the interface. Put shared mock IDs in the `flow`'s `references` and step-specific IDs on the `step`. For example, `"references":["retry"]` links to `{"kind":"design","view":"mock","id":"retry","title":"Resume an export","summary":"Choose Resume, then try a second interruption.","path":"retry.html"}`.

1. Follow the project's design system and the `browser-verify` UI rules. Default to a realistic, interactive screen. Use a labeled wireframe when requested or when the reviewer wants to settle layout first. Ask only when the choice affects what the reviewer can decide.
2. Keep one `mocks/` folder beside `records/` in the map. Copy the necessary components, tokens, and local assets there, with their usage rules and rebuild command. Use synthetic data and local state. Leave out credentials, live services, analytics, and links to the checkout.
3. Bundle each screen (including React if used) into one offline HTML file directly in `mocks/`. Use letters, digits, `_`, or `-` before `.html`, UTF-8, at most 1 MiB. Inline scripts, CSS, and assets. Open Designer is optional: use its standalone export if the project already uses it. Reviewers need only a browser.
4. Try the path from **Flows** through **Try preview**, including failure and recovery, keyboard use, and a narrow screen. The file check cannot tell whether a button works. Have the reviewer compare the interaction with the proposal before implementation.
5. A declared UI change needs a preview unless the reviewer explicitly chooses **Skip this UI preview** and records why. In chat, use `{"op":"waive","id":"S2","reason":"Only the existing label changes","explicit":true}` only with that consent. A waiver does not approve anything. Recheck approval after changing the screen or its preview.

### Example: resume exports after the last saved batch

```json
[{"kind":"design","view":"overview","id":"D","title":"Resume interrupted exports",
  "summary":"Exports continue after the last batch the warehouse saved. Today they restart at row one and can duplicate orders.",
  "body":"Cost: the warehouse keeps one receipt per export."},
 {"kind":"design","view":"architecture","id":"W","role":"application","title":"Export worker",
  "summary":"Chooses the next batch and never advances without a receipt.","platform":"Fly.io","technology":"Node.js",
  "change":"changed","before":"Restarts every export at row one.","body":"The worker can restart on another machine. It asks the warehouse what was saved because the last response may have been lost.",
  "connections":[{"to":"DB","label":"Asks for the last receipt, then saves numbered batches"}]},
 {"kind":"design","view":"architecture","id":"DB","role":"store","title":"Warehouse database",
  "summary":"Keeps the orders and the last saved batch number for each export.","platform":"Supabase","technology":"Postgres","place":"Schema public",
  "body":"The orders already live in this Supabase database. Keeping receipts beside them lets Postgres save both in one transaction. A separate cache could report batch 6 saved after the orders rolled back. Only the worker can read or update receipts. Each batch replaces the previous number, so we cannot reconstruct every retry.",
  "tables":[{"name":"export_receipts","columns":[{"name":"export_id","type":"uuid","key":"primary"},{"name":"batch","type":"integer"}]}]},
 {"kind":"design","view":"flow","id":"F","title":"Resume an export","example":"A shop loses its connection after batch 6 of 10."},
 {"kind":"design","view":"step","id":"S1","home":"F","title":"Ask which batch arrived last","from":"W","to":"DB",
  "outcome":"The worker knows batch 6 is saved.","exceptions":"With no receipt, the worker pauses the export."},
 {"kind":"design","view":"step","id":"S2","home":"F","after":["S1"],"title":"Send batches 7 to 10","from":"W","to":"DB",
  "carries":"Orders 601 to 1,000 under the original export ID","outcome":"All 1,000 orders are saved once."},
 {"kind":"design","view":"code","id":"C","title":"Resume logic","path":"shop/src/export/worker.ts","references":["W","S2"],
  "summary":"Chooses the next batch from the last receipt.","failures":"Reports the batch it stopped at when the connection drops.","body":"Manual and scheduled retries both enter the worker. Putting the rule in the retry button would miss scheduled runs. We call the value lastSavedBatch because the last batch sent may never have arrived."},
 {"kind":"task","id":"T1","title":"Resume from the last receipt","implements":["W"],"check":"Stop an export after batch 6, restart it, and count 1,000 orders saved once."}]
```

Send these as `items` in a `create` or `edit` request. Then send `{"op":"check"}` and fix every gap it lists. A gap blocks approval. If one needs a decision or evidence, add a `question` and call the design a draft.

- Offer `maps <name> --review` or review the same selection in chat. Show the revision, affected behavior, and Plan. Only record explicit consent, including yes to a direct question. Praise and silence grant nothing. Keep progress separate from approval.
- For a missing answer that fully determines an authorized selection, include `answers` keyed by question ID in the same `approve` request. On a stale revision, show the changes and ask again for affected scope. Never extend permission to unseen changes. Follow the original request after review.

## Find the legacy map before writing

Run these commands in the target checkout. If Git cannot find the repository, change to the correct checkout. Do not initialize one for the user.

```sh
git rev-parse --show-toplevel
~/.acstack/bin/acstack project-data path
```

Read `project.yaml` in the printed folder. All worktrees share it. Stop on resolution or configuration errors.

- If the file is absent, draft in conversation and ask for `/acstack:setup` before saving. `config set` needs an existing `project.yaml`.
- If `workflow.maps.tracker` is unset, follow [map](../map/SKILL.md) to confirm the tracker first. Legacy issue reviews are read-only by default. Only after explicit permission for the repository and map, set `GH_REPO=owner/repo` and `ACSTACK_ALLOW_ISSUE_WRITES=owner/repo:map` for the authorized process.
- **files**: List `<project folder>/maps/`. Inspect the map with `~/.acstack/bin/acstack node walk --map <name> --full`. Follow the [files tracker](../map/trackers/files.md). Keep maps outside Git.
- **github**: Check `gh` authentication and run `gh label list --search "map:" --json name`. Follow the [GitHub tracker](../map/trackers/github.md) and use [collapsed blocks](map-config.md#github-and-existing-maps) in issue bodies. Never substitute a local copy.

Use the named map or the only map. Ask if several fit. If none exists, use `/acstack:map` to agree on a new one. The CLI uses `node` commands for map operations.

## Write the Overview

Give the root `summary` a ten-second explanation of who benefits, what changes, and the main trade-off. Explain why in the body. A reader who stops here should understand the proposal.

Explain the point before illustrating it. A reader opening any page directly should know what it covers and why it matters. Introduce a scenario with the question it answers. Prefer a role to an invented name. If a name helps distinguish people, introduce the person's role and goal first. Read the opening without the example. If the proposal no longer makes sense, rewrite the opening.

Expand a point into a child page only when it needs more explanation. At every depth, give the page a short title (`label`), a self-contained `summary`, and as much Markdown as the reader needs. Siblings should answer the same question. A child can explain a decision, constraint, example, trade-off, or outcome. Choose headings that fit the idea. Keep tasks, dependencies, parallel work, and progress in the Plan.

Use a resolved `kind: notes` node so the page stays off the work queue. Point `answers` at the root or another section. Only notes with a `Design section` block become pages. For example:

````markdown
---
kind: notes
status: resolved
mode: hitl
answers: "001"
blocked-by: []
label: Comparing titles
summary: Readers can compare authors before opening a book.
---
# Comparing titles

Jo can distinguish two books called Dune by [checking the author](#results).

<details>
<summary>Design section</summary>

```yaml
{}
```
</details>
````

On a parent, replace `{}` with a heading that sums up the children, such as `childrenHeading: How readers choose a book`. On the root, put `childrenHeading` in `design:` or the `Design doc` block. The default is "In this section". Leaves show no heading.

Older maps without section blocks still show `kind: goal` nodes. The first explicit section replaces the entire inferred outline. Migrate the outline together, preserving IDs for links and comments. Keep active tracker goals intact and create separate notes for their explanations. Never resolve work to publish prose.

## Describe the components

Create one open `kind: element` node per component. Use its diagram name as `label`, its responsibility as `summary`, and its Markdown body for detail. Follow [elements.md](elements.md) for roles, aliases, connections, interfaces, and tables. Read [mocks.md](mocks.md) for interfaces the design builds or retains.

An approved (locked) element is a requirement. **Never approve an element on your own.** Report changes first. Only on explicit user instruction, run `~/.acstack/bin/acstack design-review approve-element <map> <id>`. For each mock with several variants, pass `--variant <mock path>=<variant id>` with the user's choice. Tweaks take their defaults.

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
~/.acstack/bin/acstack node create --map book-search --kind work \
  --title 'Check search results' --label 'Check search results' --mode afk \
  --answers 003 --summary 'Check that Jo can find Dune by title.'
```

- Create a `kind: work` node per task. Point `answers` at its Overview section or element. Explain the purpose in `summary`, any coordination under `## Details`, and the completion check under `## Done when`. Add `estimate` in hours when known (e.g., `0.25` for 15 minutes).
- Only `blocked-by` sets prerequisites. Task numbers show reading order. Leave independent work parallel and update the map as unknowns clear.

## Link pages and find gaps

Use readable labels and link by ID: `[server](#007)`, `[save the answer](#resolve)`, or `[tracker module](#tracker)`. Use node numbers for elements in prose and `answers`, even when the design uses aliases.

Check each handoff. What does the receiver validate? How does the sender know it worked? Who handles invalid input, concurrent edits, or a lost response after a write? What prevents loss or duplication?

### Questions for the reviewer

Elements never appear on the frontier. Questions do. Point `answers` at the affected Overview section or the responsible element. Use the element for steps or modules. For a connection, choose one endpoint. Questions targeting the root do not target the design.

- Verify factual gaps against source or create `kind: research`, `mode: afk` nodes for agents to settle. Open research blocks approval without a reviewer form.
- For a product choice, explain its impact in the affected summary. Create a `kind: decision`, `mode: hitl` node with proposed behavior and a recommendation. See the [confirmation question](../../examples/design-doc/acstack/maps/acstack-design/020-answer-confirmation.md).
- Omit the `Design question` block for free text. Otherwise give 2–12 unique choices. The viewer adds Other. Only elements support highlights. Quote each highlight exactly once in the element's prose.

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
2. **Read the titles, labels, and summaries aloud with details closed.** Use short literal names ("Review server"). Explain the action in the summary ("The server rejects answers from an outdated page"). Name the actor, define unfamiliar terms, and replace checklist shorthand with what happens to one person. Distinguish reviewers from users. Specify which device, account, app, or file a limit applies to and what happens if it changes. Avoid repeating questions or sections the viewer already lists.
3. **Follow one example through the design.** Keep the same roles, object, and action. Check that each page makes sense without the previous page. Link the promised result in the Overview to a step, as in `[check the author](#results)`. Use links in Markdown, never plain summaries.
    - Read consecutive steps aloud. Explain why the next action follows, what changes hands, and what happens on failure.
    - Match component names across diagrams and prose. Connect technical names to the example and explain what the code owns.
    - Trace the result to the component, code, and planned check, then back. Fix missing `elements`, `steps`, or `answers` links without inventing relationships.
    - Close the diagram. Can a newcomer still explain the result and its main limit? Cut competing examples and repeated introductions.

Run the writing skill's prose lint where available. Review warnings in context. Neither lint nor `--check` can judge whether a newcomer understands the decision.

## Check, then review in the browser

```sh
~/.acstack/bin/acstack design-doc <map> --check
~/.acstack/bin/acstack design-doc <map> --markdown /tmp/design-review.md
```

- `--check` only validates. Fix errors at the source and rerun before review. Check the named step's direction and `via` against endpoint interfaces. Unapproved stores and external systems need a `location`. Unapproved interfaces the design builds need mocks for `web`, `mobile`, `desktop`, and `cli` channels.
- Review warnings for missing outcomes, repeated text, unexplained terms, unreferenced components, incomplete mocks, or missing work. Never invent behavior to silence a warning.
- The second command writes a Markdown copy and starts live review. Use a new path to protect existing files. Keep the server running. Use `--port <port>` or `--orientation left-to-right` to change the port or default top-to-bottom layout.
- Open the printed localhost URL. On separate devices, run the printed SSH forwarding command on the browser's device first.
- Local edits rebuild the page. Invalid edits leave the last good version visible. For GitHub, run `~/.acstack/bin/acstack design-review refresh <map>` after each `gh` write and to pick up others' changes.

## Review the design and saved feedback

- Review through the live server. Expand a diagram and select a node. Esc returns to the document. Ctrl+← and Ctrl+→ follow sidebar order or move between full-screen flow or trace steps. Ctrl+Shift+← toggles navigation and Ctrl+Shift+→ toggles review.
- Follow a step to its architecture and code. Read each link as source → verb → target. Compare previous and proposed responsibilities, interfaces, success paths, and failures.
- Open Plan to browse tasks by section or element, follow dependencies, compare relative timing in Gantt, or check progress in read-only Kanban. Gantt selects a scale automatically. Switch to minutes, hours, days, or weeks as needed. Missing estimates leave gaps in the schedule for that task and its dependents.
- Open Questions or select an element's question indicator. Saving writes `## Answer` and resolves the node. Change answer appends a dated section. Check the frontier for follow-ups.
- Send to agent finishes pending saves and copies a prompt. Read its `review.json` and revise the map. The server rejects stale writes. The prompt covers only the latest review. Earlier comments still need reconciliation, even after restart.
- Comments never approve a design or authorize implementation.

## Reconcile feedback and approve

Run `~/.acstack/bin/acstack design-review status <map>` for open questions, blockers, warnings, and `pendingFeedback`. Handle every entry, including earlier versions.

1. Read its `reviewPath`. Run `~/.acstack/bin/acstack design-review status <map> --review-file <reviewPath>` for the current revision values.
2. Write JSON with `sourceRevision`, `reviewRevision`, `commentsDigest`, `mapInputsDigest`, and `decisions`. Each decision needs `comments`, `outcome`, and a nonempty `rationale`. Cover each zero-based comment index exactly once. Use `applied`, `retained`, or `needs-human`.
3. Run `~/.acstack/bin/acstack design-review reconcile <map> --review-file <reviewPath> --input <json-file>` per file. Recheck status. Finish `missing` or `stale` records. Ask the user about each `needs-human` choice. Require `pendingFeedback: []` before requesting approval. Element approvals do not settle comments.

Unresolved questions and decisions targeting sections or elements block approval, including research and fog. Settle actionable research and record findings in the elements before resolving it. Never close a node just to clear a gate. Report missing evidence or decisions and label blocked reviews as drafts. Open work shows progress and never blocks approval.

Present the resulting revision. Stop for approval when the plan decides something the user has not, or changes an approved contract or module boundary. Otherwise show the plan and proceed. An implementation request cannot clear blockers or authorize agent approval. Research resolution does not prove runtime safety.

- The user re-approves changed elements and chooses variants for unapproved mocks with several variants. Never choose for them. Approve this version locks every remaining loose element.
- Changed responsibilities, links, sections, workflows, summaries, saved comments, and new, changed, or settled questions and decisions targeting sections or elements reopen review. Work status and code renames alone do not. Keep `id` stable when changing `name`.
- Leave `workflow.design_review` unchanged. It controls the separate frontend design pass. `/acstack:archive` keeps the map's reviews in `<project folder>/design-reviews/<map>/`.
