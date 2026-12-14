---
status: open
mode: hitl
kind: element
label: "Agent skills"
summary: "Guide the agent through writing the design, opening the review, and accounting for each comment."
answers: "001"
blocked-by: []
---

# Agent skills

<details>
<summary>Design element</summary>

```yaml
kind: component
parent: '003'
icon: book-open
technology: [Markdown]
interfaces: [/acstack:design-doc]
change: changed
before:
  summary: Guide the agent through exporting the design for publication.
channels:
- agent
connections:
- to: '007'
  direction: one-way
  label: Guide the agent to run
  change: changed
```
</details>
