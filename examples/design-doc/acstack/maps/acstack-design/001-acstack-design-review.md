---
status: open
mode: hitl
kind: destination
label: "ACStack design review"
summary: "ACStack draws a design doc from a map, saves browser feedback, answers questions on the map, and records exact-revision approval."
blocked-by: []
---

# ACStack design review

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

<details>
<summary>Design doc</summary>

```yaml
flows:
- id: review
  name: Reviewing a design before building it
  example: Sam wants a team page on his site. Before any code is written, he reviews the agent's design, answers its one question, and approves it.
  steps:
  - title: Sam asks the agent for a design
    detail: Sam describes the team page. The agent follows the ACStack skills to plan it instead of writing code straight away.
    elements: ['002', '004']
    steps:
    - title: Session setup makes the skills available
      elements: ['005', '004']
  - title: The agent writes the design on the map
    detail: Each part of the page becomes one note on the [map](#009). The agent adds a question where it needs Sam to choose.
    data: One element note per part, one question note per open choice
    elements: ['004', '009']
  - title: ACStack opens the review in Sam's browser
    elements: ['007', '009', 008]
    steps:
    - title: Read the notes from the map
      data: Element notes and the questions that target them
      elements: ['007', '009']
    - title: Serve the page and keep it in sync
      elements: ['007', 008]
  - title: Sam answers the question and leaves comments
    elements: ['002', 008, '007']
    steps:
    - title: Answer the question
      detail: The answer is written back to the map, so the agent sees it at its next step.
      data: An Answer section on the question note
      elements: [008, '007', '009']
    - title: Leave a comment and send it to the agent
      data: Saved comments in review.json
      elements: [008, '007']
  - title: The agent revises the design
    detail: The agent works through every comment and records what it did with each one.
    elements: ['004', '009']
  - title: Sam approves, and building can start
    elements: ['002', 008, '007']
    steps:
    - title: Record approval of exactly what Sam saw
      elements: ['007', '009']
    - title: Optionally publish a readable copy
      data: The Markdown companion
      elements: ['002', '010']
concerns:
- id: offline-review
  name: Offline review
  elements:
  - '007'
  - 008
  - 009
  requirement: Reviewers can inspect the design without uploading project details or fetching browser assets.
  response: The review command and server read the map and embed validated graph data with bundled browser assets, without uploading the design. Reading and answering a GitHub map still needs network access.
- id: honest-scope
  name: Honest review status
  elements:
  - '004'
  - '007'
  - 008
  requirement: An exported review artifact must not imply that a reviewer approved a map or implementation.
  response: Comments and exports are not approval. Approval requires reconciled comments, no open questions on the design, and the exact source, review, comments, and map-input tuple. Implementation checks remain separate.
```
</details>
