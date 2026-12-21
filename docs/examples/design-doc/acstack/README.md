# ACStack design review<a name="001"></a>

Reviewers can save answers directly in the team's plan without posting a copy on GitHub. The review server must stay on. Should the page keep each saved answer visible for a final check?

<!-- Generated from the map's nodes; regenerate with design-doc --markdown -->

## Overview

## Sam's review

[Sam asks the agent](#review.1) to design a team page. Should it show staff email addresses? Sam chooses to hide them. The [review server](#007) saves his answer with the question in the team's plan, called a map.

### Checking the answer

We recommend keeping "Hide email addresses" on the [review page](#008) so Sam can spot a mistake. Returning to the design immediately saves a click, but Sam would have to reopen the question to check his answer.

### Approving the design

The reviewer approves one version after the agent accounts for every comment and the team settles outstanding design questions. A saved answer settles only its question. A new comment or design edit reopens review. Planned implementation work can remain open.

## Scope of this example

The team's old GitHub process and the code layout are illustrative. In ACStack, the command lives in `src/cli/design-doc.ts` and the review code in `src/design-doc/`.

### Parallel work

While the team decides how to group [tasks in the Plan](#017), developers can [prepare the steps](#015) for the [walk-through](#016). Once both are ready, [check them together](#021) to see if [a newcomer can follow the design](#012).

### Goals

#### Review before building<a name="011"></a>

*A developer approves the design before any code is written.*

- Status: in-progress

**Why this matters**

Agents waste less work when a person checks the plan before the code exists.

**How to verify it**

- Every feature built through ACStack has an approved design first
- The agent refuses to start building while approval is missing

#### Understood at a glance<a name="012"></a>

*Someone new to the project can follow the design in ten minutes.*

- Status: in-progress
- Part of: Review before building

**Why this matters**

A reviewer approves faster and with fewer mistakes when the design starts with a plain summary and a worked example.

**How to verify it**

- A first-time reviewer can explain the design back after one read

#### Approval by version<a name="013"></a>

*Approval always matches exactly what the reviewer saw.*

- Status: done

**How to verify it**

- Editing a workflow after approval requires the reviewer to approve the new version

## Architecture

The review page sends Sam's answer to the review server on the agent's computer. Only the server can save it in the map. Sam needs a private connection if he reviews from another computer.

```mermaid
flowchart TD
    element_002["Project developer<br/>actor"]
    subgraph element_003["ACStack plugin"]
        element_004["Agent skills<br/>component · agent"]
        element_005["Agent session setup<br/>component · agent"]
        subgraph element_006["Command-line package"]
            element_007["Review server<br/>service · cli, web"]
            element_008["Review page<br/>application · web"]
        end
    end
    element_009["Map nodes<br/>store"]
    element_010["GitHub<br/>external-system · web"]
    element_002 -->|"Requests design guidance from"| element_004
    element_002 -->|"Published a copy for review on (removed)"| element_010
    element_004 -->|"Guide the agent to run (changed)"| element_007
    element_005 -->|"Registers"| element_004
    element_007 -->|"Reads and resolves questions in (changed)"| element_009
    element_007 <-->|"Exchanges review data with (added)"| element_008
```

### Project developer<a name="002"></a>

*Asks the agent for a review, answers questions, and decides whether to approve the design.*

- Kind: actor
- State: awaiting approval
- Channels: none

### ACStack plugin<a name="003"></a>

*Provides the agent's instructions and the tools to run a private design review.*

- Kind: component
- State: awaiting approval
- Channels: none
- Technology: npm

### Agent skills<a name="004"></a>

*Guide the agent through writing the design, opening the review, and accounting for each comment.*

- Kind: component
- Change: changed
- State: awaiting approval
- Channels: agent
- Technology: Markdown
- Interfaces: /acstack:design-doc
- Previous summary: Guide the agent through exporting the design for publication.

#### Approval authority

- Requirement: Only the reviewer can approve the complete design.
- Design response: The browser requests approval for the version on screen. The server rejects stale requests. The agent checks the recorded approval before relying on it.
- Applies to: Agent skills, Review server, Review page

### Agent session setup<a name="005"></a>

*Makes ACStack's commands and project rules available when the agent starts.*

- Kind: component
- State: awaiting approval
- Channels: agent
- Tech: Claude Code plugin hooks, Codex, pi extensions

### Command-line package<a name="006"></a>

*Bundles the review command, local server, and browser interface so reviewers need no separate web installation.*

- Kind: component
- Change: changed
- State: awaiting approval
- Channels: none
- Technology: Node.js 22, TypeScript, commander
- Previous summary: Bundle the commands to export and publish the design.

### Review server<a name="007"></a>

*Shows the design in the browser and saves decisions on the map. It rejects answers from an outdated page.*

- Kind: service
- Change: changed
- State: awaiting approval
- Channels: cli, web
- Technology: Node.js, TypeScript, HTTP, zod, yaml
- Interfaces: design-doc, Local review page, POST /api/design-review
- Previous Technology: Node.js, TypeScript
- Previous Interfaces: export
- Previous summary: Export a Markdown copy for the developer to publish.

## Saving an answer

The server checks the version on Sam's screen and whether his answer fits the question. It confirms the save only after the [map](#009) records his answer.

### Two reviewers answer at once

If a colleague answers first, the server rejects Sam's submission. Sam can read the saved answer and choose Change answer. The map keeps both entries.

### A save fails

Check the question on the map before trying again. If GitHub saved the answer but failed to close the issue, retrying the same answer closes the issue without adding a duplicate.

#### Offline review

- Requirement: Reviewers can inspect a local map without uploading it or fetching browser assets.
- Design response: The server reads local files and serves the design with bundled assets. Teams that keep their map in GitHub issues still need network access.
- Applies to: Review server, Review page, Map nodes

#### Approval authority

- Requirement: Only the reviewer can approve the complete design.
- Design response: The browser requests approval for the version on screen. The server rejects stale requests. The agent checks the recorded approval before relying on it.
- Applies to: Agent skills, Review server, Review page

### Review page<a name="008"></a>

*Shows the design and sends answers to the review server. Should the saved answer stay visible?*

- Kind: application
- Change: added
- State: awaiting approval
- Channels: web
- Technology: React 19, TypeScript, @xyflow/react, react-markdown
- Interfaces: Question form, Comment panel

## Reading the design

Sam can expand a diagram to fill the window. If he selects the review server and closes the diagram, the document opens at the server's description.

## Checking an answer

The page waits for the [review server](#007) to [confirm the save](#confirm). We propose keeping the saved answer beside the question until the reviewer closes it. Sam could then check that he chose to hide staff email addresses before moving on.

#### Offline review

- Requirement: Reviewers can inspect a local map without uploading it or fetching browser assets.
- Design response: The server reads local files and serves the design with bundled assets. Teams that keep their map in GitHub issues still need network access.
- Applies to: Review server, Review page, Map nodes

#### Approval authority

- Requirement: Only the reviewer can approve the complete design.
- Design response: The browser requests approval for the version on screen. The server rejects stale requests. The agent checks the recorded approval before relying on it.
- Applies to: Agent skills, Review server, Review page

### Map nodes<a name="009"></a>

*Keep the design and its questions together. Each answer stays with its question, including earlier answers after a correction.*

- Kind: store
- State: awaiting approval
- Channels: none
- Location: Markdown files in the project folder, or issues in the team's GitHub repository
- Technology: Markdown, GitHub Issues
- Interfaces: Files tracker, GitHub tracker

A node is one record in the team's plan. The files tracker keeps one Markdown file per node. The GitHub tracker uses one issue per node. Either tracker can hold the original design independently of any copy a developer shares.

#### Offline review

- Requirement: Reviewers can inspect a local map without uploading it or fetching browser assets.
- Design response: The server reads local files and serves the design with bundled assets. Teams that keep their map in GitHub issues still need network access.
- Applies to: Review server, Review page, Map nodes

#### Table nodes

One Markdown file per node. These fields describe its front matter and body.

| Column | Type | Key | Nullable | References | Notes |
| --- | --- | --- | --- | --- | --- |
| id | string | primary |  |  | Zero-padded number from the file name |
| status | enum: open, claimed, resolved, fog, out-of-scope |  |  |  |  |
| mode | enum: hitl, afk |  |  |  | hitl needs a person; afk an agent settles alone |
| kind | enum: destination, goal, notes, decision, research, work, element |  |  |  |  |
| label | string |  |  |  | Short name for drawing |
| summary | string |  | yes |  | One plain sentence for a business reader |
| answers | string |  | yes | nodes.id | The parent node; empty only on the root |
| estimate | number |  | yes |  | Effort in hours, for the plan |
| body | Markdown |  | yes |  | Prose and any design config |

#### Table node\_blockers

The blocked-by list in a node's front matter, one row per entry.

| Column | Type | Key | Nullable | References | Notes |
| --- | --- | --- | --- | --- | --- |
| node | string | primary |  | nodes.id |  |
| blocked\_by | string | primary |  | nodes.id | Must be settled before the node can start |

### GitHub<a name="010"></a>

*Hosted a published copy and collected comments that the author had to transfer to the plan.*

- Kind: external-system
- Change: removed
- State: awaiting approval
- Channels: web
- Location: github.com, in the project's repository
- Technology: GitHub
- Interfaces: Pull request

The team is retiring the pull request it used for design feedback. This change leaves the optional GitHub issues tracker available for storing the map itself.

## Flows

Sam checks the team page design, answers a question, and approves the revised design. If someone answers first, Sam must read their answer before changing it.

### Team page review<a name="review"></a>

Sam wants visitors to see who works on his team without exposing staff email addresses.

1. <a name="review.1"></a>**Sam asks the agent for a design** (Elements: Project developer, Agent skills)

    Sam describes the team page. The agent follows the ACStack skills to plan it.

    1. <a name="review.1.1"></a>**Session setup makes the skills available** (Elements: Agent session setup, Agent skills)
2. <a name="review.2"></a>**The agent writes the design on the map** (Elements: Agent skills, Map nodes; Data: One record for each part of the page and each open question)

    The agent adds a question to the [map](#009). Should the page show staff email addresses?

3. <a name="review.3"></a>**ACStack opens the review in Sam's browser** (Elements: Review server, Map nodes, Review page)
    1. <a name="review.3.1"></a>**Read the map** (Elements: Review server, Map nodes; Data: Design elements and their questions)
    2. <a name="review.3.2"></a>**Serve the page and keep it in sync** (Elements: Review server, Review page)
4. <a name="review.4"></a>**Sam chooses to hide staff email addresses** (Elements: Project developer, Review page, Review server)
    1. <a name="review.4.1"></a>**Answer the question** (Elements: Review page, Review server, Map nodes; Data: An Answer section on the question record)

        Sam checks the saved answer. The agent sees it on the map.

    2. <a name="review.4.2"></a>**Sam suggests a shared contact address** (Elements: Review page, Review server; Data: Saved comment in review.json)
5. <a name="review.5"></a>**The agent revises the design** (Elements: Agent skills, Map nodes)

    The agent adds the shared address and records how it handled Sam's comment.

6. <a name="review.6"></a>**Sam approves the revised design** (Elements: Project developer, Review page, Review server)
    1. <a name="review.6.1"></a>**Record approval of exactly what Sam saw** (Elements: Review server, Map nodes)

### Open a design (added)<a name="open"></a>

The agent starts a local server. It checks the map and sends the design to the browser only if the links are valid.

- **1.** <a name="start"></a>**Start the review** (`start`, 004 to 007 via design-doc): The skill tells the agent to check the named map and keep the review command running while the reviewer works.
- **2.** <a name="read"></a>**Read the map** (`read`, 007 to 009 via Files tracker, after [1](#start)): The server reads the local records and checks their links. An unknown element stops the build and identifies what the agent must fix.
- **3.** <a name="display"></a>**Display the design** (`display`, 007 to 008 via Local review page, after [2](#read)): The server sends the checked design and browser controls together. The reviewer can read the brief and open a question without a public link.

### Answer a question (added)<a name="answer"></a>

The server records the reviewer's answer on the map and returns the saved result. A stale request cannot overwrite a newer decision.

Sam chooses to hide email addresses on the team page. If a colleague has already answered, Sam must check that answer first.

- **1.** <a name="submit"></a>**Submit the answer** (`submit`, 008 to 007 via POST /api/design-review): The browser sends the answer, question ID, and version on screen. If the version has changed, the reviewer must check the current decision before resubmitting.
- **1.1.** <a name="resolve"></a>**Resolve the question** (`resolve` under `submit`, 007 to 009 via Files tracker): The server checks the answer against the available choices and resolves the question with that answer. A correction appends a dated entry.
- **2.** <a name="confirm"></a>**Show the saved answer** (`confirm`, 007 to 008 via POST /api/design-review, after [1](#submit)): The server returns the updated review status. The browser shows the recorded answer. The team must decide how long it stays in view.

### Review a published copy (removed)<a name="published"></a>

The developer used to publish a copy on GitHub and transfer decisions by hand. A later edit could leave the copy out of date.

- **1.** <a name="publish"></a>**Share the copy** (`publish`, 002 to 010 via Pull request): The developer opened a pull request with an exported design. Reviewers needed access to the repository.
- **2.** <a name="comment"></a>**Collect comments** (`comment`, 002 to 010 via Pull request, after [1](#publish)): Developers left comments on the copy. The author had to match each answer to the right question on the map.

## Code structure

The review server checks the version Sam saw before it asks the tracker to save his answer. The tracker manages the map's records.

### cli/ (changed)<a name="cli"></a>

- Package: Run a private review and save decisions on the map while keeping Markdown export available.
- Elements: 003, 006
- Previous responsibility: Export a document for review on GitHub.

### cli/src/<a name="src"></a>

- Directory: Keep command entry points separate from review rules and presentation.

### cli/src/commands/<a name="commands"></a>

- Directory: Handle the commands developers run from a terminal.

### cli/src/commands/design-doc.ts (changed)<a name="command"></a>

- Module: Start the server, serve the checked design, and send answer requests to the review rules.
- Elements: 007
- Steps: start, display, submit
- Previous Elements: 007
- Previous Steps: publish
- Previous name: export.ts
- Previous responsibility: Write the Markdown copy for publication.

### cli/src/commands/publish.ts (removed)<a name="publisher"></a>

- Module: Open a GitHub pull request for the reviewer to comment on.
- Elements: 010
- Steps: publish, comment

### cli/src/lib/<a name="lib"></a>

- Directory: Check the map and enforce the rules for changing it independently of the browser.

### cli/src/lib/design-doc.ts (changed)<a name="parser"></a>

- Module: Validate map references and build the design for both the browser and the Markdown copy.
- Elements: 007, 009
- Steps: read, display
- Previous Steps: publish
- Previous responsibility: Build only the Markdown copy from the map.

### cli/src/lib/design-lifecycle.ts (added)<a name="lifecycle"></a>

- Module: Check the submitted version, validate the answer, and return the current review status after saving.
- Elements: 007
- Steps: submit, resolve, confirm
- Constraint: Only the server may authorize a write. Reject stale requests before changing the map.

### cli/src/lib/design-map.ts (added)<a name="tracker"></a>

- Module: Write the answer and resolve the question through the selected tracker. Keep previous answers when the reviewer makes a correction.
- Elements: 007, 009
- Steps: resolve

### cli/src/viewer/ (added)<a name="viewer"></a>

- Directory: Present the design and collect feedback without giving the browser direct access to project files.
- Elements: 008

### cli/src/viewer/design-questions.tsx (added)<a name="questions"></a>

- Module: Show the question form and the answer the server recorded. The confirmation choice affects this screen.
- Elements: 008
- Steps: submit, confirm

## Plan

1. <a name="014"></a>**Validate store tables** (014): done, 2 h estimate
2. <a name="015"></a>**Derive flow steps from the map** (015): in-progress, 3 h estimate, critical path, waits on Validate store tables
3. <a name="016"></a>**Render the Workflow view** (016): blocked, 5 h estimate, critical path, waits on Derive flow steps from the map
4. <a name="018"></a>**Cover flows in approval** (018): done, 1 h estimate
5. <a name="019"></a>**Should the plan group tasks by goal?** (019): todo
6. <a name="017"></a>**Show the plan as a task map** (017): blocked, 4 h estimate, waits on Should the plan group tasks by goal?
7. <a name="021"></a>**Check both views together** (021): blocked, 1 h estimate, critical path, waits on Render the Workflow view, Show the plan as a task map

## Questions

### What should reviewers see after saving an answer?<a name="020"></a>

- About: Review page
- Answer format: Choose one
    - Keep the answer visible
    - Return to the design immediately
    - Other (write in)
