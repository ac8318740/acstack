# Contributing to ACStack

ACStack publishes one npm package containing the CLI, skills, agents, and host integrations. Claude Code and Codex install it through the `ac-agentic-coding` marketplace; pi installs `npm:acstack`.

- `npm pack` builds `cli/dist/` and regenerates host agent definitions before packaging
- Git keeps CLI source and generated `agents/codex/` and `pi/agents/`; it does not keep `cli/dist/`
- Bump `.claude-plugin/plugin.json` and root `package.json` together
    - Building syncs `cli/package.json` from the Claude manifest
- CI tests the packed artifact without runtime builds or registry dependencies and checks committed agent definitions for freshness

```mermaid
flowchart TD
    S["Edit source<br/>(cli/src, agents/*.md, skills/)"] --> G["Build npm artifact<br/>and regenerate host agents"]
    G --> H["Pre-commit hook<br/>(optional, .git/hooks/pre-commit)"]
    H --> B["Bump the version<br/>(shared plugin and npm manifests)"]
    B --> P["Open the pull request"]
    P --> CI["CI checks versions,<br/>agents, and packed artifact"]
    CI -->|"a generated copy differs,<br/>or the version did not rise"| S
    CI -->|"green, then merged into dev"| D["dev collects the work"]
    D --> L["Promote<br/>(PR dev into main,<br/>then label promote-to-main)"]
    L --> T["main fast-forwards;<br/>build, test, tag, and stage npm release"]
```

## Plugin layout

| Path | What it is |
| --- | --- |
| `.claude-plugin/plugin.json` | Shared Claude and Codex manifest (version, name, description) |
| `package.json` | The npm package: CLI bin, shipped files, and pi extension manifest |
| `orchestrator/` | `AGENTS.md`, what ACStack tells an agent **using** the plugin, and `shape-units.yaml`; shipped to users, not guidance for you |
| `skills/` | Skills the plugin ships |
| `agents/` | Subagent definitions; `agents/codex/` is generated from them |
| `hooks/` | Claude Code and Codex hooks: SessionStart (CLI symlinks, orchestrator injection, handoff re-injection), Stop and SubagentStop (context pressure, UI checks), UserPromptSubmit, PreToolUse (read guard, shape gate), PostToolUse (UI check warm-up), and SubagentStart |
| `pi/` | The pi port: `extension.ts` and the generated `agents/` |
| `cli/` | The `acstack` CLI. `npm pack` builds `dist/`; Git ignores it |
| `output-styles/` | The `ac-writing-style` output style |
| `profiles/` | Project profiles `/acstack:setup` starts from |
| `assets/` | Files a skill installs on a user's machine; the model never reads them |
| `docs/` | Long-form docs, including install troubleshooting |
| `examples/` | A worked design-doc example that tests and skills read |
| `scripts/` | Repository scripts: agent generation and the version gate |
| `tests/` | Shell suites and harnesses; `tests/run-all.sh` runs them |
| `.acstack/` | This repository's own ADRs and glossary |
| `.github/` | CI and release workflows |

Codex uses the existing `.claude-plugin/plugin.json` manifest. Do not add a portable root `plugin.json`: Codex 0.163.0 gives it precedence but skips its hooks. The native package check verifies hook discovery through the shared manifest.

By default, Codex 0.163.0 caps each hook's injected output at 2,500 tokens. The orchestrator's SessionStart handler sets `additionalContextLimit: 0` to deliver the full trusted policy without spilling it to disk. This supported per-handler setting leaves user configuration and other hook limits unchanged.

## Assets and helper scripts

*`assets/` holds what a skill installs rather than reads. One duplicate key there costs the user their whole config file.*

Today that is `assets/terminal-workspace/setup.sh`, which installs the optional terminal workspace, and `assets/pi-setup/setup.sh`, which installs pi and reuses the workspace's `lib/core.sh` and `lib/versions.sh`.

Two rules govern it.

- **Every helper script carries the `acstack-*` prefix and lives under `assets/terminal-workspace/helpers/`**, installed by `setup.sh`
    - `setup.sh` remains the entrypoint and sources modules under `assets/terminal-workspace/lib/`
    - Editing a helper means editing its source file in `helpers/`
    - `uninstall` removes them by that prefix
        - A helper named anything else leaks
- **Every edit to a user's config sits between the managed markers**, `# >>> acstack terminal-workspace >>>` and `# <<< ... <<<`
    - Re-applying replaces only those regions
        - Hand-written config around them survives
    - Never write outside the markers, and never assume the file is absent

### Merging into a user's TOML config

