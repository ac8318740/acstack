# Host report

Read this file at Step 6, once you have written every answer and run every follow-up.

Close with a block in this shape – aligned labels, one line per axis, skipped
axes shown as `(unset – skipped)`:

```
## Host Declared

Orchestrators: herdr [true|false]
Browser:       remote [true|false], headless [true|false], local [true|false]
Preview:       [true | false | (unset – skipped)]
Picker:        [stagewise | none | (unset – skipped)]
Config:        [the path `acstack config path` printed]

Not automated yet: [what still has to be done by hand – logging in to Tailscale,
connecting the Playwriter bridge – or "nothing".]

Next: [run /acstack:setup in a project, or `~/.claude/acstack/bin/acstack config
check` to health-check what was just declared against this machine and against
the project in the current directory.]
```

Get the `Config:` line by running the command, not by writing the usual path in:

```bash
~/.claude/acstack/bin/acstack config path
```

`~/.acstack/config.json` is only where the file lands by default. Setting
the `ACSTACK_HOME` environment variable moves it. On a machine that sets that
variable, a hardcoded path in the report would point at a file that does not
exist.
