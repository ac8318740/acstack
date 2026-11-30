import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPE_UNITS_FILE, SHAPE_UNITS_PATH } from '../lib/constants.js';
import { findPluginRoot } from '../lib/project.js';
import { compare, loadUnitKinds, scan } from './shape.js';

const CLI_BIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'acstack.js');
const shipped = loadUnitKinds([join(findPluginRoot()!, SHAPE_UNITS_PATH)]);

/** The units the shipped kinds find in `files`, a map of path to content. */
const units = (files: Record<string, string>, kinds = shipped) =>
  [...scan(kinds, Object.keys(files), file => files[file]).keys()].filter(key => !/^(file|directory):/.test(key)).sort();

/** One sample per shipped pattern: what must count, beside look-alikes that must not. */
const SAMPLES: Array<[name: string, files: Record<string, string>, expected: string[]]> = [
  ['SQL tables, qualified and quoted', {
    'db/0001.sql': 'CREATE TABLE IF NOT EXISTS public.users (\n  id int\n);\ncreate table "notes" (id int);\n-- create table ghost (id int);\nCREATE TEMP TABLE scratch (id int);\n',
  }, ['table:db#notes', 'table:db#users']],
  ['a drop in a later migration cancels the create, and a down migration does not', {
    'db/0001.sql': 'create table a (id int);\ncreate table b (id int);\n',
    'db/0002.sql': 'DROP TABLE IF EXISTS a;\n',
    'db/0001.down.sql': 'drop table b;\n',
  }, ['table:db#b']],
  ['SQLAlchemy and Django models', {
    'app/models.py': 'class User(Base):\n    __tablename__ = "users"\n\nclass Order(models.Model):\n    pass\n\nclass Plain:\n    pass\n',
  }, ['table:app#Order', 'table:app#users']],
  ['Prisma models', { 'prisma/schema.prisma': 'model User {\n  id Int @id\n}\n' }, ['table:prisma#User']],
  ['Python routes, and decorators that only look like one', {
    'api/routes.py': '@router.get("/users")\ndef a(): ...\n\n@app.post(\'/users\')\ndef b(): ...\n\n@router.get("")\ndef c(): ...\n\n@mock.patch("module.thing")\ndef d(): ...\n\n@pytest.fixture\ndef e(): ...\n',
  }, ['endpoint:api#get', 'endpoint:api#get /users', 'endpoint:api#post /users']],
  ['JavaScript routes, and calls that only look like one', {
    'api/routes.ts': "apiRouter.get('/users', handler);\napp.post(\"/users\", handler);\nrequest(app).get('/users');\nwrapper.get('/users');\ncache.get('/users');\n",
  }, ['endpoint:api#get /users', 'endpoint:api#post /users']],
  ['nothing in a test file, whose tables and routes are fixtures', {
    'tests/schema.sql': 'create table a (id int);\n', 'app/test_models.py': 'class A(models.Model):\n    pass\n', 'app/conftest.py': '__tablename__ = "a"\n',
    'api/routes.test.ts': "app.get('/a', handler);\n", 'api/__tests__/routes.ts': "app.get('/a', handler);\n", 'api/routes_test.py': '@app.get("/a")\n',
  }, []],
  ['packages are the directories holding a manifest', {
    'libs/a/pyproject.toml': '', 'libs/a/src/a.py': '', 'web/package.json': '{}', 'Cargo.toml': '',
  }, ['package:.', 'package:libs/a', 'package:web']],
];

describe('the shipped unit kinds', () => {
  it.each(SAMPLES)('count %s', (_name, files, expected) => {
    expect(units(files)).toEqual(expected);
  });

  it('have a sample for every row, so a new pattern cannot ship unexercised', () => {
    const all: Record<string, string> = Object.fromEntries(SAMPLES.flatMap(([, files], index) => Object.entries(files).map(([path, text]) => [`s${index}/${path}`, text])));
    const idle = shipped.filter(row => scan([row], Object.keys(all), file => all[file]).size === 0);
    expect(idle).toEqual([]);
  });

  it('count every file, and each directory that holds one', () => {
    expect([...scan(shipped, ['a/b/c.py', 'a/b/d.py', 'e.md'], () => '').keys()].sort()).toEqual([
      'directory:.', 'directory:a/b', 'file:a/b/c.py', 'file:a/b/d.py', 'file:e.md',
    ]);
  });
});

