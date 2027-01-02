# Herdr App

Read this when the user drives herdr from Herdr App, the desktop app, instead of the `herdr --remote` terminal client. `setup.sh` does not touch Herdr App; everything here is copied by hand or through herdr-link. The user-facing page is [docs/terminal-workspace/herdr-app.md](../../../docs/terminal-workspace/herdr-app.md).

The files live in `assets/terminal-workspace/herdr-app/`. "The desktop" is the computer running Herdr App, and its folder is `~/.config/herdr-app/` (`%USERPROFILE%\.config\herdr-app\` on Windows).

| File | Goes to | What it does |
|---|---|---|
| `bin/herdr-link` | `~/.local/bin/` on each dev machine | Lets agents open URLs and copy files on the desktop, and tools switch its visible tab. Needs `jq` |
| `mods/herdr-link/` | `mods/` on the desktop | The desktop side of herdr-link, a strip at the bottom of the window |
| `mods/acstack-keys/` | `mods/` | The workspace's `alt` tool keys (diff, dash, yazi, lazygit, db) as peeks or tabs, and `alt+a` for the last pane. Needs `apply` run on the dev machine, for `acstack-popup` |
| `mods/wt-new/`, `mods/wt-remove/` | `mods/` | `alt+r` and `alt+shift+r` open Herdr's worktree dialogs |
| `mods/spaces-fold/` | `mods/` | Herdr's spaces list, with each repository's worktrees folded under it |
| `layouts/acstack.json` | `layouts/` | A layout that places those mods. acstack-keys must be in the layout to receive keys |
| `keys.json` | `keys.json` | The workspace keymap, matching the terminal keys in [keys.md](../../../docs/terminal-workspace/keys.md) |

## Install

1. **Bootstrap herdr-link by hand.** Ask the user to copy `mods/herdr-link/` into the desktop's `mods/` folder, then click this machine in the strip it docks. Hand them the folder (for example as a zip); never ask for desktop credentials
2. **Put the CLI on PATH** here: `install -m 755 assets/terminal-workspace/herdr-app/bin/herdr-link ~/.local/bin/`. Check with `herdr-link ls`
3. **Back up what you will replace**: `herdr-link get app/keys.json ./keys.json.bak`, and the same for any existing `layouts/acstack.json`
4. **Copy the rest.** For each mod, put `mod.json` before `main.js`, or Herdr docks the new mod into the current layout. Each write under `app/mods/` needs `--why`, and the user confirms it on the desktop

    ```bash
    cd assets/terminal-workspace/herdr-app
    why="ACStack terminal-workspace keys and worktree dialogs for Herdr App."
    for f in mods/*/mod.json; do herdr-link put --why "$why" "$f" "app/$f"; done
    for f in mods/*/main.js; do herdr-link put --why "$why" "$f" "app/$f"; done
    herdr-link put layouts/acstack.json app/layouts/acstack.json
    herdr-link put keys.json app/keys.json
    ```

5. **Tell the user** to pick the acstack layout with `ctrl-shift-l`

`keys.json` replaces the whole file. If the backup holds bindings the user added, merge them in before the put.
