# Set up pi with ACStack

*`assets/pi-setup/setup.sh apply` installs pi, the coding agent, then ACStack and the pi packages it works with, and writes your pi settings. `/acstack:pi-setup` runs it for you. It reads `~/.acstack/pi-setup.yaml`, which starts from `assets/pi-setup/config.example.yaml`; the comments there explain every key.*

| Command | What it does |
| --- | --- |
| `setup.sh apply` | installs pi and everything turned on; with `pi.enabled: false`, takes back what it added |
| `setup.sh status` | reports pi's version, its packages, the delegation line, and whether you are logged in |
| `setup.sh outdated` | reports pi packages and tools behind their release; exit 1 means something is stale |
| `setup.sh upgrade [name...]` | updates what `outdated` reported, or the names given |
| `setup.sh disable` | writes `pi.enabled: false`, then runs `apply` |
| `setup.sh uninstall` | takes back what `apply` added; pi, its logins and its sessions stay |

## What `apply` installs

- pi itself, with `npm install -g @earendil-works/pi-coding-agent`, when it is missing
- ACStack, pinned to this plugin's version
    - If ACStack is missing, `apply` installs it and `upgrade pi-acstack` leaves it absent
    - Both commands advance an older pin and leave newer or unpinned installs alone
- `ac-teams` for agent delegation, shared tasks, and messaging
    - Delegation and todo packages it replaces are removed only if this setup installed them
- One package per toggle, each removed again when you turn its toggle off, if this setup installed it:

| Toggle | Default | Package |
| --- | --- | --- |
| `pi.compact_tools` | on | `pi-compact-tools` |
| `pi.billion_context` | on | `billion-context`, context compression; also runs `bili` setup for pi, and takes bili back out of Claude Code and Codex if an older setup added it. `pi.billion_context: false` leaves it out |
| `pi.question_tool` | on | `@juicesharp/rpiv-ask-user-question`, a question tool that shows markdown, code and previews, whose waits ACStack's pi package shows as blocked in herdr |
| `pi.plugin_manager` | on | `pi-plugin-manager` |
| `pi.web_access` | on | `pi-web-access`: web search, URL fetching, repo cloning, PDF and media tools |
| `pi.lens` | off | `pi-lens`, diagnostics and code intelligence; heavier, so `pi.lens: true` turns it on |
| `pi.slash_anywhere` | on | `pi-slash-anywhere`, slash commands from any prompt. `pi.slash_anywhere: false` leaves it out |
| `pi.agentic_retro` | on | runs `agentic-retro install-pi`, when the agentic-retro plugin is installed |
| `pi.zentui` | on | `pi-zentui`, with the ACStack theme |

It also writes:

- The delegation line into pi's context file, between HTML comment markers
    - That is `AGENTS.md` in `~/.pi/agent`, or the first of `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md` and `CLAUDE.MD` that exists
- `"app.message.dequeue": "ctrl+enter"` in `keybindings.json`, and the keys under `pi.settings` in `settings.json`
- A patch to pi's bundled TUI so Windows Terminal paste arrives as text; `upgrade pi` reapplies it

Run `pi`, then `/login`, yourself: `apply` never touches `auth.json`. Start a new pi session or run `/reload` after `apply` changes extensions.

## How it treats pi's files

- pi's config is JSON, with no comments to mark a managed region, so `~/.acstack/pi-setup.json` records what `apply` added
- Taking pi back undoes only what that file names
    - A package or key you had before `apply` stays yours
    - A value of yours that `apply` replaced goes back, and so does an ACStack pin it moved forward
    - A value you changed after `apply` stays as you set it
- Packages go in and out through `pi install` and `pi remove`; `apply` never edits `packages` itself
- A file that does not parse is left alone and named. A broken `settings.json` stops the whole run, because `pi install` rewrites it
- `outdated` reports a package you pinned, such as `npm:ac-teams@1.0.0`, as `unknown`, because `pi update` never moves it

## Moving from the terminal workspace

pi used to be a `pi` component of `/acstack:terminal-workspace`. The first `apply`, `upgrade`, `disable` or `uninstall` here moves it over:

- The `pi:` block in `~/.acstack/terminal-workspace.yaml` is copied to `~/.acstack/pi-setup.yaml`, when that file does not exist yet
    - A block that was off stays off, so that `apply` installs nothing; one with no `enabled` key was off too, and gets `enabled: false`
- `~/.acstack/terminal-workspace.pi.json` moves to `~/.acstack/pi-setup.json`
- The terminal workspace now ignores its `pi:` block and says so on `apply`; delete the block once it has moved

herdr's pi reporter patch stays with the terminal workspace, because herdr writes that file. See [Let herdr read agent state from the agent](terminal-workspace/install.md#let-herdr-read-agent-state-from-the-agent).