describe('scan', () => {
  it('counts two identical routes in one directory twice, so a third still shows as added', () => {
    const one = { 'api/a.py': '@a.get("/")\n', 'api/b.py': '@b.get("/")\n' };
    const two = { ...one, 'api/c.py': '@c.get("/")\n' };
    const change = compare(scan(shipped, Object.keys(one), file => one[file as keyof typeof one]), scan(shipped, Object.keys(two), file => two[file as keyof typeof two]));
    expect(change.added).toContain('endpoint:api#get /');
  });

  it('treats a unit moved between files of one directory as unchanged', () => {
    const before = scan(shipped, ['db/0001.sql', 'db/0002.sql'], file => (file === 'db/0001.sql' ? 'create table a (id int);' : ''));
    const after = scan(shipped, ['db/0001.sql', 'db/0002.sql'], file => (file === 'db/0002.sql' ? 'create table a (id int);' : ''));
    expect(compare(before, after)).toEqual({ added: [], removed: [], areas: [] });
  });

  it('skips a file whose content cannot be read', () => {
    expect(units({ 'db/0001.sql': 'create table a (id int);' }, shipped).length).toBe(1);
    expect([...scan(shipped, ['db/0001.sql'], () => null).keys()]).toEqual(['directory:db', 'file:db/0001.sql']);
  });
});

describe('compare', () => {
  it('lists added and removed units and totals each directory that changed', () => {
    const base = new Map([['table:db#a', 1], ['table:db#b', 1], ['table:other#z', 1], ['file:db/0001.sql', 1]]);
    const now = new Map([['table:db#a', 1], ['table:db#c', 1], ['table:db#d', 1], ['table:other#z', 1], ['file:db/0001.sql', 1], ['file:db/0002.sql', 1]]);
    expect(compare(base, now)).toEqual({
      added: ['file:db/0002.sql', 'table:db#c', 'table:db#d'],
      removed: ['table:db#b'],
      areas: [{ kind: 'file', area: 'db', before: 1, after: 2 }, { kind: 'table', area: 'db', before: 2, after: 3 }],
    });
  });

  it('reports a directory whose total is unchanged when its units are not', () => {
    expect(compare(new Map([['table:db#a', 1]]), new Map([['table:db#b', 1]])).areas).toEqual([{ kind: 'table', area: 'db', before: 1, after: 1 }]);
  });

  it('lists a key once per unit when a directory gains two units of one name', () => {
    expect(compare(new Map(), new Map([['endpoint:api#get /', 2]]))).toEqual({
      added: ['endpoint:api#get /', 'endpoint:api#get /'], removed: [], areas: [{ kind: 'endpoint', area: 'api', before: 0, after: 2 }],
    });
  });

  it('totals a package or directory under its parent', () => {
    expect(compare(new Map(), new Map([['package:libs/a', 1], ['package:.', 1]])).areas).toEqual([
      { kind: 'package', area: '.', before: 0, after: 1 }, { kind: 'package', area: 'libs', before: 0, after: 1 },
    ]);
  });
});

