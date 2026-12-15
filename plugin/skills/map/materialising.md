# Materialising a map

Reference for [SKILL.md](SKILL.md): how to turn a charted map into nodes.


Create map nodes only once charting requires persistence. Pick the tracker (see [Tracker](SKILL.md#tracker)), then create the nodes with its `create`
operation. First the root:

```bash
# files backend – github.md has the equivalent
~/.claude/acstack/bin/acstack node create --map <name> --title "<destination>" \
  --kind destination --label "<at most four words>" --summary "<one sentence>" \
  --body "<the destination, as settled>"
```

- The root is the destination. Pass no `--status` flag, so it opens.

    The root's state follows its subtree. It stays open while any node below
    it is open, fog or claimed. `archive` resolves it when the map clears.
    Nothing else writes the root's status, and the frontier never returns it.

- The root counts as pinned without the flag, and on GitHub it carries the
  `root-node` label. The walk returns pinned nodes in full at the start of
  every session, so every session orients to the root.

- On GitHub, every node body opens with a header line that encodes its edges.
  [`trackers/github.md`](trackers/github.md) holds the format. The files backend writes none.

- Every node carries a required `kind` and `label`, its short name.
  Work nodes, goals, and the destination add a one-sentence business `--summary`.
  [`trackers/files.md`](trackers/files.md) holds the kinds, the caps, and the CLI's contract.

- Each goal from charting becomes a `goal` node answering the goal or
  destination it serves. Its body states the hypothesis and the "done when"
  signal:

    ```bash
    ~/.claude/acstack/bin/acstack node create --map <name> --kind goal \
      --answers <parent goal or root id> --title "<the outcome>" \
      --label "<at most four words>" --summary "<one sentence>" \
      --body "Hypothesis: <why this makes the parent true>

    Done when: <the observable signal>"
    ```

- Add `--estimate <hours>` to a node when you can judge its effort. The
  critical path weighs by it and counts a node without one as 1, so skip it
  rather than guess.

- Node bodies are plain prose, with no diagram. The design doc is the one visual.

- Standing preferences for the effort become one resolved node. Style rules
  and constraints the grill surfaced go there. Create it with
  `--answers <root id> --kind notes --label "<at most four words>" --pinned`.

- Every other surfaced question becomes a node. Give it `open` or `fog` per
  the fog test.

    Pass `--answers <id>` to name the node whose resolution surfaced it. That
    link is the node's provenance, the trail back to the root. Pass
    `--blocked-by` only where you genuinely cannot settle one node before
    another.

- `mode` defaults to `hitl` – human in the loop, meaning a person answers it.

    A node earns `afk` – away from keyboard, meaning an agent settles it alone
    – only by containing no decision. Research earns it, and so does work
    whose questions are all settled. Get this wrong and an agent quietly
    decides something that was the human's.

- Write every title and body per the `writing` skill.
- Nodes describe behaviour, not file paths. A node can sit on the frontier for
  weeks while the codebase moves – you resolve the paths at claim time.

- When a design is required:
    - Follow `/acstack:design-doc` to write the brief on the root and each design element as an `element` node
    - Link workflows and code structure to those elements in the root's `Design doc` block
    - Trace each handoff and failure path. Attach open choices to the responsible element with `answers:`
    - Give each implementation task a `work` node. Its `answers:` link names the element or goal it delivers. Its `blocked-by` list sets dependencies in the Plan
    - Leave elements open; only the user locks them
    - Reconcile saved feedback explicitly; surface conflicts as decision nodes
- On the files backend, nodes live in `<project folder>/maps/`, outside the repository; on the GitHub backend they are issues. Maps never live in Git
  ([`trackers/files.md`](trackers/files.md) gives the details).
