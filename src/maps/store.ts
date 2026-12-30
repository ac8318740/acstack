import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { replaceFileAtomically } from '../lib/atomic-file.js';
import { resolveRecords } from '../lib/record-locations.js';
import { graph, hash, id, item, text, type Graph, type Item } from './records.js';

const generation = z.number().int().positive().safe();
const claim = z.object({ holder: text, generation, basis: text }).strict();
const review = z.object({ answerVersion: text.optional(), answers: z.array(text), comments: z.array(z.object({ text, disposition: text.optional() }).strict()),
  waiver: z.object({ version: text, reason: text, actor: text }).strict().optional(),
  variant: text.optional(), approval: text.optional(), actor: text.optional() }).strict();
const control = z.object({
  claims: z.record(id, claim), generations: z.record(id, generation),
  results: z.record(id, z.object({ evidence: text, revision: text, basis: text, pending: z.boolean().optional() }).strict()),
  reviews: z.record(id, review), receipts: z.record(id, z.object({ request: text, result: z.unknown() })),
  protectedFields: z.record(id, text), versions: z.record(id, text), directory: text,
  closed: z.object({ status: z.enum(['achieved', 'abandoned']), snapshot: text }).optional(),
}).strict().refine(s => Object.entries(s.claims).every(([key, c]) => s.versions[key] && c.generation === s.generations[key]), 'Invalid ownership');
export type Claim = z.infer<typeof claim>;
export type Review = z.infer<typeof review>;
export type State = z.infer<typeof control>;
const agreementList = z.array(z.object({ left: id, right: id, rule: id }).strict());
type Agreement = z.infer<typeof agreementList>[number];
export type Snapshot = Graph & { previews: Map<string, string>; state: State; revision: string; external: string[];
  peers: Record<string, Record<string, string[]>>; agreements: Agreement[]; name: string };
type Write = { key: string; before?: string; value: Item };
const journalSchema = z.object({ writes: z.array(z.object({ key: id, before: text.optional(), value: item })), state: control, agreements: agreementList.optional(), reviewPath: text.optional() }).strict();
type Journal = z.infer<typeof journalSchema>;
function read(path: string) {
  if (!lstatSync(path).isFile()) throw Error(`Expected regular file: ${path}`);
  return readFileSync(path, 'utf8');
}
function save(path: string, value: unknown) {
  replaceFileAtomically(path, JSON.stringify(value, null, 2) + '\n', undefined, 0o600);
}
function directory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (!lstatSync(path).isDirectory()) throw new Error(`Unsafe directory: ${path}`);
  return path;
}

// Publish a nonempty directory atomically. Only the contender that removes the dead owner's unique file can remove its directory.
function locked<T>(path: string, run: () => T): T {
  // shortcut: the host name tells apart process tables, so a lock left by a dead owner on another host or container waits for a person; add a lease if that happens in practice.
  const owner = `${process.pid}-${randomUUID()}@${hostname()}`;
  const temp = directory(`${path}.${owner}`);
  writeFileSync(join(temp, owner), '');
  const until = Date.now() + 15000;
  for (;;) {
    try { renameSync(temp, path); break; }
    catch (error) {
      if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '') || Date.now() > until) {
        unlinkSync(join(temp, owner)); rmdirSync(temp);
        throw new Error(`Cannot acquire ${path}: ${String(error)}. If no ACStack command is running on any host that shares this folder, delete ${path}`);
      }
      try {
        const [old] = readdirSync(path);
        if (old && /^\d+-/.test(old) && old.endsWith(`@${hostname()}`)) {
          try { process.kill(Number(old.split('-')[0]), 0); }
          catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'ESRCH') {
              unlinkSync(join(path, old));
              try { rmdirSync(path); } catch (err) {
                if ((err as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw err;
              }
            }
          }
        }
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try { return run(); } finally {
    renameSync(path, temp);
    unlinkSync(join(temp, owner));
    rmdirSync(temp);
  }
}

// Invalid or unfinished drafts leave a review gap without making the map unreadable.
function preview(dir: string, name: string) {
  if (!/^[A-Za-z0-9_-]+\.html$/.test(name)) return;
  try {
    if (!lstatSync(dir).isDirectory()) return;
    const path = join(dir, name);
    const file = lstatSync(path, { bigint: true });
    if (!file.isFile() || file.nlink !== 1n || file.size > 1048576n) return;
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = fstatSync(fd, { bigint: true });
      if (current.dev !== file.dev || current.ino !== file.ino || !lstatSync(dir).isDirectory()) return;
      const bytes = Buffer.alloc(Number(file.size) + 1);
      if (readSync(fd, bytes) !== Number(file.size)) return;
      const html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, -1));
      if (html.trim() && !html.includes('\0')) return html;
    } finally { closeSync(fd); }
  } catch { return; }
}

