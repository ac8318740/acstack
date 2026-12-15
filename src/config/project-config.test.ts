import { beforeAll, describe, expect, it } from 'vitest';
import { lstatSync, readFileSync, symlinkSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ConfigValidationError, ConfigFileError } from './global-config.js';
import { setProjectKey, unsetProjectKey } from './project-config.js';
import { parseProjectValue } from './project-keys.js';
import { projectFile } from '../lib/constants.js';
import { findProjectRoot } from '../lib/project.js';
import { atKey, expectNoStackTrace, HAND_EDITED_PROJECT, keysAt, makeProject, parseProjectYaml, parseProjectYamlShowingFile, readProjectYaml, trackProject, type StoredProjectYaml } from '../test-project.js';

/**
 * How the YAML splice in `setProjectKey` and `unsetProjectKey` treats the file
 * it writes: comments, formatting, line endings, byte-order marks, aliases,
 * symlinks and empty blocks. Called directly; `cli/config.test.ts` keeps
 * the tests that need the CLI's routing and output.
 */

/** A user error as `config set` and `config unset` report it: exit 1 with the message on stderr. */
function attempt(action: () => void): { status: number; stdout: string; stderr: string } {
  try {
    action();
    return { status: 0, stdout: '', stderr: '' };
  } catch (err) {
    if (err instanceof ConfigValidationError || err instanceof ConfigFileError) return { status: 1, stdout: '', stderr: err.message };
    throw err;
  }
}

/** `acstack config set <key> <value>` in project `root`, without the CLI. */
function runSet(key: string, value: string, root: string) {
  return attempt(() => setProjectKey(projectFile(findProjectRoot(root)!), key, parseProjectValue(key, value)));
}

/** `acstack config unset <key>` in project `root`, without the CLI. */
function runUnset(key: string, root: string) {
  return attempt(() => { unsetProjectKey(projectFile(findProjectRoot(root)!), key); });
}

/**
 * A temp project root whose `.acstack/project.yaml` is a SYMLINK to a file
 * held elsewhere, handing back the root, the link and the file behind it.
 *
 * A shared project.yaml is linked in exactly this way: one copy kept in a
 * dotfiles directory or in the main checkout, and a link to it from every
 * worktree that reads it. The link is the path every command is handed, and
 * the file behind it is the one the user edits and the one git tracks.
 */
function makeSymlinkedProject(yaml: string): { root: string; link: string; target: string } {
  const root = mkdtempSync(join(tmpdir(), 'acstack-symlinked-project-'));
  mkdirSync(join(root, '.acstack'), { recursive: true });
  mkdirSync(join(root, 'real'), { recursive: true });
  const target = join(root, 'real', 'project.yaml');
  writeFileSync(target, yaml);
  const link = join(root, '.acstack', 'project.yaml');
  symlinkSync(target, link);
  trackProject(root);
  return { root, link, target };
}

describe('a write into a hand-edited file keeps the comments and the formatting', () => {
  // One arrangement read six ways. Each `it` names one thing a round trip
  // through a YAML parser would have silently thrown away.
  let text: string;
  let parsed: StoredProjectYaml;

  beforeAll(() => {
    const root = makeProject(HAND_EDITED_PROJECT);
    expect(runSet('workflow.maps.persist', 'false', root).status).toBe(0);
    text = readProjectYaml(root);
    parsed = parseProjectYaml(root);
  });

  /**
   * The write this whole block is about.
   *
   * Every assertion here is about what the write LEFT ALONE, and a command
   * that wrote nothing at all satisfies all of them vacuously. Each test
   * names the write before it names what survived it, so none of them can
   * go green against a file nobody touched.
   */
  function expectTheWriteLanded(): void {
    expect(atKey(parsed, 'workflow.maps.persist')).toBe(false);
  }

  it('keeps the header comment on the first line', () => {
    expectTheWriteLanded();

    expect(text.split('\n')[0]).toBe(
      '# Written by /acstack:setup, hand-edited since. Keep the comments.'
    );
  });

  it('keeps an inline comment on a key it did not touch, spacing included', () => {
    expectTheWriteLanded();

    expect(text).toContain('    questions: tool      # tool | inline');
  });

  it('keeps the order of the top-level blocks it did not touch', () => {
    expectTheWriteLanded();

    expect(text.indexOf('profile:')).toBeLessThan(text.indexOf('workflow:'));
    expect(text.indexOf('workflow:')).toBeLessThan(text.indexOf('commands:'));
    expect(text.indexOf('commands:')).toBeLessThan(text.indexOf('directories:'));
  });

  it('keeps the order of the sibling keys around the one it changed', () => {
    expectTheWriteLanded();

    expect(text.indexOf('read_guard')).toBeLessThan(text.indexOf('grilling'));
    expect(text.indexOf('grilling')).toBeLessThan(text.indexOf('maps'));
  });

  it('keeps the quoting of the values it did not touch', () => {
    expectTheWriteLanded();

    expect(text).toContain('  test: "npm --prefix cli test"');
    expect(text).toContain('  source: "src/"');
  });

  it('changes the one key it was given and no other', () => {
    expect(atKey(parsed, 'workflow.maps.persist')).toBe(false);
    expect(atKey(parsed, 'workflow.maps.tracker')).toBe('files');
    expect(atKey(parsed, 'workflow.read_guard')).toBe(true);
    expect(atKey(parsed, 'profile')).toBe('node-typescript');
    expect(atKey(parsed, 'commands.test')).toBe('npm --prefix cli test');
  });
});

