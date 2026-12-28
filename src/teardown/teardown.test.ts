// Runs the built CLI against real Git repositories and real processes. Only the
// terminal hosts and `gh` are fakes; tests/test-teardown-live.sh uses real hosts.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLI_BIN } from '../test-project.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const NOT_RUNNING = '{"error":{"code":"server_not_running","message":"no herdr server is running"}}';
let dir: string, bin: string, main: string;
let running: ChildProcess[] = [];
let orphans: number[] = [];

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const realPs = execFileSync('sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).trim();
const branches = () => git(main, 'branch', '--format=%(refname:short)').split('\n');
const remoteBranches = () => git(join(dir, 'origin.git'), 'branch', '--format=%(refname:short)').split('\n');

/** Puts an executable called `name` first on PATH. */
function fake(name: string, body: string): string {
  const path = join(bin, name);
  writeFileSync(path, `#!/bin/bash\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const env = () => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_ID: '', HERDR_ENV: '' });

function teardown(args: string[], cwd = main) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI_BIN, 'teardown', ...args], { cwd, encoding: 'utf8', env: env() });
  return { status, out: stdout + stderr };
}

/** Runs a script in `cwd` whose process is named like an agent's, so it stands in for this session. */
const asAgent = (body: string, cwd: string) => spawnSync(fake('claude', body), { cwd, encoding: 'utf8', env: env() }).stdout;
const CLI = `"${process.execPath}" "${CLI_BIN}" teardown`;

/** The words after `teardown apply` in the plan's last command. */
const approve = (out: string) => out.split('\n').filter(l => l.includes('teardown apply')).at(-1)!.trim().split(' ').slice(3);

/** A `gh` that says the branch's commits were squash-merged, and runs `then` each time it is asked. */
const squashed = (path: string, then = '') =>
  fake('gh', `${then}\necho '[{"number":7,"headRefOid":"${git(path, 'rev-parse', 'HEAD')}","baseRefName":"dev"}]'`);

/** Starts a process that nothing links to this session, like a program in another tab. Its parent exits. */
function orphan(cwd: string): number {
  const pid = Number(execFileSync('bash', ['-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { cwd, encoding: 'utf8' }));
  orphans.push(pid);
  return pid;
}

/** A checkout on its own pushed branch; merged into dev unless told otherwise. */
function worktree(name: string, { merged = true } = {}): string {
  const path = join(dir, 'trees', name);
  git(main, 'worktree', 'add', '-q', '-b', `feat/${name}`, path, 'dev');
  writeFileSync(join(path, `${name}.txt`), name);
  git(path, 'add', '.');
  git(path, 'commit', '-qm', name);
  git(path, 'push', '-q', 'origin', `feat/${name}`);
  if (merged) {
    git(main, 'merge', '-q', '--no-ff', '--no-edit', `feat/${name}`);
    git(main, 'push', '-q', 'origin', 'dev');
  }
  return path;
}

async function start(command: string, args: string[], cwd: string): Promise<number> {
  const child = spawn(command, args, { cwd, stdio: 'ignore' });
  running.push(child);
  await new Promise((ok, no) => child.once('spawn', ok).once('error', no));
  return child.pid!;
}

/** Runs a process called `name`, as a server would be. Its script is its own file, because a test can replace the command on PATH before this one is read. */
function startServer(name: string): Promise<number> {
  mkdirSync(join(dir, 'servers'), { recursive: true });
  const path = join(dir, 'servers', name);
  writeFileSync(path, '#!/bin/bash\nsleep 300; true\n');
  chmodSync(path, 0o755);
  return start(path, [], dir);
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'teardown-')));
  bin = join(dir, 'bin');
  main = join(dir, 'repo');
  mkdirSync(bin);
  writeFileSync(join(dir, 'gitconfig'), '[user]\nname = t\nemail = t@example.com\n[protocol "file"]\nallow = always\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(dir, 'gitconfig'));
  git(dir, 'init', '-q', '--bare', '-b', 'dev', 'origin.git');
  git(dir, 'init', '-q', '-b', 'dev', 'repo');
  writeFileSync(join(main, '.gitignore'), 'node_modules/\n.env\ndata/\n.terraform/\n');
  writeFileSync(join(main, 'package-lock.json'), '{}');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'init');
  git(main, 'remote', 'add', 'origin', join(dir, 'origin.git'));
  git(main, 'push', '-q', 'origin', 'dev');
  fake('gh', 'echo "[]"');
  fake('herdr', `echo '${NOT_RUNNING}' >&2; exit 1`);
  fake('herdr-core', `echo '{"terminals":[]}'`);
  fake('docker', 'exit 0');
  // Another program on this machine that hides its folder would keep every checkout, so only the ones a test lists in `shown` count.
  fake('ps-here', `shown=" $(cat "${dir}/shown" 2>/dev/null | tr '\\n' ' ')"
  "${realPs}" "$@" | while read -r pid rest; do
    if [ ! -d /proc/self ] || [ -e "/proc/$pid/cwd" ] || [[ "$shown" == *" $pid "* ]]; then printf '%s %s\\n' "$pid" "$rest"; fi
  done`);
  fake('ps', 'ps-here "$@"');
});

afterEach(() => {
  running.forEach(child => child.kill('SIGKILL'));
  orphans.forEach(pid => process.kill(pid, 'SIGKILL'));
  running = [];
  orphans = [];
  vi.unstubAllEnvs();
});

describe('plain git', () => {
  it('removes a merged checkout and its branch here and on origin', () => {
    const path = worktree('done');
    const plan = teardown(['plan', 'done']);
    expect(plan.out).toContain('Can go:\n  done: merged into origin/dev; deletes branch feat/done here and on origin');
    expect(existsSync(path)).toBe(true);
    const applied = teardown(['apply', ...approve(plan.out)]);
    expect(applied).toMatchObject({ status: 0 });
    expect(existsSync(path)).toBe(false);
    expect(branches()).toEqual(['dev']);
    expect(remoteBranches()).toEqual(['dev']);
  });

  it('defaults to the checkout it runs in, and warns that the session loses its folder', () => {
    const path = worktree('here');
    worktree('unrelated');
    const out = asAgent(`${CLI} plan; true`, path);
    expect(out).toContain('here: merged');
    expect(out).toContain('this session works here');
    expect(out).not.toContain('unrelated');
    expect(asAgent(`${CLI} apply ${approve(out).join(' ')}; true`, path)).toContain(`start from ${main}`);
    expect(existsSync(path)).toBe(false);
  });

  it('refuses to plan the main checkout', () => {
    expect(teardown(['plan'])).toMatchObject({ status: 1 });
  });

  it('keeps unmerged work', () => {
    worktree('open', { merged: false });
    const { out } = teardown(['plan', 'open']);
    expect(out).toMatch(/Stays:\n {2}open: not merged: 1 commit not in origin\/dev/);
    expect(out).not.toContain('teardown apply');
  });

  it('accepts a squash merge only for exactly the commits the pull request carried', () => {
    const path = worktree('squash', { merged: false });
    squashed(path);
    expect(teardown(['plan', 'squash']).out).toContain('squash: merged in PR #7');
    git(path, 'commit', '-q', '--allow-empty', '-m', 'later');
    expect(teardown(['plan', 'squash']).out).toContain('PR #7 merged without them');
  });

  it('proves nothing merged when the fetch fails', () => {
    worktree('done');
    git(main, 'remote', 'set-url', 'origin', join(dir, 'gone.git'));
    expect(teardown(['plan', 'done']).out).toMatch(/Stays:\n {2}done: git fetch origin failed/);
  });

  it('keeps a remote branch that has commits nobody merged', () => {
    const path = worktree('shared');
    git(path, 'checkout', '-q', '--detach');
    git(path, 'commit', '-q', '--allow-empty', '-m', 'from a colleague');
    git(path, 'push', '-q', 'origin', 'HEAD:feat/shared');
    git(path, 'checkout', '-q', 'feat/shared');
    const { out } = teardown(['plan', 'shared']);
    expect(out).toContain('origin/feat/shared stays');
    teardown(['apply', ...approve(out)]);
    expect(branches()).toEqual(['dev']);
    expect(remoteBranches()).toContain('feat/shared');
  });

  it('keeps a locked checkout and one with an unfinished merge', () => {
    git(main, 'worktree', 'lock', '--reason', 'on a USB drive', worktree('locked'));
    const merging = worktree('merging');
    writeFileSync(join(git(merging, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), git(main, 'rev-parse', 'dev'));
    const { out } = teardown(['plan', 'locked', 'merging']);
    expect(out).toContain('locked: on a USB drive');
    expect(out).toContain('unfinished (MERGE_HEAD)');
  });
});

describe('data that exists nowhere else', () => {
  it('names dirty and ignored paths, and removes them only when each is approved', () => {
    const path = worktree('dirty');
    writeFileSync(join(path, 'notes.md'), 'x');
    writeFileSync(join(path, '.env'), 'KEY=1');
    const { out } = teardown(['plan', 'dirty']);
    expect(out).toContain('Can go only if these may be lost:');
    expect(out).toContain('notes.md (uncommitted');
    expect(out).toContain('.env (ignored');
    const [spec] = approve(out);
    const partial = teardown(['apply', spec, '--lose', join(path, 'notes.md')]);
    expect(partial.status).toBe(1);
    expect(partial.out).toContain(`not approved: ${join(path, '.env')}`);
    expect(existsSync(path)).toBe(true);
    expect(teardown(['apply', ...approve(out)])).toMatchObject({ status: 0 });
    expect(existsSync(path)).toBe(false);
  });

  it('ignores rebuildable output and copies of what the main checkout has', () => {
    const path = worktree('built');
    mkdirSync(join(path, 'node_modules/x'), { recursive: true });
    writeFileSync(join(path, 'node_modules/x/index.js'), '');
    for (const root of [main, path]) writeFileSync(join(root, '.env'), 'SAME=1');
    expect(teardown(['plan', 'built']).out).toContain('Can go:\n  built:');
  });

  it('separates Terraform state from its provider downloads', () => {
    const path = worktree('infra');
    writeFileSync(join(path, '.terraform.lock.hcl'), '');
    git(path, 'add', '.');
    mkdirSync(join(path, '.terraform/providers'), { recursive: true });
    writeFileSync(join(path, '.terraform/providers/p'), '');
    writeFileSync(join(path, '.terraform/terraform.tfstate'), '{}');
    const { out } = teardown(['plan', 'infra']);
    expect(out).toContain('.terraform/terraform.tfstate (ignored');
    expect(out).not.toContain('providers');
  });

  it('sees an edit that Git was told to stop checking', () => {
    const path = worktree('hidden');
    git(path, 'update-index', '--skip-worktree', 'hidden.txt');
    writeFileSync(join(path, 'hidden.txt'), 'local');
    expect(teardown(['plan', 'hidden']).out).toContain('hidden.txt (uncommitted');
  });

  it('keeps a checkout whose submodule has unpushed commits, and lists its uncommitted files', () => {
    git(dir, 'init', '-q', '-b', 'dev', 'lib');
    git(join(dir, 'lib'), 'commit', '-q', '--allow-empty', '-m', 'lib');
    git(main, 'submodule', '--quiet', 'add', join(dir, 'lib'), 'lib');
    git(main, 'commit', '-qm', 'lib');
    const path = worktree('sub');
    git(path, 'submodule', '--quiet', 'update', '--init');
    writeFileSync(join(path, 'lib/new.txt'), 'x');
    const dirty = teardown(['plan', 'sub']).out;
    expect(dirty).toContain('lib/new.txt (uncommitted');
    git(join(path, 'lib'), 'add', '.');
    git(join(path, 'lib'), 'commit', '-qm', 'only here');
    expect(teardown(['plan', 'sub']).out).toContain('submodule lib has 1 unpushed commit');
    const applied = teardown(['apply', ...approve(dirty)]);
    expect(applied.status).toBe(1);
    expect(existsSync(path)).toBe(true);
  });

  it('keeps a checkout whose submodule holds a stash, or commits left behind by deinit', () => {
    for (const name of ['lib', 'other']) {
      git(dir, 'init', '-q', '-b', 'dev', name);
      writeFileSync(join(dir, name, 'f'), '');
      git(join(dir, name), 'add', '.');
      git(join(dir, name), 'commit', '-qm', name);
      git(main, 'submodule', '--quiet', 'add', join(dir, name), name);
    }
    git(main, 'commit', '-qm', 'submodules');
    const path = worktree('sub');
    git(path, 'submodule', '--quiet', 'update', '--init');
    writeFileSync(join(path, 'lib/f'), 'x');
    git(join(path, 'lib'), 'stash', '-q');
    expect(teardown(['plan', 'sub']).out).toMatch(/submodule lib has \d unpushed commit/);
    git(join(path, 'lib'), 'stash', 'drop', '-q');
    expect(teardown(['plan', 'sub']).out).toContain('Can go:');
    git(join(path, 'lib'), 'commit', '-q', '--allow-empty', '-m', 'only here');
    git(path, 'submodule', '--quiet', 'deinit', '-f', 'lib');
    expect(teardown(['plan', 'sub']).out).toContain('submodule lib has 1 unpushed commit');
  });

  it('keeps a checkout whose submodule has a worktree elsewhere, and names a moved submodule', () => {
    git(dir, 'init', '-q', '-b', 'dev', 'lib');
    for (const message of ['one', 'two']) git(join(dir, 'lib'), 'commit', '-q', '--allow-empty', '-m', message);
    git(main, 'submodule', '--quiet', 'add', join(dir, 'lib'), 'lib');
    git(main, 'commit', '-qm', 'lib');
    const path = worktree('sub');
    git(path, 'submodule', '--quiet', 'update', '--init');
    git(join(path, 'lib'), 'checkout', '-q', 'HEAD~1');
    expect(teardown(['plan', 'sub']).out).toContain('    lib (uncommitted');
    git(path, 'add', 'lib');
    writeFileSync(join(path, 'lib/notes.md'), 'x');
    const { out } = teardown(['plan', 'sub']);
    expect(out).toContain('    lib (uncommitted');
    expect(teardown(['apply', approve(out)[0], '--lose', join(path, 'lib')]).out).toContain(`not approved: ${join(path, 'lib/notes.md')}`);
    git(join(path, 'lib'), 'worktree', 'add', '-q', '--detach', join(dir, 'lib-tree'));
    expect(teardown(['plan', 'sub']).out).toContain(`submodule lib has its own worktree at ${join(dir, 'lib-tree')}`);
  });

  it('keeps a checkout that holds another one, and a repository inside build output', () => {
    const path = worktree('outer');
    git(main, 'worktree', 'add', '-q', '-b', 'feat/inner', join(path, 'data/inner'), 'dev');
    expect(teardown(['plan', 'outer']).out).toContain('holds another checkout');
    const built = worktree('linked');
    mkdirSync(join(built, 'node_modules'));
    git(join(built, 'node_modules'), 'init', '-q', 'pkg');
    expect(teardown(['plan', 'linked']).out).toContain('node_modules (ignored');
  });

  it('keeps a checkout that another one links into', () => {
    const path = worktree('source');
    symlinkSync(join(path, 'source.txt'), join(worktree('user'), 'link'));
    expect(teardown(['plan', 'source']).out).toContain('needed by');
  });
});

describe('changes between the plan and the removal', () => {
  it('keeps the changed checkout and still removes the independent one', () => {
    const [changed, stable] = [worktree('changed'), worktree('stable')];
    const items = approve(teardown(['plan', 'changed', 'stable']).out);
    writeFileSync(join(changed, 'new.txt'), 'x');
    const { status, out } = teardown(['apply', ...items]);
    expect(status).toBe(1);
    expect(out).toContain('KEPT OR UNFINISHED');
    expect(existsSync(join(changed, 'new.txt'))).toBe(true);
    expect(existsSync(stable)).toBe(false);
  });

  it('refuses when an approved file has new content', () => {
    const path = worktree('edited');
    writeFileSync(join(path, 'notes.md'), 'one');
    const items = approve(teardown(['plan', 'edited']).out);
    writeFileSync(join(path, 'notes.md'), 'two');
    expect(teardown(['apply', ...items]).out).toContain('changed since the plan');
    expect(readFileSync(join(path, 'notes.md'), 'utf8')).toBe('two');
  });

  it('refuses when someone opens it meanwhile', async () => {
    const path = worktree('reopened');
    const items = approve(teardown(['plan', 'reopened']).out);
    await start('sleep', ['300'], path);
    expect(teardown(['apply', ...items]).out).toContain('in use by');
    expect(existsSync(path)).toBe(true);
  });

  it('looks for users once more after the slow pull request check', () => {
    const path = worktree('late', { merged: false });
    squashed(path);
    const items = approve(teardown(['plan', 'late']).out);
    squashed(path, `cd "${path}"; sleep 300 >/dev/null 2>&1 & echo $! > "${dir}/pid"`);
    const { out } = teardown(['apply', ...items]);
    orphans.push(Number(readFileSync(join(dir, 'pid'), 'utf8')));
    expect(out).toContain('in use by sleep');
    expect(existsSync(path)).toBe(true);
  });

  it('keeps a file written during the last check, even an ignored one', () => {
    const path = worktree('writing');
    const items = approve(teardown(['plan', 'writing']).out);
    // Apply lists the panes to order the work, to inspect, and right before the removal.
    fake('herdr', `[ "$1" = pane ] && echo >> "${dir}/calls"
      [ "$(wc -l < "${dir}/calls")" -eq 3 ] && echo KEY=1 > "${path}/.env"
      echo '${NOT_RUNNING}' >&2; exit 1`);
    expect(teardown(['apply', ...items]).out).toContain('changed during the last check');
    expect(existsSync(join(path, '.env'))).toBe(true);
  });

  it('keeps a branch on origin that someone pushed to after the proof, and says how to retry', () => {
    const path = worktree('pushed', { merged: false });
    squashed(path);
    const items = approve(teardown(['plan', 'pushed']).out);
    const newer = git(path, 'commit-tree', '-p', 'HEAD', '-m', 'newer', 'HEAD^{tree}');
    git(path, 'push', '-q', 'origin', `${newer}:refs/heads/spare`);
    squashed(path, `git -C "${join(dir, 'origin.git')}" update-ref refs/heads/feat/pushed ${newer}`);
    const { status, out } = teardown(['apply', ...items]);
    expect(status).toBe(1);
    expect(out).toContain('still on origin; to retry, apply origin:feat/pushed@');
    expect(git(join(dir, 'origin.git'), 'rev-parse', 'feat/pushed')).toBe(newer);
  });

  it('keeps everything when a terminal host stops answering', () => {
    const path = worktree('quiet');
    const items = approve(teardown(['plan', 'quiet']).out);
    fake('herdr', 'echo timeout >&2; exit 1');
    expect(teardown(['apply', ...items]).out).toContain('cannot tell who is using it: herdr did not answer: timeout');
    expect(existsSync(path)).toBe(true);
  });
});

describe('who is using a checkout', () => {
  it('names a process that works there, or was started from there', async () => {
    const [cwd, program] = [worktree('cwd'), worktree('program')];
    await start('sleep', ['300'], cwd);
    writeFileSync(join(program, 'serve.sh'), 'sleep 300; true');
    await start('bash', [join(program, 'serve.sh')], dir);
    const { out } = teardown(['plan', 'cwd', 'program']);
    expect(out).toMatch(/cwd: in use by sleep \(pid \d+\)/);
    expect(out).toMatch(/program: in use by bash \(pid \d+\)/);
  });

  it('tells what this session started from another agent it started', () => {
    const path = worktree('mine');
    // A script's process is named after its file, so these stand in for agents.
    const helper = fake('codex', 'sleep 300; true');
    const background = asAgent(`sleep 300 & ${CLI} plan; kill $!`, path);
    expect(background).toContain('Can go:\n  mine:');
    expect(background).toMatch(/this session started: .*sleep/);
    // The helper works elsewhere, but its tool works here.
    fake('codex', `cd /; (cd "${path}"; exec sleep 300) & wait`);
    expect(asAgent(`"${helper}" & sleep 0.5; ${CLI} plan; pkill -P $!; kill $!`, path)).toMatch(/mine: in use by sleep \(pid \d+\), started by this session/);
    fake('codex', 'sleep 300; true');
    expect(asAgent(`"${helper}" & ${CLI} plan; pkill -P $!; kill $!`, path)).toMatch(/mine: in use by .*codex \(pid \d+\), started by this session/);
  });
});

describe('programs that are hard to place', () => {
  it('never claims a stranger as its own when the session has no terminal', () => {
    const path = worktree('headless');
    const pid = orphan(path);
    const { stdout } = spawnSync('setsid', ['--wait', fake('claude', `${CLI} plan; true`)], { cwd: path, encoding: 'utf8', env: env() });
    expect(stdout).toContain(`headless: in use by sleep (pid ${pid})`);
  });

  it.skipIf(process.platform !== 'linux' || process.getuid?.() === 0)('keeps every checkout while an agent hides its folder, until the user places it', async () => {
    const path = worktree('hidden');
    // PR_SET_NAME 15 and PR_SET_DUMPABLE 4 make a stand-in agent whose folder is hidden, with another below it.
    const pid = await start('python3', ['-c', `import ctypes, os, time
c = ctypes.CDLL(None); c.prctl(15, b"codex"); c.prctl(4, 0)
child = os.fork()
if child:
  with open(${JSON.stringify(join(dir, 'shown.new'))}, "w") as f: f.write(f"{os.getpid()}\\n{child}\\n")
  os.rename(${JSON.stringify(join(dir, 'shown.new'))}, ${JSON.stringify(join(dir, 'shown'))})
time.sleep(300)`], path);
    await vi.waitFor(() => expect(existsSync(join(dir, 'shown'))).toBe(true), 10_000);
    const child = Number(readFileSync(join(dir, 'shown'), 'utf8').split('\n')[1]);
    orphans.push(child);
    const { out } = teardown(['plan', 'hidden']);
    expect(out).toContain(`hidden: in use by possibly codex (pid ${pid})`);
    expect(out).toContain(`--elsewhere ${pid}`);
    // Placing the parent says nothing about its child.
    expect(teardown(['plan', 'hidden', '--elsewhere', String(pid)]).out).toContain(`hidden: in use by possibly codex (pid ${child})`);
    const items = approve(teardown(['plan', 'hidden', '--elsewhere', String(pid), '--elsewhere', String(child)]).out);
    expect(items).toContain('--elsewhere');
    expect(teardown(['apply', items[0]]).out).toContain('possibly codex');
    expect(teardown(['apply', ...items])).toMatchObject({ status: 0 });
  });

  it.skipIf(process.platform !== 'linux')('never claims what the server that started a headless agent runs', () => {
    const path = worktree('served');
    const agent = fake('claude', `${CLI} plan; true`);
    const server = fake('server', `cd "${path}"; sleep 300 & setsid --wait "${agent}"; kill $!`);
    const { stdout } = spawnSync('script', ['-qec', server, '/dev/null'], { cwd: dir, encoding: 'utf8', env: env() });
    expect(stdout).toMatch(/served: in use by .*sleep/);
  });

  it('names a container that uses the checkout, and asks about a terminal that could', () => {
    const path = worktree('mounted');
    const docker = (mount: object, WorkingDir: string, tty: string) => fake('docker', `case "$1" in
      ps) echo c1 ;;
      inspect) echo '${JSON.stringify([{ Name: '/web', Mounts: [{ Type: 'bind', ...mount }], Config: { WorkingDir } }])}' ;;
      top) printf 'PID TTY\\n12 ${tty}\\n' ;;
    esac`);
    docker({ Source: path, Destination: '/w' }, '', '?');
    expect(teardown(['plan', 'mounted']).out).toContain('in use by container web\n');
    const parent = { Source: join(dir, 'trees'), Destination: '/t' };
    docker(parent, '/t/mounted', '?');
    expect(teardown(['plan', 'mounted']).out).toContain('in use by container web\n');
    docker(parent, '/', '?');
    expect(teardown(['plan', 'mounted']).out).toContain('Can go:');
    docker(parent, '/', 'pts/0');
    expect(teardown(['plan', 'mounted']).out).toContain('possibly container web, which has an open terminal');
    expect(teardown(['plan', 'mounted', '--elsewhere', 'web']).out).toContain('Can go:');
  });

  it('blocks while a Docker server runs but does not answer, or its command is missing', async () => {
    worktree('dark');
    await startServer('dockerd');
    fake('docker', 'echo "permission denied" >&2; exit 1');
    expect(teardown(['plan', 'dark']).out).toContain('possibly a Docker container');
    const tools = join(dir, 'tools');
    mkdirSync(tools);
    for (const tool of ['bash', 'sh', 'git', 'find', 'du', 'grep', 'gh', 'herdr', 'herdr-core', 'ps', 'ps-here', 'cat', 'tr']) {
      symlinkSync(execFileSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8', env: env() }).trim(), join(tools, tool));
    }
    const { stdout } = spawnSync(process.execPath, [CLI_BIN, 'teardown', 'plan', 'dark'], { cwd: main, encoding: 'utf8', env: { ...env(), PATH: tools } });
    expect(stdout).toContain('possibly a Docker container');
  });
});

describe('Herdr Core', () => {
  // The fakes need a running process named herdr-core, which is how the CLI knows a server is up.
  const core = async (terminals: Record<string, object>) => {
    fake('herdr-core', `case "$1" in
      ls) echo '${JSON.stringify({ terminals: Object.keys(terminals).map(address => ({ address })) })}' ;;
      get) case "$2" in ${Object.entries(terminals).map(([address, t]) => `${address}) echo '${JSON.stringify(t)}' ;;`).join(' ')} *) exit 3 ;; esac ;;
    esac`);
    await startServer('herdr-core');
  };

  it('names every tab that uses a checkout, even one that moved away', async () => {
    const path = worktree('tabs');
    const pid = orphan(path);
    await core({
      t1: { pid, cwd: dir, foreground: { name: 'pi', cwd: path }, status: { app: 'pi', state: 'working' } },
      t2: { pid: 1, cwd: path, foreground: { name: 'bash', cwd: dir }, status: null },
      t3: { pid: 1, cwd: dir, foreground: { name: 'bash', cwd: dir }, status: null },
    });
    expect(teardown(['plan', 'tabs']).out).toContain('in use by Herdr tab t1 (pi, working), Herdr tab t2 (bash)\n');
  });

  describe('with Herdr App', () => {
    const space = (id: string, folder: string, ...terminals: string[]) =>
      ({ id, name: '', folder, tabs: terminals.map(terminal => ({ id: `tb-${terminal}`, root: { children: [{ content: { terminal } }] } })) });
    const saved = () => (JSON.parse(readFileSync(join(dir, 'layout'), 'utf8')) as { params: { version: number; value: { spaces: Array<ReturnType<typeof space>> } } }).params;
    const layout = () => saved().value.spaces.map(s => [s.name, ...s.tabs.map(t => t.id)]);

    /** Removes the checkout `own` from inside, in tab t1, with this saved layout. t2 works in the main checkout. */
    const removeOwn = async (spaces: object[], set = `echo "$line" > "${dir}/layout"; echo '{"id":1,"result":{"version":8}}'`) => {
      const path = join(dir, 'trees/own');
      await startServer('herdr-core');
      fake('herdr-core', `case "$1 $2" in
        "ls "*) echo '{"terminals":[{"address":"t1"},{"address":"t2"}]}' ;;
        "get t1") echo '{"cwd":"${path}","pid":'$(cat "${dir}/shell")'}' ;;
        "get t2") echo '{"cwd":"${main}","pid":null}' ;;
        connect*) read -r line; case "$line" in
          *doc.get*) echo '${JSON.stringify({ id: 1, result: { version: 7, value: { spaces } } })}' ;;
          *doc.set*) ${set} ;;
          *terminal.label*) echo "$line" > "${dir}/label"; echo '{"id":1,"result":{}}' ;;
        esac ;;
      esac`);
      const out = asAgent(`echo $$ > "${dir}/shell"; ${CLI} plan > "${dir}/plan"
        ${CLI} apply $(grep 'teardown apply' "${dir}/plan" | cut -d' ' -f6-)`, path);
      expect(existsSync(path)).toBe(false);
      return out;
    };

    it("moves this session's tab to the main checkout's space, and drops the empty one", async () => {
      const path = worktree('own');
      const out = await removeOwn([space('sp1', path, 't1'), space('sp2', main, 't2'), space('sp3', '/', 't9')]);
      expect(out).toContain('Moved this tab to the repo space');
      expect(layout()).toEqual([['', 'tb-t2', 'tb-t1'], ['', 'tb-t9']]);
      expect(saved().version).toBe(7);
      expect(readFileSync(join(dir, 'label'), 'utf8')).toContain('"herdr.space":"sp2"');
    });

    it('opens a named space when the main checkout has none, and leaves other tabs where they are', async () => {
      await removeOwn([space('sp1', worktree('own'), 't1', 't9')]);
      expect(layout()).toEqual([['', 'tb-t9'], ['repo', 'tb-t1']]);
    });

    it('goes by the folder of a named space, even through a link', async () => {
      const path = worktree('own');
      symlinkSync(join(dir, 'trees'), join(dir, 'linked'));
      symlinkSync(main, join(dir, 'main-link'));
      await removeOwn([
        { ...space('sp1', join(dir, 'linked/own'), 't1'), name: 'feature' },
        { ...space('sp2', '', 't2'), name: 'notes' },
        { ...space('sp3', join(dir, 'main-link'), 't9'), name: 'home' },
      ]);
      expect(existsSync(path)).toBe(false);
      expect(layout()).toEqual([['notes', 'tb-t2'], ['home', 'tb-t9', 'tb-t1']]);
    });

    it('leaves a space alone that stands for something else', async () => {
      worktree('own');
      const out = await removeOwn([{ ...space('sp1', '/', 't1'), name: 'research' }, space('sp2', main, 't2')]);
      expect(out).not.toContain('Herdr App');
      expect(existsSync(join(dir, 'layout'))).toBe(false);
    });

    it('still removes the checkout when the App changed its layout meanwhile', async () => {
      const path = worktree('own');
      const out = await removeOwn([space('sp1', path, 't1'), space('sp2', main, 't2')], `echo '{"id":1,"error":{"message":"document is at version 8"}}'`);
      expect(out).toContain('Could not finish moving this tab in Herdr App: Herdr Core did not answer: document is at version 8');
    });
  });

  it('works while legacy herdr is installed but stopped, in a folder that herdr created', async () => {
    await core({});
    const path = join(dir, '.herdr/worktrees/repo/inherited');
    git(main, 'worktree', 'add', '-q', '-b', 'feat/inherited', path, 'dev');
    expect(teardown(['apply', ...approve(teardown(['plan', 'inherited']).out)])).toMatchObject({ status: 0 });
    expect(existsSync(path)).toBe(false);
  });

  it('blocks when the running server fails', async () => {
    worktree('blind');
    await core({});
    fake('herdr-core', 'echo "connection refused" >&2; exit 1');
    expect(teardown(['plan', 'blind']).out).toContain('cannot tell who is using it: Herdr Core did not answer: connection refused');
  });

  it('never starts a server, and blocks a session whose own server is out of sight', () => {
    worktree('alone');
    fake('ps', 'ps-here "$@" | grep -v herdr-core');
    fake('herdr-core', `touch "${dir}/asked"; echo '{"terminals":[]}'`);
    expect(teardown(['plan', 'alone']).out).toContain('Can go:');
    expect(existsSync(join(dir, 'asked'))).toBe(false);
    const { stdout } = spawnSync(process.execPath, [CLI_BIN, 'teardown', 'plan', 'alone'], { cwd: main, encoding: 'utf8', env: { ...env(), HC_TERMINAL_ID: 'x' } });
    expect(stdout).toContain('Herdr Core hosts this session, but its server is not visible');
  });
});

describe('legacy herdr', () => {
  /** A herdr with the checkout open in workspace w2, whose only pane runs `pid`. Commands that change anything are logged. */
  const herdr = (path: string, pid: number | string) => fake('herdr', `
    ok() { echo "{\\"result\\":$1}"; }
    moved() { [ -e "${dir}/moved" ]; }
    case "$1 $2" in
      "pane list") moved && w=w1 || w=w2; ok "{\\"panes\\":[{\\"pane_id\\":\\"$w:p1\\",\\"workspace_id\\":\\"$w\\",\\"cwd\\":\\"${path}\\"}]}" ;;
      "pane process-info") ok "{\\"process_info\\":{\\"shell_pid\\":${pid},\\"foreground_processes\\":[{\\"name\\":\\"bash\\"}]}}" ;;
      "worktree list") moved && w=null || w='"w2"'; ok "{\\"worktrees\\":[{\\"path\\":\\"${main}\\",\\"open_workspace_id\\":\\"w1\\"},{\\"path\\":\\"${path}\\",\\"open_workspace_id\\":$w}]}" ;;
      "pane move") echo "$*" >> "${dir}/log"; touch "${dir}/moved"; ok '{}' ;;
      "worktree remove") echo "$*" >> "${dir}/log"; git -C "${main}" worktree remove "${path}"; ok '{}' ;;
    esac`);

  it('keeps a checkout whose workspace holds another pane', async () => {
    const path = worktree('busy');
    herdr(path, await start('sleep', ['300'], dir));
    expect(teardown(['plan', 'busy']).out).toContain('in use by herdr pane w2:p1 (bash)');
  });

  it("moves this session's pane out before removing its own checkout", () => {
    const path = worktree('own');
    // The pane's shell is the script that runs the CLI.
    herdr(path, `$(cat "${dir}/shell")`);
    const stdout = asAgent(`echo $$ > "${dir}/shell"; ${CLI} plan > "${dir}/plan"
      ${CLI} apply $(grep 'teardown apply' "${dir}/plan" | cut -d' ' -f6-)`, path);
    expect(stdout).toContain('removed, deleted branch feat/own');
    expect(readFileSync(join(dir, 'log'), 'utf8')).toBe('pane move w2:p1 --new-tab --workspace w1 --focus\n');
    expect(existsSync(path)).toBe(false);
  });
});

describe('sweeping the repository', () => {
  it('collapses routine cases and offers merged branches without a checkout', () => {
    worktree('done');
    worktree('open', { merged: false });
    writeFileSync(join(worktree('dirty'), 'notes.md'), 'x');
    git(main, 'branch', 'old', 'dev');
    git(main, 'branch', 'fresh-work', 'feat/open');
    const { out } = teardown(['plan', '--all']);
    expect(out).toContain('  dirty: 1 uncommitted path\n');
    expect(out).toContain('Merged branches without a checkout:\n  old\n');
    expect(teardown(['apply', ...approve(out)])).toMatchObject({ status: 0 });
    expect(branches().sort()).toEqual(['dev', 'feat/dirty', 'feat/open', 'fresh-work']);
  });

  it('says when a check failed or nothing was found', () => {
    expect(teardown(['plan', '--all']).out).toBe('Nothing to clean up was found.\n');
    git(main, 'branch', 'old', 'dev');
    git(main, 'remote', 'set-url', 'origin', join(dir, 'gone.git'));
    expect(teardown(['plan', '--all']).out).toContain('may be missing here:\n  git fetch origin failed');
  });

  it('marks a branch that may be new', () => {
    git(main, 'worktree', 'add', '-q', '-b', 'feat/new', join(dir, 'trees/new'), 'dev');
    worktree('done');
    // A hotfix from main, which was merged back into dev.
    git(main, 'worktree', 'add', '-q', '-b', 'hotfix', join(dir, 'trees/hotfix'), 'dev');
    git(join(dir, 'trees/hotfix'), 'commit', '-q', '--allow-empty', '-m', 'release');
    git(main, 'push', '-q', 'origin', 'hotfix:main');
    git(main, 'merge', '-q', '--no-ff', '--no-edit', 'hotfix');
    git(main, 'push', '-q', 'origin', 'dev');
    const { out } = teardown(['plan', 'new', 'done', 'hotfix']);
    expect(out).toContain('new: merged into origin/dev, or just created from origin/dev;');
    expect(out).toContain('hotfix: merged into origin/dev, or just created from origin/main;');
    expect(out).toContain('done: merged into origin/dev;');
  });

  it('deletes a copy on origin only as an item of its own', () => {
    git(main, 'branch', 'staging', 'dev');
    git(main, 'push', '-q', 'origin', 'staging');
    const { out } = teardown(['plan', '--all']);
    const [here, origin] = out.split('\n').filter(l => l.includes('teardown apply')).map(l => l.trim().split(' ').slice(3));
    expect(here.join()).not.toContain('origin:');
    teardown(['apply', ...here]);
    expect([branches(), remoteBranches()]).toEqual([['dev'], ['dev', 'staging']]);
    expect(teardown(['apply', ...origin])).toMatchObject({ status: 0 });
    expect(remoteBranches()).toEqual(['dev']);
  });

  it("removes this session's own checkout last", () => {
    const [own, other] = [worktree('own'), worktree('other')];
    const items = approve(teardown(['plan', 'own', 'other']).out);
    const out = asAgent(`${CLI} apply ${items.join(' ')}; true`, own);
    expect(out.indexOf(`${other}: removed`)).toBeGreaterThan(-1);
    expect(out.indexOf(`${own}: removed`)).toBeGreaterThan(out.indexOf(`${other}: removed`));
  });

  it('keeps a branch that gained a commit after the plan', () => {
    git(main, 'branch', 'old', 'dev');
    const items = approve(teardown(['plan', '--all']).out);
    git(main, 'branch', '-f', 'old', git(main, 'commit-tree', '-p', 'dev', '-m', 'new', 'dev^{tree}'));
    expect(teardown(['apply', ...items])).toMatchObject({ status: 1 });
    expect(branches()).toContain('old');
  });

  it('cleans proven build output only, and only in an unused checkout', async () => {
    const path = worktree('kept', { merged: false });
    for (const name of ['node_modules', 'data']) mkdirSync(join(path, name));
    appendFileSync(join(path, 'node_modules/a'), 'x');
    appendFileSync(join(path, 'data/a'), 'x');
    expect(teardown(['apply', '--clean', join(path, 'data')]).out).toContain('not proven rebuildable');
    const pid = await start('sleep', ['300'], path);
    expect(teardown(['apply', '--clean', join(path, 'node_modules')]).out).toContain('cannot clean while in use');
    process.kill(pid);
    await new Promise(done => setTimeout(done, 200));
    // Someone starts work there during the slow pull request check.
    fake('gh', `cd "${path}"; sleep 300 >/dev/null 2>&1 & echo $! > "${dir}/pid"; echo '[]'`);
    expect(teardown(['apply', '--clean', join(path, 'node_modules')]).out).toContain('cannot clean while in use by sleep');
    process.kill(Number(readFileSync(join(dir, 'pid'), 'utf8')));
    fake('gh', 'echo "[]"');
    expect(teardown(['apply', '--clean', join(path, 'node_modules')])).toMatchObject({ status: 0 });
    expect(existsSync(join(path, 'node_modules'))).toBe(false);
    expect(existsSync(join(path, 'data/a'))).toBe(true);
    mkdirSync(join(path, 'node_modules'));
    symlinkSync(join(path, 'node_modules'), join(worktree('user'), 'link'));
    expect(teardown(['apply', '--clean', join(path, 'node_modules')]).out).toContain('needed by');
  });
});
