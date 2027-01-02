# Project configuration

*Every key in `project.yaml`, the values it takes, its default, and what changes when you change it.*

Optional `<project folder>/project.yaml` holds saved ACStack project settings.
The project folder is the repository's ACStack data folder, the path `~/.acstack/bin/acstack project-data path` prints ([Where project data lives](#where-project-data-lives)).

ACStack works without this file. Without it, agents use repository instructions, manifests, existing tests, and CI to discover commands and directories. They do not invent commands or create configuration automatically. Run `/acstack:setup` when you want saved settings or storage-backed features such as maps.

Existing configuration keeps its gates. Unreadable or invalid configuration, legacy data, and project-data conflicts require the reported repair; they are not absent-config fallbacks. Orphan warnings alone do not block general work.

- **It names what to run**: the test, build, lint, typecheck, and format commands
- **It names where to look**: the frontend
- **It configures required gates**: frontend verification, and design review
- **Agents read it when present** before running project checks
- **A key you leave out takes the default** this document gives it

Three terms first.

- **A key** is one dotted path into the file, such as `workflow.read_guard`
- **A default** is what ACStack does when the file states no value
- **A rung** is one token count at which the context-pressure hook speaks up, asking the session to choose continuity or freshness

```mermaid
flowchart TD
    FILE["project.yaml in the project folder<br/>(written by /acstack:setup)"] --> WF["workflow.*<br/>switches, maps, handoff"]
    FILE --> RUN["commands.*, venv"]
    FILE --> FE["frontend.*<br/>dev server, browser"]
    WF --> SKILLS["commit, grilling, map,<br/>archive, handoff"]
    WF --> HOOK["hooks/context-pressure.mjs"]
    RUN --> AGENTS["Completion owner<br/>and delegated agents"]
    FE --> FV["frontend-verifier"]
    HOST["~/.acstack/config.json<br/>host.* keys - see dev-setups.md"] --> FV
    HOST -. "personal preferences,<br/>overridden by project.yaml" .-> WF
```

