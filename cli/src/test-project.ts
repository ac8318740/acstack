import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { designFromNodes } from './lib/design-doc.js';
import { loadNodes } from './lib/nodes.js';
import { locateProject } from './lib/project.js';

/** The built CLI entry point. Tests that spawn it need `npm run build` first. */
export const CLI_BIN = fileURLToPath(new URL('../bin/acstack.js', import.meta.url));

/**
 * Run the built CLI as a child process. `path` replaces PATH (git stays
 * findable, since the CLI locates the project folder through it); `env` applies
 * last. Bounded so a hung child fails the test rather than stalling the run.
 */
export function runCli(args: string[], opts: { cwd?: string; path?: string[]; env?: NodeJS.ProcessEnv; timeout?: number } = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (opts.path) env.PATH = [...opts.path, gitOnlyDir()].join(delimiter);
  Object.assign(env, opts.env);
  return spawnSync(process.execPath, [CLI_BIN, ...args], { encoding: 'utf-8', cwd: opts.cwd, env, timeout: opts.timeout ?? 10_000 });
}

/**
 * Make `root` a Git repository whose project folder, under `home`, is a real
 * folder that `root/.acstack` links to. Fixtures can then keep writing project
 * data under `root/.acstack/`; the CLI reads it from the project folder.
 */
export function trackProject(root: string, home: string = process.env.ACSTACK_HOME!): string {
  execFileSync('git', ['init', '-q'], { cwd: root });
  const data = join(root, '.acstack');
  mkdirSync(data, { recursive: true });
  const location = locateProject(root, join(home, 'projects'))!;
  mkdirSync(dirname(location.entry), { recursive: true });
  renameSync(data, location.entry);
  symlinkSync(location.entry, data);
  return root;
}

/** The real git, for fixtures that run the CLI with a PATH of their own. */
export const gitBinary = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();

let gitDir: string | undefined;
/** A directory holding only `git`, for fixtures that otherwise empty PATH. */
export function gitOnlyDir(): string {
  if (gitDir) return gitDir;
  gitDir = mkdtempSync(join(tmpdir(), 'acstack-git-only-'));
  symlinkSync(gitBinary, join(gitDir, 'git'));
  return gitDir;
}

// The worked example's design doc, read from its files map.
export const EXAMPLE_ROOT = fileURLToPath(new URL('../../examples/design-doc/acstack', import.meta.url));
export const EXAMPLE_MAP = 'acstack-design';
export const exampleDesign = () => designFromNodes(EXAMPLE_MAP, loadNodes(EXAMPLE_ROOT, EXAMPLE_MAP)).doc;
// Node ids of the example's elements, by the names the layout tests use.
export const EX = { user: '002', acstack: '003', skills: '004', host: '005', cli: '006', 'review-runtime': '007', viewer: '008', 'design-source': '009', github: '010' } as const;

// Project-key fixtures shared by the `config` command tests and the project-config library tests.

/**
 * The `.acstack/project.yaml` keys this file's project-key assertions read
 * back. Values are `unknown` rather than their documented type on purpose:
 * half the point of the validation tests is that a boolean key holds a real
 * boolean and a numeric key a real number, and a typed field would hide the
 * very mistake being looked for.
 */
export interface StoredProjectYaml {
  profile?: unknown;
  workflow?: {
    read_guard?: unknown;
    frontend_verification?: unknown;
    design_review?: unknown;
    grilling?: { questions?: unknown };
    maps?: { tracker?: unknown; persist?: unknown };
    handoff?: {
      self_invoke?: unknown;
      ack_turns?: unknown;
      nudge_warn?: unknown;
      context_window?: unknown;
      context_thresholds?: unknown;
    };
  };
  commands?: Record<string, unknown>;
  directories?: Record<string, unknown>;
  frontend?: { browser?: { mode?: unknown; fallback?: unknown; cdp_port?: unknown } };
}

/** Create a temp project root containing .acstack/project.yaml with `yaml` as its body. */
export function makeProject(yaml: string): string {
  const root = mkdtempSync(join(tmpdir(), 'acstack-project-'));
  mkdirSync(join(root, '.acstack'), { recursive: true });
  writeFileSync(join(root, '.acstack', 'project.yaml'), yaml);
  return trackProject(root);
}

