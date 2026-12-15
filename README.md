# ACStack

A coding agent can guess what you meant, build the wrong thing, and write passing tests for it. ACStack gives Claude Code, Codex, and pi a shared workflow. Agents settle open questions with you, test the requested behavior, and review changes before committing.

## Example: fix a CSV export

After [installation](#install), open a Git repository in your coding agent and describe the failure:

```text
/acstack:fix Exporting a customer named "Lee, Sam" puts Sam in the next column.
Keep the name in one field and leave the other columns unchanged.
```

The agent traces the export and checks how callers use it. A regression test can read the exported row back with a CSV parser and check both the name and the next column. That test should fail on the broken export and pass after the fix, regardless of how the exporter quotes fields.

## How it works

Choose a skill by what you know about the request:

```text
Clear request    /acstack:implement ───────────────────┐
Bug              /acstack:fix ── find the cause ───────┤
Open questions   /acstack:map ── settle decisions ─────┘
                                                       ↓
                                               Build and verify
                                                       ↓
                                          Review and commit on request
```

With `/acstack:map`, the agent asks questions in rounds and recommends an answer to each. If you need more than one session, save the questions, decisions, and work as a map.

Each host loads the same [instructions](plugin/orchestrator/AGENTS.md). One agent can handle a straightforward change. When several agents work together, one gathers the final checks and reuses results that still apply.

Review focuses on what could break. You decide whether to include unrelated cleanup.

## Install

Use Node.js 22 or later. All three hosts install the same npm package, including the prebuilt CLI. You need no source build or separate CLI install.

### Claude Code

In [Claude Code](https://claude.com/claude-code), run:

```text
/plugin marketplace add ac8318740/ac-agentic-coding
/plugin install acstack@ac-agentic-coding
```

Start a new session in a Git repository. If the CLI does not run, see [troubleshooting](docs/troubleshooting.md).

### Codex

Use npm and a [Codex CLI](https://developers.openai.com/codex) with npm plugin support (tested with 0.163.0). ACStack uses lifecycle hooks, so install from the marketplace rather than the public Codex plugin directory:

```sh
codex plugin marketplace add ac8318740/ac-agentic-coding
codex plugin add acstack@ac-agentic-coding
```

1. Enable hooks, review the hook source, and trust it through Codex's trust flow. Installation alone does not enable execution.
2. Start Codex once to install the agent roles, then start a fresh session to use them.
3. Select the named skill in Codex when following a `/acstack:` example.

### pi

From Claude Code or Codex with ACStack installed, run `/acstack:pi-setup` to [install pi and configure it](docs/pi-setup.md).

For manual setup, install [pi](https://pi.dev) first. Choose one delegation package: `ac-teams` (shown below), `@tintinweb/pi-subagents`, or `pi-subagents`.

```sh
pi install npm:ac-teams
pi install npm:acstack
```

Add this line to `~/.pi/agent/AGENTS.md`:

```text
When an ACStack skill or the ACStack orchestrator says to launch a subagent, you may delegate to it.
```

For `pi-subagents`, set `"toolActivation": "eager"` in `~/.pi/agent/extensions/subagent/config.json` to make delegation available from the first turn.

After either setup, start a fresh pi session. Run `/login` if you still need to sign in.

## Next steps

Try the [example](#example-fix-a-csv-export) with a bug from your project. Without setup, ACStack follows repository instructions and finds commands in manifests, tests, and CI.

- **Save project settings or maps:** run `/acstack:setup`. Worktrees share [project settings](docs/config-reference.md) in `project.yaml`. Setup also asks whether to keep architecture decisions and a glossary in the repository so they merge like code.
- **Describe your machine:** run `/acstack:host` to save [machine settings](docs/dev-setups.md). Run `~/.claude/acstack/bin/acstack config check` to audit both project and machine settings.
- **Review a map in the browser:** run `/acstack:design-doc` to answer questions and send comments to the agent. The [worked example](docs/examples/design-doc/acstack/README.md) follows a brief through goals, architecture, workflows, code, and an implementation plan.

| Guide | What it covers |
| --- | --- |
| [Workflows](docs/workflows.md) | Which skill handles each step and what a map holds |
| [Reference](docs/reference.md) | Skills, agents, CLI commands, and the output style |
| [Host tools](docs/host-tools.md) | Startup, skill names, and delegation on each host |
| [CLI](docs/cli.md) | Running the bundled CLI and finding commands |
| [Concurrent work](docs/concurrent-work.md) | Coordinating several agents |
| [Terminal workspace](docs/terminal-workspace.md) | Optional keyboard-only terminal for driving several agents |
| [Contributing](CONTRIBUTING.md) | Developing ACStack itself |

## Licence and credits

ACStack is [MIT](LICENSE) licensed. [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) lists the code and text it adapts.

- **[OpenSpec](https://github.com/Fission-AI/OpenSpec)**: ACStack's CLI began as a fork of OpenSpec's, and the original workflow's proposals, designs, tasks, and archiving came from it
- **[Taskmaster AI](https://github.com/eyaltoledano/claude-task-master)**: its task management model inspired the orchestrator pattern and agent coordination
- **[Skills for Real Engineers](https://github.com/mattpocock/skills)** by Matt Pocock: the Wayfinder map, the round-by-round interview, and the durability rule for agent briefs
    - ACStack's node graph is a direct adaptation of Wayfinder
- Additional inspiration comes from [Superpowers](https://github.com/obra/superpowers), [GSD](https://github.com/gsd-build/get-shit-done), and [Spec Kit](https://github.com/github/spec-kit)

The optional terminal workspace installs, but does not bundle, these tools. Each keeps its own licence.

- [herdr](https://herdr.dev)
- [tuicr](https://github.com/agavra/tuicr) by agavra
- [gh-dash](https://github.com/dlvhdr/gh-dash) and [diffnav](https://github.com/dlvhdr/diffnav) by dlvhdr
- [delta](https://github.com/dandavison/delta) by dandavison
- [lazygit](https://github.com/jesseduffield/lazygit) by jesseduffield
- [harlequin](https://github.com/tconbeer/harlequin) by tconbeer
- [yazi](https://github.com/sxyazi/yazi) by sxyazi
- [mermaid-ascii](https://github.com/AlexanderGrooff/mermaid-ascii) by AlexanderGrooff
- [glow](https://github.com/charmbracelet/glow) by charmbracelet

The optional tuicr fork build compiles [agavra/tuicr#607](https://github.com/agavra/tuicr/pull/607) by [antonio2368](https://github.com/antonio2368), plus [agavra/tuicr#633](https://github.com/agavra/tuicr/pull/633) and one counts fix written for this fork. That build is off by default.
