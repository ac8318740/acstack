---
status: open
mode: hitl
kind: element
label: "Project developer"
summary: "Asks the agent for a review, answers questions, and decides whether to approve the design."
answers: "001"
blocked-by: []
---

# Project developer

<details>
<summary>Design element</summary>

```yaml
kind: actor
icon: user-round
connections:
- to: '004'
  direction: one-way
  label: Requests design guidance from
- to: '010'
  direction: one-way
  label: Published a copy for review on
  change: removed
```
</details>
