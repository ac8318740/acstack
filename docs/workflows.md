# ACStack workflows

*The agent verifies each change. It commits only on request.*

ACStack routes a request by what stands in its way: nothing, a bug, or open decisions. The table below the diagram links each step to its rules.

```mermaid
flowchart TD
    R["A request<br/>(feature, bug, refactor)"] --> Q{"What stands<br/>in the way?"}
    Q -->|"nothing: the way is clear"| I["Implement<br/>(implement)"]
    Q -->|"it is broken"| F["Root-cause fix<br/>(fix)"]
    Q -->|"open decisions"| M["Map<br/>(chart, then work the frontier)"]
    M -->|"work nodes"| I
    I --> T["Verify the change<br/>(Implementation discipline)"]
    F -->|clear fix| I
    F -->|open decisions| M
    T -->|on request| C["Review and commit<br/>(commit)"]
    M -->|"all questions and work settled"| A["Archive<br/>(check the decisions landed,<br/>then apply the retention setting)"]
    A --> L[("Tests, ADRs, glossary")]
```

| Box | Owner |
| --- | --- |
| Map | [`skills/map`](../plugin/skills/map/SKILL.md); questions through [`skills/grilling`](../plugin/skills/grilling/SKILL.md), decisions recorded by [`skills/record-context`](../plugin/skills/record-context/SKILL.md) |
| Implement | [`skills/implement`](../plugin/skills/implement/SKILL.md) |
| Root-cause fix | [`skills/fix`](../plugin/skills/fix/SKILL.md) |
| Verify the change | Implementation discipline, Review before commit, and Build verification in [`orchestrator/AGENTS.md`](../plugin/orchestrator/AGENTS.md) |
| Review and commit | [`skills/commit`](../plugin/skills/commit/SKILL.md) |
| Archive | [`skills/archive`](../plugin/skills/archive/SKILL.md) |

Project records live in the project folder; [config-reference.md](config-reference.md) explains where. Parallel work follows [concurrent-work.md](concurrent-work.md).

## Map vocabulary

A map is a set of small records called nodes. Nothing stores the map itself; it is queries over the nodes. ACStack never sorts requests into sizes: there is one path, and only the node count changes.

| Status | Meaning |
| --- | --- |
| `fog` | nobody can state it precisely yet |
| `open` | ready to settle |
| `claimed` | someone is working it |
| `resolved` | settled |
| `out-of-scope` | deliberately dropped |

- **`mode`**: who settles the node. `hitl` is a human; `afk` is an agent alone
- **`answers`**: the one node whose answer raised this one. These links form a tree, which gives a reading order
- **`blocked-by`**: nodes that must resolve before this one starts. These links never loop
- **goal**: a node of kind `goal`, an outcome that must hold for its parent goal or the root to hold. A map charts backwards from the root through goals, and a goal holds once everything beneath it settles
- **critical path**: the chain of unsettled nodes with the most estimated effort between now and the root. A node's optional `estimate` sets its weight, and one without it counts as 1
- **frontier**: the `open` nodes with no unresolved blockers, ready to work now. A goal joins once nothing beneath it is unsettled, and the critical path's first node comes first
- **residue**: what an effort leaves behind: tests, ADRs, and glossary entries

Kinds, labels, and the tracker contract are in [`skills/map/trackers/files.md`](../plugin/skills/map/trackers/files.md).
