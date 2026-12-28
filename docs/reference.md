# ACStack reference

This page lists every skill, agent, and CLI command ACStack ships, and how the output style reaches each host. The [README](../README.md) covers installation and the three commands most work starts with.

## Skills

Skills you run start with `/acstack:`. The agent invokes the others itself when a task matches.

### Planning and building

| Skill | What it does |
| --- | --- |
| `/acstack:implement` | Build a clear request, or the ready nodes of a map |
| `/acstack:fix` | Find the root cause of a bug, then route the fix |
| `/acstack:map` | Settle open questions first, charting a map on the first run and working through it after |
| `/acstack:cleanup` | Audit an existing directory against the implementation rules, propose a cleaner shape, and implement it once you approve |
| `/acstack:explore` | Thinking-partner mode that reads and discusses but writes no code |
| `/acstack:huh` | Re-explain what lost you, in plain words, with the skipped context added |
| `/acstack:zoom-out` | Map an area: a diagram, then where each piece lives, what it does, and what its data looks like |
| `/acstack:design-doc` | Write a design doc on a map and review it through a live local or SSH connection |
| `grilling` | The interview itself: each round asks every question that can be answered next, each with a recommended answer |
| `record-context` | Write a decision down when one lands: a decision record, a glossary term, both, or neither |
| `writing` | Apply the shared writing standard to durable text such as nodes, decisions, handoffs, and docs |
| `visual-docs` | Structure documentation around the reader's questions, with diagrams where they clarify relationships |

### Reviewing, committing, and handing over

| Skill | What it does |
| --- | --- |
| `/acstack:learn` | Investigate recurring agent mistakes in approved local history, compare responses blind, and optionally enable a tested instruction |
| `/acstack:pre-commit-review` | Clean-context review of uncommitted changes; `/acstack:commit` runs it for nontrivial changes |
| `/acstack:commit` | Commit in non-overlapping groups through the project's hooks |
| `/acstack:archive` | Close a finished map after checking that its tests, decisions, and glossary entries exist |
| `/acstack:handoff` | Hand work to a visible agent, a new one in its own pane or one already running |
| `/acstack:compact-and-continue` | Save the session's essential state before a context compaction, then continue in place |

A map's nodes are temporary. What an effort leaves behind is its tests, decision records, and glossary entries.

### Setup and environment

| Skill | What it does |
| --- | --- |
| `/acstack:setup` | Set up ACStack in a project, or change an existing project's settings |
| `/acstack:host` | Describe this machine's dev setup once, as the `host.*` settings |
| `/acstack:browser-verify` | The frontend skill: UI rules before an edit, quick checks after it, then a hand-back with the local URL; full browser checks only when you are away |
| `/acstack:bridge` | Set up and operate the Playwriter bridge that lets an agent on a VM drive Chrome on your laptop |
| `/acstack:new-worktree` | Create a git worktree off the remote base branch and continue the task inside it |
| `/acstack:teardown-worktree` | Retire finished worktrees, delete their merged branches, and clean build outputs in worktrees that stay |
| `/acstack:terminal-workspace` | Install the optional keyboard-only terminal workspace (see [terminal-workspace.md](terminal-workspace.md)) |
| `/acstack:pi-setup` | Install pi, the terminal coding agent, with ACStack in it (see [pi-setup.md](pi-setup.md)) |

## Agents

Each agent is named for why you delegate to it. `orchestrator/AGENTS.md` says when to use each, under "Delegate investigation", "Review before commit", and "Solo and Team modes".

| Agent | Role |
| --- | --- |
| `investigator` | Answer one bounded question read-only, keeping raw discovery out of the lead's context |
| `reviewer` | Review a change in a clean context, from the diff and the requirements only |
| `scope-worker` | Own one independent scope in its own checkout, in Team mode |
| `frontend-verifier` | Run configured browser verification on final frontend code, when you are away |

## The CLI

ACStack ships a [Node.js CLI](cli.md). Its main commands are `acstack config`, `acstack list`, `acstack node ...`, `acstack archive`, `acstack project-data`, `acstack lint-prose`, `acstack shape`, and `acstack teardown`. Run `acstack --help` for the full list.

### Learn from local sessions

Run `/acstack:learn` for an open review or name a problem, such as `/acstack:learn Why do I keep having to clarify questions?` Confirm projects, interval, model, and sources before Learn reads local history. The agent tries different phrasings and checks counterexamples. With permission, it can inspect up to three filtered turns on either side of a match to see who said what. It samples up to 40 short excerpts across searches of the default Pi, Claude Code, and Codex stores. Filters can miss sensitive information. The current model sees the excerpts and your host may retain the chat.

`acstack learn` powers the [review and management actions](../plugin/skills/learn/SKILL.md). Private review needs no extra API key. Trials and fictional issue drafts use separately approved, potentially billable requests with `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. They do not use your host subscription.

- Findings live in `<project folder>/learn/` or `$ACSTACK_HOME/learn/` (default `~/.acstack/learn/`). Ask Learn to list, disable, or delete them. Only instructions you enable load in future ACStack sessions. Upgrades preserve them. Devices do not sync.
- The optional `learn.sharing` preference in the device's `config.json` allows offers to draft public suggestions. Ask Learn to turn it off at any time. Posting requires `gh` authentication and separate approval of the exact text and account.

### How the CLI stores a map

[Record maps](workflows.md#start-a-record-map) store editable JSON under `maps/<name>/records/`. The shared project folder holds private claims, generations, approval authority, recovery journals, and a rebuildable index under `coordination/`. Back up the records and private state together. Never publish the coordination folder. A local checkout on another machine does not share ownership.

Legacy maps keep their original tracker until you explicitly import a copy:

- The GitHub tracker keeps one issue per node
    - The first line of each issue body carries all of that node's edges, so one call reads the whole map
    - Sub-issues and issue dependencies mirror those edges, so GitHub's own interface draws the map
- The files tracker keeps one markdown file per node under `<project folder>/maps/<name>/`
- `acstack node frontier` lists ready nodes on the [critical path](workflows.md#map-vocabulary) first. It then sorts by depth (shallowest first), then by ID.
- `acstack node walk` prepares a brief for a fresh session. It visits each parent before its children, following each branch in full before the next sibling in ID order.
    - By default, the brief includes the root and pinned nodes in full and summarizes the rest. Use `--full` for every node's body.

### Where the CLI is installed

The SessionStart hook (or the pi extension) links the CLI at `~/.claude/acstack/bin/acstack` for skills and agents.

Unless another `acstack` owns the command on `PATH`, it also links `~/.local/bin/acstack`. Add `~/.local/bin` to `PATH` to use that link by name. [troubleshooting.md](troubleshooting.md) explains both links and how to repair them.

## Output style

The plugin ships one output style, `acstack:ac-writing-style`, which applies the shared writing standard to chat replies.

- `output-styles/ac-writing-style.md` holds the standard between its `acstack:communication` markers
- On Claude Code, `/acstack:setup` offers the style and asks before writing `outputStyle`, globally or for one project
    - `hooks/communication-standard.mjs` (UserPromptSubmit) re-injects the marked block on every prompt, read from the style file at run time
    - It stays silent under any other output style and writes nothing to the transcript
- On pi, the extension injects the style by default; `/acstack-writing-style default|off|custom <path>` changes that
