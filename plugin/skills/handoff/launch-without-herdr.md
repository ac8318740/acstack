# Launch without herdr

`SKILL.md` decides when to read this file: no herdr product hosts this session.

Start a background session with the `workflow.handoff.agent` template (default
`claude`):

```bash
# <opener> is the opening prompt in SKILL.md
<agent-template> --bg --name "<name>" "<opener>"
```

`--bg` starts in the current directory. Choose the checkout before launching:

- A continuation can use this checkout once the previous writer stops. Read-only agents can share it.
- For a parallel writer or work that needs isolation, create a separate checkout with `/acstack:new-worktree` first. It uses plain Git without herdr. Launch `--bg` from that worktree.

The session has no tab. Tell the user how to open it: `claude agents` lists it by
name.