/**
 * The three shapes of write the in-place splice gets wrong.
 *
 * The splice rewrites the old value's byte range and leaves every other byte
 * alone, which is what keeps a hand-edited file intact. Three cases fall
 * outside what a byte range describes on its own: a block scalar whose range
 * runs past the line break that ends it, a key stated with no value at all
 * whose range is zero-width and starts flush against the colon, and a new
 * value spanning lines, which has to be emitted at the key's own indent
 * rather than at column zero.
 *
 * Each one exited 0 with a green "Set ..." line over a file that no longer
 * parses, so every test here asserts both halves: the command succeeded AND
 * the file survived it, values and siblings included.
 */
describe('a write the in-place splice cannot take at face value', () => {
  /** A `commands` block stating `test` as a block scalar of style `style`. */
  function blockScalarProject(style: string): string {
    return [
      'commands:',
      `  test: ${style}`,
      '    npm test &&',
      '    npm run lint',
      '  build: "npm run build"',
      '  lint: "npm run lint"',
      '',
    ].join('\n');
  }

  it.each(['>', '|'])(
    'replaces a %s block scalar without swallowing the line break that ends it',
    (style) => {
      const root = makeProject(blockScalarProject(style));

      const result = runSet('commands.test', 'npm test', root);

      expect(result.status).toBe(0);
      const parsed = parseProjectYamlShowingFile(root);
      expect(atKey(parsed, 'commands.test')).toBe('npm test');
      // The key straight after the block scalar is the one that vanishes:
      // the splice eats the newline before it and glues the two lines into
      // one. Reading the sibling back is the only assertion that sees it.
      expect(atKey(parsed, 'commands.build')).toBe('npm run build');
      expect(atKey(parsed, 'commands.lint')).toBe('npm run lint');
    }
  );

  it('keeps the space after the colon when the key was stated with no value', () => {
    const root = makeProject(
      ['commands:', '  test:', '  build: "npm run build"', ''].join('\n')
    );

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });

  it('keeps the space after the colon when the empty key is the last in the file', () => {
    // Same zero-width range with nothing after it, so a fix that works by
    // looking at the following line has to handle there not being one.
    const root = makeProject(['commands:', '  build: "npm run build"', '  test:', ''].join('\n'));

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });

  it('indents a new value that spans lines under the key that holds it', () => {
    const root = makeProject(
      ['commands:', '  test: "npm test"', '  build: "npm run build"', ''].join('\n')
    );

    const result = runSet('commands.test', 'line one\nline two', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('line one\nline two');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });

  it('indents a value that spans lines to the depth of the key, not a fixed one', () => {
    // Four spaces rather than two, so an indent hard-coded to the shallow
    // case still fails here.
    const root = makeProject(
      [
        'frontend:',
        '  commands:',
        '    test: "npm --prefix web test"',
        '    build: "npm --prefix web build"',
        '',
      ].join('\n')
    );

    const result = runSet('frontend.commands.test', 'first line\nsecond line', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'frontend.commands.test')).toBe('first line\nsecond line');
    expect(atKey(parsed, 'frontend.commands.build')).toBe('npm --prefix web build');
  });

  /**
   * The fourth shape: a scalar that sits inside a FLOW collection.
   *
   * The three above are about the node being replaced. This one is about the
   * context that node sits in, which the splice never looks at. A plain
   * scalar in `commands: { test: old, build: keep }` passes every guard -
   * it is plain, its range is non-zero, and the new value renders on one
   * line - so the splice takes it and writes a value rendered for BLOCK
   * context into a flow one. There `,` `{` `}` `[` `]` are syntax rather
   * than ordinary characters, and the value ends the entry, the mapping or
   * the sequence early.
   *
   * The failure comes two ways. A `,` leaves a file that still parses and
   * still holds every sibling, with the value truncated and the rest of it
   * standing as a key of its own - so only the exact value and the whole key
   * set see it. The brackets and braces leave a file that does not parse at
   * all. Both exit 0 with a green "Set ..." line, so every test here asserts
   * the whole contract: the command succeeded, the file parses, the key
   * holds exactly what was asked for, every sibling survives, and no key
   * exists that was not there before.
   *
   * Flow style is legal hand-edited YAML, and a `commands.*` value holding a
   * brace - `-exec rm {} ;` - is an ordinary shell command.
   *
   * What none of these pin is HOW the file comes back. Re-emitting the
   * document is a fair fix, and it turns flow style into block style and
   * requotes the value, so nothing below asserts either.
   */
  describe('a scalar inside a flow collection', () => {
    /** A `commands` block in flow style: the target first, one sibling after. */
    const FLOW_COMMANDS = 'commands: { test: old, build: keep }\n';

    /** The same block with the target LAST, so a truncation runs off the end. */
    const FLOW_COMMANDS_TARGET_LAST = 'commands: { build: keep, test: old }\n';

    it.each([
      // The three reported repros, in order.
      ['a comma, which ends the entry', 'run a, then b'],
      ['a closing brace, which ends the mapping', "find . -name '*.tmp' -exec rm {} ;"],
      ['a closing bracket', 'grep foo] bar'],
      // The same bug reached through the other three flow indicators.
      ['an opening brace, which starts a nested mapping', 'jq {foo} data.json'],
      ['an opening bracket, which starts a nested sequence', 'awk [start of range'],
      ['a lone closing brace', 'sh -c cleanup}'],
      // A mapping indicator in BOTH contexts, so the block renderer already
      // has to quote it. Here as the control: if this one ever fails, the
      // fix broke something the plain renderer was already getting right.
      ['a colon and a space, a mapping indicator in either context', 'sh -c echo done: ok'],
    ])(
      'writes a value holding %s into a flow mapping, exactly, inventing no key',
      (_indicator, value) => {
        const root = makeProject(FLOW_COMMANDS);

        const result = runSet('commands.test', value, root);

        expect(result.status).toBe(0);
        const parsed = parseProjectYamlShowingFile(root);
        expect(atKey(parsed, 'commands.test')).toBe(value);
        expect(atKey(parsed, 'commands.build')).toBe('keep');
        expect(keysAt(parsed, 'commands')).toEqual(['build', 'test']);
      }
    );

    it('writes a comma into the LAST entry of a flow mapping, inventing no key', () => {
      // The truncated tail has no sibling behind it to run into, so a fix
      // that works by looking at what follows the value has to handle the
      // value being what the mapping ends on.
      const root = makeProject(FLOW_COMMANDS_TARGET_LAST);

      const result = runSet('commands.test', 'run a, then b', root);

      expect(result.status).toBe(0);
      const parsed = parseProjectYamlShowingFile(root);
      expect(atKey(parsed, 'commands.test')).toBe('run a, then b');
      expect(atKey(parsed, 'commands.build')).toBe('keep');
      expect(keysAt(parsed, 'commands')).toEqual(['build', 'test']);
    });

    it('writes a comma into a flow mapping nested inside another flow mapping', () => {
      const root = makeProject('frontend: { commands: { test: vitest, build: vite } }\n');

      const result = runSet('frontend.commands.test', 'lint, then vitest', root);

      expect(result.status).toBe(0);
      const parsed = parseProjectYamlShowingFile(root);
      expect(atKey(parsed, 'frontend.commands.test')).toBe('lint, then vitest');
      expect(atKey(parsed, 'frontend.commands.build')).toBe('vite');
      // Both levels, because a value that escapes the inner mapping lands as
      // a key of the outer one, where `frontend.commands` still reads back
      // whole and only the outer key set says anything is wrong.
      expect(keysAt(parsed, 'frontend.commands')).toEqual(['build', 'test']);
      expect(keysAt(parsed, 'frontend')).toEqual(['commands']);
    });

    it('writes a bracket into a flow mapping that holds a flow sequence', () => {
      // The sibling is a list stated in flow style, so a `]` in the value
      // has a real sequence to be confused with.
      const root = makeProject(
        'frontend: { commands: { test: vitest, ports: [3000, 3001] } }\n'
      );

      const result = runSet('frontend.commands.test', 'vitest] fallback', root);

      expect(result.status).toBe(0);
      const parsed = parseProjectYamlShowingFile(root);
      expect(atKey(parsed, 'frontend.commands.test')).toBe('vitest] fallback');
      expect(atKey(parsed, 'frontend.commands.ports')).toEqual([3000, 3001]);
      expect(keysAt(parsed, 'frontend.commands')).toEqual(['ports', 'test']);
    });

    it('writes a comma into a document that is one flow mapping from the first byte', () => {
      // Flow all the way up, so there is no block ancestor to fall back to
      // and the whole file is the collection the value has to stay inside.
      const root = makeProject(
        '{ profile: node-typescript, commands: { test: old, build: keep } }\n'
      );

      const result = runSet('commands.test', 'run a, then b', root);

      expect(result.status).toBe(0);
      const parsed = parseProjectYamlShowingFile(root);
      expect(atKey(parsed, 'commands.test')).toBe('run a, then b');
      expect(atKey(parsed, 'commands.build')).toBe('keep');
      expect(atKey(parsed, 'profile')).toBe('node-typescript');
      expect(keysAt(parsed, 'commands')).toEqual(['build', 'test']);
      // The root mapping too: a value that escapes `commands` lands as a
      // top-level key, which no assertion inside `commands` can see.
      expect(Object.keys(parsed as object).sort()).toEqual(['commands', 'profile']);
    });
  });
});

