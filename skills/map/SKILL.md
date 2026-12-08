---
name: map
description: The entry point for planned work. A map is a graph of question and work nodes. Charts one if none exists – an opening grill, meaning a round of interview questions, that fixes the destination and surfaces the fog, meaning what cannot yet be stated precisely – and works the frontier, the nodes ready to be worked now, if one does. No tiers and no routing – the graph is however big the fog made it, and nothing declares which. Invoke whenever decisions need settling before work can start, the request is foggy or underspecified, or a map already exists and has open nodes. Use implement instead when the way is already clear.
argument-hint: "[map name, or the request to chart]"
---

## User input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

# Map

## Tracker

Nodes live behind a pluggable tracker. A backend declares four operations –
create, read, update, list. ACStack builds everything else from those four:
frontier, claim, resolve and walk.

Two backends ship in this skill's directory: `trackers/github.md` for repos
with GitHub auth, and `trackers/files.md` as the fallback.

ACStack keeps project data in the project folder, the path
`~/.claude/acstack/bin/acstack project-data path` prints. If `project.yaml` is
absent, chart in conversation without tracker writes. Before persisting a map,
ask the user to establish its project settings through `/acstack:setup`;
do not create configuration implicitly. Invalid configuration or resolution
errors require repair under Project configuration in `orchestrator/AGENTS.md`.
`workflow.maps.tracker` in `<project folder>/project.yaml` (`github` or `files`) records
the project's choice. If the key names a backend, read the matching doc and use
its operations. If the key is absent, pick at materialisation time – the moment
you first write the map's nodes down.

Recommend `github` when the repo qualifies, `files` otherwise. Confirm the
choice with the user. Then write the key, so later sessions need not re-decide.
## Which mode

One command runs two modes, and what already exists picks between them. When
a tracker is configured, check it for existing maps – `ls "$(~/.claude/acstack/bin/acstack project-data path)/maps/"` on the files
backend, `gh label list --search "map:" --json name` on GitHub.

If `$ARGUMENTS` names a map, or exactly one exists, work its frontier – the
nodes ready to work now. If none exists, chart. If several exist and
`$ARGUMENTS` does not pick one, ask.

There are no tiers. One question is a small map or no map. Fifty questions is
still one map.

## Charting

1. **Fix the destination first.** Grill for what done looks like (invoke the
   `grilling` skill), stated as an outcome someone can observe. The destination
   is the root of everything that follows – settle it before any other question.

2. **Work backwards into goals.** Ask "what must be true for this to hold?"
   of the destination. Each answer is a goal: an outcome, with a hypothesis
   (why reaching it makes its parent true) and a "done when" signal. Ask the
   same question of a goal only when you cannot settle or test it directly.
   Decisions, research, work, and elements hang below the goal they serve.
   Plan to test the riskiest hypothesis first, with research or a throwaway
   prototype, before anything is built on it.

3. **Load the frontend branch on a frontend destination.** `frontend.md`
   beside this skill holds five more rules. Read it when the destination
   touches `frontend.directory`, the path in `<project folder>/project.yaml` where the
   frontend lives. Every other map skips it.