// Each test runs the CLI several times, which passes the default five seconds on a loaded machine.
describe('the command', { timeout: 20_000 }, () => {
  let repo: string;
  let folder: string;

  const run = (args: string[], cwd = repo) => spawnSync(process.execPath, [CLI_BIN, ...args], { cwd, encoding: 'utf8', timeout: 30_000 });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' });
  const write = (path: string, text: string, root = repo) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  /** A project folder under another key: what this repository's own folder becomes once the repository moves. */
  const orphan = () => join(dirname(folder), `${basename(repo)}-000000`);

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'acstack-shape-'));
    git('init', '-q');
    write('db/0001.sql', 'create table users (id int);\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    folder = run(['project-data', 'path']).stdout.trim();
    write('db/0002.sql', 'create table notes (id int);\n');
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
    rmSync(orphan(), { recursive: true, force: true });
  });

  it('reports the units an uncommitted change adds, with the directory total before and after', () => {
    const report = run(['shape']);
    expect(report.status).toBe(0);
    expect(report.stdout).toContain('table: +1 -0\n  db: 1 to 2');
    expect(report.stdout).toContain('file: +1 -0');
    expect(report.stdout).toMatch(/table:db#notes\s+no ruling/);
  });

  it('fails the check until the added table is accepted, and then passes', () => {
    const blocked = run(['shape', 'check']);
    expect(blocked.status).toBe(1);
    expect(blocked.stdout).toContain('table:db#notes');

    const typo = run(['shape', 'accept', 'table:db#nope', '--by', 'reviewer', '--reason', 'x']);
    expect(typo.status).toBe(1);
    expect(typo.stderr).toContain('table:db#notes');
    expect(run(['shape', 'check']).status).toBe(1);

    expect(run(['shape', 'accept', 'table:db#notes', '--by', 'reviewer', '--reason', 'own retention rule']).status).toBe(0);
    expect(run(['shape', 'check']).status).toBe(0);
    expect(run(['shape']).stdout).toContain('table:db#notes  accepted by reviewer: own retention rule');
  });

  it('forgets a ruling once its unit is committed, so the same unit added again needs a new one', () => {
    const ledger = join(folder, 'shape-accepted.json');
    run(['shape', 'accept', 'table:db#notes', '--by', 'user', '--reason', 'own lifecycle']);
    expect(existsSync(ledger)).toBe(true);
    git('add', '.');
    git('commit', '-qm', 'notes');
    expect(run(['shape', 'check']).status).toBe(0);
    expect(existsSync(ledger)).toBe(false);

    git('rm', '-q', 'db/0002.sql');
    git('commit', '-qm', 'drop the file');
    write('db/0003.sql', 'create table notes (id int);\n');
    expect(run(['shape', 'check']).status).toBe(1);
  });

  it('keeps a ruling to the checkout that recorded it', () => {
    const other = `${repo}-other`;
    try {
      git('worktree', 'add', '-q', other);
      write('db/0002.sql', 'create table notes (id int);\n', other);
      expect(run(['shape', 'accept', 'table:db#notes', '--by', 'reviewer', '--reason', 'own lifecycle']).status).toBe(0);
      expect(run(['shape', 'check'], other).status).toBe(1);
      // The other checkout records its own ruling, and each keeps what it recorded.
      expect(run(['shape', 'accept', 'table:db#notes', '--by', 'user', '--reason', 'own lifecycle'], other).status).toBe(0);
      expect(run(['shape', 'check']).status).toBe(0);
      expect(run(['shape', 'check'], other).status).toBe(0);
    } finally { rmSync(other, { recursive: true, force: true }); }
    // A checkout that is gone loses its rulings at the next write, which here leaves none.
    git('add', '.');
    git('commit', '-qm', 'notes');
    expect(run(['shape', 'check']).status).toBe(0);
    expect(existsSync(join(folder, 'shape-accepted.json'))).toBe(false);
  });

  it.each<[state: string, arrange: () => void, advice: RegExp]>([
    ['a link left by tracked mode', () => {
      mkdirSync(join(repo, '.acstack'));
      mkdirSync(dirname(folder), { recursive: true });
      symlinkSync(join(repo, '.acstack'), folder);
    }, /project-data migrate/],
    ['project data still in the checkout', () => write('.acstack/project.yaml', 'workflow: {}\n'), /project-data migrate/],
    ['a folder left behind when the repository moved', () => write('project.json', JSON.stringify({ commonDir: join(repo, 'gone', '.git') }), orphan()), /project-data relink/],
  ])('records nothing and lets the commit through while project data waits for the user: %s', (_state, arrange, advice) => {
    arrange();
    const accept = run(['shape', 'accept', 'table:db#notes', '--by', 'user', '--reason', 'own lifecycle']);
    expect(accept.status).toBe(1);
    expect(accept.stderr).toMatch(advice);
    // A gate that cannot record a ruling must not block.
    expect(run(['shape', 'check']).status).toBe(2);
    expect(existsSync(join(repo, '.acstack', 'shape-accepted.json'))).toBe(false);
    expect(lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false).toBe(false);
  });

  it('reads a rulings file that holds no object as empty', () => {
    write('shape-accepted.json', 'null\n', folder);
    expect(run(['shape', 'check']).status).toBe(1);
    expect(run(['shape', 'accept', 'table:db#notes', '--by', 'user', '--reason', 'own lifecycle']).status).toBe(0);
    expect(run(['shape', 'check']).status).toBe(0);
  });

  it('refuses a ruling with no named judge or no reason', () => {
    expect(run(['shape', 'accept', 'table:db#notes', '--by', 'author', '--reason', 'x']).status).not.toBe(0);
    expect(run(['shape', 'accept', 'table:db#notes', '--by', 'user']).status).not.toBe(0);
    expect(run(['shape', 'check']).status).toBe(1);
  });

  it('passes a change that adds no gated unit', () => {
    rmSync(join(repo, 'db/0002.sql'));
    write('db/0001.sql', 'create table users (id int, kind text);\n');
    write('notes.md', 'x');
    expect(run(['shape', 'check']).status).toBe(0);
  });

  it('passes when workflow.shape_gate is false', () => {
    write('project.yaml', 'workflow:\n  shape_gate: false\n', folder);
    expect(run(['shape', 'check']).status).toBe(0);
  });

  it('gates a kind the project adds in its own unit file', () => {
    rmSync(join(repo, 'db/0002.sql'));
    write(SHAPE_UNITS_FILE, "- kind: job\n  gate: true\n  path: '\\.job$'\n", folder);
    write('jobs/nightly.job', '');
    const blocked = run(['shape', 'check']);
    expect(blocked.status).toBe(1);
    expect(blocked.stdout).toContain('job:jobs/nightly.job');
  });

  it('exits 2, which the hook lets through, when the unit file is broken or there is no repository', () => {
    write(SHAPE_UNITS_FILE, "- kind: job\n  path: '('\n", folder);
    expect(run(['shape', 'check']).status).toBe(2);
    const outside = mkdtempSync(join(tmpdir(), 'acstack-shape-outside-'));
    try { expect(run(['shape', 'check'], outside).status).toBe(2); } finally { rmSync(outside, { recursive: true, force: true }); }
  });

  it('compares a branch with its merge base when --base is given', () => {
    git('add', '.');
    git('commit', '-qm', 'notes');
    expect(run(['shape']).stdout).toContain('No units added or removed');
    expect(run(['shape', '--base', 'HEAD~1']).stdout).toContain('table: +1 -0\n  db: 1 to 2');
  });

  it('reads a renamed migration at its old name, so its tables are not counted as new', () => {
    rmSync(join(repo, 'db/0002.sql'));
    git('mv', 'db/0001.sql', 'db/0001_init.sql');
    expect(run(['shape', 'check']).status).toBe(0);
  });

  it('gates the first commit of a repository', () => {
    const fresh = mkdtempSync(join(tmpdir(), 'acstack-shape-fresh-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: fresh });
      write('db/0001.sql', 'create table users (id int);\n', fresh);
      execFileSync('git', ['add', '.'], { cwd: fresh });
      const blocked = run(['shape', 'check'], fresh);
      expect(blocked.status).toBe(1);
      expect(blocked.stdout).toContain('table:db#users');
    } finally { rmSync(fresh, { recursive: true, force: true }); }
  });
});
