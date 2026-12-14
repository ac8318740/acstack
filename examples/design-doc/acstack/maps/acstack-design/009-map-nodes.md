---
status: open
mode: hitl
kind: element
label: "Map nodes"
summary: "Keep the design and its questions together. Each answer stays with its question, including earlier answers after a correction."
answers: "001"
blocked-by: []
---

# Map nodes

A node is one record in the team's plan. The files tracker keeps one Markdown file per node. The GitHub tracker uses one issue per node. Either tracker can hold the original design independently of any copy a developer shares.

<details>
<summary>Design element</summary>

```yaml
kind: store
icon: files
location: Markdown files in the project folder, or issues in the team's GitHub repository
technology: [Markdown, GitHub Issues]
interfaces: [Files tracker, GitHub tracker]
tables:
- name: nodes
  summary: One Markdown file per node. These fields describe its front matter and body.
  columns:
  - {name: id, type: string, key: primary, notes: Zero-padded number from the file name}
  - {name: status, type: 'enum: open, claimed, resolved, fog, out-of-scope'}
  - {name: mode, type: 'enum: hitl, afk', notes: hitl needs a person; afk an agent settles alone}
  - {name: kind, type: 'enum: destination, goal, notes, decision, research, work, element'}
  - {name: label, type: string, notes: Short name for drawing}
  - {name: summary, type: string, nullable: true, notes: One plain sentence for a business reader}
  - {name: answers, type: string, nullable: true, references: nodes.id, notes: The parent node; empty only on the root}
  - {name: estimate, type: number, nullable: true, notes: 'Effort in hours, for the plan'}
  - {name: body, type: Markdown, nullable: true, notes: 'Prose and any design config'}
- name: node_blockers
  summary: The blocked-by list in a node's front matter, one row per entry.
  columns:
  - {name: node, type: string, key: primary, references: nodes.id}
  - {name: blocked_by, type: string, key: primary, references: nodes.id, notes: Must be settled before the node can start}
mocks:
- title: Files tracker layout
  markdown: layout.md
```
</details>
