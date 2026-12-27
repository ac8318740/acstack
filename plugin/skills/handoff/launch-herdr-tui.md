# Launch in the herdr terminal multiplexer

`SKILL.md` decides when to read this file: this session runs in a herdr pane.

A herdr **workspace** is a git worktree, and a **tab** is a session working
inside one. A **pane** is the terminal rectangle a session occupies.

## Name the workspace and tab

Pick the name per [`names.md`](names.md). The tab label writes it with a dot
before the step, so the agent `auth-bug-1-1` sits in the tab `auth-bug-1.1`.
`label` is the only naming field a workspace or tab has.

- A handoff into a new worktree labels the receiving tab `<topic>-1.0`; a handoff inside this workspace labels it `<topic>-1.1`
- Read the labels in use before you create a tab:

    ```bash
    herdr tab list --workspace "$HERDR_WORKSPACE_ID"
    # {"result":{"tabs":[{"tab_id":"w1X:t1","label":"1","number":1}]}}
    ```

- Rename this session's tab, `$HERDR_TAB_ID`, when its label is digits only (the herdr default). If the variable is empty, skip this. Never fall back to the focused tab, which may belong to another workspace

    ```bash
    herdr tab rename <tab_id> <topic>-<thread>.0
    ```

- Leave any other label alone. The user or another agent may have set it
- Rename a new workspace when its `--label` slug is long or unclear: `herdr workspace rename <workspace_id> <label>`

## Launch: a new worktree, for separate work

```bash
cd <main-repo-root> && git fetch origin --quiet && \
herdr worktree create --cwd "<main-repo-root>" --branch <branch> --base <base> \
  --label <slug> --no-focus
# read .result.root_pane.pane_id from the JSON – never hardcode
# .result.worktree.path confirms where the checkout landed, for the report at the end

# name the workspace's first tab – read its tab id from the JSON, never hardcode
herdr tab rename <root_tab_id> <topic>-1.0

# <opener> is the opening prompt in SKILL.md
herdr agent start <handoff-name> --kind claude --pane <root_pane_id> \
  -- "<opener>"
```

`--kind` takes the agent the user asked for; `herdr agent start --help` lists
the kinds.

`<base>` is `origin/dev` when that ref exists, otherwise `origin/main` – the same
rule the `new-worktree` skill follows. Local `dev` is often behind. So the fetch
comes first, and the command cuts the branch from the remote ref.

Stop after `worktree create`. It already leaves a spare root shell pane in the
new workspace, and that is the pane the agent goes into.

Every `herdr agent` subcommand accepts the agent name in place of a pane ID, and
the name survives a pane move.

Pass `--no-focus` on every create, so the user's view never jumps.

### When `agent start` times out

`agent start` can return `{"error":{"code":"timeout"}}` when the launch actually
worked. A timeout means the outcome is unknown, not failed, so check the pane
before concluding anything:

```bash
herdr pane get <pane-id>   # read .result.pane.agent_session.value
```

If `agent_session.value` is present, the launch succeeded. herdr never
registered the named handle. So use the pane ID in place of the agent name for
every later `herdr agent ...` command – they all accept a pane ID.

Use that value as the session id for the acknowledgement watcher.
`agent wait <name>` and `agent get <name>` return `agent_not_found` here. That
is normal, not a second failure.

If it is absent, wait a few seconds. Then check once more. Only then treat the
launch as failed and report it.

## Launch: a new tab, for a continuation

Same shape one level down – no new checkout, so no worktree:

```bash
herdr tab list --workspace "$HERDR_WORKSPACE_ID"   # the labels already in use
herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label <topic>-<thread>.<step> --no-focus
# read the new tab's root pane ID from .result.root_pane.pane_id – same field the worktree's uses above
```

Then run `herdr agent start` into that pane, exactly as above.

## The trust dialog

A new worktree can trigger a directory-trust dialog. `agent start` may return
success with `interactive_ready: true`, or `agent_not_ready` because startup is
blocked. The latter keeps the agent name available; do not launch a duplicate.
Neither result proves the handoff prompt is running.

After starting, wait for a blocked state:

```bash
herdr agent wait <name> --until blocked --timeout <ms>
```

If startup returns `agent_not_ready`, or the wait returns `blocked`, inspect
both the state and the visible prompt before sending keys:

```bash
herdr agent get <name>
herdr agent read <name> --source visible
```

`blocked` does not identify the prompt. Only accept a directory-trust dialog
when it names the repository the user authorized for this handoff. For any
other prompt, stop and report what needs a decision.

For that confirmed trust dialog, use:

```bash
herdr agent send-keys <name> down
herdr agent send-keys <name> enter
```

Then re-check by waiting for the session to start working:

```bash
herdr agent wait <name> --until working --timeout <ms>
```

If either wait times out, or the agent reports `blocked` after the keys, read the
agent's current state directly with `herdr agent get <name>` rather than
guessing.

When the launch timed out, `<name>` in this section is the pane ID. That agent
may already be past the dialog, so read its state with `herdr agent get
<pane-id>` before waiting for `blocked`.

Never write `hasTrustDialogAccepted` into `~/.claude.json`, and never edit any
security settings file. ACStack does not touch those.

## Check that the user can see it

Read the tab label back with `herdr tab list --workspace <workspace_id>`. Report
the workspace label and the tab label, which the user reads off the tab strip.
