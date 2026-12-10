# GitHub tracker

First-class backend.

A node is an issue. The map is visible to the whole team, survives every
device, and needs no sync. It requires `gh` authenticated against the repo's
GitHub remote.

## Mapping

| Node concept | GitHub |
| ------------ | ------ |
| node id      | the issue number |
| map          | issue label `map:<name>` on every node |
| title, body  | issue title and body |
| `answers`    | the `answers:` field of the body header, mirrored as a native sub-issue link |
| `blocked-by` | the `blocked-by:` field of the body header, mirrored as a native issue dependency |
| `fog`        | open issue, issue label `fog` |
| `open`       | open issue, no `fog` or `claimed` issue label |
| `claimed`    | open issue, issue label `claimed` |
| `resolved`   | closed as completed |
| `out-of-scope` | closed as not planned |
| `mode: afk`  | issue label `afk` (its absence means `hitl`) |
| `kind`       | issue label `kind:<value>` |
| `pinned`     | issue label `pinned` |
| the root     | issue label `root-node` |
| node `label` | the `label:` field of the body header |
| `estimate`   | the optional `estimate:` field of the body header, in hours |

Create every label at materialisation, in one pass:

```bash
kinds=$(~/.claude/acstack/bin/acstack node kinds) &&
for l in "map:<name>" fog claimed afk pinned root-node \
         $(echo "$kinds" | sed 's/^/kind:/'); do
  gh label create "$l" 2>/dev/null || true
done
```

The CLI owns the set of kinds. The loop reads that set from `acstack node
kinds`, so a kind added to the code reaches this loop with no edit here. A
second copy written out by hand would go stale in silence, since `|| true`
swallows every failure the loop meets.

The loop captures `kinds` first, and the `&&` holds it back until that read
succeeds. An installed CLI too old to know the subcommand prints its own error
and creates no label at all. Reading the kinds inline instead would substitute
an empty list and create the six fixed labels alone, silently.

On a map created before the `goal` kind existed, rerun the loop before the
first goal node; `gh issue create` fails on a label that does not exist.

The `root-node` label is how a reader and a query find the entry point.
Without it, finding the root means walking `parent` links until one is
missing, at one GraphQL call per hop.

To enumerate a repo's maps: `gh label list --search "map:" --json name`.

## The four operations

**create**

```bash
gh issue create --title "<title>" --body "<markdown>" --label "map:<name>[,fog][,claimed][,afk][,pinned][,root-node][,kind:<k>]"
```

**Every body opens with the header line**, which is the first line of the
markdown and carries the node's whole place in the map:

```
map: <name> · root: #12 · answers: #19 · blocked-by: #14, #17 · estimate: 3 · label: Nodes in git?
```

- The root writes `root: this` and omits `answers`
- A node with no blockers omits `blocked-by`
- `estimate` is optional: effort in hours, a positive number. Omit it rather than guess
- `label` is the node's short name, at most four words and thirty characters,
  never the full title

The header does two jobs. A reader landing on the issue from a notification
sees which map it belongs to and what sits above it. Every composed query
below reads its edges from the header, in one `list` call.

Then mirror the edges as native links. Nothing in this workflow reads them
back, because every query below reads the header. They exist so GitHub's own
sub-issue and dependency interface renders the map.

First the provenance parent, which every node except the root has:

```bash
child_id=$(gh api repos/{owner}/{repo}/issues/<child> --jq .id)
gh api -X POST repos/{owner}/{repo}/issues/<parent>/sub_issues -F sub_issue_id=$child_id
```

And each blocking edge, in the same step that wrote the header. One write
that skips the other leaves the two copies out of step.

```bash
blocker_id=$(gh api repos/{owner}/{repo}/issues/<blocker> --jq .id)
gh api -X POST repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by -F issue_id=$blocker_id
```

**read**

```bash
gh issue view <n> --json number,title,body,state,stateReason,labels,url
```

One call. The edges come from the body header, so the tracker calls neither
the dependencies API nor a GraphQL parent query.

**update**

After any write while a design doc review is open, run `~/.claude/acstack/bin/acstack design-review refresh <map>` so the open page rebuilds. The server never polls GitHub.

- Fields: `gh issue edit <n> --add-label / --remove-label / --title / --body`
- Claim: `gh issue edit <n> --add-label claimed`. Release removes it.
- Resolve: append the answer to the body. Then run `gh issue close <n> --reason completed`
- Out of scope: `gh issue close <n> --reason "not planned"`
- Root: only `archive` closes it, once the map clears
- Graduate fog: `gh issue edit <n> --remove-label fog`
- Change an edge: rewrite the header line **and** change the matching native
  link in the same step. Editing one copy alone leaves the two out of step.

- Remove a blocker: drop it from the header, then
  `gh api -X DELETE repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by/<blocker_id>`

**list**

```bash
gh issue list --label "map:<name>" --state all --limit 500 \
  --json number,title,body,state,stateReason,labels,url
```

`body` carries the edges and the node's `label`. `url` is the node's issue address.
Neither field is optional.

`--limit` caps the result. Closed issues count toward it, so history alone
can hit the ceiling. If the result count equals the limit, re-query with a
higher one – a truncated list silently corrupts every composed query.

## Composed queries

Read every edge from the body header, never from the native links. One
`list` call returns the whole graph, because `body` is one of its fields.
Reading the native links instead costs a GraphQL query for the parent and a
REST call for the blockers, per issue, on every round.

- **Frontier**: from `list`, keep open issues without `fog` or `claimed`
  labels. Drop any whose header `blocked-by` names an open issue, and drop
  the issue labelled `root-node` and every issue labelled `kind:element`.
  Drop a `kind:goal` issue while any open issue sits beneath it. Put the
  first node of the critical path first, then order by provenance depth
  (follow header `answers` up to the root), issue number as the final
  tiebreak. Use the CLI pipe below rather than composing this by hand.

- **Critical path**: the chain of open issues with the most estimated hours
  between now and the root. An issue waits on its open blockers, and a goal
  or the root waits on the open issues beneath it. An issue without an
  `estimate:` counts as 1.

    The root is never work. `archive` closes it when the map clears.

- **Walk**: start at the issue labelled `root-node`, then recurse over the
  nodes whose header `answers` names it, in number order. Read the root and
  every `pinned` node in full, and take the title alone as the gist for the
  rest.

- The tracker derives depth from the header chain and never stores it.

The CLI runs all three queries from one `list` pipe:

```bash
issues=$(gh issue list --label "map:<name>" --state all --limit 500 \
  --json number,title,body,state,stateReason,labels,url)
echo "$issues" | ~/.claude/acstack/bin/acstack node frontier --stdin [--mode hitl|afk] [--json]
echo "$issues" | ~/.claude/acstack/bin/acstack node critical-path --stdin [--json]
echo "$issues" | ~/.claude/acstack/bin/acstack node walk --stdin [--full] [--json] [--visuals]
```

`--map` refuses on this backend. The map is not on disk, so a `--map` read
would answer out of an empty directory.

## Degraded remotes

A degraded remote is one where GitHub's native link features are off or not
permitted. Sub-issues and dependencies need a repo with those features
enabled, and either API can return 404 or 403.

Nothing breaks. The body header already carries every edge and every query
already reads it, so a degraded remote loses only GitHub's own link interface.

Skip the failing API call and carry on. Note on the root node that the map
has no native links, so a later session does not retry them on every create.
