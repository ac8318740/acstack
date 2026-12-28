# Dev setups

*One file per machine records what that machine has installed. A skill never has to guess.*

You run ACStack on more than one machine. Those machines are not the same.

- **One has herdr installed, another does not**
- **One can drive a real Chrome window**
- **Another has no display at all**
- **A skill cannot guess which**
    - Each machine answers seven questions once, with `/acstack:host` and `/acstack:setup`
- **The answers live in `~/.acstack/config.json`** as `host.*` keys
- **The worktree skills and the frontend verifier read them** instead of probing

Four terms first.

- **A dev setup** is the machine-level tools a session runs inside
- **An axis** is one setting of it, recorded as one `host.*` key
- **An orchestrator** owns terminal panes and git worktrees: herdr is the only one
- **A checkout** is one git worktree directory

```mermaid
flowchart TD
    HOST["Describe this machine once<br/>(/acstack:host)"] --> AXES["Every axis, and what reads it<br/>(host.* in ~/.acstack/config.json)"]
    AXES --> ORCH["Orchestrator axis<br/>(host.orchestrators.herdr)"]
    AXES --> BROW["Browser axes<br/>(host.browser.*)"]
    AXES --> OPT["Optional axes<br/>(preview, terminal workspace, element picker)"]
    ORCH -->|"pick the worktree tool"| WT["new-worktree"]
    BROW -->|"pick the browser"| FV["frontend-verifier"]
    PROJ["What this project prefers<br/>(frontend.browser.* in project.yaml)"] --> FV
    OPT -.->|"nothing reads them yet"| CHK["acstack config check lists them"]
```

## Every axis, and what reads it

*Seven `host.*` axes describe the machine. Three `frontend.browser.*` keys state what one project would like.*

| Axis | Values | Required | Stored in | What changes behaviour on it |
| --- | --- | --- | --- | --- |
| `host.orchestrators.herdr` | `true`, `false` | yes | global config | `detect-orchestrator.sh`, so `new-worktree`; check 2 runs `herdr api snapshot` |
| `host.browser.remote` | `true`, `false` | yes, with a frontend | global config | `acstack config browser-mode`, so `frontend-verifier`; checks 3 and 4 |
| `host.browser.headless` | `true`, `false` | yes, with a frontend | global config | the same |
| `host.browser.local` | `true`, `false` | yes, with a frontend | global config | the same |
| `host.preview.tailscale_serve` | `true`, `false` | no | global config | nothing; check 5 lists it |
| `host.terminal_workspace` | `true`, `false` | no | global config | `/acstack:setup` offers the workspace once, and never asks again after this is set |
| `host.element_picker` | `stagewise`, `none` | no | global config | nothing; check 5 lists it |
| `frontend.browser.mode` | `remote`, `headless`, `local` | no | `<project folder>/project.yaml` | the preference, weighed against the three host axes |
| `frontend.browser.cdp_port` | a port number | no | `<project folder>/project.yaml` | `frontend-verifier`; defaults to `19988` for `remote` and `9555` otherwise |
| `frontend.browser.fallback` | `none`, or any word | no | `<project folder>/project.yaml` | only `none` acts: it forbids a stand-in mode |

Where the file lives, and how the CLI reads a value:

- The global config is a JSON file at `~/.acstack/config.json`
    - It moves to `$ACSTACK_HOME/config.json` when you set that variable
    - Run `~/.claude/acstack/bin/acstack config path` for the real location
- `acstack config show` prints every axis with the project's settings
- The CLI matches an enum value case-sensitively
    - `stagewise` works, and `Stagewise` does not
- The CLI matches a boolean loosely: `true`, `yes`, and `on` all mean true, and `false`, `no`, and `off` all mean false

## Orchestrator axis

*Herdr is the one orchestrator. Declared means installed. The environment says whether it hosts this session.*

- Answering no is a real answer
    - The worktree skills then use plain git under `.claude/worktrees`
- `skills/new-worktree/detect-orchestrator.sh` prints four lines: `declared_herdr`, `detected`, `active`, and `warning`
    - `detected` reads the marker herdr sets in its terminals, `HERDR_ENV=1`
    - `active` always equals it
- `teardown-worktree` reads no declaration. `acstack teardown` asks the running tools instead
    - The process table shows who uses a checkout, whichever terminal hosts them
    - Herdr Core and herdr add their tabs and panes when their servers run, and Docker adds its containers
    - An open herdr workspace is removed through herdr, and anything else with Git

**herdr.**

- `new-worktree` creates the checkout, then moves this pane into the new workspace with `herdr pane move`
- The session then sits in the sidebar row for the worktree it works in
- One limit matters: a herdr server serves one client at a time

## Browser axes

*The three modes are not alternatives. A machine can offer any combination. Each one needs something different.*

- **remote** drives a real browser on the developer's own machine, over the Playwriter bridge
    - Something must answer HTTP on the bridge's port, `19988`
    - The bridge listens there whatever the project says, so check 3 knocks on `19988` even for a project with no frontend
    - Only a project that sets `frontend.browser.mode: remote` moves that port, with `frontend.browser.cdp_port`
- **headless** launches headless Chromium here and needs no display
    - It needs `chromium`, `chromium-browser`, `google-chrome`, or `google-chrome-stable` on `PATH`
- **local** launches a visible browser here
    - It needs one of those binaries and a graphical display

How the two sides meet:

- The host declares what works
- The project states a preference in `frontend.browser.mode`
- The first mode the host does declare stands in, when the host does not declare that mode
- The order is remote, headless, local
- Setting `frontend.browser.fallback` to `none` refuses any stand-in and fails instead
- `~/.claude/acstack/bin/acstack config browser-mode` applies those rules and prints the answer with its reason
- The frontend verifier runs that command instead of choosing for itself

## Describe this machine once

*Each install plans before it touches anything.*

1. Run `/acstack:host`. It detects what is here, then asks about every axis
    - Detection never decides a required axis. It only pre-fills the recommended answer
2. On Linux, approve or skip the herdr install the skill offers. It plans first and waits for approval
    - `install-herdr-block.sh --plan` lists the steps, and `--apply` writes the block into `~/.config/herdr/config.toml`. The block names the directory herdr creates worktrees under
3. Run `~/.claude/acstack/bin/acstack config check`. It prints seven numbered checks
    - It exits 2 on an unset required axis, 1 on any other failure, and 0 when everything passes

This skill asks six of the seven axes. `/acstack:setup` asks the seventh, at
the end of its own run, and writes `host.terminal_workspace` from the answer.

- The offer comes last on purpose: the workspace installs binaries, and nothing in ACStack needs it
- Either answer ends the offer for good
- After a `true` answer, `/acstack:setup` re-checks this machine on every later run and offers `upgrade` when a tool or a component has moved on
- The key records the answer, never the install: `true` means the user said yes, not that the workspace is on the machine
- `/acstack:terminal-workspace` is the only thing that installs it, and only the user can start it

Two things stay yours.

- Log in to Tailscale
- Connect the Playwriter bridge
