---
status: open
mode: hitl
kind: element
label: "Review command and server"
summary: "Checks and serves the design, records review decisions, and refuses writes from an outdated page."
answers: "001"
blocked-by: []
---

# Review command and server

## What the server checks before saving

The server checks that the reviewer is still looking at the current version and that the answer fits the question. It returns the updated status after the tracker records the answer.

### Two reviewers answer at once

If a second reviewer submits an older version, the server refuses the write. The reviewer can read the saved answer and explicitly change it. The map keeps both entries.

### A tracker fails during a write

A failed request does not confirm a save. Check the question on the map before trying again. If GitHub saved the answer but failed to close the issue, retrying the same answer lets the tracker finish without appending it twice.

<details>
<summary>Design element</summary>

```yaml
kind: service
parent: '006'
icon: server
technology: [Node.js, TypeScript, HTTP, zod, yaml]
interfaces: [design-doc, Local review page, POST /api/design-review]
change: changed
before:
  summary: Export a Markdown copy for the developer to publish.
  technology: [Node.js, TypeScript]
  interfaces: [export]
channels:
- cli
- web
connections:
- to: '009'
  direction: one-way
  label: Reads and resolves questions in
  change: changed
- to: '008'
  direction: bidirectional
  label: Exchanges review data with
  change: added
mocks:
- title: Terminal output
  markdown: terminal.md
```
</details>
