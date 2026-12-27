// Who is using a checkout right now: this session, other sessions, and stray processes.
//
// The process table is the authority, because every local terminal ends up in it
// whichever tool hosts it. Herdr Core and herdr add what it cannot show: which
// tab a process belongs to, where a terminal was opened, and which panes sit in
// a herdr workspace. Docker adds containers. A source that cannot answer throws,
// and a program that cannot be placed counts as a user of every checkout, so "no
// answer" never reads as "nobody".
import { spawnSync } from 'node:child_process';
import { readlinkSync, realpathSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

interface Proc { pid: number; ppid: number; tty: string; name: string; args: string; cwd: string | null }

/** A terminal that Herdr Core or herdr hosts. */
interface Terminal {
  label: string;
  /** The program the terminal started, the root of everything in it. */
  pid: number | null;
  folders: string[];
  /** Set for a Herdr Core terminal. */
  address?: string;
  /** Set for a herdr pane. */
  pane?: { id: string; workspace: string };
}

export interface Usage {
  /** Terminals, processes, and containers of anyone but this session, and any that cannot be placed. Any entry blocks removal. */
  others: string[];
  /** Background processes this session started here. They lose their folder. */
  background: string[];
  /** This session works in the checkout. */
  current: boolean;
  /** The open herdr workspace of the checkout. `herdr worktree remove` closes every pane in it. */
  workspace: string | null;
  /** This session's own pane, when it sits in that workspace. */
  ownPane: string | null;
}

export interface Liveness {
  usage(root: string): Usage;
  /** Programs that may work anywhere, because the system hides their folder. `id` is what `--elsewhere` takes. */
  unplaced: Array<{ id: string; label: string }>;
  /** The herdr workspace of the main checkout, when one is open. */
  mainWorkspace: string | null;
  /** Every Herdr Core terminal and the folder it works in now. `own` marks this session's. */
  tabs: Array<{ address: string; folder: string; own: boolean }>;
}

const AGENT = /^(claude|codex|pi|opencode|gemini)$/;

/** A command's stdout. Runs in `/`, so a daemon the command starts never holds a checkout. */
function run(command: string, args: string[], { input, timeout = 15_000 }: { input?: string; timeout?: number } = {}): { status: number | null; stdout: string; stderr: string; missing: boolean } {
  const result = spawnSync(command, args, { cwd: '/', input, encoding: 'utf8', timeout, maxBuffer: 1 << 28 });
  const code = (result.error as { code?: string } | undefined)?.code;
  return { status: result.status, stdout: result.stdout ?? '', stderr: (result.stderr ?? '').trim() || (code ?? ''), missing: code === 'ENOENT' };
}

/** The real path, or the path as written when it is gone. */
export function real(path: string): string {
  try { return realpathSync.native(path); } catch { return path; }
}

export function inside(path: string, root: string): boolean {
  return path === root || path.startsWith(root + sep);
}

function processes(): Map<number, Proc> {
  const table = run('ps', ['-axo', 'pid=,ppid=,stat=,tty=,comm=']);
  const commands = run('ps', ['-axww', '-o', 'pid=,args=']);
  if (table.status !== 0 || commands.status !== 0) throw new Error(`ps failed: ${table.stderr || commands.stderr}`);
  const args = new Map(commands.stdout.split('\n').map(line => /^\s*(\d+)\s(.*)$/.exec(line)).filter(m => m !== null).map(m => [Number(m[1]), m[2]]));
  const cwds = process.platform === 'linux' ? null : lsofFolders();
  const procs = new Map<number, Proc>();
  for (const line of table.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m || m[3].startsWith('Z')) continue;
    const pid = Number(m[1]);
    if (Number(m[2]) === process.pid) continue; // the `ps` above
    let cwd = cwds?.get(pid) ?? null;
    if (!cwds) try { cwd = readlinkSync(`/proc/${pid}/cwd`); } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') continue; // it ended since the listing
    }
    procs.set(pid, { pid, ppid: Number(m[2]), tty: m[4], name: basename(m[5].trim()), args: args.get(pid) ?? '', cwd });
  }
  if (!procs.get(process.pid)?.cwd) throw new Error('the system does not show which folder a process works in');
  return procs;
}

