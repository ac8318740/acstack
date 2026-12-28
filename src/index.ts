import { Command } from 'commander';
import { spawnSync } from 'node:child_process';
import { constants } from 'node:os';
import { register as projectData } from './cli/project-data.js';
import { registerList, registerShow, registerArchive } from './cli/legacy.js';
import { register as learn } from './cli/learn.js';
import { register as maps } from './cli/maps.js';
import { register as node } from './cli/node.js';
import { register as config } from './cli/config.js';
import { register as designDoc } from './cli/design-doc.js';
import { register as designGate } from './cli/design-gate.js';
import { register as feedback } from './cli/feedback.js';
import { register as handoff } from './cli/handoff.js';
import { register as lintProse } from './cli/lint-prose.js';
import { register as shape } from './cli/shape.js';
import { register as teardown } from './cli/teardown.js';
import { resolveVersion } from './lib/version.js';
import { fail } from './lib/utils.js';

const program = new Command()
  .name('acstack')
  .description('CLI for the ACStack agentic coding stack')
  .version(resolveVersion(import.meta.dirname));

// Registration order determines --help order.
projectData(program);
registerList(program);
learn(program);
registerShow(program);
registerArchive(program);
maps(program);
node(program);
config(program);
designDoc(program);
designGate(program);
feedback(program);
handoff(program);
lintProse(program);
shape(program);
teardown(program);

program.addHelpText(
  'after',
  '\nAny other subcommand runs `acstack-<name>` from your PATH, the way git\n' +
    'does. The terminal workspace installs several: md, diff, dash.'
);

// git-style dispatch: `acstack md x` runs `acstack-md x` when md is not a
// built-in. Keeping those helpers as their own executables matters -
// acstack-md --preview runs on every cursor move in a file manager, and
// paying Node's startup for it would make previews noticeably slower.
const first = process.argv[2];
if (first === 'map' || first === 'align-viewer') fail('This command is retired. Use design-doc.');
const known = new Set(
  program.commands.flatMap((c) => [c.name(), ...c.aliases()])
);
if (first && !first.startsWith('-') && !known.has(first)) {
  const result = spawnSync(`acstack-${first}`, process.argv.slice(3), {
    stdio: 'inherit',
  });
  // A spawn error carrying an errno code means there is no such helper, so
  // let commander report the unknown command in its own words.
  const failedToSpawn = result.error !== undefined && 'code' in result.error;
  if (!failedToSpawn) {
    process.exit(result.signal ? 128 + constants.signals[result.signal] : result.status ?? 1);
  }
}

// parseAsync, not parse: `handoff watch` has an async action handler, and
// `config check` probes the machine on a promise. parse() would return
// before either settled.
await program.parseAsync();