/**
 * File shapes the splice already gets right, pinned so a fix for the three
 * above cannot quietly trade one of them away. Every one of these passes
 * today; each is here as a regression guard, not as a new requirement.
 */
describe('file shapes the splice already handles, and has to keep handling', () => {
  /** A two-key `commands` block, both values double-quoted. */
  const QUOTED_COMMANDS = [
    'commands:',
    '  test: "npm --prefix cli test"',
    '  build: "npm run build"',
    '',
  ].join('\n');

  it('replaces a double-quoted value and leaves its siblings quoted as they were', () => {
    const root = makeProject(QUOTED_COMMANDS);

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
    expect(readProjectYaml(root)).toContain('  build: "npm run build"');
  });

  it('writes a value containing a # without the rest of the line becoming a comment', () => {
    const root = makeProject(QUOTED_COMMANDS);

    const result = runSet('commands.test', 'npm test # fast', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test # fast');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });

  /** The same leaf name, `test`, stated at two different depths. */
  const SAME_LEAF_TWICE = [
    'commands:',
    '  test: "npm --prefix cli test"',
    'frontend:',
    '  commands:',
    '    test: "npm --prefix web test"',
    '',
  ].join('\n');

  it.each([
    ['commands.test', 'frontend.commands.test', 'npm --prefix web test'],
    ['frontend.commands.test', 'commands.test', 'npm --prefix cli test'],
  ])('writes %s and leaves %s alone', (target, other, otherValue) => {
    const root = makeProject(SAME_LEAF_TWICE);

    const result = runSet(target, 'echo written', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, target)).toBe('echo written');
    expect(atKey(parsed, other)).toBe(otherValue);
  });

  it('leaves an anchor and the alias pointing at it resolving as they did', () => {
    const root = makeProject(
      [
        'commands:',
        '  test: &cli "npm --prefix cli test"',
        '  test_collect: *cli',
        '  build: "npm run build"',
        '',
      ].join('\n')
    );

    const result = runSet('commands.build', 'make build', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.build')).toBe('make build');
    expect(atKey(parsed, 'commands.test')).toBe('npm --prefix cli test');
    expect(atKey(parsed, 'commands.test_collect')).toBe('npm --prefix cli test');
  });

  it('keeps CRLF line endings on the lines around the one it rewrote', () => {
    const root = makeProject(QUOTED_COMMANDS.split('\n').join('\r\n'));

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
    // A bare LF anywhere means the writer normalised the line endings of a
    // file it was asked to leave otherwise byte-identical.
    expect(readProjectYaml(root)).not.toMatch(/(?<!\r)\n/);
  });

  it('writes into a file that ends without a trailing newline', () => {
    const root = makeProject(
      'commands:\n  build: "npm run build"\n  test: "npm --prefix cli test"'
    );

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });

  it('writes the right byte range when non-ASCII text sits earlier in the file', () => {
    // A byte range measured in bytes and applied to a JavaScript string
    // indexed in UTF-16 code units drifts by the width of everything above
    // it, so the multi-byte characters go before the key being written.
    const header = '# Réglages du projet 変更あり. Ne pas réécrire les commentaires.';
    const root = makeProject(
      [
        header,
        'profile: node-typescript',
        '',
        'commands:',
        '  lint: "ruff check café"',
        '  test: "npm --prefix cli test"',
        '',
      ].join('\n')
    );

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.lint')).toBe('ruff check café');
    expect(readProjectYaml(root)).toContain(header);
  });

  it('writes into a block indented by eight spaces, keeping that indent', () => {
    const root = makeProject(
      [
        'commands:',
        '        test: "npm --prefix cli test"',
        '        build: "npm run build"',
        '',
      ].join('\n')
    );

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
    // Parsing alone would accept the key re-indented to two spaces along
    // with its whole block; the file has to still state it at eight.
    expect(readProjectYaml(root)).toMatch(/^ {8}test: /m);
  });
});

/**
 * A file that arrived with CRLF line endings, through every write that
 * cannot take the in-place splice.
 *
 * The splice leaves every byte it did not overwrite exactly as it was, so a
 * CRLF file keeps its line endings for free, and the test above pins that.
 * The other path re-emits the whole document through the YAML writer, which
 * emits LF - so setting one key rewrites the line ending of every line in
 * the file. That is a diff touching the whole file for a one-key change,
 * and a file whose line endings no longer match the rest of the checkout.
 *
 * Four shapes take that path, and each is a case below: a key the file does
 * not yet state (no old value whose range could be overwritten), a value
 * that spans lines (no one-line rendering to splice in), an existing block
 * scalar (the splice swallows the line break that ends it, so the write's
 * own check rejects what it built), and an existing empty value (a
 * zero-width range sitting flush against the colon).
 *
 * What none of these pin is HOW the file comes back otherwise. Re-emitting
 * the document requotes values and shortens the run of spaces before an
 * inline comment, and the reference already says so, so nothing here
 * asserts either.
 */
describe('a fallback write keeps the line endings the file arrived with', () => {
  /** `lines`, written without endings for readability, joined with CRLF. */
  function crlf(lines: string[]): string {
    return lines.join('\r\n');
  }

  const CRLF_FALLBACK_CASES: [string, string[], string][] = [
    [
      'the file does not yet state the key',
      ['commands:', '  build: "npm run build"', ''],
      'npm test',
    ],
    [
      'the value spans lines',
      ['commands:', '  test: "npm --prefix cli test"', '  build: "npm run build"', ''],
      'line one\nline two',
    ],
    [
      'the old value is a block scalar',
      [
        'commands:',
        '  test: |',
        '    npm test &&',
        '    npm run lint',
        '  build: "npm run build"',
        '',
      ],
      'npm test',
    ],
    [
      'the old value is empty',
      ['commands:', '  test:', '  build: "npm run build"', ''],
      'npm test',
    ],
  ];

  it.each(CRLF_FALLBACK_CASES)('keeps CRLF throughout when %s', (_shape, lines, value) => {
    const root = makeProject(crlf(lines));

    const result = runSet('commands.test', value, root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe(value);
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
    // A bare LF anywhere means the writer normalised the line endings of
    // the whole file in order to write one key - including every line it
    // never touched, and including any line break inside the value it
    // wrote, which a block scalar rendering puts in the file for real.
    expect(readProjectYaml(root)).not.toMatch(/(?<!\r)\n/);
  });
});

/**
 * A file that states BOTH line endings, through the same fallback write.
 *
 * The cases above are all-CRLF files, where "the endings the file arrived
 * with" has one answer. A file that mixes them has no single answer, and
 * mixed files are ordinary: a repository without a `.gitattributes` rule
 * collects them one hunk at a time, from one contributor on Windows and one
 * on Linux. Reading the FIRST line break and rewriting the whole file to
 * match answers with whichever editor happened to touch line one, which
 * turns a one-key write into a diff over every line of the smaller half.
 *
 * The rule below is the majority: the ending more of the file's lines
 * already use wins. A tie keeps LF, because LF is what the writer emits
 * when nothing in the file settles the question.
 *
 * Each fixture puts the MINORITY ending on line one, so a writer that
 * samples the first break gets the wrong answer on all three.
 */
describe('a fallback write takes the line endings most of the file uses', () => {
  /** One LF, then two CRLF. */
  const MOSTLY_CRLF = 'commands:\n  build: "npm run build"\r\n  lint: "npm run lint"\r\n';

  /** One CRLF, then two LF. */
  const MOSTLY_LF = 'commands:\r\n  build: "npm run build"\n  lint: "npm run lint"\n';

  /** Two CRLF, then two LF - split evenly, with CRLF first. */
  const HALF_AND_HALF =
    'commands:\r\n  build: "npm run build"\r\n' +
    '  lint: "npm run lint"\n  typecheck: "npm run typecheck"\n';

  /**
   * Set a key the file does not yet state, which has no old value whose
   * range could be overwritten and so cannot take the in-place splice.
   */
  function setUnstatedKey(source: string): string {
    const root = makeProject(source);

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBe('npm test');
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
    return readProjectYaml(root);
  }

  it('re-emits CRLF when more of the file already ends its lines that way', () => {
    // A bare LF anywhere means the writer followed the single line that
    // disagreed with the rest of the file.
    expect(setUnstatedKey(MOSTLY_CRLF)).not.toMatch(/(?<!\r)\n/);
  });

  it('re-emits LF when more of the file already ends its lines that way', () => {
    // A CR anywhere means the same mistake pointing the other way: one
    // CRLF line on top dragged every LF line below it across.
    expect(setUnstatedKey(MOSTLY_LF)).not.toContain('\r');
  });

  it('re-emits LF when the file splits evenly between the two', () => {
    // Nothing in the file settles a tie, so the tie goes to the ending the
    // writer emits on its own rather than to whichever came first.
    expect(setUnstatedKey(HALF_AND_HALF)).not.toContain('\r');
  });
});

/**
 * A block `config unset` emptied still takes a `config set`.
 *
 * This is the tool breaking its own file. `config unset` on the last key of a
 * block deliberately leaves the block's key with nothing after the colon,
 * because that is what the in-place splice produces and the document writer
 * is brought into line with it. That parses as null. `config set` then walks
 * that same path, finds null where it wants a mapping, and crashes - so two
 * of the tool's own commands, run in order, leave the user stuck.
 *
 * Null intermediate and empty block are the same state as far as every reader
 * is concerned: both read as the block stating nothing. A write has to treat
 * them the same way too.
 */
describe('acstack config set into a block left empty', () => {
  it('sets a deeper key under the block whose last key config unset removed', () => {
    const root = makeProject('profile: node-typescript\nworkflow:\n  read_guard: true\n');

    const removed = runUnset('workflow.read_guard', root);
    expect(removed.status).toBe(0);
    // The state the removal leaves behind, stated as its own assertion so the
    // sequence cannot pass because the removal quietly stopped doing this.
    expect(atKey(parseProjectYaml(root), 'workflow')).toBeNull();

    const result = runSet('workflow.maps.persist', 'true', root);

    expect(result.status).toBe(0);
    expectNoStackTrace(result);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'workflow.maps.persist')).toBe(true);
    expect(atKey(parsed, 'profile')).toBe('node-typescript');
    // Both, in the file's own text: the block that was emptied and the key now
    // under it. The data assertion above is satisfied by a file that dropped
    // the emptied block and started a fresh one somewhere else, which is a
    // different file from the one the user had.
    const text = readProjectYaml(root);
    expect(text).toMatch(/^workflow:\s*$/m);
    expect(text).toMatch(/^\s+persist: true\s*$/m);
  });

  it('sets the same key back after config unset emptied the block that held it', () => {
    const root = makeProject('workflow:\n  maps:\n    persist: true\n');

    expect(runUnset('workflow.maps.persist', root).status).toBe(0);

    const result = runSet('workflow.maps.persist', 'false', root);

    expect(result.status).toBe(0);
    expectNoStackTrace(result);
    // Set, removed, set again is the shortest sequence a user runs by
    // accident: change your mind, change it back.
    expect(atKey(parseProjectYamlShowingFile(root), 'workflow.maps.persist')).toBe(false);
  });

  it.each([
    ['a key with nothing after the colon', 'workflow:\nprofile: node-typescript\n'],
    ['an explicit null', 'workflow: null\nprofile: node-typescript\n'],
    ['a tilde', 'workflow: ~\nprofile: node-typescript\n'],
  ])('treats %s as an empty block and writes the key under it', (_case, yaml) => {
    const root = makeProject(yaml);

    const result = runSet('workflow.read_guard', 'false', root);

    expect(result.status).toBe(0);
    expectNoStackTrace(result);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'workflow.read_guard')).toBe(false);
    expect(atKey(parsed, 'profile')).toBe('node-typescript');
  });
});