function fileStamp(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile()) throw new Error(`Expected regular file: ${path}`);
  return `${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}:${stat.size}`;
}
type Cache = Record<string, { stamp: string; value: Item }>;
function index(dir: string, cache: string, state: State) {
  let old: Cache = {};
  try { old = JSON.parse(read(cache)) as Cache; } catch { /* Derived data can be rebuilt. */ }
  const next: Cache = {};
  const external: string[] = [];
  let changed = false;
  for (const key of Object.keys(state.versions)) {
    const path = join(dir, `${id.parse(key)}.json`);
    const stamp = fileStamp(path);
    const hit = old?.[key];
    if (hit?.stamp === stamp && hash(hit.value) === state.versions[key]) next[key] = hit;
    else {
      changed = true;
      let value: Item;
      try { value = item.parse(JSON.parse(readFileSync(path, 'utf8'))); }
      catch (error) { throw Error(`${path}: ${String(error)}`); }
      if (value.id !== key) throw new Error(`Identity changed at ${path}`);
      if (hash(value) !== state.versions[key]) external.push(key);
      next[key] = { stamp, value };
    }
  }
  const unexpected = readdirSync(dir).filter(name => name.endsWith('.json') && !Object.hasOwn(next, name.slice(0, -5)));
  if (unexpected.length) throw new Error(`Unregistered records: ${unexpected.join(', ')}`);
  const g = graph(Object.values(next).map(entry => entry.value));
  if (changed && !external.length) save(cache, next);
  return { ...g, external };
}

export function ruleValues(map: Graph) {
  const rules: Record<string, string[]> = {};
  for (const r of map.items.values()) for (const [key, value] of Object.entries(r.rules ?? {})) {
    const values = rules[key] ??= [];
    if (!values.includes(value)) values.push(value);
  }
  return rules;
}

export function preserve(project: string, map: Snapshot, status: 'achieved' | 'abandoned', report: unknown) {
  const folder = directory(resolveRecords(project, 'snapshots'));
  const history = { name: map.name, revision: map.revision, report, items: [...map.items.values()], results: map.state.results, reviews: map.state.reviews };
  const snapshot = join(folder, `${map.name}-${hash(history)}.json`);
  if (!existsSync(snapshot)) save(snapshot, history);
  checkSnapshot(project, snapshot);
  for (let i = map.agreements.length - 1; i >= 0; i--) {
    const { left, right } = map.agreements[i];
    if (left === map.name || right === map.name) map.agreements.splice(i, 1);
  }
  return map.state.closed = { status, snapshot };
}
function checkSnapshot(project: string, path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile() || dirname(path) !== resolveRecords(project, 'snapshots') || !path.endsWith(`-${hash(JSON.parse(read(path)))}.json`)) throw new Error(`Missing or changed snapshot: ${path}`);
}

