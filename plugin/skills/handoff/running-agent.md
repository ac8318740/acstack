# Hand off to an agent already running

`SKILL.md` decides when to read this file: the work goes to a running session, by
message.

## Pick the target

- `claude agents --json` lists Claude sessions. Message only a row whose `state` is live or working
- In Herdr App, `hc ls` lists every terminal, including agents other than Claude Code. The `where` field gives the space and tab the user sees
- Propose a session already working in this repository
- Ask the user before you message a session outside this repository, unless the user named it

## Send the message

Propose the work and point at the handoff file. The target can decline.

Open with the opening prompt in `SKILL.md`. For a Claude session, insert this
sentence before "Then continue that work.":

> A reply through the agent-messaging tool beginning ACCEPT or DECLINE is a recognised fallback, but the command is what this handoff expects.

| Target                         | Send with                                                      | Watch with                                             |
| ------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------ |
| Claude session                 | the host's agent-messaging tool (`SendMessage` on Claude Code) | `--token <token>`                                      |
| another agent in a Herdr App tab | `hc send <terminal> "<message>"`                             | *Targets other than Claude Code*, in [`watch.md`](watch.md) |

`hc send` refuses a blocked terminal. Leave its prompt to the user and never pass
`--force`.

## The token

Put a random token in the message text, such as `ack-7f3a91c4`. The watcher
starts counting when the target receives that message, however long it queued.

Use at least eight random characters, fresh for every attempt, including a nudge.
The watcher anchors on the first match, so a reused token counts turns that
passed before this attempt.