/**
 * A file stating no data at all is a file to write into, not a file to refuse.
 *
 * An empty project.yaml already works, and a file holding only a comment
 * works. A file holding only `---` does not, which is a distinction with
 * nothing behind it: all three state no data, and the document marker is a
 * line YAML tooling and hand-editing both leave lying around.
 */
describe('acstack config set into a document stating nothing', () => {
  it.each([
    ['a document marker alone', '---\n'],
    ['a document marker over a comment', '---\n# nothing set yet\n'],
    // The two that already work, kept beside them: a fix for the marker has
    // to keep handling the shapes that never broke.
    ['an empty file', ''],
    ['a comment alone', '# nothing set yet\n'],
  ])('writes the key into %s', (_case, body) => {
    const root = makeProject(body);

    const result = runSet('workflow.read_guard', 'false', root);

    expect(result.status).toBe(0);
    expectNoStackTrace(result);
    expect(atKey(parseProjectYamlShowingFile(root), 'workflow.read_guard')).toBe(false);
  });
});

/**
 * A byte-order mark the file arrived with is still there afterwards.
 *
 * A leading U+FEFF is not content. It is a mark an editor put at the front of
 * the file to say how the rest is encoded, and Windows editors write one
 * without being asked. Dropping it changes byte 0 of a file the user only
 * asked to set one key in, and every other tool that reads the file reads a
 * different first byte from then on. Inventing one is the same mistake
 * pointing the other way, and puts a stray character in front of a document
 * that was fine.
 *
 * Both write paths are pinned, because they meet the mark differently. The
 * splice carries byte 0 across untouched and keeps it for free. The re-emit
 * builds its text from the parsed document, which never held the mark at all.
 */
