// `acstack shape`: count the structural units a change adds and removes, and
// gate a commit on a recorded ruling for each added unit of a gated kind.
// `acstack shape totals` counts the units a directory already holds.
//
// What a unit is comes from data, never from this file: the rows of
// shape-units.yaml that ships with the plugin (SHAPE_UNITS_PATH), then the rows
// of the same file in the project folder. Editing either changes what is
// counted with no rebuild.
//
// The machine decides two things only: that a change adds a gated unit, and
// whether someone other than the author's own judgment is on record for it.
// Whether the reason is good is the reviewer's or the user's ruling.
import { Command, Option } from 'commander';
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, relative, sep } from 'node:path';
import { replaceFileAtomically } from '../lib/atomic-file.js';
import { PROJECT_FILE, SHAPE_UNITS_FILE, SHAPE_UNITS_PATH } from '../lib/constants.js';
import { getProjectKey } from '../config/project-config.js';
import { checkoutRoot, findPluginRoot, git, findProjectRoot, locateProject, orphanWarnings } from '../lib/project.js';
import { ensureDir, fail, readYaml } from '../lib/utils.js';

/** One row of shape-units.yaml; that file documents each field. */
export interface UnitKind {
  kind: string;
  path: string;
  skip?: string;
  match?: string;
  drop?: string;
  unit?: 'directory' | 'capture';
  gate?: boolean;
  fallback?: boolean;
}

/** The rows of every file in `files` that exists, in order. Throws naming the file and row on a bad one. */
export function loadUnitKinds(files: readonly string[]): UnitKind[] {
  return files.flatMap(file => {
    const rows = readYaml<unknown>(file) ?? [];
    if (!Array.isArray(rows)) throw new Error(`${file}: expected a list of unit kinds.`);
    return rows.map((row: UnitKind, index) => {
      const where = `${file}: row ${index + 1}`;
      if (typeof row?.kind !== 'string' || !/^[\w-]+$/.test(row.kind)) throw new Error(`${where}: kind must be a word.`);
      if (typeof row.path !== 'string') throw new Error(`${where}: path must be a regex.`);
      for (const pattern of [row.path, row.skip, row.match, row.drop]) {
        if (pattern === undefined) continue;
        try { new RegExp(pattern); } catch (error) { throw new Error(`${where}: ${(error as Error).message}`); }
      }
      return row;
    });
  });
}

/**
 * How many of each unit `files` hold, keyed `kind:id`.
 *
 * A path unit's id is its path, or the part its row captures. A content unit's id is `<directory>#<name>`,
 * so moving one between files of a directory changes nothing, and a `drop` in
 * one file cancels a `match` in another. A `fallback` row counts a name only
 * when no other row of its kind found it anywhere in `files`, whatever the
 * letter case, so pass every file of the checkout when a row has `fallback`.
 * `read` returns null to skip a file.
 */
export function scan(kinds: readonly UnitKind[], files: readonly string[], read: (file: string) => string | null): Map<string, number> {
  const counts = new Map<string, number>();
  // Per `kind:name`, the creates less the drops that rows other than fallback rows found. Fallback rows run last, so the counts are complete for them.
  // shortcut: two tables that share a name count once when a fallback row declares one of them; key the name by package if a repository needs both.
  const found = new Map<string, number>();
  for (const kind of [...kinds].sort((a, b) => Number(a.fallback ?? false) - Number(b.fallback ?? false))) {
    const path = new RegExp(kind.path);
    const skip = kind.skip ? new RegExp(kind.skip) : null;
    for (const file of files) {
      const hit = path.exec(file);
      if (!hit || skip?.test(file)) continue;
      const directory = posix.dirname(file);
      if (!kind.match) {
        const captured = kind.unit === 'capture' ? hit.slice(1).find(Boolean) : undefined;
        counts.set(`${kind.kind}:${kind.unit === 'directory' ? directory : captured ?? file}`, 1);
        continue;
      }
      const text = read(file);
      if (text === null) continue;
      for (const [pattern, by] of [[kind.match, 1], [kind.drop, -1]] as const) {
        if (!pattern) continue;
        for (const match of text.matchAll(new RegExp(pattern, 'gim'))) {
          const name = match.slice(1).filter(Boolean).join(' ') || match[0].trim();
          const named = `${kind.kind}:${name.toLowerCase()}`;
          if (!kind.fallback) found.set(named, (found.get(named) ?? 0) + by);
          else if ((found.get(named) ?? 0) > 0) continue;
          const key = `${kind.kind}:${directory}#${name}`;
          counts.set(key, (counts.get(key) ?? 0) + by);
        }
      }
    }
  }
  for (const [key, count] of counts) if (count <= 0) counts.delete(key);
  return counts;
}

