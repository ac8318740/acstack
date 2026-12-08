# Components and config choices

Read this before walking the user through the config, on a first setup or a settings change, or when they ask what a component does. The comments in `assets/terminal-workspace/config.example.yaml` explain every key; this file says which ones to raise.

## Thirteen components

| Component | What it gives the user | Config key |
|---|---|---|
| herdr | A terminal multiplexer. It holds many terminal sessions and keeps them running after the user disconnects. | `herdr.enabled` |
| gh-dash | A pull request dashboard, in the terminal. | `gh_dash.enabled` |
| diffnav | A diff viewer with a file tree, on one key. | `diffnav.enabled` |
| delta | The diff renderer git pages through. | `delta.enabled` |
| tuicr | Reviews a pull request inside the terminal. | `tuicr.enabled` |
| lazygit | Stages, commits, amends and pushes, on one key. | `lazygit.enabled` |
| harlequin | A SQL editor in the terminal, on one key. Installed by uv, and launched by acstack-db. | `harlequin.enabled` |
| pi | A coding agent in the terminal, with ACStack, ac-teams and the user's own pi settings installed into it. Installed by npm. | `pi.enabled` |
| neovim | A dot in the LazyVim statusline for a buffer with unsaved changes, and copy over SSH through OSC 52. Installs nothing and writes one file. | `neovim.enabled` |
| rex | Worktree keys for the Rex terminal app: `alt+r` makes a git worktree in a Rex session of its own, `alt+shift+r` removes it. Installs nothing; writes one Lua module and one line of Rex's config. | `rex.enabled` |
| yazi | A file manager, with markdown drawn live by acstack-md. One key sends the hovered file to the machine the user sits at. | `yazi.enabled` |
| markdown | Markdown with its mermaid diagrams drawn as text, or served to a browser. Installs acstack-md, mermaid-ascii and glow. | `markdown.enabled` |
| remote | Copy and open, on a machine with no display of its own. Installs acstack-clip and acstack-open. | `remote.enabled` |

`pi`, `neovim` and `rex` start off, because each writes into a config the user built. Every other component owns its files outright and starts on.

### `g` belongs to git, and `e` means edit

The setup reserves two letters across the whole workspace, so the same key does the same thing wherever the user is standing:

- `alt+g` opens lazygit and `alt+shift+g` opens it in a tab, so herdr's `goto` sits on `prefix+t` and `new_worktree` keeps only its chord
- `e` opens `$EDITOR` in yazi and in both of tuicr's panels, which is why tuicr's file tree filters are `x` and `X`
- diffnav is the exception, because it spends `e` on its file tree and puts the editor on `o`

## Ask about these settings, in this order

- **`herdr.integration`**: the agent the user actually runs, or `none`. Without it, herdr infers state by reading the screen
- **`gh_dash.repo_paths`**: each repository's local clone. Without it, checkout and any keybinding using `{{.RepoPath}}` fail
- **`herdr.chord_modifier`**: recommend `alt`, the only family measured to work whichever way the user connects. herdr's own docs recommend `ctrl+alt`, which a Windows `herdr --remote` client never delivers; suggest it only to a user who attaches exactly one way and has tested it. `none` keeps herdr's prefix-only keymap
- **`herdr.worktrees_directory`**: keep it absolute. A relative value resolves against the herdr session's base directory, so a second repository's worktrees land inside the first
- **`herdr.theme.name`**: leave it empty unless the user asks for a theme. Set `herdr.theme.light` too for a user who attaches from two devices with different backgrounds (such as a dark terminal and an e-ink panel), so `auto_switch` has something to switch to
- **`herdr.toast_delivery`** and **`herdr.agent_panel_sort`**: `herdr` on a machine reached over SSH; `priority` to put agents waiting on the user at the top
- **`herdr.agent_labels_on_pane_borders`**: leave it `true`
- **`tuicr.build_from_fork`**: leave it `false`. `true` builds the fork for upstream pull requests #607 and #633 and the fork's fix for blank `+N -N` counts; it needs cargo and takes a few minutes. Tell the user it is temporary: `status` tracks the two upstream pull requests, not the local fix
- **`tuicr.appearance`**: pin `dark` or `light` on any machine the user reaches over the network; leave it empty on a machine they sit at
- **`gh_dash.keybindings.agent_review`**: hands the selected pull request to an agent. Leave it empty if the user does not want that key. Avoid `R`, gh-dash's built-in refresh-all
- **`yazi.download_target`**: the Tailscale node name of the machine the user sits at, or empty for a user without Tailscale
    - Ask for the name `tailscale status` prints on **this** machine, not the name the user calls their laptop
    - Confirm both ends are on one tailnet under one Tailscale account
    - Tell them to run `sudo tailscale set --operator=$USER` once on this machine, because `tailscale file cp` refuses a non-root caller without it
- **`neovim.enabled`**: turn it on for a user who edits in LazyVim, and always on a machine they reach over SSH, where `:%y+` otherwise fails with `clipboard: No provider`
    - `apply` leaves the copy route out when a file the user wrote already sets `vim.g.clipboard`, and the dot out when their own lualine override already marks a modified buffer. It names that file; tell the user to delete it to hand the job to this component
- **`pi.enabled`**: turn it on for a user who runs pi or wants ACStack inside it
    - Tell the user to run `pi`, then `/login`, themselves, because `apply` never handles a credential
    - Tell them to restart any pi session that was running during `apply`
- **`remote.clipboard_shim`**: leave it `true` on any machine reached over SSH. Its `xclip` stand-in is the only reason gh-dash's `y` and `Y` work there

One setting sits outside the config. `acstack-md --serve` takes its port from `$ACSTACK_MD_PORT` and falls back to 6419. Tell the user to forward that port, or the link `--serve` prints is unreachable from their laptop.
