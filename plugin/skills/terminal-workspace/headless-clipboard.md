# Copy, open and download on a machine with no display

A dev machine has no display and no clipboard, so gh-dash's `o`, `y` and `Y` fail there until `apply` runs. `apply` puts an `xclip` stand-in on `$PATH` that copies over OSC 52, and binds `o` to `acstack-open`. Why each route exists, and the order `acstack-open` tries them, is in [clipboard-and-browser.md](../../../docs/terminal-workspace/clipboard-and-browser.md). This file is for diagnosing.

## Read the last lines of `status` first

They say where a copy and an open will land on **this** machine, in the order the code tries the routes:

| Line | What happened | What to do |
|---|---|---|
| `clipboard: this machine has a display` | It has a real clipboard | Nothing |
| `clipboard: xclip stand-in` | Copy reaches your terminal over OSC 52 | Nothing |
| `clipboard: none` | `apply` has not run, or `remote.clipboard_shim` is false | Run `apply` |
| `neovim clipboard: OSC 52, written by this setup` | neovim copies to your terminal over OSC 52 | Nothing |
| `neovim clipboard: set by <file>` | The user's own lua sets `vim.g.clipboard` | Nothing |
| `neovim clipboard: none` | `neovim.enabled` is true and the file lacks the clipboard | Run `apply` |
| `browser: $ACSTACK_OPEN_CMD = ...` | The user set an override, and it wins over every route below | Nothing |
| `browser: xdg-open on this machine` | The machine has a desktop of its own | Nothing |
| `browser: the Windows side of this machine` | This is WSL, and Windows opens the page | Nothing |
| `browser: your default browser on your laptop` | The opener is up and holds the token | Nothing |
| `browser: Chrome on your laptop` | The Playwriter bridge is up and proven attached | Nothing |
| `browser: none - o hands you a link` | The normal case over SSH. ctrl+click it | Nothing |
| `browser: none, and no terminal either` | `o` copies and reports failure | Below |
| `browser: unknown` | `acstack-open` did not answer, so it is missing or broken | Run `apply` |


- The opener (port 19989) and the Playwriter bridge (port 19988, the `bridge` skill) run on their own reverse tunnels; one can be up while the other is down. The opener has no key in this config, so do not invent one. `ACSTACK_OPEN_OPENER=off` skips it
- `browser: none` is not a fault, including under `herdr --remote`, where panes run on the remote host. `o` hands the terminal a clickable link, the one route that works over any number of SSH hops. For a real one-key open, suggest `export ACSTACK_OPEN_CMD="ssh laptop open"` (any command taking a URL)
- Do not suggest installing a browser or an X server on the dev machine, or per-host browser configuration. The browser belongs on the machine the user sits at
- After the first attach, have the user run `acstack-clip test-string` and paste on the client. Terminals differ in whether they act on OSC 52, so believe that test. If it does not cross, say so plainly; the link stays on screen and herdr's drag-select copies it

## When `o` claims it opened something nobody saw

*A successful open proves nothing. Ask what sits on the other end of the endpoint.*

`agent-browser` launches a headless Chrome on the local machine when it cannot
attach to the Chrome DevTools Protocol (CDP) endpoint the caller named. That
Chrome navigates, reports success, and shows nobody anything.

A bridge relay answering on its HTTP port does not rule this out. Ours answered
`/json/version` while refusing every CDP connection with
`Multiple extensions connected. Specify extensionId.`

Diagnose it by asking what is really on the other end, never by trusting a
successful open. Port 9555 below is the CDP port ACStack defaults to for a
headless or local browser, so a stray Chrome on this machine answers there:

```bash
agent-browser get cdp-url          # the endpoint actually attached to
curl -s 127.0.0.1:9555/json/list   # the tabs a headless Chrome here holds
```

`acstack-open` runs that check itself before taking the bridge route. If you
find a stray headless Chrome holding pages, say so. It is a leftover, and
killing it is the user's call, not yours.

## Getting a file off the machine

*A third gap has nothing to do with gh-dash. OSC 52 carries text, and a file needs Taildrop.*

The clipboard route above carries text. A screenshot, a build artifact or a log
has no route at all. The user's own SSH client pulls one down only when they
type the path by hand.

Set `yazi.download_target` and `apply` binds one key in yazi, `D` by default. It
runs Taildrop, Tailscale's file send, on the hovered file:

```toml
run = 'shell --block -- tailscale file cp %h <target>:'
```

Recommend Taildrop over `scp` back to the user's machine. That route needs
three things on their machine, and Taildrop needs none of them:

- an SSH server running there
- a reverse tunnel raised on every connection
- this machine's key in their `authorized_keys`

Taildrop needs no inbound port on their machine either.

Three things break it, and `apply` names whichever one holds:

| What the user sees | What it means | What to do |
|---|---|---|
| `Access denied: file access denied` | The account does not own the local Tailscale daemon | Run `sudo tailscale set --operator=$USER` once |
| `502 Bad Gateway`, or the target reported offline | The two machines sit on different tailnets or under different accounts | Compare `tailscale status` on both ends |
| `open %*: no such file or directory` | A binding used `%*`, which yazi never expands in a keymap | Use `%h`, the hovered file |

The last row is why the key takes one file at a time. `%*` belongs to yazi's
`[opener]` table. A keybinding passes the two characters through untouched,
measured on yazi 26.8.15.

Do not offer to install an SSH server on the user's own machine to work around
a Taildrop failure. Fix the tailnet instead, or leave `yazi.download_target`
empty.
