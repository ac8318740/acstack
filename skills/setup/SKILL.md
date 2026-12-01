---
name: setup
description: Set up ACStack in a project, and change how an already configured project is set up. With no project.yaml in the project folder it detects the project type, writes the config and offers browser verification. With one already there it leads with the health check, then offers to fix each row that failed. Both paths end in the same check, so it is safe to run on the first day and on any day after.
argument-hint: "[what to set up or change]"
disable-model-invocation: true
---

## User input

```text
$ARGUMENTS
```

# Setup

One skill, two paths. What the project already has picks the path. Both paths
join at the health check, so this skill states every fix once.

```mermaid
flowchart TD
    HOST["Step 1<br/>declare this machine"] --> FORK{"project.yaml in the<br/>project folder?"}
    FORK -- no --> FIRST["Steps 3 to 6<br/>detect, ask, write the config"]
    FORK -- yes --> CHECK
    FIRST --> CHECK["Step 7<br/>acstack config check --json"]
    CHECK --> MENU["Step 8<br/>offer the rows that need a fix"]
    MENU --> FIX["Step 9<br/>fix one row at a time"]
    FIX --> BROWSER["Steps 10 and 11<br/>browser mode, Playwriter bridge"]
    FIX --> OFFERS["Steps 12 and 13<br/>offer the workspace and the design review"]
    OFFERS --> REPORT["Step 14<br/>report"]
    BROWSER --> OFFERS
```

Three terms, before they get used:

- A **health check** is one run of `acstack config check`. It reports gaps in the machine
  and project configuration.

- A **row** is one line of that report. It carries an `id`, a `status` and a
  `message`.

- An **axis** is one setting of the machine, recorded as one `host.*` key in the
  global config.

The command line tool audits. This skill interviews and writes. Neither one does
the other's job.


## Step 1: Declare this machine

The dev setup of the machine is per machine, not per project. It covers which
orchestrator hosts terminal panes and git worktrees. It also covers which
browser-verification modes work here.

Those answers live in the global config under the `host.*` keys.

Read what this machine declares:

```bash
~/.claude/acstack/bin/acstack config get host
```

On exit 0 the command prints the declared axes, and Step 2 follows. Exit code 2
means this machine declares nothing yet.

On exit 2, invoke the `host` skill and run its whole interview here. Do not tell
the user to go and run it later.

Host setup is per machine and safe to re-run, and a half-finished machine leaves
axes unset. The health check in Step 7 then fails on those axes and blocks
everything after it.

Do not restate the host skill's questions. It owns them, and it writes its own
answers. Come back to Step 2 when it finishes.

## Step 2: Choose the path

ACStack keeps project data in the project folder, one per repository and shared
by all of its worktrees. `acstack project-data path` prints its absolute path,
even before the folder exists. These files write its parts as
`<project folder>/project.yaml` and so on. Architecture decisions and the
glossary are the exception. They live in the repository, and the first-run
path asks whether to keep them.

```bash
project="$(~/.claude/acstack/bin/acstack project-data path)" &&
  { test -f "$project/project.yaml" && echo present || echo absent; }
```

If `project-data path` fails, show its message and stop. Outside a Git
repository there is no project folder. For legacy project records, orphaned
entries, or conflicts, the message names the `acstack project-data` command
that fixes it.

For legacy records, explain the explicit migration procedure in
`docs/config-reference.md` before proceeding. Never move data silently or run
Git index commands.

- **absent** – take the first-run path. Go to Step 3.
- **present** – take the re-run path. Go straight to Step 7.

## Steps 3 to 6: Propose defaults and write the config

On the first-run path, read [`first-run.md`](first-run.md) and run Steps 3 to 6
from it: detect the project type, ask what to customise, customise it, and write
the config. Then go to Step 7.

## Step 7: Run the health check

Both paths arrive here. Run the check and read its JSON:

```bash
~/.claude/acstack/bin/acstack config check --json
```

That path is a symlink into the released plugin cache, so it carries the shipped
CLI. An agent testing this branch before the release runs
`node cli/dist/index.js config check --json` from the repo instead.

It prints one object to standard output and nothing else:

```json
{"checks": [{"id": "agent-browser", "status": "pass", "message": "agent-browser is on PATH"}]}
```

Each `status` is `pass`, `fail` or `info`. The exit codes carry the same news:

| Exit code | What it means |
| --- | --- |
| 0 | nothing failed, though rows still report info |
| 1 | at least one row failed |
| 2 | a required host axis has no value |

Branch on the `id` of a row. Never branch on its `message`. The identifiers are
an interface and the messages get reworded.

On exit 2, go back to Step 1 and run the host interview. Nothing else can be
trusted until every required axis has a value.

Print the failing rows to the user before you ask anything. A project set up
months ago deserves to hear what fails first.

## Step 8: Offer the rows that need a fix

