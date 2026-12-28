# Files tracker

The legacy files backend works offline without authentication. One
markdown file per node under `<project folder>/maps/<name>/`, managed by the ACStack
CLI. Preserve original nodes and review history when closing or upgrading.

The project folder is the path `~/.claude/acstack/bin/acstack project-data path`
prints. It sits outside the repository, and every worktree shares it, so
parallel agents see each other's claims. Only record maps support a designated repository checkout. Never use legacy node commands on a record map.

CLI path: `~/.claude/acstack/bin/acstack`

To enumerate a project's maps: `ls "$(~/.claude/acstack/bin/acstack project-data path)/maps/"`.

## The four operations

| Operation | Command |
| --------- | ------- |
| create    | `acstack node create --map <name> --title <t> --kind <k> --label <l> [--summary <s>] [--estimate <hours>] [--status] [--mode] [--answers <id>] [--blocked-by <ids>] [--pinned] [--body <md>] [--body-file <path>]` |
| read      | `acstack node read <id> --map <name> [--json] [--visuals]` |
| update    | `acstack node update <id> --map <name> [--title] [--status] [--mode] [--kind] [--label] [--summary] [--estimate] [--answers] [--blocked-by] [--pinned true\|false] [--body] [--body-file] [--append-body]` |
| list      | `acstack node list --map <name> [--status <s>] [--json]` |

`create` rejects a node that omits `--kind` or `--label`. `--kind` takes one of
`destination`, `goal`, `notes`, `decision`, `research`, `work`, or `element`. `--label` takes the
node's short name, at most four words and thirty characters.

`--summary` is optional: one plain sentence, on one line, for a business
reader. `create` refuses a blank one, and on `update` an empty string clears it.

`--estimate` is optional: the node's effort in hours, a positive number. The
critical path weighs by it and counts a node without one as 1. On `update` an
empty string clears it.

## No body header

The GitHub backend opens every node body with a header line, because an issue
has nowhere else to put the fields. This backend writes none.

Frontmatter holds the same facts. `answers` and `blocked-by` sit there
directly, the map is the directory name, and the root is the node that
`answers` chains up to. A header here would copy data the CLI already owns
and would be free to drift from it.

`node read` prints the frontmatter, so a reader sees the same facts either
way.

## Composed queries

The CLI builds composed queries from the four operations above, rather than
storing them.
The CLI ships the three this backend would otherwise recompute by hand every
session:

- `acstack node frontier --map <name> [--mode hitl|afk] [--json]` – open
  nodes with no unresolved blockers. A `goal` joins only once nothing beneath
  it is unsettled. The node heading the critical path comes first, then
  shallowest provenance depth, then number. Provenance depth is how many
  `answers` links separate a node from the root.

    The frontier never returns the root, the one node whose frontmatter has no
    `answers`. The root is never work. Nor does it return an `element` node,
    since only the user locks a design element.

- `acstack node critical-path --map <name> [--json]` – the chain of unsettled
  nodes with the most estimated hours between now and the root, first to
  unblock first. A node waits on its unsettled blockers, and a goal or the
  root waits on the unsettled nodes beneath it. A node without an estimate
  counts as 1. The root is never on it.

- `acstack node walk --map <name> [--full] [--json] [--visuals]` – the
  packaging walk: the root first, then each node that hangs off it, depth
  first. The walk prints the root and pinned nodes in full.

Claim and resolve are `update` calls:

```bash
acstack node update <id> --map <name> --status claimed
acstack node update <id> --map <name> --status resolved --append-body "## Answer
..."
```

## What `read` and `walk` strip

Both commands drop every diagram block a node body holds. A diagram block is
the rendered map that older maps hold between `<!-- acstack:diagram -->`
markers. `--visuals` prints the blocks. `--json` always carries
the whole body.
