# ACStack CLI

Use the CLI to manage ACStack projects, review designs, and work with maps.

The CLI ships prebuilt inside the `acstack` npm package alongside the skills
and host integrations. Claude Code and Codex install that package through the
`ac-agentic-coding` marketplace; pi uses `pi install npm:acstack`.
You need no separate CLI installation or runtime build.

After session startup, run `~/.claude/acstack/bin/acstack --help` to use the bundled CLI. The examples below use `acstack` for short.

Startup leaves another `acstack` on `PATH` alone. Otherwise it links `~/.local/bin/acstack`, which only works by name if `~/.local/bin` is on `PATH`.

From a source checkout, run `npm ci` and `npm run build` at the repository root, then `node bin/acstack.js --help`. Use `npm run pack` to pack `dist/package/` for release.

## What it does

The CLI owns the project state. It reads and writes the project data in the
project folder (`acstack project-data path` prints it), including
`project.yaml` and file-backed maps under `maps/<name>/`.

[Learn](reference.md#learn-from-local-sessions) can make separately approved, billable model calls for trials and fictional issue drafts. Posting a draft to GitHub needs separate approval.

| Command | Purpose |
|---|---|
| `acstack project-data` | Locate and migrate project data. Use `location <category>` to check a designated path. |
| `acstack maps <name>` | Show ready tasks, use `--input -` for [checked JSON requests](workflows.md#start-a-record-map), or `--review` for private browser review |
| `acstack list` | List active changes, or legacy specs |
| `acstack show <name>` | Display a change, or a legacy spec |
| `acstack archive` | Archive a completed change |
| `acstack node create/read/update/list/kinds` | Read and write legacy map nodes |
| `acstack node frontier/walk` | Traverse a map |
| `acstack config` | Read and change host and project configuration |
| `acstack design-doc <map>` | Serve a map's design doc for live review |
| `acstack design-review` | Inspect and reconcile design doc revisions |
| `acstack design-gate` | Answer whether a design review runs here |
| `acstack handoff` | Hand work to another agent session |
| `acstack learn` | Review approved session excerpts, manage findings, and test improvements |
| `acstack lint-prose` | Warn about prose that drifts from the writing standard |
| `acstack shape` | Count the units a change adds and removes |
| `acstack teardown plan/apply` | Show which worktrees can go, then remove the approved ones |
| `acstack feedback <message>` | Open a prefilled GitHub issue for ACStack |

Run `acstack --help`, or `acstack <command> --help`, for the full list of options.

For unknown subcommands, the CLI looks for `acstack-<name>` on `PATH`, the way Git does. The retired `map` and `align-viewer` commands direct you to `design-doc` instead.

## Using it from another agent harness

The CLI has no Claude Code dependency. Point your harness at the bundled CLI by absolute path. Load the skills and agent definitions separately if you want the [ACStack workflow](workflows.md).

## Requirements

Node 22 or newer. The bundle contains everything it needs and installs no
dependencies.