Read [Step 8 in row-fixes.md](row-fixes.md#step-8-offer-the-rows-that-need-a-fix) and build its full menu.

## Step 9: Fix one row at a time

Each `id` maps to one fix. Work the selected rows in this order:

| Row id | The fix |
| --- | --- |
| `no-project` | there is no project here, so go to Step 3 |
| `required-axis:<key>` | invoke the `host` skill |
| `orchestrator:<name>` | invoke the `host` skill |
| `browser-mode:<mode>` | invoke the `host` skill, or the second fix in `row-fixes.md` for the mode that failed |
| `preferred-browser-mode` | invoke the `host` skill on a `fail`, Step 10 on an `info` |
| `optional-axis:host.terminal_workspace` | Step 12 |
| `optional-axis:<key>` | invoke the `host` skill, through the menu option in Step 8 |
| `agent-browser` | Step 9b in `row-fixes.md` |
| `agent-browser-json` | Step 9c in `row-fixes.md` |
| `verification-knowledge` | Step 9d in `row-fixes.md` |
| `frontend-verification` | run `acstack config set workflow.frontend_verification true` |
| `output-style` | Step 9e in `row-fixes.md` |

The `host` skill is safe to re-run; it starts from the current answers. It never asks `host.terminal_workspace`, which is Step 12's question.

Read [`row-fixes.md`](row-fixes.md) when a selected row is `browser-mode:<mode>`, `agent-browser`, `agent-browser-json`, `verification-knowledge` or `output-style`. It holds the second fixes and Steps 9b to 9e.

## Step 10: Ask the project's browser mode

Read [`browser.md`](browser.md) when a `preferred-browser-mode` row reports `info`.

## Step 11: Connect the Playwriter bridge

Read [`browser.md`](browser.md) when the user picks the remote mode in Step 10, or a `browser-mode:remote` row fails.

## Step 12: Offer the terminal workspace

Read [`terminal-workspace.md`](terminal-workspace.md) on every run, after you fix the rows.

## Step 13: Offer the design review

Read [`design-review.md`](design-review.md) when Step 7 reported a `frontend-verification` row. With no such row the project has no frontend, so go to Step 14.

## Step 14: Report

Every run ends here. Run the health check one last time, then report what stands:

```
## ACStack setup

Profile:      [profile]
Grilling:     [question tool/inline prose]
Verification: adaptive (shared Implementation discipline)
Frontend:     [configured/not configured]
Browser:      [project's preferred mode / not configured]
Design:       [on / off / not asked]
Host:         [orchestrators + browser modes declared / not declared]
Workspace:    [yes / yes, n updates available / not installed / declined / not asked]
Records:      [ADRs on/off], [glossary on/off] (in the repository)
Project data: [absolute path from acstack project-data path]
Config:       <project folder>/project.yaml
Output style: acstack:ac-writing-style (global) | (project) | not set

Health check: [n] pass, [n] fail, [n] info

Next: describe what you want to build.
```

Fill `Host:` from the machine declarations in global config.

Fill `Workspace:` from `host.terminal_workspace`: `yes` on `true`, `declined` on
`false`, and `not asked` when it is unset.

The key records the answer, never the install. Setup writes it before anyone
runs the installer, so `yes` never claims this machine has the workspace. When
Step 12 asked in this run and the user said Yes, write `yes – run
/acstack:terminal-workspace` so the owed command stays on screen.

Two rows come from what `outdated` found in Step 12. Write `yes, n updates
available` when it reported stale or new components, with `n` as the number of
findings. Write `not installed` when it reported a `missing` row and the user
declined to install it.

Fill `Design:` from `workflow.design_review` and the `impeccable` row together:

- `on` when the key is `true` and the row is there
- `on – install open-designer and impeccable` when the key is `true` and no row
  is there

- `off` when the key is `false`
- `not asked` when the key states nothing, or the project has no frontend

That key records the answer too, never the install. The `impeccable` row is the
only thing here that reports what the machine has, so `on` alone never claims a
plugin the user has yet to install.

List every row still failing under the summary. Name the row and what it needs.

## What this skill leaves to others

- `acstack config check` owns every audit rule. Do not re-probe the machine with
  shell commands of your own.

- `acstack config show` owns printing the current setup. It reports the profile,
  the commands and what the project says about its browser. This
  skill never re-prints those itself.

- `docs/config-reference.md` owns the key reference. It lists each key, its
  values, its default, and what changes when you change it.

- `acstack config set <key> <value>` owns the single-key change, in both files.

- Deprecated TDD booleans and `workflow.alignment_packs` control nothing, even
  when set `true`. `config list` marks them `(unknown key)`; do not rewrite a
  config merely because it holds them.
  It reads the key to decide which one.

    A `host.*` key goes to the global config at `~/.acstack/config.json`.
    Every other key it knows goes to `<project folder>/project.yaml`, and the write keeps
    the comments and the key order. It refuses a key neither schema knows, so
    never fall back to editing the file.

- The `host` skill owns the machine interview and every `host.*` question, with
  one exception. Step 12 of this skill asks `host.terminal_workspace`. The
  workspace installs binaries, so the offer belongs after the project works.

- The `impeccable` plugin owns its own install and its own `PRODUCT.md`.
  `/impeccable init` writes that file. Step 13 names the command and copies
  nothing out of the plugin.

- `docs/dev-setups.md` documents the nine `host.*` axes.
