# Setup: first run

`SKILL.md` decides when to read this file: Step 2 found no `project.yaml` in the project folder, so the first-run path runs Steps 3 to 6 from here.

First-run setup does not migrate legacy records; use the procedure in `docs/config-reference.md`.
That reference also lists every configuration key.

## Step 3: Detect the project type and propose defaults

Scan the project root for `pyproject.toml`, `package.json`, `go.mod` and
`Cargo.toml`. If the root gives nothing away, infer the type from `$ARGUMENTS`.
Read the matching profile from the plugin's `profiles/` directory.

Show a summary:

```
Profile:      [detected]
Commands:     [from profile]
Frontend:     [if applicable]
Workflow:     adaptive verification, grilling via question tool
```

## Step 4: Ask what to customise

Ask through the question tool (AskUserQuestion on Claude Code) with EXACTLY this
JSON. On a host without one, print the same questions and options as a
numbered list. It holds two questions in one call:

```json
{
  "questions": [
    {
      "question": "Customize project setup? Select items to change, or skip to keep defaults.",
      "header": "Setup",
      "multiSelect": true,
      "options": [
        {"label": "Profile", "description": "Change language/framework"},
        {"label": "Commands", "description": "Adjust test, build, lint, typecheck, format commands"},
        {"label": "Frontend", "description": "Change directory, dev server, commands"}
      ]
    },
    {
      "question": "Customize workflow? Select items to change, or skip to keep defaults.",
      "header": "Workflow",
      "multiSelect": true,
      "options": [
        {"label": "Grilling", "description": "How grilling asks its questions – a question tool (default) or plain prose"}
      ]
    }
  ]
}
```

Read `answers["0"]` as the setup selections and `answers["1"]` as the workflow
selections. An empty selection means the defaults stand.

## Step 5: Customise the selected sections

Ask one follow-up question at a time through the question tool. Skip every item the
user did not select.

- **Profile** – ask the language or framework.

- **Commands** – show the proposed commands and ask what to adjust.
- **Frontend** – show the proposed frontend settings and ask what to adjust.
- **Grilling** – ask `tool`, the host's question tool, against `inline` prose.
  Recommend `tool`. It writes the personal preference to the user-level config with
  `~/.claude/acstack/bin/acstack config set workflow.grilling.questions <value>`.
- **Python venv** – ask the activation command. Ask it only for a Python profile.

Do not offer or generate the deprecated TDD booleans or the retired
`workflow.alignment_packs` setting. They control nothing, even when an existing
config sets them `true`; do not rewrite a config merely because it holds them. Add no other workflow
switches; the shared Implementation discipline in `orchestrator/AGENTS.md`
applies as written.

Leave the whole `frontend.browser` block out here. Step 10 owns it, and both
paths reach Step 10 through the health check.

## Step 6: Write the config

1. Create the project folder:

    ```bash
    mkdir -p "$(~/.claude/acstack/bin/acstack project-data path)"
    ```

2. Write `<project folder>/project.yaml` from the profile and the answers.
3. Ask two separate structured questions: should the project keep architecture decision records (ADRs), and should it keep a glossary?
    - Both records live in the repository, and the team commits them like code; everything else stays in the project folder
    - ADRs yes: create `.acstack/decisions/index.md` (empty) at the repository root, the path `git rev-parse --show-toplevel` prints
    - Glossary yes: create `.acstack/CONTEXT.md` there, holding only a `# Glossary` heading
    - No: create nothing. A record that does not exist is off, and the skills skip it
    - Create them on the current branch, then tell the user to commit them. Never stage or commit `.acstack/` yourself
    - Then run `git check-ignore -v .acstack/decisions/index.md .acstack/CONTEXT.md` for the created files. If it prints a rule, the team cannot commit them: tell the user which `.gitignore` line hides them and ask before changing it
4. Leave the project CLAUDE.md alone. The SessionStart hook loads the
   orchestrator instructions.

5. Remove a legacy `@import` line from the project CLAUDE.md, if one is there.
   It points at `.../plugins/cache/ac8318740-plugins/acstack/<version>/CLAUDE.md`.

Then go to Step 7. Everything a fresh project still lacks shows up there as a
failing row.

## What Steps 7 and 8 show after a first run

A `no-project` row means Step 6 wrote no config. Go back to Step 3 and write it.

On a first run the menu carries info rows and usually no failures. A fresh
project selects no output style, so `output-style` reports `info`.

A fresh project that configures a frontend adds `preferred-browser-mode` and
`frontend-verification`, both `info` as well, because it has named no browser
mode and turned no verification on.