/** What differs between two scans. `added` and `removed` hold one `kind:id` key per unit, so a key repeats when a directory gains two units of one name; `areas` holds each directory whose units changed, with its totals. */
export interface ShapeChange {
  added: string[];
  removed: string[];
  areas: Array<{ kind: string; area: string; before: number; after: number }>;
}

export function kindOf(key: string): string {
  return key.slice(0, key.indexOf(':'));
}

/** The directory a unit is totalled under: where a content unit or file sits, and the parent of a directory unit. */
function areaOf(key: string): string {
  const id = key.slice(key.indexOf(':') + 1);
  return id.includes('#') ? id.slice(0, id.indexOf('#')) : posix.dirname(id);
}

export function compare(base: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): ShapeChange {
  const change: ShapeChange = { added: [], removed: [], areas: [] };
  const totals = new Map<string, ShapeChange['areas'][number] & { changed: boolean }>();
  for (const key of [...new Set([...base.keys(), ...now.keys()])].sort()) {
    const before = base.get(key) ?? 0;
    const after = now.get(key) ?? 0;
    const area = `${kindOf(key)}\0${areaOf(key)}`;
    const total = totals.get(area) ?? { kind: kindOf(key), area: areaOf(key), before: 0, after: 0, changed: false };
    totals.set(area, { ...total, before: total.before + before, after: total.after + after, changed: total.changed || before !== after });
    for (let unit = before; unit < after; unit++) change.added.push(key);
    for (let unit = after; unit < before; unit++) change.removed.push(key);
  }
  change.areas = [...totals.values()].filter(total => total.changed).map(({ kind, area, before, after }) => ({ kind, area, before, after }));
  return change;
}

function paths(root: string, args: string[]): string[] {
  return (git(root, [...args, '-z']) ?? '').split('\0').filter(Boolean);
}

function onDisk(root: string, file: string): string | null {
  try { return readFileSync(join(root, file), 'utf8'); } catch { return null; }
}

/** `read`, remembering each file: several rows read one file, so each file is read once. */
function once(read: (file: string) => string | null): (file: string) => string | null {
  const seen = new Map<string, string | null>();
  return file => {
    if (!seen.has(file)) seen.set(file, read(file));
    return seen.get(file) ?? null;
  };
}

/**
 * The change between the tree at `base` and the working tree of the checkout
 * at `root`, untracked files included.
 *
 * Content is read only in directories the change touches. Those are the only
 * directories a total is reported for, and it keeps a commit-time check fast.
 */
export function measure(root: string, kinds: readonly UnitKind[], base: string): ShapeChange {
  const deleted = new Set(paths(root, ['ls-files', '-d']));
  const untracked = paths(root, ['ls-files', '-o', '--exclude-standard']);
  // --no-renames lists both names of a renamed file, so its old content is read from `base`.
  const changed = new Set([...paths(root, ['diff', '--name-only', '--no-renames', base]), ...untracked]);
  const touched = new Set([...changed].map(file => posix.dirname(file)));
  const disk = (file: string) => onDisk(root, file);
  // shortcut: one `git show` per changed file a content row reads, so a change of thousands of files outlasts the hook's timeout and the commit passes unchecked; batch through `git cat-file --batch` if that happens.
  const atBase = (file: string) => touched.has(posix.dirname(file)) ? (changed.has(file) ? git(root, ['show', `${base}:${file}`]) : disk(file)) : null;
  const atNow = (file: string) => touched.has(posix.dirname(file)) ? disk(file) : null;
  // Only touched directories are read, and a fallback row needs the whole checkout, so a change is charged for every declaration it adds.
  const every = kinds.map(kind => ({ ...kind, fallback: false }));
  return compare(
    scan(every, paths(root, ['ls-tree', '-r', '--name-only', base]), once(atBase)),
    scan(every, [...paths(root, ['ls-files', '-c']), ...untracked].filter(file => !deleted.has(file)), once(atNow)),
  );
}

/**
 * The row a unit falls in when `scope` is totalled: '.' when it sits directly
 * in `scope`, else the subdirectory of `scope` that holds it. Null outside
 * `scope`. A unit of a kind in `own` is a directory and falls in its own row.
 */
