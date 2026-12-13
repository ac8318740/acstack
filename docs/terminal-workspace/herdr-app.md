# Herdr App

Herdr App is herdr's desktop app. It attaches to herdr on your dev machines, like `herdr --remote`, and draws the workspace with real windows, a mouse, and mods (small JavaScript plugins). This page covers the files that give it the same keys as the terminal setup, plus herdr-link, which lets agents reach the desktop. To install them, run `/acstack:terminal-workspace` and say you use Herdr App.

The files live in `assets/terminal-workspace/herdr-app/`. "The desktop" below means the computer running Herdr App.

## What you get

- **The same keys as the terminal.** `alt+f`, `alt+x`, `alt+i`, `alt+y`, `alt+g`, and `alt+q` open diffnav, the diff picker, gh-dash, yazi, lazygit, and acstack-db in a window over the current tab. Add `shift` to open the tool in a new tab instead. `alt+a` returns to the last pane. The rest match [Keys](keys.md)
- **Worktrees on a key.** `alt+r` and `alt+shift+r` open Herdr's own new and remove worktree dialogs for the current space
- **Folded worktrees.** The spaces list folds each repository's worktrees under its row; click the chevron to open them
- **herdr-link.** Agents on your dev machines can open pages in the desktop's browser and copy files to and from chosen folders there

## herdr-link

```sh
herdr-link open http://localhost:3000/   # tunnels port 3000 over ssh, then opens it in the desktop's browser
herdr-link put report.pdf downloads/     # this machine -> ~/Downloads/report.pdf on the desktop
herdr-link get share/notes/todo.md ./    # ~/herdr-share/notes/todo.md -> this machine
herdr-link ls                            # list the shared folders
```

### What it can reach

- **Machines:** none until you click them in the herdr-link strip at the bottom of the window. The choice is saved per desktop
- **Folders:** `share` (`~/herdr-share`) and `downloads` (`~/Downloads`), plus `app`, Herdr App's own folder
    - Writes to `app` are limited to `keys.json`, `settings.json`, `programs.json`, `AGENTS.local.md`, `layouts/`, and `mods/`
    - A write to `mods/` is code that runs on the desktop. It needs `--why "<what the mod does and why>"`, and it fails unless you confirm the dialog within 2 minutes
    - To change the folders, add `herdr-link.json` to Herdr App's folder, for example `{ "shares": { "share": "D:\\agents\\share" } }`. No machine can write that file

On an allowed machine, any process running as you can open URLs on the desktop and read or write the shared folders. Avoid sharing a folder whose files run code, such as your whole home folder.

### How it works

1. `herdr-link` writes a request to `~/.herdr-link/queue/` and waits up to 180 seconds
2. The mod long-polls that queue on each allowed machine, through Herdr's existing connection
3. The mod acts on the desktop. For a localhost URL it first starts an `ssh -L` tunnel; copies run `scp`, limited to the shared folders
4. The mod writes the result to `~/.herdr-link/done/`, and the CLI prints it

The strip lists live tunnels; click one to stop it.

### Limits

- Machines must be added to Herdr over plain ssh, not `--via`, with key auth that works without prompts
- Herdr App must be open
- It works one way. Agents on the desktop already reach your machines with `hc exec --on <machine>`

## When Herdr updates

`spaces-fold` is a copy of Herdr's own spaces mod. When Herdr's version gains features, copy it again and re-apply the fold.
