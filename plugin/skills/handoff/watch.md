# Watch for the acknowledgement

Read this file before any launch or message, because some targets need a value
captured first.

The receiving agent runs `acstack handoff ack accept|decline`, which writes
`<handoff-file>.ack`. The watcher polls for that file. It also reads the target's
Claude Code transcript to tell an agent that is working from one that is silent.

## The command

Run it in the background:

```bash
~/.claude/acstack/bin/acstack handoff watch --file <handoff-file> \
  --session-id <id> --cwd <dir> --turns <n> <--fresh or --token <token>>
```

- `--file` and `--cwd` must be absolute. `--cwd` is the target's working directory
- `--turns` is `workflow.handoff.ack_turns` (default 5): how many turns may pass without an answer
- `--fresh` is for an agent launched for this handoff. It counts from the start of the transcript
- `--token` is for an agent already running. It counts from delivery of the message that carries the token
- `--timeout <ms>` (default 1800000) ends the watch with the `timeout` outcome
- `--transcript <path>` replaces `--session-id` and `--cwd` when you know the path
- `--nudged` and `--ack-after <epoch-ms>` have one use each: the restart in [`outcomes.md`](outcomes.md), and the targets below

## Where the session id comes from

| Target                                  | Session id                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Herdr App tab                           | the `session` value the launch block printed                                                     |
| herdr multiplexer, new worktree         | the row in `claude agents --json` whose `cwd` is the new worktree                                |
| herdr multiplexer, new tab              | the row that appears after the launch. Save `claude agents --json` **before** launching, because the new session shares this one's `cwd` |
| herdr multiplexer, `agent start` timed out | `agent_session.value` from `herdr pane get <pane-id>`                                         |
| `--bg` session                          | the row in `claude agents --json` with the name you passed                                       |
| Claude session already running          | its row in `claude agents --json`                                                                |

## Targets other than Claude Code

The watcher cannot read another agent's transcript, such as pi's. Only the
`.ack` file counts, so tell the watcher when the round began:

```bash
~/.claude/acstack/bin/acstack handoff watch --file <handoff-file> \
  --session-id <id> --cwd <dir> --fresh --ack-after <launched> --timeout 300000
```

- `<launched>` is the epoch time in milliseconds just before the launch or message. The Herdr App launch block prints it
- `<id>` can be any word when you do not know the session id
- The watch ends only as `acknowledged` or `timeout`. On `timeout`, `anchored` is always `false`, so read the target's screen before you report anything about it

## Which acknowledgements count

The watcher ignores an `.ack` file older than its cut-off, so an answer from an
earlier round never closes this watch and nothing has to delete the file.

| Flag          | Cut-off                                                              |
| ------------- | -------------------------------------------------------------------- |
| `--token`     | the moment the watch starts                                          |
| `--fresh`     | the first timestamp in the target's transcript, because an agent often answers before the watch starts |
| `--ack-after` | the time you pass, which overrides both                              |

A message or fresh reply that begins with ACCEPT or DECLINE also counts, for a
target that cannot write the file.
