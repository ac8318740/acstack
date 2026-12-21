---
status: open
mode: hitl
kind: element
label: "Command-line package"
summary: "Bundles the review command, local server, and browser interface so reviewers need no separate web installation."
answers: "001"
blocked-by: []
---

# Command-line package

<details>
<summary>Design element</summary>

```yaml
kind: component
parent: '003'
icon: terminal
technology: [Node.js 22, TypeScript, commander]
change: changed
before:
  summary: Bundle the commands to export and publish the design.
```
</details>