function rowOf(key: string, scope: string, own: ReadonlySet<string>): string | null {
  const home = own.has(kindOf(key)) ? key.slice(key.indexOf(':') + 1) : areaOf(key);
  if (home === scope) return '.';
  if (scope !== '.' && !home.startsWith(`${scope}/`)) return null;
  const inside = scope === '.' ? home : home.slice(scope.length + 1);
  return `${inside.split('/')[0]}/`;
}

/** The kinds whose unit is a directory. */
const directoryKinds = (kinds: readonly UnitKind[]) => new Set(kinds.filter(kind => kind.unit === 'directory').map(kind => kind.kind));

/**
 * The units of a scan that sit in or under `scope`, a directory relative to the
 * checkout root ('.' is the root): each row's count per kind. A row's counts
 * are the totals of that subdirectory, the subdirectory itself included.
 */
export function totals(counts: ReadonlyMap<string, number>, scope: string, own: ReadonlySet<string>): Map<string, Record<string, number>> {
  const rows = new Map<string, Record<string, number>>();
  for (const [key, count] of counts) {
    const row = rowOf(key, scope, own);
    if (row === null) continue;
    const kinds = rows.get(row) ?? {};
    kinds[kindOf(key)] = (kinds[kindOf(key)] ?? 0) + count;
    rows.set(row, kinds);
  }
  return rows;
}

/** The units in the working tree of the checkout at `root`, untracked files included. */
function unitsNow(root: string, kinds: readonly UnitKind[]): Map<string, number> {
  const deleted = new Set(paths(root, ['ls-files', '-d']));
  const files = paths(root, ['ls-files', '-c', '-o', '--exclude-standard']).filter(file => !deleted.has(file));
  return scan(kinds, files, once(file => onDisk(root, file)));
}

/** A recorded ruling: who accepted the unit and why. */
interface Ruling { by: string; reason: string; at: string }
type Rulings = Record<string, Ruling>;
/** Pending rulings by checkout root. A ruling lives from its accept until its unit is committed. */
type Ledger = Record<string, Rulings>;

const ledgerFile = (folder: string) => join(folder, 'shape-accepted.json');

/** The stored rulings, or none when the file is missing or does not hold an object. */
function readLedger(folder: string): Ledger {
  try {
    const ledger: unknown = JSON.parse(readFileSync(ledgerFile(folder), 'utf8'));
    return ledger && typeof ledger === 'object' ? ledger as Ledger : {};
  } catch { return {}; }
}

/**
 * Replaces one checkout's pending rulings and drops those of checkouts that are gone. Removes the file when none are left.
 */
// shortcut: two checkouts writing in the same instant lose one write, which costs a second accept; lock the file if that shows up.
function writeRulings(folder: string, root: string, rulings: Rulings): void {
  const ledger = Object.fromEntries(Object.entries(readLedger(folder)).filter(([checkout]) => checkout !== root && existsSync(checkout)));
  if (Object.keys(rulings).length > 0) ledger[root] = rulings;
  if (Object.keys(ledger).length === 0) {
    rmSync(ledgerFile(folder), { force: true });
    return;
  }
  ensureDir(folder);
  replaceFileAtomically(ledgerFile(folder), JSON.stringify(ledger, null, 2) + '\n');
}

interface Shape {
  base: string;
  change: ShapeChange;
  /** Kinds whose added units need a ruling. */
  gated: string[];
  /** The key of each added unit of a gated kind, once. */
  needRuling: string[];
  /** This checkout's rulings for units in `needRuling`. */
  rulings: Rulings;
  /** Sets `rulings` in the project folder, and removes this checkout's stored rulings for units it no longer adds. */
  save(): void;
}

/** The checkout at the working directory, its project folder, and the unit kinds that apply to it. */
function checkout(): { root: string; folder: string; kinds: UnitKind[] } {
  const root = checkoutRoot();
  const location = locateProject();
  if (!root || !location) throw new Error('Not in a Git repository.');
  // The first accepted ruling creates the project folder. Project data that waits for `project-data migrate`
  // (findProjectRoot throws) or for `relink` stops the command here, so nothing is ever written beside it.
  const folder = findProjectRoot() ?? location.entry;
  const moved = orphanWarnings(location);
  if (moved.length > 0) throw new Error(moved.join('\n'));
  const plugin = findPluginRoot();
  if (!plugin) throw new Error(`Cannot read ${SHAPE_UNITS_PATH}: no plugin root found above ${import.meta.dirname}.`);
  return { root, folder, kinds: loadUnitKinds([join(plugin, SHAPE_UNITS_PATH), join(folder, SHAPE_UNITS_FILE)]) };
}