function lsofFolders(): Map<number, string> {
  // lsof exits 1 when any single process is off limits, so its output decides.
  const { stdout } = run('lsof', ['-w', '-a', '-d', 'cwd', '-Fpn']);
  const folders = new Map<number, string>();
  let pid = 0;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n')) folders.set(pid, line.slice(1));
  }
  return folders;
}

function parse<T>(tool: string, text: string): T {
  try { return JSON.parse(text) as T; } catch { throw new Error(`${tool} gave an answer that is not JSON`); }
}

interface CoreTerminal { address: string; pid: number | null; cwd: string; foreground?: { name?: string; cwd?: string } | null; status?: { app?: string; state?: string } | null }

function coreTerminals(procs: ReadonlyMap<number, Proc>): Terminal[] {
  // Every Core command starts a server when none runs, so the process table says whether to ask.
  if (![...procs.values()].some(p => p.name === 'herdr-core')) {
    if (process.env.HC_TERMINAL_ID) throw new Error('Herdr Core hosts this session, but its server is not visible from here');
    return [];
  }
  const list = run('herdr-core', ['ls', '--json']);
  if (list.status !== 0) throw new Error(`Herdr Core did not answer: ${list.stderr}`);
  return parse<{ terminals: Array<{ address: string }> }>('Herdr Core', list.stdout).terminals.flatMap(({ address }) => {
    const got = run('herdr-core', ['get', address, '--json']);
    if (got.status === 3) return []; // it ended since the listing
    if (got.status !== 0) throw new Error(`Herdr Core did not answer: ${got.stderr}`);
    const t = parse<CoreTerminal>('Herdr Core', got.stdout);
    const what = t.status?.app ? `${t.status.app}, ${t.status.state}` : t.foreground?.name ?? 'terminal';
    return [{ address, label: `Herdr tab ${address} (${what})`, pid: t.pid, folders: [t.cwd, t.foreground?.cwd ?? ''].filter(Boolean) }];
  });
}

