# Launch without herdr

`SKILL.md` decides when to read this file: herdr does not host this session.

## Without herdr

Detect herdr with `test "${HERDR_ENV:-}" = 1`. When absent, fall back to a
background session using the command template from `workflow.handoff.agent`
(default `claude`):

```bash
# <opener> is the Fresh agent opener in SKILL.md
<agent-template> --bg --name "<name>" "<opener>"
```

There are no tabs and no workspaces here, so the destination rule has two cases,
not three.

A continuation – what would have been a new tab – is a plain `--bg` session. It
starts in the CURRENT directory, which is the checkout this session is already
in. That is exactly what a continuation wants.

Parallel work can share this checkout when agents coordinate their regions,
reread latest contents, and serialize actual conflicting edits under the shared
Implementation discipline. When isolation helps, create a worktree first with
`new-worktree`, which falls back to plain git without herdr, then launch `--bg`
from that worktree. `--bg` does not create a checkout itself.

Everything else is identical, because both paths produce a real session with a
transcript.