TOML forbids a duplicate key, so the managed block either **claims** a key (deletes the user's own copy first) or **concedes** it (writes nothing there and says so). The comments in `assets/terminal-workspace/lib/apply-herdr.sh` and `apply-yazi.sh`, and [design-notes.md](docs/terminal-workspace/design-notes.md), explain how `setup.sh` decides, including the fallback without Python 3.11.

### Testing a setup.sh change

*Test against a fake home, never your own.*

```bash
export FAKE=$(mktemp -d)
mkdir -p "$FAKE/.acstack"
cp assets/terminal-workspace/config.example.yaml "$FAKE/.acstack/tw.yaml"
HOME=$FAKE ACSTACK_TW_CONFIG=$FAKE/.acstack/tw.yaml ACSTACK_TW_BIN=$FAKE/bin \
  bash assets/terminal-workspace/setup.sh apply
```

Then check three things.

- The generated config parses
- Running `apply` twice does not grow the managed block count
- Running `uninstall` leaves nothing behind

Run the guard suite too, which is offline and needs no herdr:

```bash
bash tests/test-terminal-workspace.sh
```

- It checks setup.sh against `docs/terminal-workspace.md` and `docs/terminal-workspace/*.md` in both directions
- Every `acstack-*` and every bound command the docs mention must be something setup.sh installs
- The docs must also cover every default keybinding
- It merges the generated keymap onto a hand-written config and asserts the result is valid TOML
- CI runs it on every push and pull request
- Rename a helper or change a default key and this suite fails until the docs follow

## CLI build discipline

*The CLI ships pre-built and bundled. `cli/dist/index.js` has to work with no `node_modules/` beside it.*

- `cli/dist/index.js` is a single self-contained file
- esbuild inlines every runtime dependency into it: commander, chalk, fast-glob, yaml, and zod
- Marketplace installs download the prebuilt npm artifact; lifecycle scripts do not build it downstream

Install CLI dependencies explicitly in each fresh clone or worktree before checks:

```sh
npm --prefix cli ci
```

Use `npm --prefix cli install` when deliberately changing dependencies. Test and
build commands do not install packages for you.

After any change in `cli/src/`, from the repository root:

```
cd cli
npm run build   # rebuilds dist/index.js via esbuild (see build.mjs)
npm run typecheck  # tsc --noEmit, catches type errors the bundler skips
npm run lint    # eslint, type-aware rules over src/ (see eslint.config.js)
git add src/ package.json package-lock.json
```

- Commit source and dependency changes; `cli/dist/` is ignored
- `npm pack` at the repository root runs `prepack`, rebuilding the CLI and both sets of host agents

Verify the actual package from the repository root:

```sh
bash tests/test-npm-package.sh
```

The check packs, installs offline in a temporary home with lifecycle scripts disabled, and exercises the CLI plus packaged startup hooks. It verifies versions and required host assets too. Set `ACSTACK_TEST_CODEX=1` to verify native Codex installation and hook discovery; npm transport is stubbed to use the same local tarball.

### The recommended pre-commit hook

*The optional pre-commit hook regenerates committed agent definitions. CI enforces freshness.*

Drop this into `.git/hooks/pre-commit` inside the acstack clone, not the marketplace parent. Then run `chmod +x .git/hooks/pre-commit`. Git ignores hook files, so this stays per-clone.

```bash
#!/usr/bin/env bash
# Regenerate whichever committed generated files the staged diff invalidates.
set -euo pipefail

staged=$(git diff --cached --name-only)

if grep -qE '^agents/[^/]+\.md$' <<<"$staged"; then
  echo "pre-commit: agents/*.md changed – regenerating agents/codex/ and pi/agents/"
  node scripts/gen-agents.mjs
  git add agents/codex pi/agents
fi
```

- Each block fires only when its own source is part of the staged diff, then stages what it regenerates
- The commit aborts if the generator fails
- The repository commits two sets of generated agent definitions
    - `agents/codex/*.toml` and `pi/agents/*.md` come from `agents/*.md`
    - `cli/dist/` is built separately for the npm package
- The hook is optional and easy to forget to install
    - `.github/workflows/ci.yml` regenerates each set and fails the run if the committed copy differs
    - Treat the hook as a convenience, and never as the guarantee

This repository's `project.yaml`, in its project folder (`acstack project-data path`), names both commands in one place.

- Its `commands.build` runs the esbuild build and the agent generator together
- Anything that verifies a build therefore leaves the tree matching what CI expects

### Where `acstack --version` comes from

- `npm run build` runs `cli/build.mjs`, which builds the viewer and then bundles the CLI; it writes no version anywhere
- `acstack --version` reads `.claude-plugin/plugin.json` directly at runtime, in `cli/src/lib/version.ts`
    - The reported version is right whether or not anything rebuilt
    - It has to work that way, because the rebuild only fires when `cli/src/` changes
    - Bumping the plugin alone would otherwise leave a baked-in copy behind

## Codex agent definitions

*`agents/*.md` is the source, the generator writes the TOML, and Codex discards a file holding one unrecognised key.*

- `scripts/gen-agents.mjs` generates `agents/codex/*.toml` and `pi/agents/*.md` from `agents/*.md`
- Commit the generated files, and never hand-edit them

```sh
node scripts/gen-agents.mjs
```

Why the hook installs them:

- Codex cannot ship agent definitions inside a plugin
    - The SessionStart hook installs them into `$CODEX_HOME/agents/` (default `~/.codex/agents/`)
- It re-reconciles on every session
- It only overwrites a file carrying the generated marker
    - It leaves alone an agent of yours that shares a name
- It does nothing when the selected Codex home directory does not exist

Before checking delivery in Codex:

- Enable hooks and trust the reviewed ACStack hook source through Codex's trust flow
    - Installing the plugin alone does not grant hook execution
    - Noninteractive automation must establish that trust before expecting startup context
- Start a fresh session after the first startup installs agent definitions
    - Codex discovers available roles before that startup hook runs
- Verify a native named-role delegation when checking the generated definitions
    - The native v1 agent tool exposes role selection; the v2 collaboration tool has a different interface

The generator emits only the three keys Codex applies: `name`, `description`, and `developer_instructions`. It deliberately omits others.

- `model` – ours says `opus`, a Claude alias that means nothing to Codex
    - Omitting it makes a subagent inherit the parent's model
    - That is what we want
- `sandbox_mode` and `mcp_servers` – Codex parses then ignores both
    - A child agent may never escalate past its parent
    - Emitting them would imply a guarantee that does not hold

One unrecognised key discards the whole file.

- Codex parses an agent file with `deny_unknown_fields`
- It logs the rejection somewhere nobody reads
- CI parses every generated file and fails on any key outside the allowed three

Keep the markdown harness-neutral.

- Naming Claude Code's tools directly, as in "use Grep/Glob", produces instructions that are wrong under Codex
- Prefer "search the codebase"
- Fixing it in the markdown keeps the generator free of a translation layer

### pi agent definitions and the pi package

*`scripts/gen-agents.mjs` also writes `pi/agents/*.md`. The root `package.json` tells pi what to load.*

- CI regenerates them and fails on a stale copy
- They live under `pi/`, outside `agents/`
    - Claude Code would load a second copy under `agents/` as four more agents
- `pi-subagents` reads them through `pi.subagents.agents` in `package.json`
- The root `package.json` gives pi no skills
    - pi would turn each skill into a `/skill:<name>` command, beside `/acstack:<name>`
    - `pi/extension.ts` lists the skills in the system prompt and registers `/acstack:<name>` and `/acstack <name>`
- The generator gives an agent the ACStack skills it reads through `skills` and `skillPath`
    - `SKILLS` in the script lists them per agent
    - `pi-subagents` resolves `skillPath` from the agent file and never adds it to the parent's skills
- The generator omits `model` and `color`
    - `model: opus` means nothing to pi, so the user's `pi-subagents` default applies
- The generator lists pi's builtin file and shell tools in `tools`
    - A foreground subagent loads none of the parent's extensions
    - The agents reach the CLI through `bash`, at `~/.claude/acstack/bin/acstack`
- The root `package.json` version must equal `.claude-plugin/plugin.json`
    - `scripts/version-gate.sh` fails the pull request on a mismatch
    - Use `pi install npm:acstack`; a source checkout requires a local build first
- `pi/extension.ts` ports the hooks
- `tests/test-pi-extension.sh` drives it with a stub pi API
    - The suite needs Node 22.18 or later, and skips on older Node

## Testing

*Two layers, two commands.*

- Run `cd cli && npm test` for the CLI tests
    - The full CLI suite takes a few minutes, mostly in `src/commands/config.test.ts`
    - To run one file: `cd cli && npm test -- src/lib/diagram.test.ts`
    - If a test needs isolation, use `--pool=vmThreads`
- Run `bash tests/run-all.sh` for the hook suites
    - Run `bash tests/test-terminal-workspace.sh` for terminal workspace and docs checks; allow at least five minutes
    - Run `bash tests/test-pi-setup.sh` for `assets/pi-setup/setup.sh`

## Releasing

*CI enforces the version bump, because the plugin cache only re-pulls when the version changes.*

- The `version-gate` check runs on every pull request to `main`
- It fails when the change touches a shipped path without raising the version in `.claude-plugin/plugin.json`
- A **shipped path** is a file an installed copy of the plugin loads or runs
    - A change to one must roll out to every machine
- A merge to `main` that leaves the version alone is invisible to every installed copy
- That is what the gate exists to prevent

### Inert paths

*Everything is a shipped path except this list.*

The `INERT_PATHS` array at the top of `scripts/version-gate.sh` lists the files that never reach an installed copy, so changing them needs no bump.

- The gate treats a new top-level path as shipped
    - It works from a deny-list

### Picking the level

*The gate checks that the version went up. You pick the level.*

- Use semver: patch for a fix, minor for a feature, major for a breaking change

### The no-bump label

*The `no-bump` label is the exception. It is never a way past a red check.*

- Add the `no-bump` label to the pull request to pass the gate without a bump
- This is for a change that touches a shipped path but genuinely should not roll out
    - Reformatting a file with no behavioural effect
    - A fix that has to wait for a later release
- A version that goes *down* fails even with the label
    - An installed copy never downgrades

### Before you open the pull request

1. Bump `.claude-plugin/plugin.json` and root `package.json` together.
2. Run `bash tests/test-npm-package.sh`, then commit the synced `cli/package.json` and any changed generated agents.
3. Commit via `/acstack:commit` in this repository. Marketplace changes are separate commits.

### Promoting `dev` to `main`

*A promotion is a fast-forward that a label triggers. Nobody presses Merge.*

- Open a pull request with base `main` and head `dev`
- Review it, then add the `promote-to-main` label
- `.github/workflows/promote.yml` checks six preconditions and moves `refs/heads/main`
- GitHub closes the pull request as merged on its own, because `main` now reaches every commit on `dev`

The Merge button does not work on that pull request, and it does not work for admins either.

- `main` requires a check called `promotion-gate`, and only `promote.yml` ever creates it
- A pull request into `main` without the label is missing that check, so it cannot merge

- GitHub offers no fast-forward merge
    - Its merge commit, squash, and rebase each write a commit to `main` that `dev` can never contain
    - That commit is what used to force a back-merge into `dev` after every promotion
- A fast-forward strands nothing on `main`, so there is no back-merge

Three things follow as rules:

- No merge commit, squash, or rebase onto `main`
- No cherry-pick onto `main`, because a new SHA makes the two histories diverge for good
- No back-merge of `main` into `dev`

The workflow refuses a promotion on three grounds: CI is not green, the move is not a fast-forward, or a non-admin added the label. Each refusal names its own fix.

### After the promotion

*Nothing to tag by hand.*

- The `tag-release` workflow creates an annotated tag `vX.Y.Z` for whatever version `main` holds
- `promote.yml` dispatches it, because a push made with `GITHUB_TOKEN` starts no workflow runs
- It skips silently when that tag already exists, so a re-run costs nothing

### Publishing the npm package

`acstack` is the shared npm package for Claude Code, Codex, and pi. The CLI and skills ship together at one version; no separate global CLI install is required.

The `tag-release` workflow installs build dependencies, checks types and lint, packs the artifact, then runs CLI and packaged-install tests. It stages that exact tarball with provenance using npm's staged publishing flow. Approve the staged release on npmjs.com to publish it. Re-running skips an already published version.

The `ac-agentic-coding` repository owns the Claude and Codex marketplace catalogs. Both resolve `acstack@latest`; neither builds source on the user's machine. pi installs the same npm artifact directly. Node 22 or newer is required; pi has its own host requirements.

### Who owns `acstack` on PATH

The SessionStart hook defers to an `acstack` already on PATH; [docs/troubleshooting.md](docs/troubleshooting.md) explains why.

## Writing standards

Use the fewest clear words that preserve all necessary information.

- `output-styles/ac-writing-style.md` owns the shared communication standard in its marked block
    - Session-start and subagent-start hooks load the block independently of project activation
    - `hooks/communication-standard.mjs` (UserPromptSubmit) keeps the selected-style reminder on user turns
    - `pi/extension.ts` retains parent-session style controls
    - `scripts/gen-agents.mjs` embeds the block in every provided agent definition
    - Generated definitions are build artifacts, not separate style guides
    - Keep the markers intact; extraction depends on them, not headings or item counts
- Read `skills/writing/SKILL.md` and its examples before editing durable prose
    - The skill loads the canonical standard even on hosts without style injection
    - `skills/visual-docs/SKILL.md` applies the standard to document structure and diagrams
- Choose structure to fit the reader's questions and the relationships you explain
    - Lengths and counts prompt review; they do not determine clarity or correctness
- Run `~/.claude/acstack/bin/acstack lint-prose <paths>` before opening a pull request
    - It warns about sentence length, paragraph length, passive voice, vocabulary, marks, and emoji
    - Review its heuristic warnings in context; the command never blocks
