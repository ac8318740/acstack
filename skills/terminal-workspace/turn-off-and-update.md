# Turn off and update

Every component turns off the same way: set `<component>.enabled: false` in the
config and run `apply`. `apply` removes what a disabled component wrote, and
`enabled: false` at the top turns every component off.

```bash
bash "$SETUP" disable yazi      # writes yazi.enabled: false, then runs apply
```

What turning a component off removes:

- herdr, tuicr and yazi lose their managed blocks; the user's own settings around them stay
- delta stops being the git pager
- gh-dash loses the keybindings this setup wrote
- markdown loses the vendored mermaid.js, and remote loses the `xclip` stand-in
- neovim loses `~/.config/nvim/lua/plugins/acstack.lua`, unless the user wrote that file
- rex loses its worktree module and the line that loads it
- pi undoes only what `apply` added (see the pi skill)
- diffnav, lazygit and harlequin lose only their keys; the binaries stay

```bash
bash "$SETUP" uninstall
```

`uninstall` turns every component off and deletes the helper scripts. Every
binary stays except harlequin, which uv owns whole rather than as one file in
`$BIN`. It leaves the config file alone, so `apply` brings everything back.

## Keeping it current

*`outdated` reports what has moved on. `upgrade` fetches it.*

```bash
bash "$SETUP" outdated
```

It prints one finding per line, tab-separated as kind, name and detail, and
answers in its exit code:

| Exit | Meaning | What to do |
|---|---|---|
| 0 | Nothing to do | Say nothing |
| 1 | Something is missing, new or stale | Show the findings and offer `upgrade` |
| 2 | It cannot tell | Name the reason once and move on |

Four kinds of finding:

- `missing` – this machine has never applied the workspace, so run `apply` as `SKILL.md` describes rather than `upgrade`
- `new` – a component this plugin version ships that the user's last `apply` never saw
- `stale` – an installed tool behind its published release
- `unknown` – the script cannot compare, so there is nothing to act on

```bash
bash "$SETUP" upgrade              # everything reported stale
bash "$SETUP" upgrade yazi delta   # only these
```

pi adds four rows of its own:

- `pi`, `ac-teams` and `pi-compact-tools` compare against npm, and `upgrade` runs `pi update` for each
    - A package the user pinned, such as `npm:ac-teams@1.0.0`, reports `unknown`, because `pi update` never moves it
- `pi-acstack` compares ACStack's pin in pi against this plugin's version, with no network at all
    - `upgrade pi-acstack` moves the pin forward, and so does `apply`
    - Neither moves a pin newer than this plugin, because the user chose it
    - Neither installs ACStack where it is absent or unpinned

`upgrade` reinstalls each stale binary and appends any new component's config
block to the user's file, comments intact. The three tools that update
themselves go through `herdr update`, `gh extension upgrade dlvhdr/gh-dash`,
and `uv tool upgrade harlequin`. Run `apply` afterwards to install what the new
block turned on.

Naming a tool skips the version comparison, which is the only way to refresh
`mermaid-ascii`. It has no version flag, so nothing can read the installed version.

`outdated` reads herdr's stable release manifest, so a user on the preview
channel sees a `stale` row for herdr that is not one.
