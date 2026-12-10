# ACStack design review

ACStack draws a design doc from a map, saves browser feedback, answers questions on the map, and records exact-revision approval.

<!-- Generated from the map's nodes; regenerate with design-doc --markdown -->

## Overview

### What this is

Before an agent writes code for a feature, the developer should see the plan and agree to it. ACStack turns the agent's plan into a design document the developer reads in a browser. The developer can answer the agent's questions, leave comments on any part of the design, and approve it when it is right. The agent does not start building until that approval exists.

### Why it matters

Agents move fast, and a wrong guess about what to build is expensive to undo once code exists. A short review up front catches those guesses while they are still cheap to fix. It also leaves a record of what the developer agreed to, so nobody has to remember it later.

### How it works, in brief

- The agent writes the design as small notes on a [map](#009): one note per part of the system, plus any questions it has
- ACStack draws those notes as a diagram with a walk-through of a real example (see [how a review runs](#review.1))
- The developer answers questions and comments in the browser; every answer and comment is saved
- The agent revises the design until the developer approves it
- Approval covers exactly what the developer saw: if the design changes afterwards, it needs approving again

### What stays out of scope

- Comments and exported copies are never approval; only the developer approves
- The review runs on the developer's own machine and uploads nothing
- Checking that the finished code matches the design is a separate step

### Goals

#### Review before building

*A developer approves the design before any code is written.*

- Status: in-progress

**Hypothesis**

Agents waste less work when a person checks the plan before the code exists.

**Done when**

- Every feature built through ACStack has an approved design first
- The agent refuses to start building while approval is missing

#### Understood at a glance

*Someone new to the project can follow the design in ten minutes.*

- Status: in-progress
- Part of: Review before building

**Hypothesis**

A reviewer approves faster and with fewer mistakes when the design starts with a plain summary and a worked example.

**Done when**

- A first-time reviewer can explain the design back after one read

#### Approval stays honest

*Approval always matches exactly what the reviewer saw.*

- Status: done

**Done when**

- Any change to the design after approval asks for approval again

## Architecture

```mermaid
flowchart TD
    element_002["Project developer<br/>actor"]
    subgraph element_003["ACStack plugin"]
        element_004["Agent skills<br/>component · agent"]
        element_005["Agent session setup<br/>component · agent"]
        subgraph element_006["CLI package"]
            element_007["Review command and server<br/>component · cli, web"]
            element_008["Browser review interface<br/>component · web"]
        end
    end
    element_009["Map nodes<br/>store"]
    element_010["GitHub<br/>external-system · web"]
    element_002 -->|"Requests design guidance from"| element_004
    element_002 -->|"Optionally publishes the Markdown companion to"| element_010
    element_004 -->|"Guides the agent to run"| element_007
    element_005 -->|"Registers"| element_004
    element_007 -->|"Reads and resolves nodes in"| element_009
    element_007 <-->|"Exchanges the design and comments with"| element_008
```

### Project developer

*Authors the design and reviews the exported artifact locally.*

- Kind: actor
- State: awaiting approval
- Channels: none

### ACStack plugin

*Ships agent skills, session setup, and a bundled CLI.*

- Kind: component
- State: awaiting approval
- Channels: none

### Agent skills

*Guide the agent through authoring and exporting a design for review.*

- Kind: component
- State: awaiting approval
- Channels: agent
- Tech: Markdown skill files

#### Honest review status

- Requirement: An exported review artifact must not imply that a reviewer approved a map or implementation.
- Design response: Comments and exports are not approval. Approval requires reconciled comments, no open questions on the design, and the exact source, review, comments, and map-input tuple. Implementation checks remain separate.
- Applies to: Agent skills, Review command and server, Browser review interface

### Agent session setup

*Registers ACStack skill commands and adds rules for planning, coding, and checking changes to the agent's session.*

- Kind: component
- State: awaiting approval
- Channels: agent
- Tech: Claude Code plugin hooks, Codex, pi extensions

### CLI package

*Ships the review command, local server, and browser review interface.*

- Kind: component
- State: awaiting approval
- Channels: none
- Tech: Node.js 22, TypeScript, commander

### Review command and server

*Reads and validates the map, serves the browser review interface, saves comments, writes answers and approval to the map, and exports Markdown.*

- Kind: component
- State: awaiting approval
- Channels: cli, web
- Tech: Node.js http server, zod, yaml

#### Offline review

- Requirement: Reviewers can inspect the design without uploading project details or fetching browser assets.
- Design response: The review command and server read the map and embed validated graph data with bundled browser assets, without uploading the design. Reading and answering a GitHub map still needs network access.
- Applies to: Review command and server, Browser review interface, Map nodes

#### Honest review status

- Requirement: An exported review artifact must not imply that a reviewer approved a map or implementation.
- Design response: Comments and exports are not approval. Approval requires reconciled comments, no open questions on the design, and the exact source, review, comments, and map-input tuple. Implementation checks remain separate.
- Applies to: Agent skills, Review command and server, Browser review interface

### Browser review interface

*Receives the prepared design graph and syncs comments with the local server.*

- Kind: component
- State: awaiting approval
- Channels: web
- Tech: React 19, @xyflow/react, react-markdown

#### Offline review

- Requirement: Reviewers can inspect the design without uploading project details or fetching browser assets.
- Design response: The review command and server read the map and embed validated graph data with bundled browser assets, without uploading the design. Reading and answering a GitHub map still needs network access.
- Applies to: Review command and server, Browser review interface, Map nodes

#### Honest review status

- Requirement: An exported review artifact must not imply that a reviewer approved a map or implementation.
- Design response: Comments and exports are not approval. Approval requires reconciled comments, no open questions on the design, and the exact source, review, comments, and map-input tuple. Implementation checks remain separate.
- Applies to: Agent skills, Review command and server, Browser review interface

### Map nodes

*Holds the design as element nodes and the questions that target them.*

- Kind: store
- State: awaiting approval
- Channels: none
- Location: Markdown files in the project folder, or GitHub issues on the GitHub tracker
- Tech: Markdown with YAML front matter, GitHub Issues

Map nodes define the design; GitHub hosts a published copy of the Markdown companion only if the developer chooses to share it.

- The map drives the review
    - The Review command and server read the element nodes through the map's tracker to generate the browser view and Markdown companion
    - Revise element nodes when the design changes
    - Answers and approval from the browser resolve map nodes through the same tracker
- GitHub hosts a published copy
    - The Project developer can commit and push the generated companion for others to read on GitHub
    - On the GitHub tracker the map itself lives in issues; this diagram's publication arrow is separate from that

#### Offline review

- Requirement: Reviewers can inspect the design without uploading project details or fetching browser assets.
- Design response: The review command and server read the map and embed validated graph data with bundled browser assets, without uploading the design. Reading and answering a GitHub map still needs network access.
- Applies to: Review command and server, Browser review interface, Map nodes

#### Table nodes

One Markdown file per node; these are the fields in its front matter, plus the body.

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
| body | Markdown |  | yes |  | Prose, plus the collapsed Design element or Design question block |

#### Table node\_blockers

The blocked-by list in a node's front matter, one row per entry.

| Column | Type | Key | Nullable | References | Notes |
| --- | --- | --- | --- | --- | --- |
| node | string | primary |  | nodes.id |  |
| blocked\_by | string | primary |  | nodes.id | Must be settled before the node can start |

### GitHub

*Hosts a published copy of the Markdown companion when the developer chooses to share it.*

- Kind: external-system
- State: awaiting approval
- Channels: web
- Location: github.com, in the project's repository
- Tech: GitHub

Map nodes define the design; GitHub hosts a published copy of the Markdown companion only if the developer chooses to share it.

- The map drives the review
    - The Review command and server read the element nodes through the map's tracker to generate the browser view and Markdown companion
    - Revise element nodes when the design changes
    - Answers and approval from the browser resolve map nodes through the same tracker
- GitHub hosts a published copy
    - The Project developer can commit and push the generated companion for others to read on GitHub
    - On the GitHub tracker the map itself lives in issues; this diagram's publication arrow is separate from that

## Workflow

### Reviewing a design before building it

Sam wants a team page on his site. Before any code is written, he reviews the agent's design, answers its one question, and approves it.

1. **Sam asks the agent for a design** (Elements: Project developer, Agent skills)

    Sam describes the team page. The agent follows the ACStack skills to plan it instead of writing code straight away.

    1. **Session setup makes the skills available** (Elements: Agent session setup, Agent skills)
2. **The agent writes the design on the map** (Elements: Agent skills, Map nodes; Data: One element note per part, one question note per open choice)

    Each part of the page becomes one note on the [map](#009). The agent adds a question where it needs Sam to choose.

3. **ACStack opens the review in Sam's browser** (Elements: Review command and server, Map nodes, Browser review interface)
    1. **Read the notes from the map** (Elements: Review command and server, Map nodes; Data: Element notes and the questions that target them)
    2. **Serve the page and keep it in sync** (Elements: Review command and server, Browser review interface)
4. **Sam answers the question and leaves comments** (Elements: Project developer, Browser review interface, Review command and server)
    1. **Answer the question** (Elements: Browser review interface, Review command and server, Map nodes; Data: An Answer section on the question note)

        The answer is written back to the map, so the agent sees it at its next step.

    2. **Leave a comment and send it to the agent** (Elements: Browser review interface, Review command and server; Data: Saved comments in review.json)
5. **The agent revises the design** (Elements: Agent skills, Map nodes)

    The agent works through every comment and records what it did with each one.

6. **Sam approves, and building can start** (Elements: Project developer, Browser review interface, Review command and server)
    1. **Record approval of exactly what Sam saw** (Elements: Review command and server, Map nodes)
    2. **Optionally publish a readable copy** (Elements: Project developer, GitHub; Data: The Markdown companion)

## Plan

1. **Validate store tables** (014): done, 2 h estimate
2. **Derive flow steps from the map** (015): in-progress, 3 h estimate, critical path, waits on Validate store tables
3. **Render the Workflow view** (016): blocked, 5 h estimate, critical path, waits on Derive flow steps from the map
4. **Cover flows in approval** (018): done, 1 h estimate
5. **Should the plan group tasks by goal?** (019): todo
6. **Show the plan as a task map** (017): blocked, 4 h estimate, waits on Should the plan group tasks by goal?