describe('acstack config set and unset, a leading byte-order mark', () => {
  /** U+FEFF, the mark itself. A UTF-8 read decodes its three bytes to this. */
  const BOM = '﻿';

  it('survives a splice write, which overwrites one value in place', () => {
    const root = makeProject(BOM + HAND_EDITED_PROJECT);

    const result = runSet('commands.test', 'npm test', root);

    expect(result.status).toBe(0);
    expect(readProjectYaml(root).startsWith(BOM)).toBe(true);
    expect(atKey(parseProjectYamlShowingFile(root), 'commands.test')).toBe('npm test');
  });

  it('survives a fallback write, which re-emits the whole document', () => {
    // `commands.lint` is a key this fixture does not state, so there is no
    // old value whose range could be overwritten and the write re-emits.
    const root = makeProject(BOM + HAND_EDITED_PROJECT);

    const result = runSet('commands.lint', 'npm run lint', root);

    expect(result.status).toBe(0);
    expect(readProjectYaml(root).startsWith(BOM)).toBe(true);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.lint')).toBe('npm run lint');
    expect(atKey(parsed, 'commands.test')).toBe('npm --prefix cli test');
  });

  it('survives an unset that re-emits the whole document', () => {
    // Removing one entry of a flow mapping cannot be done by deleting a line,
    // so this removal takes the re-emitting path rather than the in-place one.
    const root = makeProject(
      BOM + 'commands: { test: "npm --prefix cli test", build: "npm run build" }\n'
    );

    const result = runUnset('commands.test', root);

    expect(result.status).toBe(0);
    expect(readProjectYaml(root).startsWith(BOM)).toBe(true);
    const parsed = parseProjectYamlShowingFile(root);
    expect(atKey(parsed, 'commands.test')).toBeUndefined();
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });

  it('is not invented on a file that never had one', () => {
    const root = makeProject(HAND_EDITED_PROJECT);

    const result = runSet('commands.lint', 'npm run lint', root);

    expect(result.status).toBe(0);
    // Anywhere in the file, not only at the front: a mark that is not byte 0
    // is not a mark at all, just a stray character sitting in the document.
    expect(readProjectYaml(root)).not.toContain(BOM);
  });
});

