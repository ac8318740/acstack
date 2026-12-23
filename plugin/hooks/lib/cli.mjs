// The bundled CLI, as the hooks and pi/extension.ts ask it questions. Every
// helper returns undefined (or an empty reader) when the CLI fails, so a hook
// built on them degrades to its defaults instead of erroring.

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NODE } from './runtime.mjs';

export const CLI = fileURLToPath(new URL('../../cli/bin/acstack.js', import.meta.url));

function run(args, cwd) {
  return spawnSync(NODE, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
}

/** The project folder the CLI reports for cwd, or undefined outside a project. */
export function projectFolder(cwd) {
  const result = run(['project-data', 'path'], cwd);
  return result.status === 0 ? result.stdout.trim() || undefined : undefined;
}

/**
 * A reader for configuration keys as `acstack config get` resolves them: the
 * project's project.yaml, then the user-level config.json. One CLI call;
 * get(dottedKey) returns the stated value, or undefined.
 */
export function readConfig(cwd) {
  let listed;
  try {
    listed = JSON.parse(run(['config', 'list', '--json'], cwd).stdout);
  } catch {
    return () => undefined;
  }
  const project = new Map((listed?.project ?? []).map(({ key, value }) => [key, value]));
  return (key) => project.has(key) ? project.get(key) : key.split('.').reduce((node, part) => node?.[part], listed);
}

/** An integer setting, from a number or a digit string; undefined otherwise. */
export function intSetting(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined;
  return typeof value === 'string' && /^\s*-?\d+\s*$/.test(value) ? Number.parseInt(value, 10) : undefined;
}
