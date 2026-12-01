# ACStack CLI

The command-line half of [ACStack](https://github.com/ac8318740/acstack) – a
map-based agentic coding workflow where an agent plans changes as a graph of
nodes before writing code.

The CLI ships prebuilt inside the `acstack` npm package alongside the skills
and host integrations. Claude Code and Codex install that package through the
`ac-agentic-coding` marketplace; pi uses `pi install npm:acstack`.
No separate CLI installation or runtime build is needed.

The SessionStart hook (or pi extension) links it into place. Source checkouts
need `npm --prefix cli ci` and `npm --prefix cli run build` from the repository
root. `npm pack` at the root builds the complete release artifact.

## What it does

The CLI owns the project state. It reads and writes the project data in the
project folder (`acstack project-data path` prints it), including
`project.yaml` and the maps under `maps/<name>/`. It makes no model calls.

| Command | Purpose |
|---|---|
| `acstack project-data` | Locate and migrate the repository's project data |
| `acstack list` | List active changes, or legacy specs |
| `acstack show <name>` | Display a change, or a legacy spec |
| `acstack archive` | Archive a completed change |
| `acstack node create/read/update/list/kinds` | Read and write map nodes |
| `acstack node frontier/walk` | Traverse a map |
| `acstack config` | Read and change host and project configuration |
| `acstack design-doc <map>` | Serve a map's design doc for live review |
| `acstack design-review` | Inspect and reconcile design doc revisions |
| `acstack design-gate` | Answer whether a design review runs here |
| `acstack handoff` | Hand work to another agent session |
| `acstack lint-prose` | Warn about prose that drifts from the writing standard |
| `acstack shape` | Count the units a change adds and removes |
| `acstack feedback <message>` | Open a prefilled GitHub issue for ACStack |

Run `acstack --help`, or `acstack <command> --help`, for the full surface.

Any other subcommand runs `acstack-<name>` from PATH, the way git does.

## Using it from another agent harness

Nothing stops you. The binary is on PATH at `~/.local/bin/acstack` on any
machine with the plugin installed, and it has no Claude Code dependency.

What it does not give you is the *method*. ACStack ships that separately,
as skills and agent definitions that tell an agent how to use these commands.

The CLI runs the commands. The skills and agent definitions define the
workflow.

## Requirements

Node 22 or newer. The bundle contains everything it needs and installs no
dependencies.
