// What removing a checkout would lose, and what stands in the way. Read-only,
// apart from the fetch in `openRepo`.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { git } from '../lib/project.js';
import { inside, liveness, real, type Liveness, type Usage } from './liveness.js';

export interface Worktree { path: string; head: string; branch: string | null; locked: string | null; missing: boolean }

export interface Repo {
  main: string;
  /** Programs the user said work outside these checkouts, though the system hides where. */
  elsewhere: string[];
  /** Every worktree but the main checkout. */
  worktrees: Worktree[];
  /** Remote branches that count as shipped, such as `origin/dev`. */
  integration: string[];
  /** Why no branch can be proven merged, when the fetch failed. */
  fetchError: string | null;
  /** Merge checks that could not run, so a sweep never passes their silence off as a result. */
  failures: Set<string>;
}

export interface Link { link: string; target: string }

/** Something that exists nowhere else. */
interface Loss { path: string; why: 'uncommitted' | 'ignored' }

export interface Checkout {
  worktree: Worktree;
  usage: Usage | null;
  /** Reasons the checkout stays, whatever the user approves. */
  blockers: string[];
  /** The checkout and its checked-out submodules. */
  trees: string[];
  losses: Loss[];
  /** Ignored paths a command regenerates. */
  rebuildable: string[];
  /** How the branch shipped, such as `merged into origin/dev`. Null when it is not proven. */
  merged: string | null;
  /** The commit of `origin/<branch>`, when that is merged too and may be deleted. */
  remote: string | null;
  notes: string[];
  /** Changes whenever anything a removal would destroy changes. */
  token: string;
}

const lines = (text: string | null) => (text ?? '').split('\n').filter(Boolean);
const entries = (text: string) => text.split('\0').filter(Boolean);
const message = (error: unknown) => (error as Error).message.split('\n')[0];

export function listWorktrees(cwd: string): Worktree[] {
  return git(cwd, ['worktree', 'list', '--porcelain', '-z'], true).split('\0\0').filter(Boolean).map(record => {
    const fields = new Map(record.split('\0').map(line => [line.split(' ')[0], line.slice(line.indexOf(' ') + 1)]));
    const path = fields.get('worktree')!;
    return {
      path: real(path),
      head: fields.get('HEAD') ?? '',
      branch: fields.get('branch')?.replace('refs/heads/', '') ?? null,
      locked: fields.has('locked') ? fields.get('locked')!.replace(/^locked$/, 'no reason given') : null,
      missing: !existsSync(path),
    };
  });
}

