#!/usr/bin/env bash
# Verify the exact release artifact without runtime builds or registry access.
# With no argument, npm run pack builds a new artifact; CI/release can supply one.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ "$#" -gt 0 ]; then
  TARBALL="$(realpath "$1")"
else
  (cd "$ROOT" && npm run pack -- --pack-destination "$WORK")
  TARBALL="$(find "$WORK" -maxdepth 1 -name '*.tgz')"
fi
mkdir -p "$WORK/home" "$WORK/install"
export HOME="$WORK/home" ACSTACK_HOME="$WORK/home/.acstack"
# The optional pi host is supplied by pi, not needed by the standalone CLI.
npm install --prefix "$WORK/install" --ignore-scripts \
  --offline --no-audit --no-fund --cache "$WORK/cache" "$TARBALL"
PACKAGE="$WORK/install/node_modules/acstack"
node --input-type=module - "$PACKAGE" <<'NODE'
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const root = process.argv[2];
const json = p => JSON.parse(readFileSync(join(root, p), 'utf8'));
const pkg = json('package.json');
assert.equal(pkg.name, 'acstack');
assert.equal(pkg.private, false);
assert.equal(pkg.devDependencies, undefined);
assert.equal(pkg.scripts, undefined);
assert.ok(!existsSync(join(root, 'src')));
assert.ok(!existsSync(join(root, 'assets/terminal-workspace/helpers/__pycache__')), 'local test caches must not ship');
for (const [file, link] of [
  ['README.md', 'examples/design-doc/acstack/README.md'],
  ['docs/reference.md', '../skills/learn/SKILL.md'],
  ['skills/terminal-workspace/SKILL.md', '../../assets/terminal-workspace/client-keybindings.md'],
]) {
  assert.ok(readFileSync(join(root, file), 'utf8').includes(`](${link})`), `${file} must link to ${link}`);
  assert.ok(existsSync(join(root, file, '..', link)), `missing link target: ${link}`);
}
assert.equal(json('.claude-plugin/plugin.json').version, pkg.version, '.claude-plugin/plugin.json version must match npm');
for (const path of [
  'cli/dist/index.mjs', 'cli/bin/acstack.js', 'hooks/hooks.json',
  'hooks/session-start.sh', 'orchestrator/AGENTS.md', 'skills/implement/SKILL.md',
  'assets/terminal-workspace/setup.sh', 'assets/pi-setup/setup.sh', 'examples/design-doc/acstack/README.md',
  'agents/codex/reviewer.toml', 'pi/agents/reviewer.md', 'skills/learn/SKILL.md',
  ...pkg.pi.extensions,
]) assert.ok(existsSync(join(root, path)), `missing package asset: ${path}`);
assert.ok(!existsSync(join(root, 'plugin.json')), 'portable root manifest disables native Codex hooks');
assert.ok(!existsSync(join(root, 'cli/node_modules')), 'CLI must ship bundled');
assert.ok(!existsSync(join(root, '.acstack')), 'project records must not ship');
assert.ok(!existsSync(join(root, 'cli/src')), 'CLI source is not a runtime dependency');
NODE
cd "$WORK"
CLI="$WORK/install/node_modules/.bin/acstack"
VERSION="$(node -p "require(process.argv[1]).version" "$PACKAGE/package.json")"
test "$("$CLI" --version)" = "$VERSION"
"$CLI" --help > "$WORK/help"
grep -q 'project-data' "$WORK/help"
# Exercise a bundled dependency and filesystem behavior beyond --help.
git init -q "$WORK/project"
cd "$WORK/project"
"$CLI" project-data path > "$WORK/path"
grep -q "$ACSTACK_HOME/projects/" "$WORK/path"
# Exercise Learn from the installed package, without any source checkout or live model.
node --input-type=module - "$CLI" "$PACKAGE" <<'NODE'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const [cli, root] = process.argv.slice(2);
const { orchestratorContext } = await import(join(root, 'hooks/lib/orchestrator.mjs'));
const folder = execFileSync(cli, ['project-data','path'], { encoding: 'utf8' }).trim();
const call = (action, data) => JSON.parse(execFileSync(cli, ['learn',action], { input: JSON.stringify(data), stdio: ['pipe','pipe','pipe'] }));
const prompt = (dir = folder) => orchestratorContext('Policy', 'lead', dir, root);
const finding = { scope: 'project', summary: 'Private observation', outcome: 'improved', guidance: 'Explain current behavior.', decision: 'enable', confirmed: true };
assert.throws(() => call('save', { ...finding, confirmed: false }));
assert.throws(() => call('save', { ...finding, outcome: 'reject' }));
call('save', { ...finding, decision: 'inactive' });
assert(!prompt().includes(finding.guidance));
const { id } = call('save', finding);
assert(prompt().includes(finding.guidance));
assert(!prompt().includes(finding.summary));
assert(!prompt(folder + '-other').includes(finding.guidance));
call('change', { scope: 'project', action: 'disable', id, confirmed: true });
assert(!prompt().includes(finding.guidance));
const device = call('save', { ...finding, scope: 'device' });
assert(prompt(folder + '-other').includes(finding.guidance));
call('change', { scope: 'device', action: 'delete', id: device.id, confirmed: true });
assert.deepEqual(call('findings', { scope: 'device' }), []);
assert(!prompt().includes(finding.guidance));
NODE
echo "PASS: npm artifact installs offline and runs without build scripts or CLI dependencies"
bash "$ROOT/tests/test-codex-plugin.sh" "$TARBALL"
