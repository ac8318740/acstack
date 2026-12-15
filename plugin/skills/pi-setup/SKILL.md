---
name: pi-setup
description: "Install pi, the terminal coding agent, with ACStack, ac-teams and the pi packages ACStack works with, and write the user's pi settings from one YAML file. Use when the user asks to set up, update or remove pi, or to turn a pi package such as billion-context, pi-lens or pi-web-access on or off. Every change is reversible, and it takes back only what it added."
argument-hint: "[status | apply | outdated | upgrade [name...] | disable | uninstall]"
disable-model-invocation: true
---

## User input

```text
$ARGUMENTS
```

# pi setup

pi is a coding agent in the terminal. This skill installs it, installs ACStack into it pinned to this plugin's version, and adds the pi packages ACStack works with. ACStack does not need pi. Offer it, do not assume it.

It is **machine-level**: it writes into pi's own config under `~/.pi/agent`.

- **Config**: `~/.acstack/pi-setup.yaml`, copied from `assets/pi-setup/config.example.yaml`. Its comments explain every key
- **Script**: `assets/pi-setup/setup.sh`, run from the plugin root. `<plugin root>` is the `ACStack plugin root` line in your instructions; outside a Git repository, use `$(dirname "$(dirname "$(dirname "$(readlink -f ~/.claude/acstack/bin/acstack)")")")`
- **Background for the user**: [docs/pi-setup.md](../../../docs/pi-setup.md)

## Set it up

1. **Report what the machine has.** On a machine that already has pi set up, run `outdated` too; it only reads

    ```bash
    SETUP="<plugin root>/assets/pi-setup/setup.sh"
    bash "$SETUP" status
    ```

2. **Copy the config, then ask about the toggles.** Skip the copy when the file exists, or when `~/.acstack/terminal-workspace.yaml` still has a `pi:` block: `apply` moves that block over itself, keeping its `enabled` value. If it moved in as `enabled: false` and the user wants pi, set `pi.enabled: true` in `~/.acstack/pi-setup.yaml` and apply again

    ```bash
    mkdir -p ~/.acstack && cp "$(dirname "$SETUP")/config.example.yaml" ~/.acstack/pi-setup.yaml
    ```

    Ask only about the package toggles the user may want changed: `lens` (off; heavier), `billion_context`, `web_access`, `agentic_retro`. Leave the rest at their defaults

3. **Apply.** Safe to repeat; run it again after every config edit

    ```bash
    bash "$SETUP" apply
    ```

4. **Hand over.** Tell the user to run `pi`, then `/login`, themselves, because `apply` never handles a credential. Tell them to restart any pi session that was running during `apply`

## Turn off and update

- `pi.enabled: false` plus `apply`, or `disable`, takes back what `apply` added to pi. A package, key or pin the user had first stays theirs
- `uninstall` does the same; pi, its logins and its sessions stay, and it prints the npm command that removes pi
- `outdated` exits 0 for nothing to do, 1 for a stale row (show the rows and offer `upgrade`), 2 when it cannot tell. A package the user pinned reports `unknown`, because `pi update` never moves it
- `upgrade` with no names updates every stale row; `upgrade pi-acstack` moves an older ACStack pin forward, never back
