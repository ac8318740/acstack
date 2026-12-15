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

`--bg` starts in the current directory. Choose the checkout before launching:

- A continuation can use this checkout once the previous writer stops. Read-only agents can share it.
- For a parallel writer or work that needs isolation, create a separate checkout with `/acstack:new-worktree` first. It uses plain Git without herdr. Launch `--bg` from that worktree.

Everything else is identical, because both paths produce a real session with a
transcript.
