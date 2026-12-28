# ACStack

ACStack is a plugin for Claude Code, Codex, and pi. It provides a flexible framework for you and your agents to plan, implement, and review changes across your codebases.

**ACStack is built around a guiding principle: you should be able to delegate as much work as possible to agents without compromising your understanding or ownership of what you build.**

You and your agents work together up front to establish a shared understanding of the goals, architecture, and implementation plan. The clearer that understanding, the more independently agents can work.

This lets you focus on higher-level engineering decisions while your agents surface the details, trade-offs, and decisions that warrant your attention. You retain the ability to understand, challenge, and shape any part of the implementation.

[How it works](#how-it-works) · [Installation](#installation) · [Quickstart](#quickstart) · [Documentation](#documentation) · [Contributing](CONTRIBUTING.md)

## How it works

A bug report, a well-defined feature, and an early design idea call for different starting points. ACStack provides a **skill** for each: a set of instructions your coding agent follows for that task.

| When you want to... | Start with | What to expect |
| --- | --- | --- |
| Fix a bug | `/acstack:fix` | The agent traces the failure to its cause and, where practical, writes a test that reproduces it before changing the code. |
| Build a feature you can describe | `/acstack:implement` | The agent checks what depends on the affected code, implements the change, and tests the behavior you specified. |
| Decide what to build | `/acstack:map` | The agent identifies open questions, recommends options, and tracks which decisions need to come first. |
| Review a proposal before building | `/acstack:design-doc` | The agent turns the map into a design doc you can explore, comment on, and approve in your browser. |

Suppose you want to let customers export every record that matches a filter. The agent finds that the application loads only one page at a time. It can explain the trade-offs between generating the file immediately and running a background job for large exports.

Once you agree on an approach, the agent can reuse the existing permission checks, build the export, and test it across multiple pages. If the design turns out to require a new service, the agent brings that decision back to you.

### Verification and review

ACStack uses the checks your project already has. The agent follows repository instructions, runs relevant tests, and reports what passed, what failed, and what it couldn't verify. When several agents contribute, one agent verifies the combined result.

The agent commits only at your request. Before a nontrivial commit, a separate reviewer checks the diff against your requirements without seeing the author's reasoning. You can also request a [review](plugin/skills/pre-commit-review/SKILL.md) without committing.

## Installation

You'll need **Node.js 22 or later** and one of the coding agents below. Each installation includes the ACStack command-line interface (CLI). You can start using ACStack without changing your repository's configuration.

[Claude Code](#claude-code) · [Codex](#codex) · [pi](#pi)

### Claude Code

Run these commands in [Claude Code](https://claude.com/claude-code):

```text
/plugin marketplace add ac8318740/ac-agentic-coding
/plugin install acstack@ac-agentic-coding
```

Start a new session in a Git repository, then [try ACStack](#quickstart).

### Codex

Use npm and a [Codex CLI](https://developers.openai.com/codex) version that supports npm plugins (tested with 0.163.0). Run these commands in your terminal:

```sh
codex plugin marketplace add ac8318740/ac-agentic-coding
codex plugin add acstack@ac-agentic-coding
```

ACStack uses a startup hook to load its instructions and install agent roles. Installing the plugin alone does not authorize the hook to run.

1. Enable hooks in Codex. Review the hook source before granting trust.
2. Start Codex once to install the agent roles.
3. Start a new session in a Git repository to load the roles, then [try ACStack](#quickstart).

### pi

If you already use ACStack in Claude Code or Codex, run `/acstack:pi-setup` for [guided installation](docs/pi-setup.md).

For manual installation, install [pi](https://pi.dev) first. Choose one package that lets pi delegate work to other agents: `ac-teams`, `@tintinweb/pi-subagents`, or `pi-subagents`. This example uses `ac-teams`:

```sh
pi install npm:ac-teams
pi install npm:acstack
```

Add this line to `~/.pi/agent/AGENTS.md`:

```text
When an ACStack skill or the ACStack orchestrator says to launch a subagent, you may delegate to it.
```

If you chose `pi-subagents`, set `"toolActivation": "eager"` in `~/.pi/agent/extensions/subagent/config.json` so pi can delegate from the first turn.

After either installation method, start a new pi session in a Git repository. Run `/login` if you need to sign in.

## Quickstart

### Explore a repository without changing code

Try this in a project you know. In Claude Code or pi, enter the command as written. In Codex, select the `explore` skill and enter the request without the `/acstack:explore` prefix.

```text
/acstack:explore How do I check a change before opening a pull request?
Show me the commands I can run locally and which checks run only in CI.
Link to the files that define them.
```

The agent reads the repository and explains how to verify a change. The file references let you check its answer against the project's tests and continuous integration (CI) workflows.

### Make a change you can verify

Choose a small issue in your project. Describe what happens today, what you expect, and what should stay the same. Here's an example for a project that exports data:

```text
/acstack:fix The CSV export ignores the active filter and includes every row.
Export only matching rows across all pages. Keep the current column order.
```

The distinction between filtering and pagination matters. A fix that exports only the current page would still lose matching rows. A useful regression test includes a match on a second page and checks that the export excludes unrelated rows.

Review the diff and the test results. If you're ready to commit, use `/acstack:commit` or select `commit` in Codex.

## Working across sessions

A **map** is the shared record of what you're building, what you've decided, and what can start next. Use `/acstack:setup` to keep records in the shared project folder, a designated checkout, or a custom directory. Existing file and issue maps stay intact until you [preview and confirm a copy](docs/workflows.md#upgrade-one-legacy-map). Use `/acstack:map` to start a map or pick up where you left off.

A **design doc** is an optional browser view of that same map. Use `/acstack:design-doc` to review the proposal, follow a user through it, and see which tasks depend on each other. When you save an answer, ACStack updates the question in the map. The next agent can see your decision without reading the previous conversation.

[How maps and design docs work together](docs/workflows.md#how-maps-and-design-docs-work-together) · [Example design doc](docs/examples/design-doc/acstack/README.md)

### Project and machine settings

| Scope | Command | What it configures |
| --- | --- | --- |
| [Project](docs/config-reference.md) | `/acstack:setup` | Build and test commands, browser verification, and planning preferences. Git worktrees share these settings in `project.yaml`. |
| [Machine](docs/dev-setups.md) | `/acstack:host` | The tools and environment available on the current machine. |

To check both configurations, run this command in your repository:

```sh
~/.claude/acstack/bin/acstack config check
```

## Documentation

| Guide | What you'll find |
| --- | --- |
| [Maps and design docs](docs/workflows.md#how-maps-and-design-docs-work-together) | How one task connects to a design, what blocks it, and what happens when you approve |
| [Workflows](docs/workflows.md) | How a request moves from planning through verification and review |
| [Implementation rules](plugin/orchestrator/AGENTS.md) | When agents ask for input, how they choose tests, and what requires approval |
| [Concurrent work](docs/concurrent-work.md) | How agents divide work, isolate changes, and coordinate dependencies |
| [Host integrations](docs/host-tools.md) | How Claude Code, Codex, and pi load skills and delegate work |
| [Reference](docs/reference.md) | Skills, agent roles, commands, and writing style |
| [CLI](docs/cli.md) | How to use the bundled command-line tools |
| [Terminal workspace](docs/terminal-workspace.md) | An optional keyboard-driven workspace for managing multiple agents |
| [Troubleshooting](docs/troubleshooting.md) | How to diagnose installation and startup problems |

## Contributing

The [contributor guide](CONTRIBUTING.md) explains how the plugin and CLI fit together, how to build and test a local change, and how releases work.

## License and acknowledgments

ACStack uses the [MIT License](LICENSE). See [Third-party notices](THIRD_PARTY_NOTICES) for attribution and license terms.

- ACStack's CLI began as a fork of [OpenSpec](https://github.com/Fission-AI/OpenSpec). Its proposal, design, task, and archive workflows also informed ACStack's original design.
- [Taskmaster AI](https://github.com/eyaltoledano/claude-task-master) inspired ACStack's approach to task management and agent coordination.
- ACStack's maps adapt the Wayfinder graph from Matt Pocock's [Skills for Real Engineers](https://github.com/mattpocock/skills). The project also informed ACStack's interview format and guidance for agent briefs.
- [Superpowers](https://github.com/obra/superpowers), [GSD](https://github.com/gsd-build/get-shit-done), and [Spec Kit](https://github.com/github/spec-kit) also influenced the project.

<details>
<summary>Optional terminal workspace dependencies</summary>

The terminal workspace installer downloads these tools separately. Each retains its own license.

- [herdr](https://herdr.dev)
- [tuicr](https://github.com/agavra/tuicr) by agavra
- [gh-dash](https://github.com/dlvhdr/gh-dash) and [diffnav](https://github.com/dlvhdr/diffnav) by dlvhdr
- [delta](https://github.com/dandavison/delta) by dandavison
- [lazygit](https://github.com/jesseduffield/lazygit) by jesseduffield
- [harlequin](https://github.com/tconbeer/harlequin) by tconbeer
- [yazi](https://github.com/sxyazi/yazi) by sxyazi
- [mermaid-ascii](https://github.com/AlexanderGrooff/mermaid-ascii) by AlexanderGrooff
- [glow](https://github.com/charmbracelet/glow) by charmbracelet

The optional tuicr fork includes [agavra/tuicr#607](https://github.com/agavra/tuicr/pull/607) by [antonio2368](https://github.com/antonio2368), [agavra/tuicr#633](https://github.com/agavra/tuicr/pull/633), and a count correction specific to the fork. The installer builds the fork only if you opt in.

</details>
