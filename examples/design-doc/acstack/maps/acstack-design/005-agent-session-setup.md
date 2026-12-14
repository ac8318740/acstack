---
status: open
mode: hitl
kind: element
label: "Agent session setup"
summary: "Makes ACStack's commands and project rules available when the agent starts."
answers: "001"
blocked-by: []
---

# Agent session setup

<details>
<summary>Design element</summary>

```yaml
kind: component
parent: '003'
icon: settings
tech: [Claude Code plugin hooks, Codex, pi extensions]
channels:
- agent
connections:
- to: '004'
  direction: one-way
  label: Registers
```
</details>