/**
 * A write into a symlinked project.yaml follows the link.
 *
 * `.acstack/project.yaml` is a symlink whenever one file is shared between
 * checkouts - kept in a dotfiles directory, or in the main clone with every
 * worktree linking to it. The link is the only path any command here is
 * handed, and the file behind it is the one that is edited and tracked.
 *
 * Writing a temp file beside the link and renaming over it replaces the LINK.
 * The user is left with a regular file where their link was, holding the new
 * value, and the real file still holding the old one - so the thing that
 * reads the config keeps reading the value the user just changed, and the
 * command that did it exited 0 with a green line saying it had worked. Every
 * assertion here is therefore about both ends: the link is still a link, and
 * the file behind it holds the new value.
 *
 * Both write paths are pinned, because they build their text differently and
 * a fix applied to one is not applied to the other. `unset` too - it writes
 * the same way, and losing a link there costs the same.
 */
describe('acstack config set and unset through a symlinked .acstack/project.yaml', () => {
  /** The project the link points at, parsed. Never read through the link. */
  function parseTarget(target: string): unknown {
    return parseYaml(readFileSync(target, 'utf-8'));
  }

  it('writes through the link on the splice path, which overwrites one value in place', () => {
    const { root, link, target } = makeSymlinkedProject(HAND_EDITED_PROJECT);

    const result = runSet('commands.test', 'vitest run', root);

    expect(result.status).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(atKey(parseTarget(target), 'commands.test')).toBe('vitest run');
  });

  it('writes through the link on the fallback path, which re-emits the whole document', () => {
    // `commands.lint` is a key this fixture does not state, so there is no
    // old value whose range could be overwritten and the write re-emits.
    const { root, link, target } = makeSymlinkedProject(HAND_EDITED_PROJECT);

    const result = runSet('commands.lint', 'npm run lint', root);

    expect(result.status).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const parsed = parseTarget(target);
    expect(atKey(parsed, 'commands.lint')).toBe('npm run lint');
    expect(atKey(parsed, 'commands.test')).toBe('npm --prefix cli test');
  });

  it('removes a key through the link, deleting the line the file states it on', () => {
    const { root, link, target } = makeSymlinkedProject(HAND_EDITED_PROJECT);

    const result = runUnset('workflow.maps.persist', root);

    expect(result.status).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const parsed = parseTarget(target);
    expect(atKey(parsed, 'workflow.maps.persist')).toBeUndefined();
    expect(atKey(parsed, 'workflow.maps.tracker')).toBe('files');
  });

  it('removes a key through the link on the re-emitting path too', () => {
    // Removing one entry of a flow mapping cannot be done by deleting a line,
    // so this removal builds its text the other way and is a second write to
    // get wrong.
    const { root, link, target } = makeSymlinkedProject(
      'commands: { test: "npm --prefix cli test", build: "npm run build" }\n'
    );

    const result = runUnset('commands.test', root);

    expect(result.status).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const parsed = parseTarget(target);
    expect(atKey(parsed, 'commands.test')).toBeUndefined();
    expect(atKey(parsed, 'commands.build')).toBe('npm run build');
  });
});