/** One Herdr Core API call's result. Only for a server known to run, because the call would start one. */
export function core<T>(method: string, params: Record<string, unknown>): T {
  const { stdout, stderr } = run('herdr-core', ['connect'], { input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })}\n` });
  const reply = stdout.split('\n').filter(Boolean).map(line => parse<{ id?: number; result?: T; error?: { message: string } }>('Herdr Core', line)).find(r => r.id === 1);
  if (reply?.result === undefined) throw new Error(`Herdr Core did not answer: ${reply?.error?.message ?? stderr}`);
  return reply.result;
}

interface Inspected {
  Name: string;
  Mounts?: Array<{ Type: string; Source: string; Destination: string }>;
  Config?: { WorkingDir?: string; Labels?: Record<string, string> | null };
}

interface Container {
  name: string;
  /** Host folders it mounts, works in, or was composed from. */
  folders: string[];
  /** Someone has a terminal in it, which can work anywhere under its mounts. */
  terminal: boolean;
}

/** Running containers. Null when a Docker server runs but does not answer. */
function containers(procs: ReadonlyMap<number, Proc>): Container[] | null {
  const list = run('docker', ['ps', '--quiet', '--no-trunc']);
  // Without a server nothing runs, and the process table shows a server even when we may not ask it.
  if (list.status !== 0) return [...procs.values()].some(p => /^(dockerd|containerd-shim.*|com\.docker\.backend)$/.test(p.name)) ? null : [];
  return list.stdout.split('\n').filter(Boolean).flatMap(id => {
    const got = run('docker', ['inspect', id]);
    const top = run('docker', ['top', id, '-o', 'pid,tty']);
    const failed = [got, top].find(answer => answer.status !== 0);
    if (failed && /no such|is not running/i.test(failed.stderr)) return []; // it ended since the listing
    if (failed) throw new Error(`Docker did not answer: ${failed.stderr}`);
    const [{ Name, Mounts = [], Config }] = parse<Inspected[]>('Docker', got.stdout);
    const cwd = Config?.WorkingDir || '/';
    // The deepest mount over the working folder decides which host folder that is.
    const over = Mounts.filter(m => m.Destination === '/' || inside(cwd, m.Destination)).sort((a, b) => b.Destination.length - a.Destination.length).at(0);
    const folders = [
      ...Mounts.filter(m => m.Type === 'bind').map(m => m.Source),
      over?.Type === 'bind' ? join(over.Source, relative(over.Destination, cwd)) : '',
      Config?.Labels?.['com.docker.compose.project.working_dir'] ?? '',
    ];
    return [{
      name: Name.replace(/^\//, ''),
      folders: folders.filter(Boolean).map(real),
      terminal: top.stdout.split('\n').slice(1).some(line => /^\s*\d+\s+[^\s?-]/.test(line)),
    }];
  });
}

/** One herdr API call's result; null when herdr is missing, not running, or no longer has the pane. */
export function herdr<T>(args: string[], timeout?: number): T | null {
  const { status, stdout, stderr, missing } = run('herdr', args, { timeout });
  if (missing && process.env.HERDR_ENV === '1') throw new Error('herdr hosts this session, but its command is not on PATH');
  if (missing) return null;
  if (status === 0) return parse<{ result: T }>('herdr', stdout).result;
  let error: { code?: string; message?: string } = {};
  try { error = (JSON.parse(stdout || stderr) as { error: typeof error }).error; } catch { /* reported as is below */ }
  if (error.code === 'server_not_running' || error.code === 'pane_not_found') return null;
  throw new Error(`herdr did not answer: ${error.message ?? (stderr || stdout.trim())}`);
}

interface HerdrPane { pane_id: string; workspace_id: string; cwd?: string; foreground_cwd?: string; agent?: string; agent_status?: string }

function herdrPanes(): Terminal[] {
  return (herdr<{ panes: HerdrPane[] }>(['pane', 'list'])?.panes ?? []).flatMap(pane => {
    const info = herdr<{ process_info: { shell_pid?: number; foreground_processes?: Array<{ name: string }> } }>(['pane', 'process-info', '--pane', pane.pane_id])?.process_info;
    if (!info) return [];
    const what = pane.agent ? `${pane.agent}, ${pane.agent_status}` : info.foreground_processes?.[0]?.name ?? 'terminal';
    return [{
      label: `herdr pane ${pane.pane_id} (${what})`,
      pid: info.shell_pid ?? null,
      folders: [pane.cwd ?? '', pane.foreground_cwd ?? ''].filter(Boolean),
      pane: { id: pane.pane_id, workspace: pane.workspace_id },
    }];
  });
}

const hasTerminal = (p: Proc) => !/^\?+$|^-$/.test(p.tty);

/**
 * This process and its ancestors, up to the top of its terminal: the shell or
 * agent that the terminal started. Anything above belongs to the terminal's
 * host. Without a terminal, the session starts at its agent. An agent that
 * another agent started stops below that one, which is a session of its own.
 * `session` is false when neither an agent nor a terminal marks where this
 * session begins; then only this process counts.
 */
function ownChain(procs: ReadonlyMap<number, Proc>): { pids: Set<number>; session: boolean } {
  const chain: Proc[] = [];
  for (let p = procs.get(process.pid); p && !chain.includes(p); p = procs.get(p.ppid)) chain.push(p);
  const agents = chain.filter(p => AGENT.test(p.name));
  const upTo = agents.length > 1 ? chain.slice(0, chain.indexOf(agents[1])) : chain;
  // An agent can give its tools a terminal of their own, so its terminal counts before theirs.
  // An agent without one never borrows the terminal of the server that started it.
  const tty = (agents.length ? agents.slice(0, 1) : upTo).find(hasTerminal)?.tty;
  const top = Math.max(0, upTo.indexOf(agents[0]), tty ? upTo.map(p => p.tty).lastIndexOf(tty) : 0);
  const own = upTo.slice(0, top + 1);
  return { pids: new Set(own.map(p => p.pid)), session: agents.length > 0 || tty !== undefined };
}

/**
 * A snapshot of who uses what, for the repository whose main checkout is `main`
 * and whose other checkouts are `worktrees`.
 * `elsewhere` names the unplaced programs that the user said work somewhere
 * else. Throws when any source cannot answer.
 */
export function liveness({ main, worktrees, elsewhere }: { main: string; worktrees: Array<{ path: string }>; elsewhere: string[] }): Liveness {
  const procs = processes();
  const terminals = [...coreTerminals(procs), ...herdrPanes()];
  const workspaces = herdr<{ worktrees: Array<{ path: string; open_workspace_id?: string | null }> }>(['worktree', 'list', '--cwd', main])?.worktrees ?? [];
  const docker = containers(procs);
  const own = ownChain(procs);

  const ancestors = (p: Proc) => {
    const up: Proc[] = [];
    for (let q: Proc | undefined = p; q && !up.includes(q); q = procs.get(q.ppid)) up.push(q);
    return up;
  };
  const mine = (pid: number | null) => pid !== null && own.pids.has(pid);
  const started = (p: Proc) => own.session && ancestors(p).some(q => mine(q.pid));
  // An agent between this session and the program makes it part of that agent's session.
  const forAgent = (p: Proc) => {
    const up = ancestors(p);
    return up.slice(0, up.findIndex(q => mine(q.pid))).some(q => AGENT.test(q.name));
  };
  const label = (p: Proc) => {
    const up = ancestors(p);
    const at = up.findIndex(q => terminals.some(t => t.pid === q.pid));
    return at < 0 ? `${p.name} (pid ${p.pid})` : terminals.find(t => t.pid === up[at].pid)!.label;
  };
  // Only what a person or agent started: system services hide their folder too. `login` is the terminal's own.
  // A placed program leaves this set, so a hidden one that it started comes up for its own answer.
  const isHidden = (p: Proc) => p.cwd === null && !mine(p.pid) && p.name !== 'login' && !elsewhere.includes(String(p.pid))
    && (AGENT.test(p.name) || (hasTerminal(p) && ancestors(p).some(q => q.cwd !== null)));
  const unplaced = [
    // The topmost one stands for what it started.
    ...[...procs.values()].filter(p => isHidden(p) && !ancestors(p).slice(1).some(isHidden)).map(p => ({ id: String(p.pid), label: `${p.name} (pid ${p.pid})` })),
    ...(docker ? [] : [{ id: 'docker', label: 'a Docker container' }]),
    // A shell in a container that mounts a parent folder can be in any checkout below it.
    ...(docker ?? []).filter(c => c.terminal && worktrees.some(w => c.folders.some(folder => w.path !== folder && inside(w.path, folder))))
      .map(c => ({ id: c.name, label: `container ${c.name}, which has an open terminal` })),
  ].filter(({ id }) => !elsewhere.includes(id));
  // A program started from a checkout breaks with it, wherever it works.
  const paths = new Map([...procs.values()].map(p => [p.pid, p.args.split(/[\s:,=]+/).filter(arg => arg.startsWith('/')).map(real)]));
  const workspaceOf = (root: string) => workspaces.find(w => real(w.path) === root)?.open_workspace_id ?? null;

  return {
    unplaced,
    mainWorkspace: workspaceOf(main),
    tabs: terminals.flatMap(t => t.address ? [{ address: t.address, folder: real(t.folders.at(-1) ?? ''), own: mine(t.pid) }] : []),
    usage(root) {
      const works = (p: Proc) => p.cwd !== null && inside(p.cwd, root);
      const users = [...procs.values()].filter(p => !mine(p.pid) && (works(p) || p.args.includes(root + sep) || paths.get(p.pid)!.some(path => inside(path, root))));
      const current = [...own.pids].some(pid => works(procs.get(pid)!));
      // Only in its own checkout does what this session started go with it. An agent and its tools never do: they are another session.
      const background = users.filter(p => current && started(p) && !forAgent(p));
      const workspace = workspaceOf(root);
      const hosted = terminals.filter(t => (workspace !== null && t.pane?.workspace === workspace) || t.folders.some(folder => inside(real(folder), root)));
      const others = new Set([
        ...hosted.filter(t => !mine(t.pid)).map(t => t.label),
        ...users.filter(p => !background.includes(p)).map(p => started(p) ? `${p.name} (pid ${p.pid}), started by this session` : label(p)),
        ...(docker ?? []).filter(c => c.folders.some(folder => inside(folder, root))).map(c => `container ${c.name}`),
        ...unplaced.map(u => `possibly ${u.label}`),
      ]);
      return {
        others: [...others],
        background: background.filter(p => !background.some(q => q.pid === p.ppid)).map(p => `${p.name} (pid ${p.pid})`),
        current,
        workspace,
        ownPane: hosted.find(t => mine(t.pid) && t.pane?.workspace === workspace)?.pane?.id ?? null,
      };
    },
  };
}
