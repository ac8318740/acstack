import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ACSTACK_DIR, LEGACY_ACSTACK_DIR, PROJECT_FILE, DOMAIN_MAP_FILE, MAPS_DIR, SPECS_DIR, CHANGES_DIR, ARCHIVE_DIR, DECISION_LOGS_DIR, PROJECTS_DIR, PROJECT_JSON_FILE, DECISIONS_DIR } from './constants.js';

const PLUGIN_MARKER = join('.claude-plugin', 'plugin.json');

/** The parts of `.acstack/` that live in the repository, read from the current worktree: decisions and the glossary. */
export const REPO_RECORDS: readonly string[] = [DECISIONS_DIR, 'CONTEXT.md'];

/**
 * Walk up from startDir, inclusive, for the nearest directory holding marker.
 *
 * The marker may be a nested path such as `.claude-plugin/plugin.json`, not
 * only a bare filename. Stops at the filesystem root and returns null when no
 * ancestor matches.
 */
export function findUp(startDir: string, marker: string, folders = ['']): string | null {
  let dir = resolve(startDir);
  while (true) {
    for (const folder of folders) {
      if (existsSync(join(dir, folder, marker))) return join(dir, folder);
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Recognize pre-.acstack project records without mistaking an authored acstack source directory for metadata. */
export function hasLegacyProjectData(root: string): boolean {
  const legacy = join(root, LEGACY_ACSTACK_DIR);
  if (!lstatSync(legacy, { throwIfNoEntry: false })?.isDirectory()) return false;
  // Keep known record links recognizable when another checkout moves first.
  return [PROJECT_FILE, DOMAIN_MAP_FILE].some(name => {
    const entry = lstatSync(join(legacy, name), { throwIfNoEntry: false });
    return entry?.isFile() || entry?.isSymbolicLink();
  }) || ['alignment-packs', 'design-reviews', MAPS_DIR, SPECS_DIR, CHANGES_DIR, ARCHIVE_DIR, DECISION_LOGS_DIR].some(name => {
    const entry = lstatSync(join(legacy, name), { throwIfNoEntry: false });
    return entry?.isDirectory() || entry?.isSymbolicLink();
  });
}

/** Project data exists but cannot be used until the user runs the command the message names. */
export class ProjectDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectDataError';
  }
}

const MIGRATE_ADVICE = 'Stop review servers and agents, back up the project, then run `acstack project-data migrate` from the repository.';
export const LEGACY_MESSAGE = `Legacy ACStack project data found. ${MIGRATE_ADVICE}`;

/** Git's untrimmed stdout, or null when it fails; `check` throws with Git's stderr instead. */
export function git(cwd: string, args: string[], check: true): string;
export function git(cwd: string, args: string[], check?: false): string | null;
export function git(cwd: string, args: string[], check = false): string | null {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
  if (result.status === 0) return result.stdout;
  if (check) throw new Error(`git ${args.join(' ')} failed: ${result.stderr?.trim() ?? result.error?.message}`);
  return null;
}

/** The top of the checkout holding `from`, or null outside Git. */
export function checkoutRoot(from: string = process.cwd()): string | null {
  return git(from, ['rev-parse', '--show-toplevel'])?.trim() || null;
}

/** Where one repository's project data is looked up; every worktree of the repo gets the same answer. */
export interface ProjectLocation {
  /** `<main checkout folder name>-<6 hex of sha256(real shared git folder)>` */
  key: string;
  /** The real path of the shared git folder. */
  commonDir: string;
  /** The main checkout; for a bare repository, the bare folder itself. */
  main: string;
  /** True for a bare repository, whose main checkout holds no files. */
  bare: boolean;
  /** `<ACSTACK_HOME>/projects/<key>`, a real folder. */
  entry: string;
}

/** Locate the project entry for the repository holding `from`, or null outside Git. */
export function locateProject(from: string = process.cwd(), projects: string = PROJECTS_DIR): ProjectLocation | null {
  const common = git(from, ['rev-parse', '--path-format=absolute', '--git-common-dir'])?.trim();
  if (!common) return null;
  // .native corrects letter case on macOS and Windows, so `cd ~/Code` and `cd ~/code` share a key.
  const commonDir = realpathSync.native(common);
  const { main, bare } = mainCheckout(commonDir, from);
  const key = `${basename(main)}-${createHash('sha256').update(commonDir).digest('hex').slice(0, 6)}`;
  return { key, commonDir, main, bare, entry: join(projects, key) };
}

/** A normal repo's checkout is the parent of `.git`; submodules and separate git folders name theirs in core.worktree. */
function mainCheckout(commonDir: string, from: string): { main: string; bare: boolean } {
  if (basename(commonDir) === '.git') return { main: dirname(commonDir), bare: false };
  const worktree = git(commonDir, ['config', 'core.worktree'])?.trim();
  if (worktree) return { main: realpathSync.native(resolve(commonDir, worktree)), bare: false };
  if (git(commonDir, ['rev-parse', '--is-bare-repository'])?.trim() === 'true') return { main: commonDir, bare: true };
  return { main: realpathSync.native(checkoutRoot(from) ?? from), bare: false };
}

/** The parts of a checkout's `.acstack/` that belong in the project folder: everything except the repository records and, in a home directory kept in Git, the machine-wide CLI links. */
export function legacyParts(root: string): string[] {
  const dir = join(root, ACSTACK_DIR);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const names = readdirSync(dir).filter(name => !REPO_RECORDS.includes(name));
  if (!names.includes('bin') || !existsSync(homedir()) || realpathSync(root) !== realpathSync(homedir())) return names;
  return names.filter(name => name !== 'bin');
}

/** A sibling entry for the same folder name whose recorded repository no longer exists. */
export function findOrphans(location: ProjectLocation): string[] {
  const projects = dirname(location.entry);
  if (!existsSync(projects)) return [];
  const prefix = `${basename(location.main)}-`;
  return readdirSync(projects).filter(name => name.startsWith(prefix) && /^[0-9a-f]{6}$/.test(name.slice(prefix.length)) && name !== location.key)
    .map(name => join(projects, name))
    .filter(path => {
      if (lstatSync(path).isSymbolicLink()) return false;
      const recorded = recordedCommonDir(path);
      return recorded !== null && !existsSync(recorded);
    });
}

/** Warnings naming each entry this repository could take over with `relink`. */
export function orphanWarnings(location: ProjectLocation): string[] {
  if (lstatSync(location.entry, { throwIfNoEntry: false })) return [];
  return findOrphans(location).map(orphan => `${orphan} belonged to a repository that is no longer there. If that was this repository before it moved, run \`acstack project-data relink ${basename(orphan)}\`.`);
}

export function recordedCommonDir(folder: string): string | null {
  try { return (JSON.parse(readFileSync(join(folder, PROJECT_JSON_FILE), 'utf8')) as { commonDir?: unknown }).commonDir as string ?? null; }
  catch { return null; }
}

/** Record a global-mode folder's shared git folder, so a moved repo can be relinked. */
export function recordProject(location: ProjectLocation): void {
  writeFileSync(join(location.entry, PROJECT_JSON_FILE), JSON.stringify({ commonDir: location.commonDir }, null, 2) + '\n');
}

/**
 * Find this repository's project folder: the real path every project file
 * except the repository records is joined onto, or null when the repo has no
 * ACStack data yet or `from` is not in a Git repository.
 *
 * Throws, naming `acstack project-data migrate`, on a tracked-mode link, or when
 * no project folder exists yet and a checkout `.acstack/` holds more than the
 * repository records. An existing project folder wins: stray repository data
 * then only warns (see legacyWarnings). A possible orphan is only a warning (see orphanWarnings): it may belong to
 * another repository with the same folder name, or sit on an unmounted drive.
 */
export function findProjectRoot(from: string = process.cwd()): string | null {
  const location = locateProject(from);
  if (!location) return null;
  const entry = lstatSync(location.entry, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink()) throw new ProjectDataError(`${location.entry} is a link left by tracked mode, which ACStack no longer supports. ${MIGRATE_ADVICE}`);
  if (entry) {
    // Setup only creates the folder; record the repo here so a later move can be relinked.
    if (!existsSync(join(location.entry, PROJECT_JSON_FILE))) recordProject(location);
    return realpathSync(location.entry);
  }
  if (hasLegacyData(location, from)) throw new ProjectDataError(LEGACY_MESSAGE);
  return null;
}

/** Legacy data in the main checkout or this worktree: a `.acstack/` holding more than the repository records, or the older `acstack/` layout. */
export function hasLegacyData(location: ProjectLocation, from: string = process.cwd()): boolean {
  return legacyRoots(location, from).length > 0;
}

/** The checkouts, among the main one and the one holding `from`, that hold legacy data. */
export function legacyRoots(location: ProjectLocation, from: string = process.cwd()): string[] {
  const top = checkoutRoot(from);
  return [...new Set([location.main, ...(top ? [top] : [])])].filter(root => legacyParts(root).length > 0 || hasLegacyProjectData(root));
}

/**
 * Find the plugin root: the directory holding .claude-plugin/plugin.json.
 *
 * CLAUDE_PLUGIN_ROOT wins when it is set and the directory it names really
 * holds the marker. A stale variable falls back to walking up, so a wrong
 * environment cannot break the CLI.
 *
 * The default start is the running CLI file rather than the user's project
 * root, because the files looked for here ship with the plugin. That resolves
 * for the installed package (manifest at its root) and a checkout (manifest
 * under plugin/), because Node resolves the
 * ~/.acstack/bin/acstack symlink before setting import.meta.dirname.
 */
export function findPluginRoot(startDir: string = import.meta.dirname): string | null {
  const fromEnv = process.env.CLAUDE_PLUGIN_ROOT;
  if (fromEnv && existsSync(join(fromEnv, PLUGIN_MARKER))) return resolve(fromEnv);
  return findUp(startDir, PLUGIN_MARKER, ['', 'plugin']);
}
