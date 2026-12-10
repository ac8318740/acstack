---
status: open
mode: hitl
kind: element
label: "Map nodes"
summary: "Holds the design as element nodes and the questions that target them."
answers: "001"
blocked-by: []
---

# Map nodes

Map nodes define the design; GitHub hosts a published copy of the Markdown companion only if the developer chooses to share it.

- The map drives the review
    - The Review command and server read the element nodes through the map's tracker to generate the browser view and Markdown companion
    - Revise element nodes when the design changes
    - Answers and approval from the browser resolve map nodes through the same tracker
- GitHub hosts a published copy
    - The Project developer can commit and push the generated companion for others to read on GitHub
    - On the GitHub tracker the map itself lives in issues; this diagram's publication arrow is separate from that

<details>
<summary>Design element</summary>

```yaml
kind: store
tech:
- Markdown with YAML front matter
- GitHub Issues
location: Markdown files in the project folder, or GitHub issues on the GitHub tracker
tables:
- name: nodes
  summary: One Markdown file per node; these are the fields in its front matter, plus the body.
  columns:
  - {name: id, type: string, key: primary, notes: Zero-padded number from the file name}
  - {name: status, type: 'enum: open, claimed, resolved, fog, out-of-scope'}
  - {name: mode, type: 'enum: hitl, afk', notes: hitl needs a person; afk an agent settles alone}
  - {name: kind, type: 'enum: destination, goal, notes, decision, research, work, element'}
  - {name: label, type: string, notes: Short name for drawing}
  - {name: summary, type: string, nullable: true, notes: One plain sentence for a business reader}
  - {name: answers, type: string, nullable: true, references: nodes.id, notes: The parent node; empty only on the root}
  - {name: estimate, type: number, nullable: true, notes: 'Effort in hours, for the plan'}
  - {name: body, type: Markdown, nullable: true, notes: 'Prose, plus the collapsed Design element or Design question block'}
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