/**
 * The raw text of a project's `.acstack/project.yaml`, comments and all.
 *
 * Read as text rather than parsed because most of what the project-key tests
 * below pin - a header comment, an inline comment, the order of the keys, the
 * quoting of a value - has no representation in the parsed object at all.
 */
export function readProjectYaml(root: string): string {
  return readFileSync(join(root, '.acstack', 'project.yaml'), 'utf-8');
}

/** A project's `.acstack/project.yaml` parsed, for assertions about values rather than formatting. */
export function parseProjectYaml(root: string): StoredProjectYaml {
  return parseYaml(readProjectYaml(root)) as StoredProjectYaml;
}

/**
 * A project's `.acstack/project.yaml` parsed, reported with the file's own text
 * when it no longer parses.
 *
 * `parseProjectYaml` throws the parser's message, which names a line and a
 * column of a file the failure output never shows. The corruption the splice
 * tests below look for is whitespace - an eaten line break, a missing space
 * after a colon, a block scalar left at column zero - so the text is the
 * evidence, and a message naming line 2 without it says nothing.
 */
export function parseProjectYamlShowingFile(root: string): StoredProjectYaml {
  try {
    return parseProjectYaml(root);
  } catch (err) {
    throw new Error(
      `.acstack/project.yaml no longer parses after the write: ${(err as Error).message}\n` +
        `----- file on disk -----\n${readProjectYaml(root)}\n----- end of file -----`
    );
  }
}

/**
 * The value at dotted `key` in a parsed project.yaml, or undefined when any
 * step of the path is missing. Lets a parametrised test name the key it set
 * and read that same key back, rather than hand-writing one property chain
 * per case.
 */
export function atKey(parsed: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => {
    if (typeof node !== 'object' || node === null) return undefined;
    return (node as Record<string, unknown>)[part];
  }, parsed);
}

/**
 * The key names of the mapping at dotted `key`, sorted, or an empty list when
 * that path holds no mapping at all.
 *
 * `atKey` answers what a key holds, which cannot see a key the write INVENTED.
 * A value spliced into a flow collection can end one entry early and leave the
 * rest of itself parsing as a further key of the same mapping, so the file
 * still parses and every sibling still reads back - the whole key set is the
 * only assertion that catches it.
 */
export function keysAt(parsed: unknown, key: string): string[] {
  const node = atKey(parsed, key);
  if (typeof node !== 'object' || node === null) return [];
  return Object.keys(node).sort();
}

/**
 * Assert that `result` reported a problem rather than crashed out of it.
 *
 * An exit code of 1 alone does not tell the two apart: an uncaught throw exits
 * 1 too, and prints a stack trace naming the library frame that threw. So the
 * absence of the stack is the assertion. Two markers, because a crash shows
 * one or both: the indented `at` frames every V8 trace prints, and the
 * `node:fs` module line a throw from inside `writeFileSync` leads with.
 *
 * Both streams are checked. Where the trace lands is not the point - the user
 * seeing a library's internals instead of a sentence about their own file is.
 */
export function expectNoStackTrace(result: { stdout: string; stderr: string }): void {
  const combined = result.stdout + result.stderr;
  expect(combined).not.toContain('    at ');
  expect(combined).not.toContain('node:fs');
}

/**
 * A hand-edited `project.yaml`: a header comment, blank lines between blocks,
 * an inline comment on one key, and quoted command strings.
 *
 * Every one of those is something a parse-and-rewrite round trip throws away
 * without saying so, which is why the fixture carries all of them at once and
 * the tests below name each separately.
 */
export const HAND_EDITED_PROJECT = [
  '# Written by /acstack:setup, hand-edited since. Keep the comments.',
  'profile: node-typescript',
  '',
  'workflow:',
  '  read_guard: true',
  '  grilling:',
  '    questions: tool      # tool | inline',
  '  maps:',
  '    persist: true',
  '    tracker: files',
  '',
  'commands:',
  '  test: "npm --prefix cli test"',
  '  build: "npm --prefix cli run build"',
  '',
  'directories:',
  '  source: "cli/src/"',
  '  tests: "tests/"',
  '',
].join('\n');