function shapeOf(ref?: string): Shape {
  const { root, folder, kinds } = checkout();
  // A repository with no commit yet is compared with the empty tree, which `git mktree` names on empty input.
  const base = ref ? git(root, ['merge-base', ref, 'HEAD'])?.trim() : git(root, ['rev-parse', '--verify', '-q', 'HEAD']) ? 'HEAD' : git(root, ['mktree'])?.trim();
  if (!base) throw new Error(ref ? `No merge base between ${ref} and HEAD.` : 'Cannot resolve HEAD.');
  const change = measure(root, kinds, base);
  const gated = [...new Set(kinds.filter(kind => kind.gate).map(kind => kind.kind))];
  const needRuling = [...new Set(change.added)].filter(key => gated.includes(kindOf(key)));
  const stored = readLedger(folder)[root] ?? {};
  const rulings = Object.fromEntries(needRuling.filter(key => stored[key]).map(key => [key, stored[key]]));
  // shortcut: a unit committed on one branch keeps its ruling until this checkout's next check or accept, so the same unit added on another branch before then passes; store the branch with the ruling if that shows up.
  const stale = Object.keys(stored).length > Object.keys(rulings).length;
  const shape: Shape = { base, change, gated, needRuling, rulings, save: () => writeRulings(folder, root, shape.rulings) };
  // A prune that cannot write must not stop the check: this run already ignores the stale rulings.
  if (stale) try { shape.save(); } catch { /* pruned on a later run */ }
  return shape;
}

const ACCEPT_USAGE = 'acstack shape accept "<unit>" --by reviewer|user --reason "<text>"';

function printReport(shape: Shape, ref?: string): void {
  const { change, rulings } = shape;
  const kinds = [...new Set([...change.added, ...change.removed].map(kindOf))];
  if (kinds.length === 0) {
    console.log(`No units added or removed against ${ref ?? 'HEAD'}.`);
    return;
  }
  console.log(`Units added and removed against ${ref ?? 'HEAD'}:\n`);
  for (const kind of kinds) {
    const count = (keys: string[]) => keys.filter(key => kindOf(key) === kind).length;
    console.log(`${kind}: +${count(change.added)} -${count(change.removed)}`);
    for (const total of change.areas.filter(area => area.kind === kind)) console.log(`  ${total.area}: ${total.before} to ${total.after}`);
  }
  if (shape.needRuling.length === 0) return;
  console.log(`\nAdded units that need a ruling before commit (${shape.gated.join(', ')}):\n`);
  for (const key of shape.needRuling) {
    const ruling = rulings[key];
    console.log(`  ${key}  ${ruling ? `accepted by ${ruling.by}: ${ruling.reason}` : 'no ruling'}`);
  }
}

/** `directory` as a path from the checkout root, '.' for the root. Throws when it is not a directory of the checkout. */
function scopeOf(root: string, directory: string): string {
  let scope: string | null = null;
  try {
    const real = realpathSync(directory);
    if (statSync(real).isDirectory()) scope = relative(root, real);
  } catch { /* reported below */ }
  if (scope === null || scope === '..' || scope.startsWith(`..${sep}`) || isAbsolute(scope)) throw new Error(`Not a directory of this checkout: ${directory}`);
  return scope.split(sep).join('/') || '.';
}

function printTotals(rows: ReadonlyMap<string, Record<string, number>>, kinds: readonly string[], scope: string): void {
  if (rows.size === 0) {
    console.log(`No units in ${scope}.`);
    return;
  }
  const sorted = [...rows].sort(([a], [b]) => Number(b === '.') - Number(a === '.') || a.localeCompare(b));
  const total = kinds.map(kind => sorted.reduce((sum, [, counts]) => sum + (counts[kind] ?? 0), 0));
  const table = [
    ['', ...kinds],
    ...sorted.map(([row, counts]) => [row, ...kinds.map(kind => String(counts[kind] ?? 0))]),
    ['total', ...total.map(String)],
  ];
  const width = (column: number) => Math.max(...table.map(line => line[column].length));
  console.log(`Units in ${scope}, one row per subdirectory ('.' is the directory itself and what sits directly in it):\n`);
  for (const line of table) console.log(line.map((cell, column) => column === 0 ? cell.padEnd(width(0)) : cell.padStart(width(column))).join('  ').trimEnd());
}

