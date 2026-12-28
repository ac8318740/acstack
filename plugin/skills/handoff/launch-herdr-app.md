# Launch in Herdr App

`SKILL.md` decides when to read this file: this session runs in a tab of Herdr
App, the desktop app.

Herdr App shows **spaces**, each holding **tabs**. The app often runs on another
computer. The terminals run here, under herdr-core, whose command is `hc`. The
app gives a terminal a tab only when the terminal carries a `herdr.space` label.
Without the label the agent runs where the user cannot see it.

`hc --skill` prints the full manual for the installed version.

## Launch a tab in this space

Pick `<name>` per [`names.md`](names.md); `hc ls` lists the names in use.

<!-- handoff-app-launch: tests/test-skill-gates.sh extracts and runs the block below -->

```bash
dir=$PWD
space=$(hc get "$HC_TERMINAL_ID" | jq -r '.labels["herdr.space"]')
id=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen | tr A-Z a-z)
echo "session=$id launched=$(date +%s)000"
hc run --bg --no-parent --name <name> --cwd "$dir" --label "herdr.space=$space" -- \
  <agent command> --name <name> --session-id "$id" "<opener>"
```

- Keep `--no-parent`. A child terminal ends when this session ends
- Leave out `--rm`. The app never shows a terminal started with it
- `--name` and `--session-id` after the `--` belong to the agent. Claude Code and pi accept both; drop them for an agent that does not. Codex also needs `--no-daemon`
- If `hc run` fails, for example because the name is taken, report its error and stop. Checking `<name>` afterwards would describe the other terminal
- Keep the printed `session` and `launched` values for the watcher

## Launch a new space on a new worktree

Create the checkout with the commands under *Orchestrator: none* in the
`new-worktree` skill, without moving this session into it. Then run the block
above with two lines changed:

```bash
dir=<absolute path of the new checkout>
space=sp$(openssl rand -hex 16)
```

An id the app does not know becomes a new space, named after the checkout's
folder.

## Check that the user can see it

The app writes a `where` label when it places the terminal. Allow it ten
seconds:

```bash
hc get <name> | jq '{state, status, where: .labels.where}'
```

More than one row can apply, so check them all:

| Result                     | Do                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `where` is set             | report it as the location; it reads `<space> / <tab>`                                    |
| `where` is null            | the app is closed or disconnected. Say the agent is running but not on screen, and give `hc attach <name>`. The app places the tab when it reconnects |
| `state` is `finished`      | the launch failed; run `hc read <name>` and report why                                   |
| `status` is null, or its `state` is `blocked` | run `hc read --lines 0 <name>`. A trust dialog in a new checkout shows as null, because the agent has not reported a status yet |

A launch that shows no tab is still a live agent. Never launch a second one.

If the screen shows a prompt, accept only a directory-trust dialog that names the
repository the user authorized, with `hc keys <name> down enter`. Read the
screen first, because the dialog's default choice can differ. Report any other
prompt to the user.

## Name the tab

`hc` cannot name a tab, so the tab shows its number or the agent's session
title. When `herdr-app` is on `PATH`, the app runs on this machine: find the tab
with `herdr-app ls`, then read `herdr-app commands` for `tab.rename`.
