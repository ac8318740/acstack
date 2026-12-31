# ACStack workflows

*The agent verifies each change. It commits only on request.*

ACStack routes a request by what stands in its way: nothing, a bug, or open decisions. The table below the diagram links each step to its rules.

```mermaid
flowchart TD
    R["A request<br/>(feature, bug, refactor)"] --> Q{"What stands<br/>in the way?"}
    Q -->|"nothing: the way is clear"| I["Implement<br/>(implement)"]
    Q -->|"it is broken"| F["Root-cause fix<br/>(fix)"]
    Q -->|"open decisions"| M["Map<br/>(chart, then work the frontier)"]
    M -->|"work nodes"| I
    I --> T["Verify the change<br/>(Implementation discipline)"]
    F -->|clear fix| I
    F -->|open decisions| M
    T -->|on request| C["Review and commit<br/>(commit)"]
    M -->|"all questions and work settled"| A["Archive<br/>(check the decisions landed,<br/>then apply the retention setting)"]
    A --> L[("Tests, ADRs, glossary")]
```

| Box | Owner |
| --- | --- |
| Map | [`skills/map`](../plugin/skills/map/SKILL.md); questions through [`skills/grilling`](../plugin/skills/grilling/SKILL.md), decisions recorded by [`skills/record-context`](../plugin/skills/record-context/SKILL.md) |
| Implement | [`skills/implement`](../plugin/skills/implement/SKILL.md) |
| Root-cause fix | [`skills/fix`](../plugin/skills/fix/SKILL.md) |
| Verify the change | Implementation discipline, Review before commit, and Build verification in [`orchestrator/AGENTS.md`](../plugin/orchestrator/AGENTS.md) |
| Review and commit | [`skills/commit`](../plugin/skills/commit/SKILL.md) |
| Archive | [`skills/archive`](../plugin/skills/archive/SKILL.md) |

[Project settings](config-reference.md) determine where records live. Parallel work follows [concurrent-work.md](concurrent-work.md).

## How maps and design docs work together

A **map** keeps track of a change across sessions. A **design doc** shows the proposal and the work behind it in a browser. The agent builds the doc from the map, so you can review the design without maintaining a second plan.

Use `/acstack:map` when decisions or dependencies need tracking. Add `/acstack:design-doc` when seeing the proposal would help you decide. For a change you can already describe precisely, you can go straight to `/acstack:implement`.

### Start a record map

A record map lets several sessions work independently without duplicating assignments. One objective and checked tasks are enough. Add a design only when it helps someone decide. For example, a team wants a stopped transfer to resume without losing or duplicating rows. One agent saves progress, another implements resume, and a third can prepare a comparison before resume works.

```sh
~/.acstack/bin/acstack maps transfer --input - <<'JSON'
{"actor":"lead","requestId":"initial","expected":"new","action":{"op":"create","items":[
  {"kind":"outcome","objective":true,"id":"O","title":"Resume without duplicates"},
  {"kind":"task","id":"A","title":"Save progress","check":"Restart and read the last saved row"},
  {"kind":"task","id":"B","title":"Resume","start":["A"],"check":"Restart from the following row"},
  {"kind":"task","id":"C","title":"Compare rows","finish":["B"],"check":"Compare with an uninterrupted transfer"}
]}}
JSON
~/.acstack/bin/acstack maps transfer
```

The second command returns ready tasks and the current map revision. Pass JSON to `maps transfer --input -` for other requests. Reads take just an operation, such as `{"op":"brief","id":"C"}`. Use `read` for one record, `status` for the objective, `ready` with an optional area ID to narrow the list, and `check` for what a design still lacks before approval.

For writes, keep the envelope from `create`. Replace `expected` with the current map revision and choose a fresh `requestId`. Retry a lost response unchanged. After a conflict, read again before deciding whether to retry. The `revision` inside evidence identifies the code you checked.

| Action | What to send and check |
| --- | --- |
| `edit` | Supply complete changed `items`. Use stable IDs. A task can contribute to several outcomes through `requiredFor`. Omit it for the objective. `implements` connects work to design, and every design record with a `change` needs a task that names it there before approval. `references` adds reading without delaying work. |
| `take` | Send `id`. Keep the returned claim generation and the same actor. To repeat a completed check at a new code revision, include `recheckAt`. |
| `submit` | Send `id`, `generation`, `revision`, and `evidence`. Include necessary `followups` with reasons and any additional `finish` IDs together. Ready to integrate keeps the claim until you verify again. |
| `refresh`, `release`, `reassign` | Send `id` and `generation`. Refresh with the new brief's `basis` after checking changes. Reassignment needs the new `holder` and `confirmed: true`. |
| `compare`, `link`, `unlink` | With permission, read `{"op":"compare","peer":"imports"}`. To coordinate, write the `peer`, shared `rule`, returned `values`, and `confirmed: true`. Only matching rule names are compared. |
| `prove`, `close` | Prove each outcome with `id`, `revision`, and `evidence`, children first. Close with `confirmed: true`, a `summary`, and `status: achieved`, naming the final `revision` and repository `artifacts`. For obsolete work use `status: abandoned`. Both retain history. |