/**
 * A removal that would leave a YAML alias with no anchor is refused, not
 * crashed out of.
 *
 * An anchor and an alias are how a hand-edited file states one value twice -
 * `test: &t npm test` and `lint: *t`. Remove the key carrying the anchor and
 * the alias below it points at nothing, so the emitter cannot write the
 * document out and throws. Left uncaught that reaches the user as a stack
 * trace naming the YAML library's own frames, about a file they can see and a
 * removal they asked for.
 *
 * The file survives either way - the throw happens while the new text is
 * being built, before anything is written - so what is wrong is only what the
 * user is told. Every other refusal this command makes is one red sentence,
 * and this one has to be as well.
 */
describe('acstack config unset when the removal would orphan a YAML alias', () => {
  /** The anchor name, distinctive enough that finding it in a message means something. */
  const ANCHOR = 'shared_test_command';

  /** `commands.test` carries the anchor; `commands.lint` is the alias to it. */
  const ANCHORED_PROJECT = [
    'commands:',
    `  test: &${ANCHOR} npm test`,
    `  lint: *${ANCHOR}`,
    '',
  ].join('\n');

  let root: string;
  let result: ReturnType<typeof runUnset>;
  let before: string;

  beforeAll(() => {
    root = makeProject(ANCHORED_PROJECT);
    before = readProjectYaml(root);
    result = runUnset('commands.test', root);
  });

  it('reports the problem rather than crashing out of it', () => {
    expect(result.status).toBe(1);
    expectNoStackTrace(result);
  });

  it('names the alias that would be left pointing at nothing', () => {
    // The user has to know which of their lines is the obstacle. There is
    // only one anchor in this file and several ways to spell the sentence, so
    // the anchor name is the whole assertion.
    expect(result.stderr).toContain(ANCHOR);
  });

  it('leaves the file byte-identical', () => {
    expect(readProjectYaml(root)).toBe(before);
  });
});
