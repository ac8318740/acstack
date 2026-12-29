# ACStack troubleshooting

*This page covers the Claude Code install path. pi installs ACStack as `npm:acstack`, and uses pi's package tools instead.*

**A coding agent can act on this file.** Find the symptom the user reported, run the diagnostic, then apply the fix.

- **Claude Code's SessionStart hook maintains everything here**
    - Almost every symptom below is that hook not having run
- **Restarting Claude Code fixes most of them**
    - The hook runs again on the new session
- **Each section below is one symptom**, with the command to confirm it and the command to fix it

```mermaid
flowchart LR
    H["SessionStart hook<br/>(hooks/hooks.json)"] --> A["Agent path<br/>(~/.acstack/bin/acstack)"]
    H --> U["Human path<br/>(~/.local/bin/acstack)"]
    A --> C["The bundled CLI<br/>(cli/dist/index.mjs in the plugin cache)"]
    U --> C
    H --> O["Orchestrator instructions<br/>(orchestrator/AGENTS.md)"]
```

Each symptom below maps to one broken link:

- Agent path: [Agents report no such file](#agents-report-acstackbinacstack-no-such-file-or-directory) and [Stale symlink](#stale-symlink-pointing-at-an-old-version)
- Human path: [`acstack: command not found`](#acstack-command-not-found-human-typed-it-at-a-terminal)
- The bundled CLI: [`ERR_MODULE_NOT_FOUND`](#error-err_module_not_found-cannot-find-module-clidistindexmjs)
- SessionStart hook: [The SessionStart hook did not run](#the-sessionstart-hook-did-not-run)
- Orchestrator instructions: [`python3 not found`](#python3-not-found-warning-at-session-start)

Where the plugin lives, and what points at it:

- The plugin lives at `${CLAUDE_PLUGIN_ROOT}` once the user installs it via the marketplace
- On most installs that resolves to `~/.claude/plugins/cache/ac-agentic-coding/acstack/<version>/`
- `~/.acstack/bin/acstack` is the **agent-facing** invariant path
    - Every skill and agent in this plugin invokes the CLI through this exact path
    - It does not depend on the user's `PATH`
- `~/.claude/acstack/bin/acstack` is the agent-facing path from ACStack 0.82.0 and earlier
    - SessionStart keeps it linked so open sessions and user scripts that call it still work
- `~/.local/bin/acstack` is the **human convenience** symlink
    - It is useful only when `~/.local/bin` is on `PATH`
    - No plugin functionality rests on it
- SessionStart refreshes the agent link and any human link it manages
    - Claude Code, Codex, and pi share these links, and the newest installed version wins
- The hook leaves an existing `acstack` on `PATH` alone when it is not the hook's own symlink, and says where that one came from
    - Two managers pointing one command name at different copies would race on `PATH` order, so the hook stays out of it
    - Agents keep working: they always call the absolute path
- Fix the agent-facing path first
    - Nothing in the plugin works without it

## Agents report `~/.acstack/bin/acstack: No such file or directory`

**Symptom**: a skill or agent fails because it cannot find the CLI at `~/.acstack/bin/acstack`.

**Diagnose**:

```bash
ls -l ~/.acstack/bin/acstack 2>&1
ls -d ~/.claude/plugins/cache/ac-agentic-coding/acstack/*/ 2>&1
```

**Possible causes and fixes**:

- **Symlink missing** (`No such file or directory`): the SessionStart hook never ran
    - The user has not started Claude Code on this device since they installed the plugin, or the hook silently failed
    - Fix: ask the user to restart Claude Code so the SessionStart hook fires
    - The hook creates the symlink and prints `acstack: linked agent CLI at ...`
    - Create it by hand if that does not work:
        ```bash
        ACSTACK_VERSION=$(ls ~/.claude/plugins/cache/ac-agentic-coding/acstack/ | sort -V | tail -1)
        mkdir -p ~/.acstack/bin
        ln -sfn ~/.claude/plugins/cache/ac-agentic-coding/acstack/$ACSTACK_VERSION/cli/bin/acstack.js ~/.acstack/bin/acstack
        ```

- **Plugin cache missing entirely**: the second `ls` returned nothing
    - Fix: the user has not installed the plugin
    - Run `/plugin marketplace add ac8318740/ac-agentic-coding`, then `/plugin install acstack@ac-agentic-coding` in Claude Code

## `acstack: command not found` (human typed it at a terminal)

**Symptom**: the user runs `acstack --help` at the terminal and the shell reports `command not found`, while agents continue to work.

This is a **human-ergonomics issue, not a plugin issue.** Agents use `~/.acstack/bin/acstack` directly. This does not affect them. Fix it only if the user types `acstack` at terminals.

**Diagnose**:

```bash
ls -l ~/.local/bin/acstack 2>&1
echo "PATH=$PATH" | tr ':' '\n' | grep -F "$HOME/.local/bin" || echo "MISSING"
```

**Possible causes and fixes**:

- **Symlink missing**: the SessionStart hook never ran, or ran and could not write
    - Fix: ask the user to restart Claude Code
    - The hook creates the human symlink unless another `acstack` owns the command on `PATH`
- **PATH missing** (the symlink exists but `MISSING` printed): `~/.local/bin` is not on `$PATH`
    - Fix: add this line to the user's shell rc, then ask them to restart their shell:
        ```bash
        export PATH="$HOME/.local/bin:$PATH"
        ```
    - The shell rc by shell:
        - zsh: `~/.zshrc`
        - bash on Linux: `~/.bashrc`
        - bash on macOS: `~/.bash_profile`
        - fish: `~/.config/fish/config.fish`, and use `set -gx PATH $HOME/.local/bin $PATH`

## `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../cli/dist/index.mjs'`

**Symptom**: the CLI runs but Node throws `ERR_MODULE_NOT_FOUND` for `dist/index.mjs`.

**Diagnose**:

```bash
ACSTACK_VERSION=$(ls ~/.claude/plugins/cache/ac-agentic-coding/acstack/ | sort -V | tail -1)
ls ~/.claude/plugins/cache/ac-agentic-coding/acstack/$ACSTACK_VERSION/cli/dist/index.mjs 2>&1
```

**Cause**: an incomplete package, stale cache, or a Git-based install of a source-only revision. Release npm tarballs include `cli/dist/index.mjs`. Git ignores the bundle.

**Fix**:

- Update the `ac-agentic-coding` marketplace, then reinstall ACStack through `/plugin`
    - The marketplace must use the npm source for ACStack, not a Git checkout
    - Do not try to build an installed npm package: it intentionally excludes CLI source and build dependencies
- For an intentional development checkout, build from the repository root:
    ```bash
    npm ci
    npm run build
    node bin/acstack.js --version
    ```
- If a fresh npm-backed install still lacks the bundle, report the package version and missing path. Release packaging tests should reject that artifact.

## Stale symlink, pointing at an old version

**Symptom**: `~/.acstack/bin/acstack --version` prints an older number than expected, or commands behave like an older release.

**Diagnose**:

```bash
readlink ~/.acstack/bin/acstack
ls ~/.claude/plugins/cache/ac-agentic-coding/acstack/
```

**Cause**: one of these:

- An older session set the symlink target. The plugin cache now holds a newer version. The SessionStart hook has not relinked it yet.
- A script or session still calls the old path, `~/.claude/acstack/bin/acstack`, and another host (Claude Code, Codex, or pi) has ACStack 0.82.0 or earlier. Those versions take over the old link at every session start, even from a newer install. Call `~/.acstack/bin/acstack`, and update ACStack in that host.

**Fix**:

- Start a new Claude Code session
    - The SessionStart hook detects a stale symlink and relinks it, printing `acstack: updated agent CLI at ...`
- Or relink by hand:
    ```bash
    NEW=$(ls ~/.claude/plugins/cache/ac-agentic-coding/acstack/ | sort -V | tail -1)
    ln -sfn ~/.claude/plugins/cache/ac-agentic-coding/acstack/$NEW/cli/bin/acstack.js ~/.acstack/bin/acstack
    ```
- To go back to an older version on purpose, delete the link and start a new session. A session never replaces a link to a newer install that still works.

## The SessionStart hook did not run

**Symptom**: no `acstack:` lines appear in Claude Code's startup logs. `~/.acstack/bin/acstack` is missing.

**Diagnose**:

```bash
cat ~/.claude/plugins/cache/ac-agentic-coding/acstack/*/hooks/hooks.json
```

**Cause**: the user has not enabled the plugin, or they have disabled hook execution in their Claude Code settings.

**Fix**:

- Confirm the user has enabled the plugin, with `/plugin list`
- Check that the user has not disabled hooks in `~/.claude/settings.json`, meaning no `"hooks": false` and no per-event suppression
- Install the symlinks by hand as a fallback, using the commands under [Agents report no such file](#agents-report-acstackbinacstack-no-such-file-or-directory) and [Stale symlink](#stale-symlink-pointing-at-an-old-version)

## `python3 not found` warning at session start

**Symptom**: the hook prints `acstack: python3 not found; skipping orchestrator injection`.

**Cause**: an older plugin version is running. Current hooks no longer need `python3`; they run on the Node.js the CLI already requires.

**Fix**: update the plugin and start a new session.

## When none of the above matches

The CLI is a normal Node.js ESM package. To validate the install end to end:

```bash
ACSTACK_VERSION=$(ls ~/.claude/plugins/cache/ac-agentic-coding/acstack/ | sort -V | tail -1)
node ~/.claude/plugins/cache/ac-agentic-coding/acstack/$ACSTACK_VERSION/cli/bin/acstack.js --help
```

- If that prints help, the CLI is fine and the issue is the symlink
- If that errors, the issue is the cache contents (see [`ERR_MODULE_NOT_FOUND`](#error-err_module_not_found-cannot-find-module-clidistindexmjs))
