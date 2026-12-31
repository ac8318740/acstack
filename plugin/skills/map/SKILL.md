---
name: map
description: The entry point for planned work. Use for unclear requirements, decisions that block work, or continuing an open map. Use implement for clear requests.
argument-hint: "[map name, or the request to chart]"
---

## User input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

# Map

## Start or continue a record map

Use record maps for new work. Read `docs/workflows.md` for request examples. Confirm project setup before saving. Check `~/.acstack/bin/acstack project-data location maps` and look for `<name>/records/`. Use `~/.acstack/bin/acstack maps <name>` to check readiness and closure. Never treat an unreadable map as absent. Ask when several efforts fit.

1. State the objective and its check. Use `--input -` for a checked `create` or `edit`. Give each record a permanent ID and a clear title. Add `outcome` records only for independently verifiable results. Keep `task` checks observable. Use `start` when work cannot begin and `finish` when only completion must wait.
2. Use `question` with `affects` for decisions, `investigation` for research, and `responsibility` for who should answer. Ask only for user decisions. [Make each decision stand alone](../design-doc/SKILL.md#make-each-decision-stand-alone): give a concrete scenario, compare consequences, and recommend a choice when justified. Record governing `rules` where they apply. Confirm overlapping scope before comparing other maps.
3. Use `design-doc` when the change affects a user interface, shared behavior, component boundaries, or data flow. For UI changes, declare `ui: true` and link the interactive mock before seeking approval. Include only the pages it affects, each meeting that skill's bar. A task-only map needs no design. Give ready work to `implement`. For direct edits, inspect each changed record and affected links before submitting the literal action `"accept-edits"`. Never treat edited text as approval. Use `archive` after integration.

### Write each record for a reviewer

Apply [writing](../writing/SKILL.md) at every level. A reviewer may arrive directly from a diagram or search result.

- Give the item a literal `title`. In `summary`, say what it does and why it matters. Keep the main consequence or risk visible without opening the details.
- Use `body` for the explanation someone would otherwise have to ask for. Start with the answer, group reasons by the question they answer, and illustrate surprising behavior with the map's example. Leave facts in their structured fields and link supporting decisions. Omit the body when it adds nothing.
- For an outcome or task, describe the observable difference and how the `check` proves it. Explain a surprising dependency or division of work where it affects delivery.
- For a decision, distinguish the current answer from earlier alternatives. Explain what follows from the answer on the affected records. Keep the answer itself in the review history.

Before sharing, read just the titles and summaries in order. Can a newcomer tell what will change? Open one item in isolation. Can they explain why it works this way, what could go wrong, and what remains undecided?

Skip the legacy sections below for record maps. For a legacy map, preserve its tracker and history. Offer a preview before any conversion. Never switch trackers silently.

## Legacy tracker

Nodes live behind a pluggable tracker. A backend declares four operations –
create, read, update, list. ACStack builds everything else from those four:
frontier, claim, resolve and walk.

Two backends ship in this skill's directory: `trackers/github.md` for repos
with GitHub auth, and `trackers/files.md` as the fallback.

ACStack keeps project data in the project folder, the path
`~/.acstack/bin/acstack project-data path` prints. If `project.yaml` is
absent, chart in conversation without tracker writes. Before persisting a map,
ask the user to establish its project settings through `/acstack:setup`;
do not create configuration implicitly. Invalid configuration or resolution
errors require repair under Project configuration in `orchestrator/AGENTS.md`.
`workflow.maps.tracker` in `<project folder>/project.yaml` (`github` or `files`) records
the project's choice. If the key names a backend, read the matching doc and use
its operations. If the key is absent, confirm where the existing nodes live before continuing. Ask before writing issues.

## Which mode

One command runs two modes, and what already exists picks between them. When
a tracker is configured, check it for existing maps – `ls "$(~/.acstack/bin/acstack project-data path)/maps/"` on the files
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
- Run `~/.acstack/bin/acstack design-doc <map>` for live review and reconcile saved comments through `design-review reconcile`
- Stop for approval only under When to stop for the user in `orchestrator/AGENTS.md`: the plan decides something the user has not, or changes a contract or module boundary. When you stop, require `approval.valid: true` from `~/.acstack/bin/acstack design-review status <map>` before implementation. Regenerating presentation alone preserves approval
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

Create map nodes only once charting requires persistence. Follow [materialising.md](materialising.md): the root first, then one `goal` node per goal with its hypothesis and "done when" signal, then a node for every other surfaced question.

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
    - `hitl`: ask the whole human frontier in one grilling round. Resolve each
      answered node without claiming it. Append `## Answer` with the decision and why.
    - `afk`: invoke `/acstack:implement` to claim, verify, and resolve the work.

4. **After every resolution**, in order:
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

5. **Graduate fog as it sharpens.** When you can state a fog node precisely,
   run `update <id> --status open` – one field, one write. Rewrite the title
   and body to the sharp statement if they drifted.

Never filter on leaf position or "has a resolved question above it". Work
nodes can hang anywhere, including straight off the root – a bug is work with
no question above it.

## Done

The map clears when the frontier is empty and no fog or claims remain. Deferred fog can
let implementation start, but archive still needs an answer or an out-of-scope
resolution.

The durable residue is what the map leaves behind – the tests that pin the
built behavior, the ADRs and glossary entries through `record-context`. You
have already extracted it along the way.

Report what the map settled. Point at anything the map left `out-of-scope`.

Then invoke `archive` to close the map out. It re-checks the gate itself and
refuses if anything is still open. It verifies the residue actually landed,
resolves the root, and asks before disposing of the nodes.