Run `maps transfer --review` for the private browser workspace. Keep the process running. A browser on another machine needs a private tunnel to the loopback address. **Design** explains the proposal, **Plan** shows tasks, and **Needs you** separates approval blockers from **Your Plan tasks**. You can approve the whole map without approving each record separately or finishing your tasks first. Open **Decisions** to answer questions in place. Each [decision](../plugin/skills/design-doc/SKILL.md#make-each-decision-stand-alone) should explain the situation and what each choice changes. Expand **More context** for supporting research when available. **Save answer** records your choice separately from approval. **Review map** (or **View approval** after approval) opens **Map approval**, which lists blockers by title and lets you approve the whole Design and Plan together. Follow a question, save, then choose the next question or return to approval.

For UI changes, follow **Try preview** from a flow or step, or open **Design > UI mocks**. Try the screen with sample data, reset it, or comment on it. A change marked `ui: true` needs a linked preview or your explicit waiver with a reason. Changing the preview invalidates approval for the mock and the records that reference it. See [how to prepare a preview](../plugin/skills/design-doc/SKILL.md#show-the-proposed-ui-before-building-it).

In **Plan > List**, compare task states, owners, dependencies, and available estimates. Select a dependency to open it.

On a Design page, select a step or component to inspect it in the right drawer. Choose **View full details** to read the entire item, including any explanation and technical specifications. A file with a written description opens directly in this view.

Select a question in **Details** or **Review** to read the options and answer it. The latest answer appears first. **Back** returns to your previous selection and reading position. **Comments** holds the discussion, and **Review** applies to the selected record and its contents. The headings of Comments and Review let you search for another record.

Drag either drawer's inner edge to resize it, or focus the edge and use the left and right arrow keys. Double-click the edge or press Enter to reset its width. The browser remembers each width for that site.

**Code structure** lists the files as a directory tree, one line each; a folder's arrow, **Expand all**, and **Collapse all** open and close it. Each row has its own comment button. Where a page draws a change, **Before** and **After** above it switch between today's design and the proposed one. Each figure has an expand button that fills the browser tab, and a comment button that appears on hover or keyboard focus. Ctrl+K also offers **Toggle full screen** on those pages. On a diagram, drag to move the view, and pinch, Ctrl+scroll, or press plus and minus to zoom; in full screen, scrolling moves the view too. The arrow keys move focus to the nearest card in that direction, and Enter selects it. **Map**, at the foot of the left drawer, draws every record of the map below the objective, with arrows for what the work needs, waits for, and builds, and for what each part belongs to. Each Design page with records has a card under the objective, and that page's records hang from it. Selecting a card lists its outgoing links (from it to another card) and its incoming links (from another card to it) in its details, and selecting a decision shows its question and answer. A Design page's card has a link that opens the page. Each filter hides one type of card; right-click a filter, or press the menu key on it, to show only that type. Following a link in a record's details shows that record's type again if it was hidden, and moves the canvas to its card. A corner flag marks the types that a Design page shows, and pointing at a filter says what its type is. A card's outline color shows its type, and its fill shows its status, which the card also names: no fill for to do or awaiting review, blue for in progress, amber for waiting or an open question, and green for done, answered, or approved. Ctrl+Shift+Left toggles navigation, and Ctrl+Shift+Right toggles that drawer. Use Ctrl+Left and Ctrl+Right to switch between Design, Plan, and Needs you, and Ctrl+Up and Ctrl+Down to move through the pages listed in the left drawer. Ctrl+Alt+Left and Ctrl+Alt+Right move through the tabs of the right drawer. Large lists show 100 items at a time. Task counts and effort are map-wide. Effort excludes waiting time and stays unknown when estimates are missing.

In chat, use the same write envelope. `comment` takes `id` and `text`, `resolve` takes `id`, a zero-based comment `index`, and `disposition`. Use `answer` with `id` and `answer`, `choose` with `id` and `variant`, or `assign` with `id`, `responsibility` (`Human` or `Agent`), and `reason`. For a human check, `confirm` requires `id`, `evidence`, `revision`, and `explicit: true`. Approval requires explicit permission for the displayed revision: `{"op":"approve","selection":["A","B"],"explicit":true}`. Use `"all"` for the whole map including Plan. Selection includes nested design contents. Approval never grants permission to publish.

### Upgrade one legacy map

Choose a fresh destination name. Send `{"op":"preview","source":{"map":"old"}}` to that destination. For authorized GitHub reads add `repository: owner/repo` inside `source`. Compare IDs, counts, links, open claims, checks, and review history. Resolve original claims first. If a translation is wrong, supply the complete corrected `items` and preview again. With permission, send the same fields as an `import` action with the preview `digest`, `confirmed: true`, and `expected: new` in the envelope. Verify the copy before directing anyone to it. The original, its approval evidence, and any pinned context remain available. The copy inherits no approvals, claims, or completed work.

### What you see in a legacy design doc

Each record in the map is called a **node**. A node can describe the overall objective, an outcome, a note, a component, a decision, a research question, or a task. The design doc groups this information by the questions a reviewer asks.

| View | What you can find out | Where it comes from |
| --- | --- | --- |
| Overview | What are we proposing, and why? | The overall objective (the root node) and notes marked as design sections. Each child page expands a point its parent summarizes. |
| Flows | What happens when someone uses it? | Workflows and worked examples on the root, with steps linked to the components involved. |
| Architecture | Which components interact? | Design elements and their connections. |
| Code structure | Where does the behavior live? | Packages, directories, and modules described on the root and linked to components and steps. |
| Plan | What needs doing, and in what order? | Tasks and the open decisions or research blocking them. Switch between the list, task pages, Gantt chart, and read-only Kanban board. |

### Follow one task from the map to the Plan

In the [worked example](examples/design-doc/acstack/README.md), the team wants to check that a newcomer can follow a review from the task list to the moment a reviewer sees a saved answer. Here are two lines from [task 021](examples/design-doc/acstack/maps/acstack-design/021-check-both-views.md):

```yaml
answers: "008"
blocked-by: ["016", "017"]
```

- **Where does the task belong?** `answers` names its one parent in the map. Here, `008` is the review page. Open that component in Architecture to find the related task. Open the task in the Plan to get back to the component.
- **What must finish first?** `blocked-by` names the prerequisites. The walkthrough (`016`) and the dependency view (`017`) must both be ready before the combined check (`021`) can start. Each prerequisite shows the check under **Needed for**.
- **What else helps explain the task?** Its completion criteria link to the review flow and the Overview page about visible confirmation. Following those links gives you context. Adding one doesn't delay the task.

```mermaid
flowchart LR
    A["Identify review steps (015)"] --> B["Show the walkthrough (016)"]
    C["Decide how to label blockers (019)"] --> D["Show dependencies (017)"]
    B --> E["Check both views (021)"]
    D --> E
```

The arrows show what must finish before the next task starts. The two branches can proceed in parallel. The review page is the parent of the check, so it appears in the task's context. It has no arrow here because the check doesn't list it as a prerequisite.

### What changes when you review

- **Save an answer.** ACStack records it on the question in the map and marks that question resolved. A task waiting on the answer can start once its other prerequisites are also settled.
- **Leave a comment.** ACStack keeps the feedback with the review. The agent accounts for each comment and updates the map where needed. A comment doesn't automatically create a task.
- **Approve a version.** Approval covers the design you reviewed. Unresolved design questions block approval, but unfinished implementation tasks can remain. Changing the design reopens review. Completing a task alone doesn't.

To continue later, ask `/acstack:map` what's ready and what still needs your input. See [how maps are stored](reference.md#how-the-cli-stores-a-map) or [how to author a design doc](../plugin/skills/design-doc/SKILL.md) for the underlying records.

## Map vocabulary

These terms apply to legacy tracker maps. A node's status tells you what has happened to it. Check its dependencies to see whether it can start.

| Status | Meaning |
| --- | --- |
| `fog` | nobody can state it precisely yet |
| `open` | waiting for someone to take it on, possibly still blocked |
| `claimed` | someone is working it |
| `resolved` | settled |
| `out-of-scope` | deliberately dropped |

- **`mode`**: who settles the node. `hitl` is a human; `afk` is an agent alone
- **`answers`**: the parent of this node. A section expands its parent, a question concerns its parent, and a task contributes to its parent. The root has no parent
- **`blocked-by`**: nodes that must resolve before this one starts. These links never loop
- **goal**: a node of kind `goal`, an outcome that must hold for its parent goal or the root to hold. A map charts backwards from the root through goals, and a goal holds once everything beneath it settles
- **critical path**: the chain of unsettled nodes with the most estimated effort between now and the root. A node's optional `estimate` sets its weight, and one without it counts as 1
- **frontier**: the open items available to work on now, with the critical path first. Blocked items wait. A goal waits until everything beneath it settles. Design elements go through review instead of joining the work queue
- **residue**: what an effort leaves behind: tests, ADRs, and glossary entries

Kinds, labels, and the tracker contract are in [`skills/map/trackers/files.md`](../plugin/skills/map/trackers/files.md).