/** The repository holding `cwd`, with origin freshly fetched. */
export function openRepo(cwd: string, elsewhere: string[]): Repo {
  const [main, ...worktrees] = listWorktrees(cwd);
  const fetched = spawnSync('git', ['fetch', 'origin', '--prune', '--quiet'], { cwd: main.path, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const names = ['origin/dev', 'origin/main', 'origin/master', git(main.path, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.trim() ?? ''];
  const fetchError = fetched.status === 0 ? null : `git fetch origin failed: ${lines(fetched.stderr)[0] ?? 'no reason given'}`;
  return {
    main: main.path,
    elsewhere,
    worktrees,
    integration: [...new Set(names)].filter(name => name && git(main.path, ['rev-parse', '--verify', '--quiet', `refs/remotes/${name}`])),
    fetchError,
    failures: new Set(fetchError ? [fetchError] : []),
  };
}

/** Every symlink in every checkout, for finding what depends on a folder about to go. */
export const readLinks = (repo: Repo): Link[] => [repo.main, ...repo.worktrees.map(w => w.path)].filter(path => existsSync(path)).flatMap(symlinks);

function symlinks(root: string): Link[] {
  const found = spawnSync('find', [root, '-name', '.git', '-prune', '-o', '-type', 'l', '-print0'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  // An unreadable folder makes find exit 1 and still print the rest.
  if (found.error) throw new Error(`could not list the symlinks of ${root}: ${found.error.message}`);
  return entries(found.stdout).flatMap(link => {
    try { return [{ link, target: real(resolve(dirname(link), readlinkSync(link))) }]; } catch { return []; }
  });
}

/** The branch name without its remote. */
const short = (ref: string) => ref.slice(ref.indexOf('/') + 1);

export const isIntegration = (repo: Repo, branch: string) => repo.integration.some(ref => short(ref) === branch);

/** How `commit` shipped, or why that is not proven. */
function shipped(repo: Repo, commit: string, branch: string | null): { proof: string } | { reason: string } {
  if (repo.fetchError) return { reason: repo.fetchError };
  const contains = (tip: string) => spawnSync('git', ['merge-base', '--is-ancestor', commit, tip], { cwd: repo.main }).status === 0;
  const ref = repo.integration.find(contains);
  if (ref) {
    // On an integration branch's own line of commits, a new branch looks the same as a fast-forwarded one.
    const source = repo.integration.find(name => lines(git(repo.main, ['rev-list', '--first-parent', name])).includes(commit));
    return { proof: `merged into ${ref}${source ? `, or just created from ${source}` : ''}` };
  }
  if (repo.integration.length === 0) return { reason: 'not proven merged: origin has no dev, main, master, or default branch' };
  const ahead = lines(git(repo.main, ['rev-list', commit, '--not', ...repo.integration])).length;
  const unmerged = `not merged: ${ahead} commit${ahead === 1 ? '' : 's'} not in ${repo.integration.join(' or ')}`;
  if (!branch) return { reason: unmerged };
  // A squash or rebase merge leaves the tip unreachable, so ask for the pull request that carried exactly these commits.
  const asked = spawnSync('gh', ['pr', 'list', '--head', branch, '--state', 'merged', '--json', 'number,headRefOid,baseRefName'], { cwd: repo.main, encoding: 'utf8', timeout: 30_000 });
  if (asked.status !== 0) {
    const failure = `the pull request check failed: ${lines(asked.stderr)[0] ?? asked.error?.message ?? 'gh gave no reason'}`;
    repo.failures.add(failure);
    return { reason: `${unmerged}, and ${failure}` };
  }
  const merged = (JSON.parse(asked.stdout) as Array<{ number: number; headRefOid: string; baseRefName: string }>).filter(pr => isIntegration(repo, pr.baseRefName));
  const pr = merged.find(({ headRefOid }) => headRefOid === commit || contains(headRefOid));
  if (pr) return { proof: `merged in PR #${pr.number}` };
  return { reason: merged.length ? `${unmerged}; PR #${merged[0].number} merged without them` : unmerged };
}

const CACHES = /^(__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.DS_Store|.*\.pyc|.*\.tsbuildinfo)$/;
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];

/** A Git repository inside build output, such as a linked package someone works on, is not build output. */
function holdsRepository(path: string): boolean {
  const found = spawnSync('find', [path, '-name', '.git', '-print'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return found.status !== 0 || found.stdout !== '';
}

/** Whether a tracked file proves that a command regenerates the ignored `path`. Anything unproven is data to keep. */
function isRebuildable(tree: string, path: string, tracked: ReadonlySet<string>): boolean {
  const name = basename(path);
  const beside = (file: string) => relative(tree, join(dirname(path), file));
  if (relative(tree, path).split('/').some(part => CACHES.test(part))) return true;
  if (name === 'target') return tracked.has(beside('Cargo.toml'));
  if (name === 'providers' && basename(dirname(path)) === '.terraform') return tracked.has(relative(tree, join(dirname(path), '..', '.terraform.lock.hcl')));
  if (name === 'node_modules') {
    for (let dir = dirname(path); inside(dir, tree); dir = dirname(dir)) if (LOCKFILES.some(file => tracked.has(relative(tree, join(dir, file))))) return true;
    return false;
  }
  if (!['.next', 'dist', 'build'].includes(name) || !tracked.has(beside('package.json'))) return false;
  const manifest = readFileSync(join(dirname(path), 'package.json'), 'utf8');
  if (name === '.next') return /"next"\s*:/.test(manifest);
  // The manifest has to name the folder as a path. The word alone matches every "build" script.
  return new RegExp(`["\\s=/]${name}/|\\./${name}\\b|[[,]\\s*"${name}"`).test(manifest);
}

/** Every file under `path`, itself included when it is one. Never follows a symlink. */
function walk(path: string): string[] {
  if (!lstatSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap(name => walk(join(path, name)));
}

/** Changes on any edit to the file's content, mode, or link target. */
function stamp(path: string): string {
  const s = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return s ? `${path}:${s.ino}:${s.size}:${s.ctimeNs}` : `${path}:gone`;
}

function sameFile(a: string, b: string): boolean {
  const [x, y] = [a, b].map(path => lstatSync(path, { throwIfNoEntry: false }));
  return Boolean(x?.isFile() && y?.isFile() && x.size === y.size) && readFileSync(a).equals(readFileSync(b));
}

/** Files Git was told to stop checking (`skip-worktree`, `assume-unchanged`) that differ from the index. */
function hiddenEdits(tree: string): string[] {
  return entries(git(tree, ['ls-files', '-v', '-z'], true)).filter(line => /^[a-zS] /.test(line)).map(line => line.slice(2)).filter(file => {
    if (!existsSync(join(tree, file))) return false; // left out by a sparse checkout
    return git(tree, ['hash-object', '--', file])?.trim() !== git(tree, ['rev-parse', `:./${file}`])?.trim();
  });
}

/** What one Git tree, the checkout or a submodule in it, holds that Git does not. `twin` is the same tree in the main checkout. */
function contents(tree: string, twin: string): { losses: Loss[]; rebuildable: string[] } {
  const status = entries(git(tree, ['status', '--porcelain', '-z', '-uall', '--no-renames', '--ignore-submodules=all'], true)).map(line => line.slice(3).replace(/\/$/, ''));
  // A submodule moved to another commit. `status` leaves submodules out, because each one is read as a tree of its own.
  const pointers = entries(git(tree, ['diff', '--raw', '-z', '--no-renames', '--ignore-submodules=dirty', 'HEAD'], true));
  const moved = pointers.filter((_, i) => i % 2 === 1 && /^:(160000 |\d{6} 160000 )/.test(pointers[i - 1]));
  const losses: Loss[] = [...new Set([...status, ...moved, ...hiddenEdits(tree)])].map(file => ({ path: join(tree, file), why: 'uncommitted' }));
  const tracked = new Set(entries(git(tree, ['ls-files', '-z'], true)));
  const ignored = entries(git(tree, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], true))
    .map(file => join(tree, file).replace(/\/$/, ''))
    // `.terraform` mixes provider downloads with state.
    .flatMap(path => basename(path) === '.terraform' && lstatSync(path).isDirectory() ? readdirSync(path).map(name => join(path, name)) : [path]);
  const rebuildable: string[] = [];
  for (const path of ignored) {
    // Removal deletes a link and never its target.
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
    if (isRebuildable(tree, path, tracked) && !holdsRepository(path)) rebuildable.push(path);
    else if (!walk(path).every(file => sameFile(file, join(twin, relative(tree, file))))) losses.push({ path, why: 'ignored' });
  }
  return { losses, rebuildable };
}

/** The checked-out submodules, however deep. */
const submodules = (root: string) => lines(git(root, ['submodule', 'foreach', '--quiet', '--recursive', 'pwd -P'], true));

/** The submodule repositories stored under `modules`, however deep. They outlive `git submodule deinit`. */
function storedRepositories(modules: string): string[] {
  if (!existsSync(modules)) return [];
  return readdirSync(modules, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(({ name }) => {
    const path = join(modules, name);
    // A submodule's name can hold slashes, so a folder without a HEAD only leads to one.
    return existsSync(join(path, 'HEAD')) ? [path, ...storedRepositories(join(path, 'modules'))] : storedRepositories(path);
  });
}

const IN_PROGRESS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];

/** Everything a removal decision rests on, read now. A check that fails becomes a blocker for this checkout only. */
export function inspect(repo: Repo, worktree: Worktree, live: Liveness | Error, links: Link[]): Checkout {
  const root = worktree.path;
  const result: Checkout = { worktree, usage: null, blockers: [], trees: [root], losses: [], rebuildable: [], merged: null, remote: null, notes: [], token: '' };
  const { blockers, notes, trees } = result;
  const attempt = (check: () => void) => { try { check(); } catch (error) { blockers.push(message(error)); } };
  if (worktree.missing) {
    blockers.push('its folder is already gone; `git worktree prune` clears the record');
    return result;
  }

  if (live instanceof Error) blockers.push(`cannot tell who is using it: ${live.message}`);
  else {
    result.usage = live.usage(root);
    if (result.usage.others.length) blockers.push(`in use by ${result.usage.others.join(', ')}`);
  }
  if (worktree.locked !== null) blockers.push(`locked: ${worktree.locked}`);

  attempt(() => {
    const nested = [repo.main, ...repo.worktrees.map(w => w.path)].filter(path => path !== root && inside(path, root));
    if (nested.length) blockers.push(`holds another checkout: ${nested.join(', ')}`);
    const needs = links.filter(({ link, target }) => !inside(link, root) && inside(target, root));
    if (needs.length) blockers.push(`needed by ${needs[0].link}${needs.length > 1 ? ` and ${needs.length - 1} more links` : ''}`);
    const gitDir = git(root, ['rev-parse', '--absolute-git-dir'], true).trim();
    const operation = IN_PROGRESS.find(name => existsSync(join(gitDir, name)));
    if (operation) blockers.push(`a Git operation is unfinished (${operation})`);
  });
  attempt(() => {
    trees.push(...submodules(root));
    const modules = join(git(root, ['rev-parse', '--absolute-git-dir'], true).trim(), 'modules');
    const repositories = new Map(storedRepositories(modules).map(path => [real(path), relative(modules, path)]));
    // An old submodule can keep its repository in its own folder.
    for (const sub of trees.slice(1)) {
      const path = real(git(sub, ['rev-parse', '--absolute-git-dir'], true).trim());
      if (!repositories.has(path)) repositories.set(path, relative(root, sub));
    }
    for (const [path, name] of repositories) {
      // A submodule's repository goes with the checkout, so commits and stashes only it has are lost.
      const stash = git(path, ['rev-parse', '--verify', '--quiet', 'refs/stash']) ? ['refs/stash'] : [];
      const unique = lines(git(path, ['rev-list', 'HEAD', '--branches', ...stash, '--not', '--remotes'], true)).length;
      const outside = listWorktrees(path).slice(1).filter(w => !inside(w.path, root) && (!w.missing || w.locked !== null));
      if (outside.length) blockers.push(`submodule ${name} has its own worktree at ${outside.map(w => w.path).join(', ')}`);
      if (unique) blockers.push(`submodule ${name} has ${unique} unpushed commit${unique === 1 ? '' : 's'}`);
    }
  });
  attempt(() => {
    const answer = shipped(repo, worktree.head, worktree.branch);
    if ('reason' in answer) blockers.push(answer.reason);
    else result.merged = answer.proof;
    result.remote = result.merged && worktree.branch ? mergedRemote(repo, worktree.branch, notes) : null;
  });

  // After the pull request check, which can take seconds: an edit made meanwhile has to count.
  attempt(() => Object.assign(result, holdings(repo, result)));
  return result;
}

/** What the checkout holds at this moment, and the token that stands for it. */
export function holdings(repo: Repo, { worktree, trees, remote, notes }: Checkout): Pick<Checkout, 'losses' | 'rebuildable' | 'token'> {
  const found = trees.map(tree => contents(tree, join(repo.main, relative(worktree.path, tree))));
  const [losses, rebuildable] = [found.flatMap(f => f.losses), found.flatMap(f => f.rebuildable)];
  const index = trees.map(tree => git(tree, ['ls-files', '-s'], true));
  const files = losses.flatMap(({ path }) => lstatSync(path, { throwIfNoEntry: false }) ? walk(path) : [path]).map(stamp);
  const facts = [worktree.path, git(worktree.path, ['rev-parse', 'HEAD'], true), worktree.branch, remote, trees, index, losses, files, rebuildable, notes];
  return { losses, rebuildable, token: createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 12) };
}

/** The commit of `origin/<branch>` when it may be deleted. Its commits can differ from the local branch's, so it needs its own proof. */
function mergedRemote(repo: Repo, branch: string, notes: string[]): string | null {
  const tip = git(repo.main, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`])?.trim();
  if (!tip || isIntegration(repo, branch)) return null;
  const answer = shipped(repo, tip, branch);
  if ('proof' in answer) return tip;
  notes.push(`origin/${branch} stays: ${answer.reason}`);
  return null;
}

/** Shipped branches that no checkout uses, here or on origin; `only` limits the search to these names. */
export function staleBranches(repo: Repo, where: 'here' | 'origin', only?: string[]): Array<{ branch: string; tip: string }> {
  const [refs, strip] = where === 'here' ? ['refs/heads', 2] : ['refs/remotes/origin', 3];
  const used = [...repo.worktrees.map(w => w.branch), git(repo.main, ['symbolic-ref', '--short', 'HEAD'])?.trim()];
  return lines(git(repo.main, ['for-each-ref', `--format=%(objectname) %(refname:lstrip=${strip})`, refs], true))
    .map(line => ({ tip: line.slice(0, line.indexOf(' ')), branch: line.slice(line.indexOf(' ') + 1) }))
    .filter(({ branch, tip }) => (!only || only.includes(branch)) && !used.includes(branch) && !isIntegration(repo, branch) && 'proof' in shipped(repo, tip, branch));
}

export function snapshot(repo: Repo): Liveness | Error {
  try { return liveness(repo); } catch (error) { return error as Error; }
}