4. **Open with a breadth-first grill.** Work the conversation frontier in
   rounds per the grilling skill. Explore the codebase for facts as you go –
   facts are your job, never the user's. Try a throwaway prototype before you
   ask the user anything (grilling's "Run it before you ask it").

5. **Apply the fog test to what surfaced.** A question you can state precisely
   now is `open`. One you cannot state is `fog` – record it without forcing it
   sharp. The test is whether you can *state* the question precisely, not
   whether you can answer it.

6. **Classify fog.** Blocking fog changes the design; clear it before
   implementation. Deferred fog needs later evidence or sits below the
   design's scope; record the evidence or event that reopens it. Never defer
   fog because asking feels inconvenient.

### Progressive materialisation

Before deciding whether the map must persist, apply the design review gate:

- Invoke `/acstack:design-doc` for shared behavior, component boundaries, or data-flow decisions, in conversation-only work as well as persisted maps. Skip it when those decisions are absent, including pure copyediting
- Its elements are `element` nodes on the same map as the questions and work; follow `/acstack:design-doc` to write them and the questions that target them
- Run `~/.claude/acstack/bin/acstack design-doc <map>` for live review and reconcile saved comments through `design-review reconcile`
- Stop for approval only under When to stop for the user in `orchestrator/AGENTS.md`: the plan decides something the user has not, or changes a contract or module boundary. When you stop, require `approval.valid: true` from `~/.claude/acstack/bin/acstack design-review status <map>` before implementation. Regenerating presentation alone preserves approval
- Use `node walk` and `node frontier` for planning views, not architecture generation
- Fog that surfaces during implementation: return design-changing fog to `/acstack:map`, keep other fog with its reopening trigger, and revise the element nodes. Stop for approval again only when the revision meets When to stop for the user

The machinery appears only when it must persist. After the opening grill:

- **No fog surfaced** – say so and proceed to the work
- **At most one session's worth** – settle it in conversation and invoke
  `record-context` on each decision
- **More than one session's worth** – materialise the map and work the frontier
  across sessions

The test is mechanical. Will the fog outlive this session?

### Materialising

Create map nodes only once charting requires persistence. Pick the tracker (see [Tracker](#tracker)), then create the nodes with its `create`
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
    - Write each design element as an `element` node, per `/acstack:design-doc`
    - Hang questions about an element off that element with `answers:`
    - Leave elements open; only the user locks them
    - Reconcile saved feedback explicitly; surface conflicts as decision nodes
- On the files backend, nodes live in `<project folder>/maps/`, outside the repository; on the GitHub backend they are issues. Maps never live in Git
  ([`trackers/files.md`](trackers/files.md) gives the details).

## Working the frontier

All commands below are the files backend's shape – on GitHub, compose the
same queries per `trackers/github.md`.

Before step 1, copy the bold title of each numbered step below into your todo
list word for word, ahead of any task-specific items. A step you skip stays in
the list, marked `skip: <reason>`.

1. **Orient.** The packaging walk (`acstack node walk --map <name>`) – the root
   and pinned nodes in full, everything else gisted, meaning title and status
   only. Zoom in with `node read <id>` when a gist matters. Do not load
   every body.

    Also check `node list --map <name> --status claimed`. A claim marks a node
    someone is working, so a dead session's claim hides it from the frontier
    forever. If a claim exists and you know of no session working it, ask the
    user and release it (`--status open`).

2. **Query the frontier.** `acstack node frontier --map <name>` – open nodes
   with no unresolved blockers. A goal joins only once nothing beneath it is
   unsettled. The node heading the critical path comes first, then the
   shallowest provenance depth, with number only as a tiebreak. Provenance
   depth is how many `answers` links separate a node from the root, so the
   broadest questions come next. The query never returns the root.

    The critical path is the chain of unsettled nodes with the most estimated
    hours between now and the root. `acstack node critical-path --map <name>`
    prints it, first to unblock first. Report it when the user asks what
    stands between them and done.

    A goal on the frontier needs one of two moves. Check its "done when"
    signal and resolve it, or, if it cannot be checked yet, decompose it into
    more goals or the nodes that settle it.

3. **Route by `mode` – the only field the machine routes on** (`kind` describes
   the node, never its route; the one exception is `element`,
   which never reaches the frontier because only the user locks it):
    - `hitl` nodes: run grilling rounds over them. A round is the whole hitl
     frontier.
    - `afk` nodes: claim and run without the user. Choose direct work or useful delegation
     under the shared Implementation discipline in `orchestrator/AGENTS.md`.

     Implementation work follows `/acstack:implement`'s procedure – it owns
     the claim-execute-resolve flow and adaptive verification. Do not restate that flow here. Invoke it.

4. **Claim, then resolve** – `afk` nodes only. A `hitl` resolution happens
   inside the grilling round, with no claim step. Both are compositions over
   `update`:

   ```bash
   ~/.claude/acstack/bin/acstack node update <id> --map <name> --status claimed
   ~/.claude/acstack/bin/acstack node update <id> --map <name> --status resolved \
     --append-body "## Answer

   <what was decided or done, and why>"
   ```

   Work stays inside the claim, with no per-phase bookkeeping. If the work stalls or fails, release the claim
   (`--status open`) and the node is plainly open again.

5. **After every resolution**, in order:
    - Invoke `record-context`
    - Create nodes for anything the resolution surfaced
    - Classify new fog by whether it changes the design
    - Create the critique node when the resolved node changed the frontend,
      per `frontend.md`
    - Reopen design review when element nodes, saved comments, or questions targeting them change
    - Recompute the frontier

    A surfaced node hangs off the node you just resolved.

    A shallow node arriving late jumps the queue unless the critical path runs
    elsewhere – that is correct, something big just opened up.

    Goals stay revisable. When a resolution shows that work under a goal will
    cost much more than expected, create a hitl `decision` node answering that
    goal: keep it, narrow it, or drop it. Dropping a goal marks it
    `out-of-scope`, along with every unsettled node beneath it; otherwise that
    work stays on the frontier and holds up the goal above.

6. **Graduate fog as it sharpens.** When you can state a fog node precisely,
   run `update <id> --status open` – one field, one write. Rewrite the title
   and body to the sharp statement if they drifted.

Never filter on leaf position or "has a resolved question above it". Work
nodes can hang anywhere, including straight off the root – a bug is work with
no question above it.

## Done

The map clears when the frontier is empty and no fog remains. Deferred fog can
let implementation start, but archive still needs an answer or an out-of-scope
resolution.

The durable residue is what the map leaves behind – the tests that pin the
built behavior, the ADRs and glossary entries through `record-context`. You
have already extracted it along the way.

Report what the map settled. Point at anything the map left `out-of-scope`.

Then invoke `archive` to close the map out. It re-checks the gate itself and
refuses if anything is still open. It verifies the residue actually landed,
resolves the root, and asks before disposing of the nodes.
