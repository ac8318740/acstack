# Free the keys your terminal emulator swallows

Hand this to a coding agent running **on the machine you type on** – the
Windows, macOS, or Linux desktop you SSH *from*. You cannot do this from the
remote host. The local terminal emulator intercepts the keys before they ever
reach the other end.

## The emulator claims the same alt chords the remote host binds

The remote host runs herdr, a terminal multiplexer whose setup binds `alt` key combinations (chords). Some emulators bind the same chords locally: they swallow the keypress, or act on it **and** forward it. Windows Terminal's `alt+shift+d` ("duplicate pane") is the known case; the remote setup already avoids it, but other emulators claim other chords, so the table below still has to be free.

To tell an emulator collision from a remote misconfiguration, run `cat -v` in any pane and press the chord. One that arrives prints an escape sequence such as `^[Z`. One that prints nothing never left your machine.

## Unbind, in the terminal emulator only

Work in the terminal emulator config only. Unbind every chord in the table
below that the emulator currently claims. Change nothing on the remote host,
and do not touch the remote configuration.

| Chord | Used remotely for |
|---|---|
| `alt+f` / `alt+shift+f` | diff viewer, popup and tab |
| `alt+x` / `alt+shift+x` | diff comparison picker, popup and tab |
| `alt+i` / `alt+shift+i` | pull request dashboard, popup and tab |
| `alt+y` / `alt+shift+y` | file manager, popup and tab |
| `alt+g` / `alt+shift+g` | git TUI, popup and tab |
| `alt+q` / `alt+shift+q` | SQL editor, popup and tab |
| `alt+h` `alt+j` `alt+k` `alt+l` | move between panes |
| `alt+left` / `alt+right` | previous and next tab |
| `alt+up` / `alt+down` | previous and next workspace |
| `alt+1` ... `alt+9` | jump to an agent |
| `alt+c` `alt+e` `alt+minus` `alt+z` `alt+s` `alt+a` `alt+n` `alt+u` `alt+w` `alt+r` | new tab, splits, zoom, sidebar, last pane, agent and workspace navigation |

A workspace is one herdr container holding tabs and panes.

### Windows Terminal

Settings, then "Open JSON file". Add to the `actions` array:

```json
{ "command": "unbound", "keys": "alt+shift+d" }
```

Windows Terminal binds three more chords from the same family. Check
`alt+shift+plus`, `alt+shift+minus` and `alt+shift+<arrow>` in the same pass.

### Other emulators

- **WezTerm**: `keys` in `.wezterm.lua`, with `action = wezterm.action.DisableDefaultAssignment`
- **iTerm2**: Preferences, Keys, Key Bindings, or the profile's own Keys tab
- **kitty**: `map alt+shift+d no_op` in `kitty.conf`
- **Ghostty**: `keybind = alt+shift+d=ignore` in the config
- **GNOME Terminal / Konsole**: check the shortcut editor for the chord

## What never to change

- **Back up the config before editing**, and show the change before saving.
- Unbind only. Do not remap these chords to something else, and do not touch
  bindings unrelated to the table above.

- Leave a chord alone when the terminal emulator does not bind it locally.

## Confirm exactly one thing happens

Reload or restart the terminal, then SSH in and press `alt+shift+f`. Exactly
one thing should happen.

A tab opens on the remote host. A local split, or both at once, means the
unbind did not take.

Report which chords the terminal emulator had bound, what changed, and how to
undo it.
