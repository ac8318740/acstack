---
status: open
mode: hitl
kind: destination
label: "ACStack design review"
summary: "Review designs in a local browser instead of posting copies on GitHub. Answers go straight into the plan, but the review server must stay on. Decide how reviewers should check a saved answer."
blocked-by: []
---

# ACStack design review

## What changes for the team

A developer can review a proposal and record decisions without publishing project details or copying answers by hand. The team keeps one plan, called a map, with a record for each part of the design and each question.

### Opening a review

The developer asks the coding agent to start a review. ACStack checks the map and serves the design on the agent's computer. A reviewer on another computer needs a private connection to it. If a link in the design breaks, the agent must fix the map before the new version can appear.

### Recording a decision

In [Sam's review](#review.1), he answers a question beside the [part of the design](#008) it affects. The server checks the version and saves the answer on the original question. If another reviewer has already changed it, the second reviewer must check the latest answer before trying again.

The open choice is whether to keep the saved answer in view or return immediately to the design. Keeping it visible makes mistakes easier to spot but requires an extra action to resume reading.

## Who can approve a design

The reviewer approves one version after the agent accounts for every comment and the team settles outstanding design questions. A saved answer settles only its question. A new comment or design edit reopens review. Planned implementation work can remain open.

## What can happen in parallel

While the team decides how to group [tasks in the Plan](#017), developers can [prepare the steps](#015) for the [walk-through](#016). Both views must work before the team can [check them together](#021) against the [goal](#012).

## Scope of this example

This example compares a team's hypothetical GitHub publishing process with ACStack's local review. The file layout is illustrative. In this repository, the command lives in `src/cli/design-doc.ts` and the review code in `src/design-doc/`. The team can still export a reading copy; it no longer uses that copy to collect decisions.

<details>
<summary>Design doc</summary>

```yaml
summaries:
  architecture: A local server connects the browser to the team's plan. Only the server can change project files. Reviewers no longer need a published copy.
  workflows: The agent opens a checked design. The reviewer answers in the browser and gets the saved result back. If the plan changed, the reviewer must check it again.
  code: The command starts a local server instead of a publishing script. Separate modules check decisions and write them to the plan, so the browser handles only the review screen.
concerns:
  - id: offline-review
    name: Offline review
    elements: ["007", "008", "009"]
    requirement: Reviewers can inspect a local map without uploading it or fetching browser assets.
    response: The server reads local files and serves the design with bundled assets. Teams that keep their map in GitHub issues still need network access.
  - id: honest-scope
    name: Approval authority
    elements: ["004", "007", "008"]
    requirement: Only the reviewer can approve the complete design.
    response: The browser requests approval for the version on screen. The server rejects stale requests. The agent checks the recorded approval before relying on it.
flows:
  - id: review
    name: Reviewing a design before building it
    example: Sam wants a team page on his site. Before anyone builds it, he reviews the design, answers a question, and approves it.
    steps:
      - title: Sam asks the agent for a design
        detail: Sam describes the team page. The agent follows the ACStack skills to plan it.
        elements: ['002', '004']
        steps:
          - title: Session setup makes the skills available
            elements: ['005', '004']
      - title: The agent writes the design on the map
        detail: Each part of the page becomes one note on the [map](#009). The agent asks whether to show email addresses.
        data: One element note per part, one question note per open choice
        elements: ['004', '009']
      - title: ACStack opens the review in Sam's browser
        elements: ['007', '009', '008']
        steps:
          - title: Read the notes from the map
            data: Element notes and the questions that target them
            elements: ['007', '009']
          - title: Serve the page and keep it in sync
            elements: ['007', '008']
      - title: Sam answers the question and leaves comments
        elements: ['002', '008', '007']
        steps:
          - title: Answer the question
            detail: Sam chooses to hide email addresses. The agent sees the answer on the map.
            data: An Answer section on the question note
            elements: ['008', '007', '009']
          - title: Leave a comment and send it to the agent
            data: Saved comments in review.json
            elements: ['008', '007']
      - title: The agent revises the design
        detail: The agent works through every comment and records what it did with each one.
        elements: ['004', '009']
      - title: Sam approves, and building can start
        elements: ['002', '008', '007']
        steps:
          - title: Record approval of exactly what Sam saw
            elements: ['007', '009']
          - title: Optionally export a reading copy
            data: The Markdown companion
            elements: ['002', '007']
workflows:
  - id: open
    title: Open a design
    change: added
    summary: The agent starts a local server. It checks the map and sends the design to the browser only if the links are valid.
    steps:
      - id: start
        title: Start the review
        from: "004"
        to: "007"
        via: design-doc
        summary: The skill tells the agent to check the named map and keep the review command running while the reviewer works.
      - id: read
        title: Read the map
        from: "007"
        to: "009"
        via: Files tracker
        summary: The server reads the local records and checks their links. An unknown element stops the build and identifies what the agent must fix.
      - id: display
        title: Display the design
        from: "007"
        to: "008"
        via: Local review page
        summary: The server sends the checked design and browser controls together. The reviewer can read the brief and open a question without a public link.
  - id: answer
    title: Answer a question
    example: Sam chooses to hide email addresses on the team page. If a colleague has already answered, Sam must check that answer first.
    change: added
    summary: The server records the reviewer's answer on the map and returns the saved result. A stale request cannot overwrite a newer decision.
    steps:
      - id: submit
        title: Submit the answer
        from: "008"
        to: "007"
        via: POST /api/design-review
        summary: The browser sends the answer, question ID, and version on screen. If the version has changed, the reviewer must check the current decision before resubmitting.
      - id: resolve
        parent: submit
        title: Resolve the question
        from: "007"
        to: "009"
        via: Files tracker
        summary: The server checks the answer against the available choices and resolves the question with that answer. A correction appends a dated entry.
      - id: confirm
        title: Show the saved answer
        from: "007"
        to: "008"
        via: POST /api/design-review
        summary: The server returns the updated review status. The browser shows the recorded answer. The team must decide how long it stays in view.
  - id: published
    title: Review a published copy
    change: removed
    summary: The developer used to publish a copy on GitHub and transfer decisions by hand. A later edit could leave the copy out of date.
    steps:
      - id: publish
        title: Share the copy
        from: "002"
        to: "010"
        via: Pull request
        summary: The developer opened a pull request with an exported design. Reviewers needed access to the repository.
      - id: comment
        title: Collect comments
        from: "002"
        to: "010"
        via: Pull request
        summary: Developers left comments on the copy. The author had to match each answer to the right question on the map.
structure:
  - id: cli
    parent: code
    name: cli/
    kind: Package
    change: changed
    summary: Run a private review and save decisions on the map while keeping Markdown export available.
    elements: ["003", "006"]
    before:
      summary: Export a document for review on GitHub.
  - id: src
    parent: cli
    name: src/
    kind: Directory
    summary: Keep command entry points separate from review rules and presentation.
  - id: commands
    parent: src
    name: commands/
    kind: Directory
    summary: Handle the commands developers run from a terminal.
  - id: command
    parent: commands
    name: design-doc.ts
    kind: Module
    change: changed
    summary: Start the server, serve the checked design, and send answer requests to the review rules.
    elements: ["007"]
    steps: [start, display, submit]
    before:
      name: export.ts
      summary: Write the Markdown copy for publication.
      elements: ["007"]
      steps: [publish]
  - id: publisher
    parent: commands
    name: publish.ts
    kind: Module
    change: removed
    summary: Open a GitHub pull request for the reviewer to comment on.
    elements: ["010"]
    steps: [publish, comment]
  - id: lib
    parent: src
    name: lib/
    kind: Directory
    summary: Check the map and enforce the rules for changing it independently of the browser.
  - id: parser
    parent: lib
    name: design-doc.ts
    kind: Module
    change: changed
    summary: Validate map references and build the design for both the browser and the Markdown copy.
    elements: ["007", "009"]
    steps: [read, display]
    before:
      summary: Build only the Markdown copy from the map.
      steps: [publish]
  - id: lifecycle
    parent: lib
    name: design-lifecycle.ts
    kind: Module
    change: added
    summary: Check the submitted version, validate the answer, and return the current review status after saving.
    elements: ["007"]
    steps: [submit, resolve, confirm]
    constraint: Only the server may authorize a write. Reject stale requests before changing the map.
  - id: tracker
    parent: lib
    name: design-map.ts
    kind: Module
    change: added
    summary: Write the answer and resolve the question through the selected tracker. Keep previous answers when the reviewer makes a correction.
    elements: ["007", "009"]
    steps: [resolve]
  - id: viewer
    parent: src
    name: viewer/
    kind: Directory
    change: added
    summary: Present the design and collect feedback without giving the browser direct access to project files.
    elements: ["008"]
  - id: questions
    parent: viewer
    name: design-questions.tsx
    kind: Module
    change: added
    summary: Show the question form and the answer the server recorded. The confirmation choice affects this screen.
    elements: ["008"]
    steps: [submit, confirm]
```
</details>
