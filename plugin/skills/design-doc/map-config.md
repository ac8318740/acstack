# Link the design views on the map

Give each element its own `Design element` block. Put shared requirements, journeys, and code links in one `Design doc` block on the root, as in the [worked map](../../../docs/examples/design-doc/acstack/maps/acstack-design/001-acstack-design-review.md). See [elements.md](elements.md) for tables, mocks, and worked examples using `flows`.

## An element owns its interfaces and connections

The server (`007`) and browser (`008`) exchange review data. Declaring the connection once lets workflows reference it in either direction.

````markdown
<details>
<summary>Design element</summary>

```yaml
kind: service
parent: "006"
icon: server
technology: [Node.js, TypeScript, HTTP]
interfaces: [design-doc, Local review page, POST /api/design-review]
change: changed
before:
    summary: Export a Markdown copy for the developer to publish.
    technology: [Node.js, TypeScript]
    interfaces: [export]
connections:
    - to: "008"
      direction: bidirectional  # one-way | bidirectional
      label: Exchanges review data with
      change: added
```
</details>
````

## The root connects workflows and code to the architecture

The browser sends the answer to the server. The command module passes it to the review rules that protect newer decisions. Follow the same IDs across the three views.

````markdown
<details>
<summary>Design doc</summary>

```yaml
summaries:
    architecture: The server owns writes to the plan. The browser collects decisions.
    workflows: The reviewer submits an answer. The server refuses it if the plan has changed.
    code: The command hands requests to the review rules before any write.
concerns:
    - id: stale-writes
      name: Protect newer decisions
      elements: ["007", "008"]
      requirement: A stale page cannot overwrite a later decision.
      response: The browser sends the version on screen. The server checks it before saving.
workflows:
    - id: answer
      title: Answer a question
      summary: The reviewer sends an answer for the exact version on screen.
      change: added
      example: Sam chooses to hide email addresses on the team page.
      steps:
        - id: submit
          title: Submit the answer
          summary: The browser sends the choice and version. The server rejects a stale version.
          from: "008"
          to: "007"
          via: POST /api/design-review
        - id: resolve
          parent: submit
          title: Resolve the question
          summary: The server saves the answer on the question and marks it resolved.
          from: "007"
          to: "009"
          via: Files tracker
structure:
    - id: commands
      parent: code
      name: commands/
      kind: Directory
      summary: Handle commands developers run from a terminal.
    - id: command
      parent: commands
      name: design-doc.ts
      kind: Module
      summary: Start the local server and pass submitted answers to the review rules.
      change: changed
      elements: ["007"]
      steps: [submit]
      constraint: The command must never write an unchecked answer.
      before:
          name: export.ts
          summary: Export a copy for manual review.
          steps: []
```
</details>
````

## Check the links in both versions

- Name at least two affected elements per concern. State both the requirement and how those elements meet it
- Give every workflow, step, and code entry a stable, unique `id`. Use lowercase letters, digits, and single hyphens between words, starting with a letter (80 characters maximum). Avoid collisions with map nodes and flows, and reserve `brief`, `architecture`, `workflows`, `code`, and `plan`
- Write a workflow per distinct outcome. Use `steps` in execution order, from the trigger through confirmation or failure. A separate recovery path can have its own workflow
    - Give a concrete `example` when it helps
    - Keep steps in a flat list. To group a substep, set `parent` to an earlier step ID in the same workflow. Nesting explains detail; it does not set execution order
    - Each `from` and `to` pair must follow an existing connection. Only a bidirectional connection works in reverse. Optional `via` must match an interface on either endpoint
    - If the step has no connection, check who actually acts. Add a missing relationship or correct the step. Never draw an arrow just to pass validation
- Describe the affected code with `Package`, `Directory`, and `Module` entries. Use `parent: code` at the top, then the containing package or directory ID. Each `name` is one path segment; end packages and directories with `/`
    - Link `elements` and `steps` by ID. Use `constraint` for a rule the implementation must preserve. Avoid a repository inventory
    - For a change, keep the ID and put earlier `name`, `summary`, `elements`, or `steps` in `before`. Use an empty list for links that did not exist before
