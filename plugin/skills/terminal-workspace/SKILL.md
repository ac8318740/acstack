---
name: terminal-workspace
description: "Install and configure the optional terminal workspace, which runs several coding agents side by side in one terminal. It installs five tools the user drives – herdr, gh-dash, diffnav, lazygit and harlequin – plus five that support them, and two helpers of ACStack's own. One YAML file holds every config. Use when the user asks to set up parallel agents in the terminal, or mentions herdr, gh-dash, diffnav, yazi or harlequin. Use it too when the user wants agents that keep running after they close the terminal, or asks to turn any of these on or off. Every component toggles on its own, and every change is reversible."
argument-hint: "[status | apply | outdated | upgrade [tool...] | disable <component> | uninstall]"
disable-model-invocation: true
---

## User input

```text
$ARGUMENTS
```

# Terminal workspace

The user drives several coding agents from one terminal, on a machine they reach over the network. This skill installs herdr, a terminal multiplexer that keeps sessions alive after a disconnect, plus the tools that read diffs, pull requests, files and databases around it. One YAML file holds every config.

ACStack does not need any of this. Offer it, do not assume it. pi, the coding agent, has a skill of its own: `/acstack:pi-setup`.

It is **machine-level, not per-project**: it installs binaries and writes keybindings for the user account, so it does not belong in the project folder's `project.yaml`.

- **Config**: `~/.acstack/terminal-workspace.yaml`, copied from `assets/terminal-workspace/config.example.yaml`. Its comments explain every key
- **Script**: `assets/terminal-workspace/setup.sh`, run from the plugin root. `<plugin root>` is the `ACStack plugin root` line in your instructions; outside a Git repository, use `$(dirname "$(dirname "$(dirname "$(readlink -f ~/.claude/acstack/bin/acstack)")")")`
- **Background for the user**: [docs/terminal-workspace.md](../../../docs/terminal-workspace.md), and the keys on one page in [keys.md](../../../docs/terminal-workspace/keys.md)

## Read the file that matches the request

| When | Read |
|---|---|
| First setup, a config change, or the user asks what a component or key does | [`config.md`](config.md) |
| The user asks how to copy, open or download from this machine, or `o`, `y` or `Y` fails | [`headless-clipboard.md`](headless-clipboard.md) |
| neovim's `:%y+` fails | [LazyVim](../../../docs/terminal-workspace/install.md#lazyvim-a-dot-for-unsaved-changes-and-copy-over-ssh) in `docs/terminal-workspace/install.md` |
| The user runs Herdr App (the desktop app), or asks about herdr-link | [`herdr-app.md`](herdr-app.md) |
| Turn a component off, uninstall, or the machine already has the workspace (`outdated`, `upgrade`) | [`turn-off-and-update.md`](turn-off-and-update.md) |

On a machine that already has the workspace, run `bash "$SETUP" outdated` first. It only reads.

## Set it up

1. **Report what the machine has.** `status` lists binaries, enabled components, and whether the herdr config still holds the managed block. Its last lines say where a copy and an open will land

    ```bash
    SETUP="<plugin root>/assets/terminal-workspace/setup.sh"
    bash "$SETUP" status
    ```

2. **Copy the config, then walk the choices** in [`config.md`](config.md), in its order

    ```bash
    mkdir -p ~/.acstack && cp "$(dirname "$SETUP")/config.example.yaml" ~/.acstack/terminal-workspace.yaml
    ```

3. **Apply.** It installs any missing binary for an enabled component, writes the helpers, the herdr keymap and the gh-dash config, and sets delta as the git pager. It is safe to repeat; run it again after every config edit. With `enabled: false` at the top of the config, it turns every component off

    ```bash
    bash "$SETUP" apply
    ```

4. **Confirm the config loads.** `herdr config check` must print `config: ok`. If it prints anything else, report the error and stop rather than reloading. Then tell the user where each key list lives: `prefix+?` in herdr, `?` in gh-dash, and the footer in diffnav

### What `apply` never overwrites

- Every edit sits between `# >>> acstack terminal-workspace >>>` and `# <<< acstack terminal-workspace <<<` markers. Hand-written config around them survives, and re-applying replaces only the managed region
- The herdr config carries up to five managed regions, one each inside `[keys]`, `[ui]`, `[theme]` and `[ui.toast]`, plus one at the end for `[[keys.command]]` and `[worktrees]`
    - A key inside a marked region is acstack's, whatever table it sits in
    - A table gets a region only when the config names a value for it, so a user who asks for no theme keeps the one they wrote
- `apply` replaces a value the user set by hand on a key it manages, rather than joining it
    - TOML forbids two of one key, and yazi and herdr both answer an unparseable config by throwing the whole file away
    - `apply` drops a hand-written `[[mgr.prepend_keymap]]` on a key it claims, for the same reason
- `apply` merges the gh-dash config rather than overwriting it. It keeps the sections, themes and keybindings the user added
- Never edit the user's herdr or gh-dash config outside the managed markers

## Tell the user how to attach

Recommend attaching from their own machine, and say the flag is not optional:

```bash
herdr --remote <host> --remote-keybindings server
```

Without `--remote-keybindings server`, herdr reads chords from the client's config, ignores everything `apply` wrote, and every chord looks broken. Hand the user the command and the shortcut from [How you attach](../../../docs/terminal-workspace.md#how-you-attach); never write their profile or SSH config, which live on the machine they type at.

## Free the keys the user's terminal emulator swallows

After `apply`, and whenever the user reports a key doing nothing, work out which case you are in. A key that prints nothing under `cat -v` never left their machine, so the fix belongs in their emulator.

- **On the user's own desktop** (macOS, or Linux with a desktop session): read [client-keybindings.md](../../installers/terminal-workspace/client-keybindings.md) and do the work yourself. Back up the emulator's config, unbind only the chords it actually holds, show the diff, and verify
- **On a remote or headless host** (no `DISPLAY`, or `SSH_CONNECTION` set): ask first

    > Do you SSH into this machine from a Windows, macOS, or Linux desktop? If so I can give you a prompt to hand to an agent there, which frees the keys their terminal is swallowing.

    Only if they say yes, print `client-keybindings.md` verbatim. Do not summarise or rewrite it. If they say no, say nothing further about it

- **Never** edit a client-side terminal config from a remote host, or ask the user to paste their local config here
