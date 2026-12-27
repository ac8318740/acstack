// `acstack teardown plan` shows what can be removed and prints the command that
// removes it. `acstack teardown apply` repeats every check and removes only what
// still matches the plan. Each approved item carries its own token, so the plan
// needs no saved state and one stale item never holds back the rest.
import { Command } from 'commander';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { git } from '../lib/project.js';
import { fail } from '../lib/utils.js';
import { holdings, inspect, isIntegration, listWorktrees, openRepo, readLinks, snapshot, staleBranches, type Checkout, type Repo } from '../teardown/checkout.js';
import { core, herdr, inside, liveness, real, type Liveness } from '../teardown/liveness.js';

// What precedes a branch name in an item: the local branch, or its copy on origin.
const HERE = 'branch:';
const ORIGIN = 'origin:';

const quote = (word: string) => /^[\w@%+=:,./~-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** Disk space of `paths` in KB. */
function kilobytes(paths: string[]): number {
  if (paths.length === 0) return 0;
  const { stdout } = spawnSync('du', ['-sk', '--', ...paths], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return stdout.split('\n').reduce((sum, line) => sum + (parseInt(line, 10) || 0), 0);
}

const size = (kb: number) => kb < 1024 ? `${kb} KB` : kb < 1024 ** 2 ? `${Math.round(kb / 1024)} MB` : `${(kb / 1024 ** 2).toFixed(1)} GB`;

/** The checkouts a plan covers: the named ones, all of them, or the one this command runs in. */
function select(repo: Repo, names: string[], all: boolean) {
  if (all) return repo.worktrees;
  if (names.length === 0) {
    const here = real(process.cwd());
    // The innermost match: a checkout can sit inside another.
    const current = repo.worktrees.filter(w => inside(here, w.path)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!current) fail('This is the main checkout, which always stays.', 'Name a worktree, or pass --all.');
    return [current];
  }
  return names.map(name => {
    const matches = repo.worktrees.filter(w => w.path === real(resolve(name)) || basename(w.path) === name || w.branch === name);
    if (matches.length === 1) return matches[0];
    return fail(matches.length ? `${name} matches ${matches.map(w => w.path).join(' and ')}. Pass the path.` : `No worktree is named ${name}.`);
  });
}

function branchFate(repo: Repo, { worktree: { branch }, remote }: Checkout): string {
  if (!branch) return 'no branch';
  if (isIntegration(repo, branch)) return `keeps branch ${branch}`;
  return `deletes branch ${branch}${remote ? ' here and on origin' : ''}`;
}

function plan(names: string[], { all = false, elsewhere }: { all?: boolean; elsewhere: string[] }): void {
  const repo = openRepo(process.cwd(), elsewhere);
  const live = snapshot(repo);
  const selected = select(repo, names, all);
  const links = readLinks(repo);
  const checkouts = selected.map(worktree => inspect(repo, worktree, live, links));
  const branches = all ? staleBranches(repo, 'here') : [];
  const copies = branches.length ? staleBranches(repo, 'origin', branches.map(b => b.branch)) : [];

  const name = ({ worktree: { path } }: Checkout) => repo.worktrees.filter(w => basename(w.path) === basename(path)).length > 1 ? path : basename(path);
  const lost = (c: Checkout) => c.losses.map(({ path, why }) => `    ${relative(c.worktree.path, path)} (${why}, ${size(kilobytes([path].filter(p => existsSync(p))))})`);
  const tally = (c: Checkout) => (['uncommitted', 'ignored'] as const).map(why => ({ why, count: c.losses.filter(l => l.why === why).length }))
    .filter(({ count }) => count).map(({ why, count }) => `${count} ${why} path${count === 1 ? '' : 's'}`).join(' and ');
  const extras = (c: Checkout) => [
    ...(c.usage?.current ? ['    this session works here: its tools stop working after the removal, so it goes last'] : []),
    ...(c.usage?.background.length ? [`    this session started: ${c.usage.background.join(', ')}; removal takes their folder`] : []),
    ...(c.rebuildable.length ? [`    includes ${size(kilobytes(c.rebuildable))} of build output that a command regenerates`] : []),
    ...c.notes.map(note => `    ${note}`),
  ];
  const section = (title: string, rows: string[]) => { if (rows.length) console.log(`${title}\n${rows.join('\n')}\n`); };

  const ready = checkouts.filter(c => c.blockers.length === 0 && c.losses.length === 0);
  const decide = checkouts.filter(c => c.blockers.length === 0 && c.losses.length > 0);
  const stays = checkouts.filter(c => c.blockers.length > 0);
  section('Can go:', ready.flatMap(c => [`  ${name(c)}: ${c.merged}; ${branchFate(repo, c)}`, ...extras(c)]));
  // A sweep names the exceptions; planning one checkout lists what it would lose.
  section('Can go only if these may be lost:', decide.flatMap(c => all
    ? [`  ${name(c)}: ${tally(c)}`]
    : [`  ${name(c)}: ${c.merged}; ${branchFate(repo, c)}`, ...lost(c), ...extras(c)]));
  section('Stays:', stays.flatMap(c => [`  ${name(c)}: ${c.blockers.join('; ')}${c.losses.length ? `; ${tally(c)}` : ''}`]));
  const listed = (title: string, some: typeof branches) => section(title, some.length ? [`  ${some.map(b => b.branch).join(', ')}`] : []);
  listed('Merged branches without a checkout:', branches);
  listed('Also on origin, where others may still use them:', copies);
  // Only an unused checkout can be cleaned, so only those are offered.
  const cleanable = stays.filter(c => c.usage && !c.usage.others.length && !c.usage.background.length).map(c => ({ c, kb: kilobytes(c.rebuildable) })).filter(({ kb }) => kb > 100 * 1024);
  section('Build output that can be cleaned in checkouts that stay:', cleanable.map(({ c, kb }) => `  ${name(c)}: ${size(kb)}: ${c.rebuildable.map(path => `--clean ${quote(path)}`).join(' ')}`));
  if (all) {
    section('Could not be checked, so merged branches may be missing here:', [...repo.failures].map(failure => `  ${failure}`));
    if (checkouts.length + branches.length === 0) console.log('Nothing to clean up was found.');
  }
  const unplaced = live instanceof Error ? [] : live.unplaced;
  section('The system hides where these work, so they keep every checkout:', unplaced.map(u => `  ${u.label}: if the user confirms it works elsewhere, plan again with --elsewhere ${u.id}`));

  const confirmed = elsewhere.map(id => `--elsewhere ${quote(id)}`);
  const command = (specs: string[], flags: string[] = []) => `  ~/.claude/acstack/bin/acstack teardown apply ${[...specs.map(quote), ...flags, ...confirmed].join(' ')}`;
  const spec = (c: Checkout) => `${c.worktree.path}@${c.token}`;
  const refs = (prefix: string, some: typeof branches) => some.map(b => `${prefix}${b.branch}@${b.tip.slice(0, 12)}`);
  const safe = [...ready.map(spec), ...refs(HERE, branches)];
  if (safe.length) console.log(`After approval, run from ${repo.main}:\n${command(safe)}`);
  if (all) {
    if (copies.length) console.log(`To delete the copies on origin too, only those the user approves by name:\n${command(refs(ORIGIN, copies))}`);
    if (decide.length) console.log('To see what one would lose, plan it by name.');
    return;
  }
  for (const c of decide) {
    const paths = c.losses.length > 10 ? [c.worktree.path] : c.losses.map(({ path }) => path);
    console.log(`Only after the user agrees to lose every path listed for ${name(c)}:\n${command([spec(c)], paths.map(path => `--lose ${quote(path)}`))}`);
  }
}

/** Moves this session's herdr pane to the main checkout's workspace, because removing a workspace closes its panes. */
function moveOut(repo: Repo, pane: string): void {
  const target = liveness(repo).mainWorkspace
    ?? herdr<{ workspace: { workspace_id: string } }>(['workspace', 'create', '--cwd', repo.main, '--label', basename(repo.main), '--no-focus'])?.workspace.workspace_id;
  if (!target || !herdr(['pane', 'move', pane, '--new-tab', '--workspace', target, '--focus'])) throw new Error('herdr stopped before it could move this session out');
}

// The parts of Herdr App's saved layout that a move touches. A layout node is a terminal or holds more nodes.
interface LayoutNode { content?: { terminal?: string }; children?: LayoutNode[] }
interface Space { id: string; name: string; folder: string; tabs: Array<{ root: LayoutNode }> }

const terminalsIn = (node: LayoutNode): string[] => [node.content?.terminal ?? [], (node.children ?? []).flatMap(terminalsIn)].flat();

/**
 * Moves this session's tab in Herdr App from the space of the `removed`
 * checkout to the main checkout's, so no space is left for a folder that is gone. Returns the space's name, or null
 * when there is nothing to move. `tabs` is from before the removal.
 */
function joinMainSpace(repo: Repo, removed: string, tabs: Liveness['tabs']): string | null {
  const own = tabs.find(t => t.own)?.address;
  if (!own) return null;
  const { value, version } = core<{ value: { spaces?: Space[] } | null; version: number }>('doc.get', { name: 'herdr-app' });
  const spaces = value?.spaces ?? [];
  const from = spaces.find(s => s.tabs.some(t => terminalsIn(t.root).includes(own)));
  if (!from) return null;
  // The App places a space by its first terminal, unless someone named it.
  const place = ({ name, folder, tabs: held }: Space) => {
    const first = held.flatMap(t => terminalsIn(t.root)).at(0);
    // The checkout is gone, so only the folder above it still resolves.
    return (name ? undefined : tabs.find(t => t.address === first)?.folder) ?? (existsSync(folder) ? real(folder) : folder && join(real(dirname(folder)), basename(folder)));
  };
  // A space for anything else keeps its tab.
  if (!inside(place(from), removed)) return null;
  const isMain = (space: Space) => inside(place(space), repo.main) && !repo.worktrees.some(w => inside(place(space), w.path));
  let to = spaces.find(isMain);
  // Named, because the App would call an unnamed space after the removed folder.
  if (!to) spaces.push(to = { id: `sp${randomBytes(16).toString('hex')}`, name: basename(repo.main), folder: repo.main, tabs: [] });
  const tab = from.tabs.find(t => terminalsIn(t.root).includes(own))!;
  from.tabs = from.tabs.filter(t => t !== tab);
  to.tabs.push(tab);
  // The version makes Core refuse this write if the App saved a newer layout meanwhile.
  core('doc.set', { name: 'herdr-app', version, value: { ...value, spaces: spaces.filter(s => s !== from || s.tabs.length) } });
  // The App does not follow this label, but a handoff opens its tab in the space it names.
  core('terminal.label', { terminal: own, labels: { 'herdr.space': to.id } });
  return to.name || basename(repo.main);
}

function remove(repo: Repo, checkout: Checkout): void {
  const { worktree: { path }, usage, losses } = checkout;
  // Without --force, Git refuses a tree that turned dirty after the last check. It also refuses any tree with submodules.
  const force = losses.some(l => l.why === 'uncommitted') || /^160000 /m.test(git(path, ['ls-files', '-s'], true)) ? ['--force'] : [];
  if (usage?.ownPane) moveOut(repo, usage.ownPane);
  // The last look before the removal. The pull request check can take seconds, and a pane can open meanwhile.
  const { others, ownPane, workspace } = liveness(repo).usage(path);
  if (ownPane) throw new Error('herdr did not move this session out');
  if (others.length) throw new Error(`in use by ${others.join(', ')}`);
  if (holdings(repo, checkout).token !== checkout.token) throw new Error('changed during the last check; run the plan again');
  if (workspace) herdr(['worktree', 'remove', '--workspace', workspace, ...force], 600_000); // a big checkout takes a while
  else git(repo.main, ['worktree', 'remove', ...force, path], true);
  if (existsSync(path) || listWorktrees(repo.main).some(w => w.path === path)) throw new Error('the checkout is still there after its removal');
}

/** Deletes a local branch at exactly the commit proven merged. */
function deleteHere(repo: Repo, branch: string, tip: string): void {
  // `branch -d` refuses squash merges and trusts an unmerged upstream, so the proof decides and the tip must still match it.
  if (git(repo.main, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])?.trim() !== tip) throw new Error(`branch ${branch} moved, so it was kept`);
  git(repo.main, ['branch', '-D', '--', branch], true);
}

/** Deletes a branch on origin, unless someone pushed to it since the proof. */
function deleteOnOrigin(repo: Repo, branch: string, tip: string): void {
  try {
    git(repo.main, ['push', '--quiet', `--force-with-lease=refs/heads/${branch}:${tip}`, 'origin', `:refs/heads/${branch}`], true);
  } catch (error) {
    throw new Error(`branch ${branch} is still on origin; to retry, apply ${ORIGIN}${branch}@${tip.slice(0, 12)}: ${(error as Error).message}`, { cause: error });
  }
}

function apply(specs: string[], { lose, clean, elsewhere }: { lose: string[]; clean: string[]; elsewhere: string[] }): void {
  if (specs.length + clean.length === 0) fail('Nothing to do.', 'Run `acstack teardown plan` and pass what it prints.');
  const repo = openRepo(process.cwd(), elsewhere);
  const [approved, outputs] = [lose, clean].map(paths => paths.map(path => resolve(path)));
  // This command may run in the checkout it removes.
  process.chdir(repo.main);
  const wanted = specs.map(spec => ({ target: spec.slice(0, spec.lastIndexOf('@')), token: spec.slice(spec.lastIndexOf('@') + 1) }));
  let failed = false;
  const attempt = (what: string, action: () => string) => {
    try { console.log(`${what}: ${action()}`); } catch (error) {
      failed = true;
      console.log(`${what}: KEPT OR UNFINISHED: ${(error as Error).message}`);
    }
  };
  const find = (path: string) => {
    const worktree = listWorktrees(repo.main).slice(1).find(w => w.path === path);
    if (!worktree) throw new Error('no such worktree');
    return inspect(repo, worktree, snapshot(repo), readLinks(repo));
  };

  const live = snapshot(repo);
  const isCurrent = (path: string) => !(live instanceof Error) && live.usage(path).current;
  const isBranch = (target: string) => target.startsWith(HERE) || target.startsWith(ORIGIN);
  const checkouts = wanted.filter(w => !isBranch(w.target));
  const removal = ({ target, token }: { target: string; token: string }) => attempt(target, () => {
    const checkout = find(target);
    if (checkout.blockers.length) throw new Error(checkout.blockers.join('; '));
    // A listed path approves only itself: a moved submodule says nothing about the files in it. Any other folder approves what it holds.
    const isListed = (path: string) => checkout.losses.some(l => l.path === path);
    const unapproved = checkout.losses.filter(({ path }) => !approved.some(p => p === path || (!isListed(p) && inside(path, p))));
    if (unapproved.length) throw new Error(`exists only here and was not approved: ${unapproved.map(l => l.path).join(', ')}`);
    if (checkout.token !== token) throw new Error('changed since the plan; run the plan again');
    remove(repo, checkout);
    const { branch, head } = checkout.worktree;
    const took = checkout.usage?.background.length ? `, along with the folder of ${checkout.usage.background.join(', ')}` : '';
    if (!branch) return `removed${took}`;
    if (isIntegration(repo, branch)) return `removed${took}, kept branch ${branch}`;
    try {
      deleteHere(repo, branch, head);
      if (checkout.remote) deleteOnOrigin(repo, branch, checkout.remote);
    } catch (error) {
      throw new Error(`the checkout is removed, but ${(error as Error).message}`, { cause: error });
    }
    return `removed${took}, deleted branch ${branch}${checkout.remote ? ' here and on origin' : ''}`;
  });

  checkouts.filter(w => !isCurrent(w.target)).forEach(removal);
  for (const path of outputs) attempt(path, () => {
    const home = listWorktrees(repo.main).slice(1).filter(w => inside(path, w.path)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!home) throw new Error('not in a worktree of this repository');
    const { rebuildable } = find(home.path);
    if (!rebuildable.includes(path)) throw new Error('not proven rebuildable');
    const link = readLinks(repo).find(l => !inside(l.link, path) && !inside(l.link, home.path) && inside(l.target, path));
    if (link) throw new Error(`needed by ${link.link}`);
    const kb = kilobytes([path]);
    // The last look: the checks above can take seconds.
    const { others, background } = liveness(repo).usage(home.path);
    if (others.length + background.length) throw new Error(`cannot clean while in use by ${[...others, ...background].join(', ')}`);
    rmSync(path, { recursive: true });
    return `cleaned, ${size(kb)}`;
  });
  for (const { target, token } of wanted.filter(w => isBranch(w.target))) attempt(target, () => {
    const [where, remove, branch] = target.startsWith(HERE)
      ? ['here', deleteHere, target.slice(HERE.length)] as const
      : ['origin', deleteOnOrigin, target.slice(ORIGIN.length)] as const;
    const stale = staleBranches(repo, where, [branch]).at(0);
    if (!stale) throw new Error('not a merged branch without a checkout');
    if (stale.tip.slice(0, 12) !== token) throw new Error('changed since the plan; run the plan again');
    remove(repo, branch, stale.tip);
    return 'deleted';
  });
  // Last, because this session's tools may stop working once its folder is gone.
  const own = checkouts.filter(w => isCurrent(w.target));
  own.forEach(removal);
  const gone = own.find(w => !existsSync(w.target));
  if (gone) {
    try {
      const space = live instanceof Error ? null : joinMainSpace(repo, gone.target, live.tabs);
      if (space) console.log(`Moved this tab to the ${space} space in Herdr App.`);
    } catch (error) {
      console.log(`Could not finish moving this tab in Herdr App: ${(error as Error).message}`);
    }
    console.log(`This session keeps running without its folder, so close it when you are done. To keep working, start from ${repo.main}.`);
  }
  if (failed) process.exitCode = 1;
}

export function register(program: Command): void {
  const teardown = program.command('teardown').description('Remove finished worktrees and their merged branches');
  const guarded = <A extends unknown[]>(action: (...args: A) => void) => (...args: A) => {
    try { action(...args); } catch (error) { fail((error as Error).message); }
  };
  const collect = (value: string, all: string[]) => [...all, value];
  const elsewhere = ['--elsewhere <id>', 'a hidden program that the user confirmed works outside these checkouts (repeatable)', collect, [] as string[]] as const;
  teardown.command('plan')
    .description('Show what can go, what stays, and why; removes nothing')
    .argument('[worktrees...]', 'names, branches, or paths (default: the current worktree)')
    .option('--all', 'every worktree, plus merged branches without one')
    .option(...elsewhere)
    .action(guarded(plan));
  teardown.command('apply')
    .description('Check again, then remove what still matches the approved plan')
    .argument('[items...]', 'the <item>@<token> values the plan printed')
    .option('--lose <path>', 'a listed path that the user agreed to lose, or a folder above listed paths for all of them (repeatable)', collect, [])
    .option('--clean <path>', 'build output to delete in a checkout that stays (repeatable)', collect, [])
    .option(...elsewhere)
    .action(guarded(apply));
}