export type Change = { requestId: string; expected: string; actor: string; action: unknown };
/** All callers read under the same short lock and recover committed changes before accessing records. */
export function transaction<T>(project: string, name: string, change: Change | null, run: (map: Snapshot) => T, initial?: Item[], compare?: string): T {
  id.parse(name);
  const privateDir = directory(join(project, 'coordination'));
  const claims = directory(join(privateDir, 'claims'));
  const file = join(claims, `${name}.json`);
  const journal = `${file}.pending`;
  const cache = join(directory(join(privateDir, 'index')), `${name}.json`);
  const links = join(privateDir, 'agreements.json');
  return locked(join(privateDir, 'writer.lock'), () => {
    const base = resolveRecords(project, 'maps');
    const dir = join(base, name, 'records');
    const checkLocation = () => {
      if (resolveRecords(project, 'maps') !== base) throw new Error('Map location changed');
      for (const path of [base, join(base, name), dir]) {
        if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Refusing linked directory ${path}`);
      }
    };
    checkLocation();
    function publish({ state, writes, agreements, reviewPath }: Journal) {
      checkLocation();
      if (state.directory !== dir) throw new Error('Map location changed');
      if (reviewPath) {
        if (reviewPath !== resolveRecords(project, 'reviews')) throw Error('Review location changed');
        const target = join(directory(reviewPath), `${name}-${hash(state.reviews)}.json`);
        if (!existsSync(target)) save(target, state.reviews);
        if (hash(JSON.parse(read(target))) !== hash(state.reviews)) throw Error(`Conflicting review history: ${target}`);
      }
      directory(dir);
      for (const { key, before, value } of writes) {
        if (key !== value.id || hash(value) !== state.versions[key]) throw Error(`Invalid pending record ${key}`);
        const path = join(dir, `${id.parse(key)}.json`);
        let actual;
        if (lstatSync(path, { throwIfNoEntry: false })) {
          fileStamp(path);
          actual = hash(item.parse(JSON.parse(read(path))));
        }
        if (actual === hash(value)) continue;
        if (actual !== before) throw new Error(`An interrupted change in ${journal} cannot finish, because ${path} was edited since. Nothing was overwritten. Restore that record to its last saved content, or to the value the interrupted change holds for ${key}, then retry`);
        save(path, value);
      }
      if (state.closed) checkSnapshot(project, state.closed.snapshot);
      if (agreements) save(links, agreements);
      save(file, state);
      unlinkSync(journal);
    }
    if (existsSync(journal)) publish(journalSchema.parse(JSON.parse(read(journal))));
    const creating = !existsSync(file);
    if (creating && (!initial || !change || existsSync(join(base, name)))) throw new Error(`Missing map or private ownership for ${name}; do not infer claims`);
    const state: State = creating ? { claims: {}, generations: {}, results: {}, reviews: {}, receipts: {}, protectedFields: {}, versions: {}, directory: dir } : control.parse(JSON.parse(read(file)));
    if (state.directory !== dir || !state.claims || !state.generations) throw new Error('Missing ownership or changed map location');
    if (state.closed) checkSnapshot(project, state.closed.snapshot);
    const request = hash(change);
    if (change) {
      text.parse(change.actor);
      const receipt = state.receipts[id.parse(change.requestId)];
      if (receipt) {
        if (receipt.request !== request) throw new Error('Request ID already used');
        return receipt.result as T;
      }
      if (state.closed) throw new Error(`Map ${name} is ${state.closed.status}`);
      if (initial && !creating) throw new Error('Map already exists');
    }
    let data;
    try {
      data = creating ? { ...graph(initial), external: [] } : index(dir, cache, state);
    } catch (error) {
      throw new Error(`Invalid records for ${name}: ${String(error)}. Last valid index, if present, is stale: ${cache}`);
    }
    const agreements: Agreement[] = existsSync(links) ? agreementList.parse(JSON.parse(read(links))) : [];
    const original = hash(agreements);
    const peers: Snapshot['peers'] = {};
    const interrupted = readdirSync(claims).find(f => f.endsWith('.json.pending') && (JSON.parse(read(join(claims, f))) as Journal).agreements);
    if (interrupted) throw new Error(`Recover ${interrupted.split('.')[0]} before changing agreements`);
    const active = agreements.filter(a => a.left === name || a.right === name);
    if (compare === name) throw new Error('Choose a different map');
    const names = new Set(active.map(a => a.left === name ? a.right : a.left));
    if (compare) names.add(compare);
    for (const peer of names) {
      const other = join(claims, `${id.parse(peer)}.json`);
      if (existsSync(`${other}.pending`)) throw new Error(`Recover ${peer} first`);
      const saved = control.parse(JSON.parse(read(other)));
      if (lstatSync(join(base, peer)).isSymbolicLink() || lstatSync(saved.directory).isSymbolicLink()) throw Error(`Linked peer ${peer}`);
      if (saved.closed || saved.directory !== join(base, peer, 'records')) throw new Error(`Unavailable peer ${peer}`);
      const records = index(saved.directory, join(privateDir, 'index', `${peer}.json`), saved);
      if (records.external.length) throw Error(`Review external edits in ${peer}`);
      peers[peer] = ruleValues(records);
    }
    const previews = new Map<string, string>();
    for (const r of data.items.values()) {
      if (r.kind !== 'design' || r.view !== 'mock' || !r.path) continue;
      const html = preview(join(base, name, 'mocks'), r.path);
      if (html) previews.set(r.id, html);
    }
    const revision = creating ? 'new' : hash([state, data.external.map(key => data.items.get(key)), active,
      [...names].filter(n => active.some(a => a.left === n || a.right === n)).map(n => peers[n]), ...previews]);
    if (change && change.expected !== revision) throw new Error(`Stale revision. Refresh ${name} at ${revision}`);
    if (change && data.external.length && change.action !== 'accept-edits') throw new Error(`Review external edits: ${data.external.join(', ')}`);
    const observed = new Map(data.external.map(key => [key, hash(data.items.get(key))]));
    const priorReviews = hash(state.reviews);
    const result = run({ ...data, previews, revision, state, name, peers, agreements });
    if (!change) return result;
    const writes: Write[] = [];
    const validated = graph([...data.items.values()]);
    for (const a of agreements) {
      if ((a.left === name || a.right === name) && !ruleValues(validated)[a.rule]) throw Error(`Explicitly unlink ${a.rule} before removing it`);
    }
    for (const key of Object.keys(state.versions)) if (!validated.items.has(key)) throw new Error(`Cannot discard ${key}`);
    for (const [key, value] of validated.items) {
      const digest = hash(value);
      if (state.versions[key] !== digest) {
        const fields = hash([value.kind, value.kind === 'task' && [value.responsibility ?? 'Agent', value.coveredBy && digest, value.reason]]);
        if (change.action === 'accept-edits' && state.protectedFields[key] !== fields) throw Error(`Restore protected fields on ${key} and use a checked action`);
        state.protectedFields[key] = fields;
        writes.push({ key, value, before: observed.get(key) ?? state.versions[key] });
        state.versions[key] = digest;
      }
    }
    state.receipts[change.requestId] = { request, result };
    const reviewPath = priorReviews === hash(state.reviews) ? undefined : resolveRecords(project, 'reviews');
    const pending = { writes, state, reviewPath, agreements: original === hash(agreements) ? undefined : agreements };
    save(journal, pending);
    publish(pending);
    return result;
  });
}

export function take(map: Snapshot, key: string, holder: string, basis: string, previous?: Claim) {
  const { claims, generations } = map.state;
  const live = claims[key];
  if (previous ? !live || live.holder !== previous.holder || live.generation !== previous.generation : live) {
    throw new Error(`Claim conflict for ${key}: ${live?.holder ?? 'released'}`);
  }
  const generation = (generations[key] ?? 0) + 1;
  generations[key] = generation;
  return claims[key] = { holder: text.parse(holder), generation, basis };
}