/** True when project.yaml switches the commit gate off. */
function gateOff(entry: string): boolean {
  const file = join(entry, PROJECT_FILE);
  if (!existsSync(file)) return false;
  const read = getProjectKey(file, 'workflow.shape_gate');
  return read.status === 'set' && read.value === false;
}

export function register(program: Command): void {
  const command = program.command('shape').description('Count the structural units (tables, endpoints, packages, directories, files) a change adds and removes')
    .option('--base <ref>', 'compare with the merge base of <ref> and HEAD, instead of HEAD')
    .action((options: { base?: string }) => {
      try { printReport(shapeOf(options.base), options.base); } catch (error) { fail((error as Error).message); }
    });

  command.command('check').description('Exit 1 while the uncommitted change adds a gated unit with no recorded ruling; exit 2 when it cannot tell')
    .action(() => {
      try {
        const location = locateProject();
        if (location && gateOff(location.entry)) return;
        const shape = shapeOf();
        const open = shape.needRuling.filter(key => !shape.rulings[key]);
        if (open.length === 0) return;
        console.log([
          `This change adds ${open.length === 1 ? 'a unit' : `${open.length} units`} with no recorded ruling:`,
          '',
          ...open.map(key => `  ${key}`),
          '',
          `Each new unit of these kinds needs a ruling: ${shape.gated.join(', ')}. Extend before you add, in orchestrator/AGENTS.md, lists the reasons that count.`,
          '',
          '- Put the behavior in a unit that already exists, or',
          '- Remove a leftover copy you made, and move or ignore a directory that does not belong in Git (ask before you delete a file you did not create), or',
          '- Have the reviewer or the user rule on each unit (/acstack:pre-commit-review), then record each one they accept:',
          `  ${ACCEPT_USAGE}`,
          '',
          'Record only a ruling the reviewer or the user gave.',
        ].join('\n'));
        process.exitCode = 1;
      } catch (error) {
        console.error(`acstack: shape check could not run: ${(error as Error).message}`);
        process.exitCode = 2;
      }
    });

  command.command('totals [directory]').description('Count the units a directory of the working tree holds: a row per subdirectory, a column per kind')
    .option('--units', 'also name each unit of a kind that needs a ruling when added')
    .action((directory: string | undefined, options: { units?: boolean }) => {
      try {
        const { root, kinds } = checkout();
        const scope = scopeOf(root, directory ?? '.');
        // The whole checkout is scanned whatever the directory, so a row holds the same counts in every table that shows it.
        const counts = unitsNow(root, kinds);
        const own = directoryKinds(kinds);
        printTotals(totals(counts, scope, own), [...new Set(kinds.map(kind => kind.kind))], scope);
        if (!options.units) return;
        const gated = [...new Set(kinds.filter(kind => kind.gate).map(kind => kind.kind))];
        const named = [...counts.keys()].filter(key => gated.includes(kindOf(key)) && rowOf(key, scope, own) !== null).sort();
        if (named.length === 0) return;
        console.log(`\nEach ${gated.join(', ')}:\n`);
        for (const key of named) console.log(`  ${key}${counts.get(key) === 1 ? '' : `  (${counts.get(key)})`}`);
      } catch (error) { fail((error as Error).message); }
    });

  command.command('accept <units...>').description('Record that the reviewer or the user accepted each added unit, with the reason')
    .addOption(new Option('--by <who>', 'who ruled').choices(['reviewer', 'user']).makeOptionMandatory())
    .requiredOption('--reason <text>', 'the reason they accepted')
    .action((units: string[], options: { by: string; reason: string }) => {
      try {
        const shape = shapeOf();
        const unknown = units.filter(unit => !shape.needRuling.includes(unit));
        if (unknown.length > 0) {
          fail(`Not an added unit that needs a ruling: ${unknown.join(', ')}`, shape.needRuling.length > 0 ? `Units that do: ${shape.needRuling.join(', ')}` : 'This change adds none.');
        }
        const ruling: Ruling = { by: options.by, reason: options.reason, at: new Date().toISOString() };
        for (const unit of units) shape.rulings[unit] = ruling;
        shape.save();
        for (const unit of units) console.log(`Recorded: ${unit} accepted by ${ruling.by}`);
      } catch (error) { fail((error as Error).message); }
    });
}
