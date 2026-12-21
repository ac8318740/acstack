---
status: open
mode: hitl
kind: element
label: "Review server"
summary: "Shows the design in the browser and saves decisions on the map. It rejects answers from an outdated page."
answers: "001"
blocked-by: []
---

# Review server

## Saving an answer

The server checks the version on Sam's screen and whether his answer fits the question. It confirms the save only after the [map](#009) records his answer.

### Two reviewers answer at once

If a colleague answers first, the server rejects Sam's submission. Sam can read the saved answer and choose Change answer. The map keeps both entries.

### A save fails

Check the question on the map before trying again. If GitHub saved the answer but failed to close the issue, retrying the same answer closes the issue without adding a duplicate.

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