| Step in the diagram | Detail |
| --- | --- |
| Where the project folder lives | [Where project data lives](#where-project-data-lives) |
| The file, and what writes it | [Where the file lives, and what writes it](#where-the-file-lives-and-what-writes-it) |
| `profile` | [profile](#profile) |
| `workflow.*` switches | [workflow: the switches](#workflow-the-switches) |
| `workflow.maps` | [workflow.maps](#workflowmaps) |
| `workflow.handoff` | [launching and acknowledging](#workflowhandoff-launching-and-acknowledging), [the context-pressure ladder](#workflowhandoff-the-context-pressure-ladder) |
| `commands`, `venv` | [commands and venv](#commands-and-venv) |
| `frontend.*` | [frontend](#frontend), [frontend.browser and the CDP port](#frontendbrowser-and-the-cdp-port) |
| `host.*`, and what is not a key here | [What is not a project.yaml key](#what-is-not-a-projectyaml-key) |
| Every default | [Every default in one block](#every-default-in-one-block) |

## Where project data lives

*Project data has two homes. Decisions and the glossary live in the repository; everything else lives in one project folder outside it, shared by every worktree.*

| Home | What lives there | Where |
| --- | --- | --- |
| Repository | Architecture decisions and the glossary | `.acstack/decisions/` and `.acstack/CONTEXT.md` at the root of the current worktree |
| Project folder | Everything else: configuration, maps on the files tracker, design reviews, handoffs, browser and verification state | `~/.acstack/projects/<key>/`, a real folder |

- The repository records resolve from the current worktree (`git rev-parse --show-toplevel`), so an agent edits them on its own branch and they merge through a pull request like code
    - Each is optional and is on only when it exists there
    - ACStack writes no `.gitignore` rules for them; the developer commits them
- `~/.acstack/bin/acstack project-data path` prints the project folder's absolute path, even before the folder exists
    - It exits non-zero outside a Git repository
    - It exits non-zero with a repair message for invalid data, or for legacy data when no project folder exists yet
    - Legacy data beside an existing project folder only warns; the project folder wins
    - Orphan warnings do not block a valid current repository or adopt the orphan's settings
    - The session-start hook states the same path in the agent's context
- This document writes a part inside the project folder as `<project folder>/project.yaml`, `<project folder>/maps/`, and so on
- `/acstack:setup` creates the folder with `mkdir -p "$(~/.acstack/bin/acstack project-data path)"`
- No configuration key controls where project data lives
- `<key>` is the main checkout's folder name, a hyphen, and a short hash of the repository's shared Git folder, for example `shop-3f9a2c`
    - Every worktree reports the same shared Git folder, so every worktree finds the same entry
    - `ls ~/.acstack/projects/` lists every project
- `ACSTACK_HOME` replaces `~/.acstack` for every path in this section
- Legacy GitHub maps stay in issues. Record maps can use a designated checkout.

Every part keeps its name inside its home.

| Part | Path |
| --- | --- |
| Architecture decisions | `.acstack/decisions/` in the current worktree |
| Glossary | `.acstack/CONTEXT.md` in the current worktree |
| Project configuration | `<project folder>/project.yaml` |
| Maps | `<project folder>/maps/` |
| Archives | `<project folder>/archive/` |
| Legacy change records | `<project folder>/changes/` |
| Legacy review artifacts | `<project folder>/alignment-packs/` |
| Retired living specs and domain map; `migrate --retired delete` removes them | `<project folder>/specs/`, `<project folder>/domain-map.yaml` |
| Design reviews, kept when their map is archived | `<project folder>/design-reviews/` |
| Browser connection | `<project folder>/agent-browser.json` |
| Verification knowledge | `<project folder>/verification/VERIFICATION-KNOWLEDGE.md` |
| Test baseline | `<project folder>/.test-baseline` |
| Decision logs | `<project folder>/decision-logs/` |
| Continuation anchor | `<project folder>/HANDOFF.md` |
| Agent handoffs | `<project folder>/handoffs/` |

- Host-owned `.claude/` settings keep their existing locations
- Helper programs and user code under `frontend.helpers_dir` stay where they are
    - Verification metadata always uses `<project folder>/verification/VERIFICATION-KNOWLEDGE.md`

### Machine-wide files

*ACStack's own settings and caches share the same root, `~/.acstack/` or `$ACSTACK_HOME`.*

| File | Path |
| --- | --- |
| Links to the installed CLI and helpers | `~/.acstack/bin/`, which `ACSTACK_HOME` does not move |
| Global config (`host.*` keys and personal preferences) | `~/.acstack/config.json` |
| Opener token | `~/.acstack/opener.token` |
| Terminal-workspace files | `~/.acstack/terminal-workspace.yaml` and its siblings |
| pi setup files | `~/.acstack/pi-setup.yaml` and `~/.acstack/pi-setup.json` |
| Cached assets | `~/.acstack/cache/` |
| ac-teams state | `~/.acstack/ac-teams/` |

ACStack no longer reads the `XDG_CONFIG_HOME` or `XDG_DATA_HOME` variables.

### Project data commands

*Two commands move project data, and only when the developer runs them.*

| Command | What it does |
| --- | --- |
| `acstack project-data migrate` | Moves legacy machine-wide files and this repository's legacy project data into the two homes |
| `acstack project-data relink <entry>` | Gives the named entry, orphaned by moving the repository on disk, the repository's current key; `project-data path` names the entry |

Both commands:

- Preflight every move and abort on a collision without writing anything
- Never change the Git index, commit, or force-add files

Before `migrate` moves `decisions/` or `CONTEXT.md` into the repository, it removes the managed `.gitignore` block older releases wrote. If Git would still ignore a moved record, it refuses and moves nothing.

Once a project folder exists, a checkout whose `.acstack/` still holds other project data only gets a warning naming that checkout. Its branch predates the migration: merge the branch where `migrate` ran, or delete the leftover files.

`migrate` also reports any other worktree whose `.acstack/` still holds changes beyond `decisions/` and `CONTEXT.md`, which ACStack no longer reads; move what you need from it, then delete it.

### Explicit migration from a legacy layout

*ACStack stops reading the old locations. It warns once per session while legacy data exists, and names `acstack project-data migrate`.*

Legacy data is any of:

- `~/.config/acstack/` or `~/.local/share/acstack/`, or their `XDG_*` equivalents
- A tracked-mode project: `~/.acstack/projects/<key>` is a link to the main checkout's `.acstack/`
- A repository `.acstack/` holding anything besides `decisions/` and `CONTEXT.md`
- The older in-repository layout: `acstack/`, `docs/adr/`, `.decisions/`, and root `CONTEXT.md`, `.test-baseline`, or `agent-browser.json`

Migrate each machine and each repository explicitly.

1. Update installed ACStack tools before moving any data
2. Stop old agent sessions and review servers; old CLI versions and hooks cannot read the new layout
3. Back up the legacy locations
4. From any worktree of each repository, run `~/.acstack/bin/acstack project-data migrate`
5. Review the result, commit the pending deletions and `.gitignore` change, then restart agents and review servers with the updated tools

What migration does:

- The first run on a machine moves `~/.config/acstack/*` to `~/.acstack/` and `~/.local/share/acstack/*` to `~/.acstack/cache/`
- It moves the older in-repository layout into `.acstack/` first, including `docs/adr/` to `decisions/` and old decision logs to `decision-logs/`
    - It moves verification knowledge, not arbitrary helper directories or their programs
- It removes a tracked-mode link and moves every part of the repository's `.acstack/` except `decisions/` and `CONTEXT.md` into a real project folder
    - Previously committed paths that moved show up as pending deletions for the developer to commit
    - It removes the old ACStack-managed block from the root `.gitignore`, so `decisions/` and `CONTEXT.md` can be committed
- A project folder that holds `decisions/` or `CONTEXT.md` gets a choice for each: move it into the current worktree's `.acstack/`, or keep it where it is, where ACStack no longer reads it
    - `--decisions move|keep` and `--glossary move|keep` choose ahead of time; in a terminal migrate asks, and otherwise it refuses without writing
- `--retired delete` deletes the retired `specs/` and `domain-map.yaml` from the project folder; in a terminal migrate asks, and otherwise it keeps them
- It preflights every move and aborts on a collision, such as a part that already exists in the project folder or a record that already exists in the worktree, without overwriting anything
- Never migrate a repository silently, or work around legacy data by creating a partial project folder

## Where the file lives, and what writes it

*The setup skill writes the whole file. To change one key, run `acstack config set`.*

- `<project folder>/project.yaml` sits at the top of the project folder
- `/acstack:setup` writes it
    - On a fresh project the skill detects the project type, then writes every key from a profile under `profiles/`
    - On a project that already has the file, the skill leads with the health check and offers a menu of changes
- `acstack config set <key> <value>` changes one key without an interview
- A key the file omits takes the default the tables below give it
    - The `commands` and `frontend` keys have no such default
    - The setup skill copies them from a profile
        - An omitted one names nothing at all

These commands report configuration without changing settings.

| Command | What it prints |
| --- | --- |
| `acstack config show` | the profile, the commands, and what the project says about its browser |
| `acstack config check` | an audit of the project and the machine, exiting 2 when a required host axis has no value |
| `acstack config list` | every key the file states |
| `acstack design-gate` | whether a design review runs here, as `on` and exit 0 or one `off: <reason>` line per reason and exit 1 ([workflow: the switches](#workflow-the-switches)) |

### What `set`, `get`, and `unset` guarantee

- The key decides which file a write lands in
    - `host.*` keys and [personal preferences](#personal-preferences-live-in-the-user-level-config) go to `~/.acstack/config.json`
    - Every other key goes to `<project folder>/project.yaml`
- Validation runs before either file opens, so a refusal writes nothing
    - A value outside a table's set or a numeric key's range, an unknown key, and a project key outside an ACStack project all get a refusal
- A write keeps comments, blank lines, key order, quoting, and line endings
    - A write the command cannot verify is refused with exit 1, and the file stays as it was
- `acstack config get` exits 2 when neither file states a value, whichever file holds the key
- `acstack config unset` removes only the key and prunes nothing; an emptied block reads as the default
- `acstack config list` prints every stated key in file order and marks keys no schema knows `(unknown key)`

In the repository, `src/cli/config.test.ts` checks routing, refusals, and exit codes. `src/config/project-config.test.ts` checks how writes preserve the file.

## profile

*One word naming the defaults the file started from.*

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `profile` | `node-typescript`, `python`, `fullstack-python` | none | `/acstack:setup` reads `profiles/<profile>.yaml` for its proposed commands; `acstack config show` prints the name |

- The profile decides nothing after setup has run
- The commands it proposed live in the file as their own keys, and those keys are what every later reader uses

## workflow: the switches

*Four booleans sit in the block. Each one changes how much discipline ACStack applies. A byte count tunes the large-read guard, and one more key decides how the agent asks you a question.*

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.frontend_verification` | `true`, `false` | `false` | the frontend-verifier runs only when this is `true`, the file configures a `frontend` block, the change touched frontend files, and the agent is in full mode (the user is away or asked it to finish alone); by default the agent hands the page back to the user |
| `workflow.design_review` | `true`, `false` | `false` | a design review runs on a UI change only when this is `true`; it needs the impeccable plugin installed and switched on, which `acstack config check` reports on |
| `workflow.read_guard` | `true`, `false` | `true` | `false` turns off [the large-read guard](#the-large-read-guard) |
| `workflow.read_guard_bytes` | a whole number, 1 or more | `32768` | the smallest file, in bytes, the large-read guard stops |
| `workflow.shape_gate` | `true`, `false` | `true` | `false` turns off [the shape gate](#the-shape-gate) |

How a boolean reads:

- Every boolean key in this document takes the same six spellings as a `host.*` axis, and case does not matter
    - `true`, `yes`, and `on` all read as true
    - `false`, `no`, and `off` all read as false
- The tables show `true` and `false`
    - That is what the file holds after `acstack config set` writes one
- `workflow.frontend_verification` reads as off unless the file states one of the three true spellings outright
    - The frontend-verifier is the only reader
    - `orchestrator/AGENTS.md` and the `browser-verify` skill both run it only on an explicit `true`, and only in full mode
    - `/acstack:setup` writes `true` for a project with a frontend
- `workflow.design_review` reads as off unless the file states one of the three true spellings outright
    - `acstack design-gate` is the one command that answers whether the gate is on
        - On needs both halves: the key true, and the impeccable plugin installed
            - A plugin set `false` under `enabledPlugins` in `settings.json` counts as not installed
        - It reads this file, the plugin registry, and `settings.json`, runs nothing, and never exits 2
        - An impeccable older than major 4, or one whose version it cannot read, warns on stderr and stays on
        - `--json` prints the same answer as `{"on": ..., "reasons": [...], "impeccable": ...}`

### How the agent asks you a question

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.grilling.questions` | `tool`, `inline` | `tool` | `tool` asks through the host's question tool, one call per round; `inline` asks in prose |

- This is a [personal preference](#personal-preferences-live-in-the-user-level-config)
- `tool` falls back to inline prose for any round it cannot hold
- Two things exceed it: a round of more than four questions, and any question with no discrete options

### The large-read guard

*The guard stops a main agent's first whole read of a large file once, and points it to a cheaper way to read.*

- The guard runs on Claude Code and Codex as a `PreToolUse` hook (`hooks/read-guard.mjs`), and on pi in the extension's `tool_call` handler
    - The pi extension uses the same guard as the hook
- It stops a whole-file read of a file of at least `workflow.read_guard_bytes` bytes
    - A whole-file read is the read tool with no offset or limit, or a single-file `cat`, `less`, `more`, `nl`, or `bat` with no pipe, redirect, or variable
    - The block message suggests a ranged read, a search, or a read-only subagent
- Repeating the same read passes, and so does any later whole read of the same unchanged file
    - The guard is a nudge, not a security boundary
    - A ranged read, a pipe, or `head` always passes
- The guard watches only a main agent, meaning a session the user started
    - Claude Code and Codex subagents carry `agent_id` in the hook input, so they pass
    - ac-teams members (`ACSTACK_AGENT_ROLE` set to anything but `main`, or `AC_TEAMS_MEMBER` set) and pi-subagents children (`PI_SUBAGENT_CHILD`) pass
    - On pi, a session with a `parentSession` header or no session file passes, so the guard skips a forked session too
    - When the guard cannot tell, it lets the read through
- Any error inside the guard lets the read through
- Claude Code and Codex record passed reads in `${TMPDIR:-/tmp}/acstack-read-guard-<uid>/<session_id>.json`, a folder only its owner can open; pi keeps them in memory

### The shape gate

*The gate stops a `git commit` while the change adds a unit from a gated kind that nobody has ruled on.*

- The gate enforces Extend before you add and Keep the file tree clean in `orchestrator/AGENTS.md`
- The gated kinds are tables, endpoints, packages, top-level directories, and leftovers
    - A top-level directory whose name starts with a dot is not gated, and neither is a directory inside an existing one
    - A leftover is a directory named `old`, or a copy such as `app.py.orig`, `app_bak.py`, or `app.py.old`, outside test files
    - A moved or renamed unit counts as added, so it needs a ruling too
- It runs `acstack shape check` on Claude Code and Codex as a `PreToolUse` hook (`hooks/shape-gate.mjs`), and on pi in the extension's `tool_call` handler
    - It watches every agent, including delegated ones
    - It judges the whole working tree, including changes the commit leaves out
- `acstack shape` reports what the gate sees
    - It counts the units a change adds and removes, with each directory's total before and after
    - With no option it compares the working tree, untracked files included, with `HEAD`
    - `--base <ref>` compares with the merge base of that ref, which covers a whole branch
- `acstack shape totals [directory]` counts the units that already exist, and the gate does not use it
    - It prints a row per subdirectory and a column per kind; `--units` names each unit of a kind with `gate: true`
    - `/acstack:cleanup` starts from it
- A ruling clears a unit
    - The clean-context reviewer or the user gives the ruling
    - `acstack shape accept "<unit>" --by reviewer|user --reason "<text>"` records it in `<project folder>/shape-accepted.json`
    - The agent records the ruling, so the gate catches a missing ruling and cannot detect a false one
- `shape-accepted.json` holds pending rulings only
    - One file serves every checkout of the repository, and each checkout sees only the rulings it recorded
    - A ruling is dropped at the checkout's first `acstack shape` run after its unit is committed, and the file is deleted when the last one goes
    - A deleted checkout's rulings go the next time another checkout writes the file
    - It is not a list of the repository's units; `acstack shape` counts those from the code each time
    - The first ruling creates the project folder in a repository that has none, and the folder stays
- The gate stands down while project data waits for `acstack project-data migrate` or `relink`
    - `acstack shape` stops with the message that names the command, and records nothing
    - The commit goes through, because a gate that cannot record a ruling must not block
- What counts as a unit is data
    - `orchestrator/shape-units.yaml` in the plugin root lists each kind, the files it lives in, and the pattern that finds it
    - A project adds rows in `<project folder>/shape-units.yaml`; a row with `gate: true` needs a ruling
    - `acstack shape totals` counts a table that a model class and a migration both declare once, under the migration
        - Two tables that share a name count once when only a model class declares one of them
        - The gate counts each declaration, so a new table with a model class and a migration needs a ruling for both
    - The counts come from patterns, so the gate misses a table or route written in a form no row describes
- Any error inside the gate lets the commit through, and so does a check that runs longer than 20 seconds

### The secret mask

*The mask replaces secret values in tool output before the model sees them, so printing a `.env` file or a process environment does not put a key into the conversation.*

- It has no `project.yaml` key and is always on
- It runs on pi in the extension's `tool_result` handler, and on Claude Code as a `PostToolUse` hook (`hooks/mask-secrets.mjs`)
    - On pi the session file gets the masked text too
    - It watches every agent, including delegated ones
- It masks three things
    - Values of 8 or more characters that sit under a secret-looking name in your secret files or the host's own environment, wherever they appear in the output
        - A short lowercase word or a plain number is left out, because masking `postgres` everywhere would hide ordinary text
        - A file that holds one token and nothing else counts too
        - Values are read from `NAME=value`, `name: value`, JSON, and HCL lines; a YAML block, an HCL heredoc, and a `.netrc` file are not understood
    - Text in a known key format, such as an `sk-` key, a JSON Web Token, a private key, or the password in a URL
    - The value beside a secret-looking name, such as `ACME_API_KEY=...`, when it looks real
        - After a capitalized `NAME=`, that means 8 or more characters with a digit or mixed case, or any 16
        - Elsewhere the text may be code, so a quoted value needs a letter and a digit, and a bare one needs 12 characters with digits in two places
- Secret files are the `.env` files in the working directory and at the repository root, plus the ones you list
    - List more in `~/.acstack/secret-files`, one file or folder per line, as an absolute path or one that starts with `~/`; a line that starts with `#` is a comment
    - A folder covers the files directly inside it, and a file over 1 MB is skipped
    - The mask reads the files on each tool call and stores no copy
- It blocks a write, edit, or shell command that contains the placeholder, because running it could overwrite the real value
    - The mask can hide a made-up value, such as a test password, and then an edit that quotes that line is blocked too
- It prevents accidents and is not a security boundary
    - **Claude Code does not mask a command that fails.** Claude Code gives hooks no way to change the output of a tool call that ends in an error
    - Codex is not covered, because its hooks cannot replace tool output this way
    - If the mask itself fails on Claude Code, the output passes unmasked; on pi the output is withheld
    - An encoded or split secret passes, and so does a multi-line YAML or heredoc value
    - So does a secret you paste or print with pi's `!` command

## workflow.maps

For new maps use `acstack project-data location <category> [choice]`. Categories are `settings`, `maps`, `reviews`, `snapshots`, `decisions`, and `glossary`. Omit the choice to inspect. `global` uses the shared project folder, `repository:<checkout>` uses `.acstack/` on a designated branch, and `custom:<folder>` uses an existing folder. Existing categories require separate migration. A missing directory or changed checkout blocks writes. Never put credentials or private coordination files in Git. Editable review copies cannot grant approval.

### Legacy tracker settings

These keys apply only to legacy maps. Record maps always retain a snapshot on closure.

A **map** is a graph of question nodes and work nodes. A **tracker** is the backend that stores those nodes.

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.maps.tracker` | `github`, `files` | none | the `map`, `implement`, and `archive` skills read the matching backend document and use its operations |
| `workflow.maps.persist` | `true`, `false` | `false` | Legacy preference only. Keep originals by default. Ask separately before moving nodes to `<project folder>/archive/[YYYY-MM-DD]-[name]/nodes/` (`true`) or deleting them (`false`). Record maps always keep a snapshot. |

- When `workflow.maps.tracker` is absent, confirm the source before working on a legacy map.
- Anything that resets the `workflow` block to defaults has to keep `workflow.maps` intact
    - The key records where the node records already are
    - Dropping it strands every one of them on a backend no later session looks at
- `workflow.maps.persist` acts on the files tracker only
    - The GitHub tracker has nothing to dispose of
        - A closed issue is already the archive
    - Preserve originals and reviews unless the user explicitly authorizes deletion. A retention setting alone does not authorize disposal.

### Design docs on a map

`design-doc <map>` opens a live review. The map supplies the design:

- The root summarizes the proposal in the Overview. A `notes` node with a `Design section` block expands a point on its parent page (`answers`). Set `childrenHeading` on the root or a section to introduce its children
- The root's optional `Design doc` block also holds summaries, shared requirements, workflows, worked examples, and code structure
- Element nodes describe the architecture. Work nodes and their blockers supply the Plan

Keep these fields on the map, outside `project.yaml`. Run `design-doc <map> --check` to validate links before review. A valid map can still have open decisions.

See the [authoring guide](../plugin/skills/design-doc/SKILL.md) and [worked example](examples/design-doc/acstack/README.md).

## workflow.handoff: launching and acknowledging

*Three keys govern the handoff skill, which moves work from one session to another.*

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.handoff.agent` | a command template | `claude` | the command the `handoff` skill runs to launch a target session in Herdr App or without herdr, unless you name an agent; a template rather than a bare name, so a model flag or a permission-mode flag fits |
| `workflow.handoff.ack_turns` | a whole number, 0 or more | `5` | how many turns after delivery the sender waits before it reports the target as silent; `--fresh` doubles it |
| `workflow.handoff.self_invoke` | `true`, `false` | `true` | `false` stops the agent from invoking the `handoff` skill on its own initiative; it then tells the user a handoff looks warranted and asks first |

- `workflow.handoff.self_invoke` gets a behavioural check at the skill's first step, rather than a frontmatter flag
- Frontmatter model-invocation flags are static
    - No project could turn one off for itself

### Personal preferences live in the user-level config

*The `workflow.handoff.*` keys and `workflow.grilling.questions` follow the person, not the repository.*

- `acstack config set` writes them to `~/.acstack/config.json` (or `$ACSTACK_HOME/config.json`), from any directory
- A project's `project.yaml` may still state one, and that value wins for that project
    - `config set` warns when the project you are in overrides the value it just wrote
- `acstack config get` prints the resolved value: `project.yaml`, then the user-level config, then exit 2 naming the default
- `acstack config unset` removes the user-level value; it leaves `project.yaml` alone
- `hooks/context-pressure.mjs` and the pi extension merge the two the same way, key by key

## workflow.handoff: the context-pressure ladder

*Five keys place the rungs at which `hooks/context-pressure.mjs` asks the session to choose continuity or freshness.*

How the hook decides to speak:

- The hook runs on every stop
- It reads the last assistant record in the transcript and adds three usage fields: `input_tokens`, `cache_read_input_tokens`, and `cache_creation_input_tokens`
- That sum is the context the turn sent to the model
- The hook then finds the highest rung at or below that number
- It speaks when that rung sits above the rung it last spoke for
- It records the new rung
- So a long session gets one nudge per rung, not one per stop

### The default thresholds

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.handoff.nudge_warn` | a whole number of tokens, 0 or more | `200000` | the ladder's first rung, and the wording below the severe mark; a small-context model wants a lower value |
| `workflow.handoff.nudge_severe` | a whole number of tokens, 0 or more | `500000` | the ladder's second rung, and the mark at or above which the wording turns urgent |
| `workflow.handoff.nudge_step` | a whole number of tokens, 0 or more | `100000` | how far apart the rungs sit above the last one, so a session that keeps growing keeps hearing from the hook |

Three guards protect the ladder from a value that would break it.

- The hook raises a `nudge_warn` below 1 to 1
    - A rung of 0 would block every single turn
- It raises `nudge_severe` to `nudge_warn` when the file states a lower one
    - A severe mark below the warn mark could never fire
- It treats a `nudge_step` below 1 as an instruction to stop the ladder at its top rung

What the nudge asks the agent to choose:

- Continuity means useful working context stays in the same session
    - A large window can rely on billion-context
    - ACP compression is an in-place host option, not something ACStack calls itself
- Freshness means a fresh context window or independent read would help more
    - That route is `/acstack:handoff`
- Severe wording makes the same checkpoint urgent
- It never halts the run
- Both tiers close with the same clause
    - The agent decides for itself
    - It asks the user only when it genuinely cannot tell
    - It hands over without asking when the user already agreed to a handoff earlier in the session

### An explicit ladder

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.handoff.context_thresholds` | a list of token counts or percentage strings | none | replaces `nudge_warn` and `nudge_severe` as the ladder's rungs, as in `[150000, 300000]` or `["40%", "70%"]` |

- Two YAML shapes work: flow style on one line, `[150000, 300000]`, and block style with one `- item` per line
- The hook sorts the rungs and drops duplicates
- It drops any entry it cannot read as a number or a percentage, and any entry below 1
- It falls back to the `nudge_warn` and `nudge_severe` rungs with no usable entry left

All three of the other keys still act under an explicit ladder.

- `nudge_step` extends the ladder past the last listed rung, exactly as it does by default
- `nudge_severe` places no rung any more, and only picks the wording
    - A nudge reads as severe once the rung that fired sits at or above it
- `nudge_warn` places no rung either
- It still moves that wording threshold
- The hook raises `nudge_severe` to meet a higher `nudge_warn` before it builds the ladder

### What a percentage is a percentage of

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.handoff.context_window` | a whole number of tokens, 1 or more | inferred from the model id | the number a percentage rung resolves against, as in `"40%"` of `200000` |

- A positive `context_window` wins outright
- The hook infers the window from the model id with no value, or one of 0 or less
- That id comes from the same transcript record as the token count

Three rules decide the window, in order.

| The model id | The window |
| --- | --- |
| carries the `[1m]` marker | 1,000,000 |
| names the haiku line, or a 4.x family such as `claude-opus-4-8`, `claude-haiku-4-5-...` or `claude-sonnet-4-5` | 200,000 |
| anything else, including the 5.x families and a record with no model id at all | 1,000,000 |

- The `[1m]` marker outranks the second rule
- A million-token model says so in its own id
    - `claude-sonnet-4-5[1m]` resolves to 1,000,000 rather than 200,000

### Why only the session's own stop

*The hook nudges the session that could act on it. It nudges nobody else.*

- `hooks/hooks.json` registers it for two events only
    - A `Stop` event fires when the session's own turn finishes
    - `SessionStart` fires when a session opens
- A `SubagentStop` payload, should one ever arrive, exits silently and creates no state
- Neither a subagent nor an in-process teammate can hand the user's work over
    - A nudge there would only spend a turn
- The measurement follows the same rule
    - The hook skips every transcript record marked `isSidechain`
    - A subagent's tokens are not this session's context

### The ladder is per session, and a compaction resets it

*Two files per session hold the state, and a compaction deletes both.*

- The hook keeps both files under `$ACSTACK_CONTEXT_PRESSURE_DIR`
    - That defaults to a `acstack-context-pressure` directory under `TMPDIR`, or under `/tmp`
- The `.last` file holds the rung the hook last spoke for
- The `.quiet` file is a marker
    - The `handoff` and `compact-and-continue` skills leave it behind when they finish
    - The hook stays silent for the rest of the session while it exists
- A compaction deletes both files
    - The ladder starts again at its first rung
    - A compaction throws the session's context away and rebuilds it much smaller
    - The recorded rung then describes context that no longer exists
    - The quiet marker records a handover the fresh context knows nothing about

- The hook opens `<project folder>/project.yaml`, finding the folder with `acstack project-data path`
    - A session running outside a Git repository therefore gets the defaults
- Write each threshold as a plain whole number (`200000`)

### Memory on pi: restart the process on the same session

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `workflow.handoff.memory_mb` | a whole number of MB | `2048` | the first rung of a second ladder, measured in the Pi process's RAM plus swap; below 1 turns it off |

Only pi has this ladder.

- A long Pi session can grow to several GB of memory that only a new process frees
- Restarting Pi on the same session (`pi --session <id>`) keeps the transcript and billion-context's compressed context, which is keyed on the session id
- The ladder fires at `memory_mb`, then every 1024 MB above it, and records its rung in a `<session id>.mem` file
    - A compaction does not reset it, because a compaction frees no process memory
    - A restart does not reset it either, so a process that starts above `memory_mb` is not told to restart again; settling below `memory_mb` clears it
    - The `.quiet` marker silences it, like the context ladder
- In a herdr pane the nudge points the agent at the `acstack_restart_session` tool; elsewhere it asks the user to restart

The tool restarts only when nothing in flight would be lost.

- It waits until the turn settles, and cancels if the turn was aborted or new input is queued
- It asks ac-teams to pause the team first, as `/teams reload` does, so the new process rejoins and resumes the team without asking
    - A failed pause, or an ac-teams version too old to answer, cancels the restart
- Pi then exits, and a small detached script starts `pi --session` in the same pane, with the original launch options (`-e`, `--no-extensions`, and so on) but not the original messages, under the same herdr agent name
- Background jobs and timers that other extensions started are not tracked, and a restart loses them

## commands and venv

*What every agent runs.*

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `commands.test` | a shell command, or `null` | from the profile | the verification owner runs the configured tests |
| `commands.test_collect` | a shell command, or `null` | from the profile | the verification owner compares counts with `<project folder>/.test-baseline`; counts alone do not prove coverage |
| `commands.build` | a shell command, or `null` | from the profile | the verification owner checks the build with it |
| `commands.lint` | a shell command, or `null` | from the profile | the verification owner lints with it, usually with a fix flag |
| `commands.typecheck` | a shell command, or `null` | from the profile | the verification owner type-checks with it |
| `commands.format` | a shell command, or `null` | from the profile | format touched files before final verification; `null` means no format step |
| `venv.activate` | a shell command, or `null` | `null` for Node, `source .venv/bin/activate` for Python | every agent prefixes each command with it when the file states one |

- Run configured formatting over touched files before final verification
- Report a non-zero formatting exit without treating it as evidence of incorrect behavior
- Verification follows formatting regardless of whether another agent runs it

- `acstack config show` lists a `commands` entry only when its value is a non-empty string
    - A `null`, a number or a nested block does not name a command anyone could run
        - The listing leaves it out

## frontend

*The block's presence is itself a setting: with no `frontend` block, this project drives no browser.*

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `frontend` | a block, or `null` | absent | a block makes the project a frontend project: the frontend-verifier becomes eligible, and `acstack config check` starts asking for the three browser axes and the frontend files |
| `frontend.directory` | a path | `frontend/` | where the frontend lives |
| `frontend.dev_server_url` | a URL | `http://localhost:3000` | the address the frontend-verifier opens |
| `frontend.dev_server_check` | a shell command | a `curl` of the URL | how the frontend-verifier decides the dev server is up |
| `frontend.helpers_dir` | a path | `<frontend.directory>/tests/helpers/` | where helper programs live; verification metadata always lives at `<project folder>/verification/VERIFICATION-KNOWLEDGE.md` |
| `frontend.commands.dev` | a shell command | none | how the frontend-verifier starts the dev server; without it the verifier cannot start one itself |
| `frontend.commands.build` | a shell command | from the profile | the frontend build the verification owner runs |
| `frontend.commands.lint` | a shell command | from the profile | the frontend lint the verification owner runs |
| `frontend.commands.test` | a shell command | from the profile | the frontend tests the verification owner runs |

- An explicit `frontend: null` reads the same as no block at all
- The CLI counts a frontend only when the key holds something other than `null`

## frontend.browser and the CDP port

*Three keys state what this project would like. The machine states what it can actually do.*

The Chrome DevTools Protocol (CDP) is the wire protocol the verifier drives a browser over. These three keys state a preference, and the `host.browser.*` axes in the global config say whether the machine can honour it. [dev-setups.md](dev-setups.md) documents those axes.

| Key | Values | Default | What changes |
| --- | --- | --- | --- |
| `frontend.browser.mode` | `remote`, `headless`, `local` | none | the mode `acstack config browser-mode` resolves for the frontend-verifier, weighed against the three host axes; it also picks the `cdp_port` default |
| `frontend.browser.fallback` | `none`, `remote`, `headless`, `local` | none | only `none` acts: it forbids another mode from standing in when the host does not declare the preferred one |
| `frontend.browser.cdp_port` | a whole number from 1 to 65535 | `19988` under `mode: remote`, `9555` otherwise | the port the frontend-verifier dials, and the port the `agent-browser-json` row of the check requires `<project folder>/agent-browser.json` to name |

The two defaults come from two different browsers.

- The mode `remote` means the Playwriter bridge, which hardcodes port 19988 and offers no way to change it
- Every other mode means a browser this machine launched itself, with the usual debug port 9555
- The default is 9555 with no `mode` at all

The port default applies wherever the CLI needs a number.

- `acstack config check` holds a project that states no `cdp_port` to the default its mode implies
- It fails when `<project folder>/agent-browser.json` names a different port
- `acstack config show` behaves the other way, printing only what the project states
    - "What did the project say" and "which port do we dial" are different questions

Only the literal `none` gives `frontend.browser.fallback` any effect.

- Every other value, `headless` included, leaves the host's own order alone: remote first, then headless, then local
- A project that wanted a particular mode would have named it as its `mode`
    - A second mode name here changes nothing
- The reader ignores any word other than `none`, and `acstack config set` still holds the key to the four names above
    - A typo would read as a fallback the project never asked for
        - The command refuses it rather than storing it

## What is not a project.yaml key

*These settings look like they belong here, but none of them is a `project.yaml` key.*

- The `outputStyle` setting is not a `project.yaml` key
    - Claude Code owns it
    - It lives in three settings files
    - `.claude/settings.local.json` wins over `.claude/settings.json`, which in turn wins over `~/.claude/settings.json`
    - `acstack config check` reads all three and reports which file selects which style
    - No ACStack command writes it, and `acstack config set` refuses it as a key neither schema knows
    - `/acstack:setup` offers to write it for you, and asks first
- The `host.*` keys are not `project.yaml` keys either
    - They describe the machine rather than the project
    - The same repository opens on several machines with different setups
    - They live in the global config at `~/.acstack/config.json`
    - `acstack config set` is what writes them
    - [dev-setups.md](dev-setups.md) documents all seven axes
- `workflow.spec_sync`, `workflow.tdd.*`, `workflow.alignment_packs.*`, `directories.*`, and `test_markers.exclude` are no longer keys
    - Nothing reads them
    - A file that still states one passes `acstack config check`; `acstack config list` marks it `(unknown key)`, and you can delete the line

## Every default in one block

*What ACStack does with a `project.yaml` that states none of these keys. The `grilling` and `handoff` values are the defaults of [personal preferences](#personal-preferences-live-in-the-user-level-config).*

```yaml
workflow:
  grilling:
    questions: tool
  # /acstack:setup writes true for a project with a frontend.
  frontend_verification: false
  design_review: false
  read_guard: true
  read_guard_bytes: 32768
  shape_gate: true
  maps:
    # tracker has no default: the map skill picks and writes it
    persist: false
  handoff:
    agent: "claude"
    ack_turns: 5
    self_invoke: true
    nudge_warn: 200000
    nudge_severe: 500000
    nudge_step: 100000
    memory_mb: 2048      # pi only
    # context_thresholds and context_window have no default
```

- The `commands`, `venv`, and `frontend` blocks have no defaults of their own
- `/acstack:setup` copies them from the profile it detects
- `profiles/<profile>.yaml` in the plugin root holds the values each profile proposes
