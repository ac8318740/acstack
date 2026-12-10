# Maps chart backwards through goal nodes, and the frontier serves the critical path first

A map now charts backwards from its destination. Each answer to "what must be true for this to hold?" becomes a `goal` node, a seventh kind, holding a hypothesis and a "done when" signal. A goal waits on every live node beneath it, so it reaches the frontier only once nothing under it is unsettled. Then someone either decomposes it further or checks its signal and resolves it. The frontier puts the critical-path node first, then shallowest depth, then id. The critical path is the chain of unsettled nodes with the most estimated effort between now and the root. A node may carry an optional `estimate` in hours, and one without it weighs 1.

This amends [0022](0022-design-elements-are-a-sixth-node-kind.md), where kind routed only `element`. Now `goal` routes too.

## Considered options

- Keep goals off the frontier and let the skill text prompt decomposition. Rejected: nothing would surface a goal whose children have all settled, so "go deeper only as needed" would depend on an agent remembering.
- Rename the root's kind to `goal`. Rejected: existing maps would need a migration, and the root already behaves as the top goal.
- Weigh the critical path by node count alone. Rejected by the user: one long research node would count the same as one quick edit.
- Order the frontier by depth alone and offer the critical path as a separate query. Rejected: the chain that decides when the map finishes would wait behind shallow side questions.

## Consequences

- A goal holds once what serves it holds. A node's live blockers and, for a goal or the root, every live node whose nearest live goal-or-root ancestor it is, are what it waits on. `criticalPath()` and `frontier()` in `cli/src/lib/nodes.ts` share that rule.
- A node can never be blocked by the root or by a goal it serves: `create` and `update` refuse that edge. A longer wait cycle, such as two goals whose work blocks each other, makes `node frontier` and `node critical-path` fail and print the loop. Writes do not check for those, so the edits that repair the map always go through.
- `estimate` is a frontmatter field on the files tracker and a header field on GitHub. Nodes without one keep working, so existing maps need no migration.
- Goals are never locked. When work under a goal proves costly, a hitl decision node answering the goal asks whether to keep, narrow, or drop it. Dropping it marks the goal and its unsettled subtree `out-of-scope`. The code does not cascade the drop, so the map skill tells the agent to.
