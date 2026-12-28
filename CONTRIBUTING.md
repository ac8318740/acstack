# Contributing to ACStack

Claude Code and Codex install ACStack through the `ac-agentic-coding` marketplace. pi installs `npm:acstack`. One npm package keeps each host's instructions, skills, agents, and prebuilt CLI on the same version. Users can run the commands a skill expects without building or upgrading a separate CLI.

## Follow a request through the source

1. **Host:** Claude Code and Codex run `plugin/hooks/session-start.sh`. pi loads `plugin/pi/extension.ts`.
2. **Instructions:** Both paths load `plugin/orchestrator/AGENTS.md` in Git repositories. Edit it to change how every host plans and verifies work.
3. **Skills and agents:** `plugin/skills/` describes each workflow. For example, `map` guides the user through open decisions. `plugin/agents/` defines roles for delegated work, such as independent review.
4. **CLI and storage:** `src/cli/` handles commands such as `node frontier`. `src/maps/` determines which work is ready. `src/config/` locates shared project data. The [map tracker](docs/reference.md#how-the-cli-stores-a-map) keeps nodes in files or GitHub issues.

## Build and check a checkout

Use Node.js 22 or newer. Run all commands from the repository root:

```sh
npm ci
npm run build
node bin/acstack.js --version
npm test
npm run lint
npm run typecheck
npm run pack
```

Use `dist/package/` to try the built plugin with a local host. `npm run pack` runs `npm pack` on that directory. The repository blocks bare `npm pack` to avoid publishing the source layout.

## Plugin layout

| Source path | What to edit |
| --- | --- |
| `package.json`, `package-lock.json` | npm scripts, dependencies, and package metadata |
| `bin/acstack.js` | [CLI](docs/cli.md) launcher |
| `src/cli/` | Commands and argument handling |
| `src/config/`, `src/maps/`, `src/learn/`, `src/handoff/` | Project settings, maps, Learn, and session handoffs |
| `src/design-doc/` | Design review, including the browser UI in `viewer/` |
| `src/lib/` | Shared CLI code |
| `plugin/.claude-plugin/plugin.json` | Shared Claude Code and Codex manifest |
| `plugin/orchestrator/` | Instructions for agents using the plugin and `shape-units.yaml` |
| `plugin/skills/` | Skills the plugin ships |
| `plugin/agents/` | Agent definitions and generated Codex copies |
| `plugin/hooks/` | Claude Code and Codex hooks |
| `plugin/pi/` | The pi extension and generated pi agents |
| `plugin/output-styles/` | The `ac-writing-style` output style |
| `plugin/profiles/` | Project defaults for `/acstack:setup` |
| `plugin/installers/` | Terminal workspace, pi setup, and Playwriter bridge files |
| `docs/` | User guides and the worked design review in `docs/examples/` |
| `scripts/` | Build, agent generation, and version checks |
| `tests/` | Shell suites and harnesses. TypeScript tests live beside their source. |
| `.acstack/` | This repository's architecture decisions and glossary |
| `.github/` | CI and release workflows |

The root manifest is private. The build prepares a public manifest with the same package name and version. User guides describe installed paths unless they explicitly refer to a checkout:

- The contents of `plugin/` sit at the package root, with `plugin/installers/` under `assets/`.
- The worked example ships under `examples/`.
- The launcher ships at `cli/bin/acstack.js` and the bundle at `cli/dist/index.mjs`.

## CLI build discipline

`scripts/build.mjs` builds the viewer, bundles the CLI with its runtime dependencies into `dist/index.mjs`, regenerates host agents, and prepares `dist/package/`. Users need no runtime build or dependency install.

`acstack --version` reads the version at runtime. The build does not bump it.

- Commit source changes and regenerated agent definitions. Git ignores `dist/` and `src/design-doc/alignment-viewer.generated.ts`.
- Run `npm ci` in each fresh checkout. Use `npm install` when changing dependencies and commit the lockfile with the manifest.
- Run `npm run typecheck` even if the build passes. The bundler does not check types.
- To write the tarball elsewhere, run `npm run pack -- --pack-destination <dir>`.

## Testing

- Run `npm test` for the TypeScript suite, or `npm test -- src/maps/diagram.test.ts` for one file. The suite uses `--pool=vmThreads` for isolation.
- Run `bash tests/run-all.sh` for the shell suites.
- Run `bash tests/test-npm-package.sh` to pack and install offline in a temporary home with lifecycle scripts disabled. It checks versions, required assets, the CLI, and startup hooks. Set `ACSTACK_TEST_CODEX=1` to check native Codex installation and hook discovery against the local tarball.
- `bash tests/test-pi-extension.sh` uses a stub pi API. It skips on Node versions before 22.18.

## Installers and helper scripts

`plugin/installers/terminal-workspace/setup.sh` sources modules in `lib/`. The pi installer in `plugin/installers/pi-setup/` shares `lib/core.sh` and `lib/versions.sh`. The terminal workspace skill also reads `terminal-workspace/client-keybindings.md` and can give it to the user verbatim.

- Keep terminal workspace helpers in `terminal-workspace/helpers/` and name them `acstack-*`. Uninstall finds them by prefix.
    - `xclip` is the exception. gh-dash looks for that exact name. Uninstall checks the installer marker before removing the stand-in.
- In files with managed blocks, replace only the region between `# >>> acstack terminal-workspace >>>` and `# <<< acstack terminal-workspace <<<`. Preserve surrounding user settings on reapply and uninstall.
- TOML forbids duplicate keys. A managed block either claims a key by removing the original or leaves it to the user and says so. See `lib/apply-herdr.sh`, `lib/apply-yazi.sh`, and the [design notes](docs/terminal-workspace/design-notes.md) for the rules and the fallback without Python 3.11.

### Testing a setup.sh change

Run manual installs only in a disposable VM with no host directories mounted. Changing `HOME` alone can still let the installer patch your real Herdr reporter through `PI_CODING_AGENT_DIR`.

In the VM, run all three commands with the same isolated settings:

```bash
(
  set -eu
  home=$(mktemp -d)
  export HOME="$home" PI_CODING_AGENT_DIR="$home/.pi/agent"
  export ACSTACK_HOME="$home/.acstack" ACSTACK_TW_BIN="$home/bin"
  export ACSTACK_TW_CONFIG="$ACSTACK_HOME/tw.yaml"
  mkdir -p "$ACSTACK_HOME"
  installer=plugin/installers/terminal-workspace
  cp "$installer/config.example.yaml" "$ACSTACK_TW_CONFIG"
  bash "$installer/setup.sh" apply
  bash "$installer/setup.sh" apply
  bash "$installer/setup.sh" uninstall
)
```

Check the config before uninstalling: it should parse after each `apply`, with no duplicate blocks. Check that `uninstall` removes only what the installer owns.

- `bash tests/test-terminal-workspace.sh` runs offline without herdr. Allow at least five minutes. It checks helper names, bound commands, default keys in the terminal workspace docs, and a merge into hand-written TOML. Update the docs when changing a helper or a default key.
- `bash tests/test-pi-setup.sh` checks the pi installer.

## Generated agents

Edit `plugin/agents/*.md`. Keep instructions host-neutral (e.g., "search the codebase" rather than "use Grep/Glob").

Run `node scripts/gen-agents.mjs` to regenerate `plugin/agents/codex/*.toml` and `plugin/pi/agents/*.md`. Commit both sets. CI regenerates them and rejects stale copies.

### Optional pre-commit hook

In a clone without an existing hook, save this as `.git/hooks/pre-commit` and run `chmod +x .git/hooks/pre-commit`. It stages regenerated agents and aborts on generator failure.

Avoid partially staging generator inputs because the generator reads the working tree.

```bash
#!/usr/bin/env bash
set -euo pipefail
staged=$(git diff --cached --name-only)
if grep -qE '^plugin/agents/[^/]+\.md$' <<<"$staged"; then
  node scripts/gen-agents.mjs
  git add plugin/agents/codex plugin/pi/agents
fi
```

### Codex agent definitions

Keep the shared `.claude-plugin/plugin.json` in the built package. Codex 0.163.0 gives a root `plugin.json` precedence but skips its hooks.

Codex also caps each hook's injected output at 2,500 tokens by default. The orchestrator's SessionStart handlers set `additionalContextLimit: 0` to deliver the full trusted policy without writing it to disk. Other hooks keep their limits.

Claude Code shows the model only a 2 KB preview of a hook output over 10,000 characters. `hooks/hooks.json` therefore runs `hooks/session-start.sh` once per policy part, and `hooks/lib/orchestrator.mjs` cuts the parts at `## ` headings; its `PART_COUNT` matches the number of entries. `tests/startup-project-data-harness.mjs` fails when a part grows too long or the two counts differ.

Codex cannot load agent roles directly from the plugin. SessionStart installs them into `$CODEX_HOME/agents/` (default `~/.codex/agents/`) if the selected home exists. Each startup refreshes generated files and leaves same-name user roles alone.

1. Enable hooks and trust the reviewed hook source through Codex's trust flow. Installation alone does not grant execution, including in automation.
2. Start a fresh session after the first startup installs the roles. Codex discovers roles before the hook runs.
3. Verify named-role delegation. The native v1 agent tool exposes role selection. The v2 collaboration tool has a different interface.

Codex rejects a whole agent file on an unknown key. CI checks that generated TOML contains only `name`, `description`, and `developer_instructions`.

- Omitting `model` lets the agent inherit its parent's model. `opus` is a Claude alias.
- Codex parses but ignores `sandbox_mode` and `mcp_servers`. A child cannot escalate past its parent.

### pi agent definitions

Keep pi copies outside `plugin/agents/` so Claude Code does not load duplicates.

- `pi-subagents` finds them through `pi.subagents.agents` in the package manifest. The generator omits `model` and `color`, leaving model selection to the user's subagent package.
- `plugin/pi/extension.ts` provides hooks, lists skills in the system prompt, and registers `/acstack:<name>` and `/acstack <name>`. Registering pi skills in the manifest too would add duplicate `/skill:<name>` commands.
- `SKILLS` in the generator lists the skills each agent needs. `pi-subagents` resolves `skillPath` relative to the agent file without adding skills to the parent.
- Foreground subagents do not load the parent's extensions. Generated definitions list pi's built-in file and shell tools and use `bash` to call `~/.claude/acstack/bin/acstack`.

## Releasing

The plugin cache only refreshes when the version changes. The `version-gate` check runs on pull requests to `main`. It treats every path as shipped unless `INERT_PATHS` in `scripts/version-gate.sh` excludes it.

### Before you open the pull request

1. For shipped changes, bump `plugin/.claude-plugin/plugin.json` and root `package.json` together. Keep `package-lock.json` in sync. Use a patch for a fix, minor for a feature, or major for a breaking change.
2. Run the root checks and `bash tests/test-npm-package.sh`. Include any regenerated agents in the change.
3. Commit via `/acstack:commit` in this repository. Marketplace changes are separate commits.

Use the `no-bump` label only when a shipped change should not roll out yet (e.g., a formatting-only change or a fix waiting for a later release). It does not allow a downgrade or mismatched manifests.

### Promoting `dev` to `main`

Open a pull request from `dev` to `main`, review it, then add the `promote-to-main` label as an admin. `.github/workflows/promote.yml` checks CI and the fast-forward, then moves `refs/heads/main`. GitHub closes the pull request automatically.

- Only the promotion workflow creates the required `promotion-gate` check. Do not press Merge.
- Merging, squashing, rebasing, or cherry-picking onto `main` would create commits missing from `dev`. A fast-forward needs no back-merge.

### Publishing the npm package

The promotion workflow dispatches `tag-release` because a push made with `GITHUB_TOKEN` starts no workflow runs. It installs build dependencies, checks types and lint, packs the artifact, and tests the CLI and packed install. On `main` it creates an annotated `vX.Y.Z` tag unless that tag already exists.

The workflow stages the tested tarball with provenance. Approve the staged release on npmjs.com to publish it. Reruns skip already published versions.

The `ac-agentic-coding` marketplace catalogs for Claude Code and Codex resolve `acstack@latest`. pi installs the same artifact with `pi install npm:acstack`. You need no separate global CLI install. [Troubleshooting](docs/troubleshooting.md) explains how startup handles an existing `acstack` on `PATH`.

## Writing standards

Use the fewest clear words that preserve all necessary information.

- `plugin/output-styles/ac-writing-style.md` owns the shared standard. Keep the block markers intact. Startup hooks and the agent generator read that block independently of project activation.
- `plugin/hooks/communication-standard.mjs` provides the selected-style reminder on user turns. `plugin/pi/extension.ts` handles pi's parent-session style controls.
- Read `plugin/skills/writing/SKILL.md` and its examples before editing durable prose. `plugin/skills/visual-docs/SKILL.md` covers document structure and diagrams.
- Run `~/.claude/acstack/bin/acstack lint-prose <paths>` before opening a pull request. Review warnings in context. They do not block the change.
