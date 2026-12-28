# Separate editable map records from ownership

A project can designate one shared checkout or directory per category. All local worktrees use the same records, while the project folder keeps claims, approvals, and the recovery journal private. An edit can propose a change, but it cannot grant permission or take another worker's claim.

## Consequences

- This amends [0026](0026-durable-records-in-the-repo-live-state-global.md). A designated checkout can become dirty. ACStack never stages records and stops if the checkout changes branches.
- A short writer lock and a journal protect updates across files. A crash can interrupt publication, so the next operation finishes recovery before reading. The index can be rebuilt without resetting ownership.
- [0028](0028-maps-chart-backwards-through-goal-nodes.md) still describes legacy trackers. New records separate outcome membership, design links, and prerequisites for starting and finishing. A completed task alone cannot prove an outcome.
- Local ownership does not coordinate other machines. A Git clone carries no authority to resume another worker's claim.
