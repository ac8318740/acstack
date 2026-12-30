import { z } from 'zod';
import { hash, id, item, text, type Item } from './records.js';
import { take, type Snapshot } from './store.js';

export function lookup(map: Snapshot, key: string) {
  const exact = map.items.get(key);
  if (exact) return exact;
  const matches = [...map.items.values()].filter(r => r.title === key);
  if (matches.length !== 1) throw new Error(matches.length ? `Ambiguous title. Choose ${matches.map(r => r.id).join(', ')}` : `Unknown item ${key}`);
  return matches[0];
}
export function scope(map: Snapshot, record: Item) {
  const ids = new Set([record.id, map.root]);
  for (const key of ids) {
    const r = lookup(map, key);
    if (r.kind === 'design' && r.home) ids.add(r.home);
    if (r.kind === 'task') for (const ref of r.implements ?? []) ids.add(ref);
    if ('requiredFor' in r) for (const parent of r.requiredFor ?? []) ids.add(parent);
  }
  return [...ids].map(key => lookup(map, key));
}
function basis(map: Snapshot, r: Item) {
  return hash(scope(map, r).map(value => [value, map.state.reviews[value.id]?.variant,
    agreementsFor(map, value).map(({ peer, rule }) => [peer, rule, map.peers[peer][rule]]),
    (map.questions.get(value.id) ?? []).map(k => [map.items.get(k), map.state.reviews[k]?.answers]),
    value === r && r.kind === 'outcome' ? map.children.get(r.id)?.map(k => [k, map.state.results[k]]) : undefined,
    (value.kind === 'task' || value.kind === 'outcome') ? [...value.start ?? [], ...value.finish ?? []].map(key => [key, map.items.get(key), map.state.reviews[key]?.answers]) : []]));
}
export function evidenceBasis(map: Snapshot, r: Item) {
  const inputs = scope(map, r).flatMap(v => v.kind === 'outcome' || v.kind === 'task' ? [...v.start ?? [], ...v === r ? v.finish ?? [] : []] : []);
  return hash([basis(map, r), inputs.map(key => map.state.results[key])]);
}
export function mockInputs(map: Snapshot, r: Item) {
  const ids = r.kind === 'design' && r.view === 'mock' ? [r.id] : r.references ?? [];
  return ids.flatMap(key => {
    const mock = map.items.get(key);
    return mock?.kind === 'design' && mock.view === 'mock' ? [[mock, map.previews.get(key)]] : [];
  });
}
export function answerVersion(map: Snapshot, r: Item) {
  const mocks = mockInputs(map, r);
  return hash(mocks.length ? [r, ...mocks] : r);
}
export function verified(map: Snapshot, key: string, revision?: string, memo = new Map<string, boolean>()): boolean {
  if (memo.has(key)) return !!memo.get(key);
  const r = lookup(map, key);
  const result = map.state.results[key];
  const ok = r.kind === 'question' ? map.state.reviews[key]?.answerVersion === answerVersion(map, r) : !!result && !map.state.claims[key] && !result.pending &&
    (!revision || revision === result.revision) && result.basis === evidenceBasis(map, r) &&
    (map.waits.get(key) ?? []).every(dep => verified(map, dep, revision, memo));
  memo.set(key, ok);
  return ok;
}
function agreementsFor(map: Snapshot, record: Item) {
  return map.agreements.filter(a => (a.left === map.name || a.right === map.name) && record.rules?.[a.rule])
    .map(a => ({ peer: a.left === map.name ? a.right : a.left, rule: a.rule }));
}
export function constraints(map: Snapshot, record: Item) {
  const rules = new Map<string, string>();
  const conflicts: string[] = [];
  for (const r of scope(map, record)) for (const [key, value] of Object.entries(r.rules ?? {})) {
    if (rules.has(key) && rules.get(key) !== value) conflicts.push(`Conflicting rule ${key} at ${r.id}`);
    for (const { peer, rule } of agreementsFor(map, r)) {
      const values = map.peers[peer][rule];
      if (key === rule && (values?.length !== 1 || values[0] !== value)) conflicts.push(`${peer}: ${rule} requires ${values?.join(' or ') ?? 'review'}`);
    }
    rules.set(key, value);
  }
  return { rules: Object.fromEntries(rules), conflicts };
}
/** The unverified prerequisites of a task or outcome, including the start prerequisites of every outcome it serves. */
export function blockers(map: Snapshot, r: Item, finish = false) {
  if (r.kind !== 'task' && r.kind !== 'outcome') throw new Error(`Not work: ${r.id}`);
  const waits = new Set(finish ? map.waits.get(r.id) : r.start);
  for (const parent of scope(map, r)) if (parent.kind === 'outcome') {
    for (const key of parent.start ?? []) waits.add(key);
  }
  return [...waits].filter(key => !verified(map, key)).map(key => ({ id: key, title: lookup(map, key).title, owner: map.state.claims[key]?.holder }));
}
export function brief(map: Snapshot, key: string) {
  const r = lookup(map, key);
  const governing = scope(map, r);
  const requiredReading: string[] = [];
  const context = [...new Set([...governing.map(v => v.id), ...r.references ?? [], ...map.waits.get(r.id) ?? []])].map(ref => {
    const record = lookup(map, ref);
    if ((record.body?.length ?? 0) > 500) requiredReading.push(ref);
    return { id: ref, title: record.title, excerpt: record.body?.slice(0, 500), answer: record.kind === 'question' && verified(map, ref) ? map.state.reviews[ref]?.answers.at(-1) : undefined, result: map.state.results[ref] };
  });
  return { ...constraints(map, r), item: r, basis: basis(map, r), claim: map.state.claims[r.id], context, requiredReading,
    checkRepository: 'Check the current implementation and run the acceptance checks against the integrated revision.',
    startBlockers: blockers(map, r), finishBlockers: blockers(map, r, true) };
}
export function ready(map: Snapshot, area?: string) {
  if (map.state.closed) return { closed: map.state.closed, choices: [], total: 0 };
  const selected = area ? lookup(map, area).id : undefined;
  const memo = new Map<string, boolean>();
  const waiting = [];
  const choices = [];
  for (const r of map.items.values()) {
    if (r.kind !== 'task' || verified(map, r.id, undefined, memo) || (selected && !scope(map, r).some(parent => parent.id === selected))) continue;
    const owner = map.state.claims[r.id]?.holder;
    const start = blockers(map, r);
    const { conflicts } = constraints(map, r);
    const { id, title } = r;
    if (owner || start.length || conflicts.length || r.responsibility === 'Human') {
      waiting.push({ id, title, owner, start, conflicts, human: r.reason });
      continue;
    }
    const unlocks = (map.backlinks.get(id) ?? []).filter(ref => map.waits.get(ref)?.includes(id));
    choices.push({ id, title, unlocks, reason: unlocks.length ? `Needed by ${unlocks.join(', ')}` : 'Independent' });
  }
  choices.sort((a, b) => b.unlocks.length - a.unlocks.length || a.id.localeCompare(b.id));
  return { total: choices.length, choices: choices.slice(0, 10), waiting: choices.length ? [] : waiting.slice(0, 10), waitingCount: waiting.length };
}

const targeted = z.object({ id: text }).strict();
const held = targeted.extend({ generation: z.number().int().positive() });
export const workAction = z.discriminatedUnion('op', [
  targeted.extend({ op: z.literal('take'), recheckAt: text.optional() }),
  held.extend({ op: z.literal('release') }),
  held.extend({ op: z.literal('reassign'), holder: text, confirmed: z.literal(true) }),
  held.extend({ op: z.literal('refresh'), basis: text }),
  held.extend({ op: z.literal('submit'), evidence: text, revision: text, followups: z.array(item).optional(), finish: z.array(id).optional() }),
]);
export function work(map: Snapshot, actor: string, action: z.infer<typeof workAction>) {
  const r = lookup(map, action.id);
  if (r.kind !== 'task') throw new Error('Select a task');
  const key = r.id;
  const live = map.state.claims[key];
  const context = brief(map, key);
  if (action.op !== 'take' && (!live || live.generation !== action.generation || (action.op !== 'reassign' && live.holder !== actor))) throw new Error('Stale claim or wrong holder');
  if (action.op === 'release') {
    delete map.state.claims[key];
    return { released: key };
  }
  if (action.op === 'reassign') return take(map, key, action.holder, context.basis, live);
  if (r.responsibility === 'Human' || context.conflicts.length || context.startBlockers.length || (!live && verified(map, key, action.op === 'take' ? action.recheckAt : undefined))) throw new Error(`Not ready: ${JSON.stringify(context)}`);
  if (action.op === 'take') return { ...context, claim: take(map, key, actor, context.basis) };
  if (action.op === 'refresh') {
    if (action.basis !== context.basis) throw new Error('Read the changed brief first');
    live.basis = context.basis;
    return context;
  }
  if (live.basis !== context.basis) throw new Error('Rules or prerequisites changed. Read the brief and refresh before submitting');
  for (const next of action.followups ?? []) {
    if (map.items.has(next.id) || next.kind !== 'task' || !next.reason) throw new Error('Follow-ups need a new task ID and a reason');
    map.items.set(next.id, next);
  }
  let record: Item = r;
  // Parsed again so its keys keep the stored order, which every later read hashes.
  if (action.finish) map.items.set(key, record = item.parse({ ...r, finish: [...new Set([...r.finish ?? [], ...action.finish])] }));
  const pending = !!context.finishBlockers.length || !!action.finish?.some(dep => !verified(map, dep));
  map.state.results[key] = { evidence: action.evidence, revision: action.revision, basis: evidenceBasis(map, record), pending };
  if (pending) live.basis = basis(map, record);
  else delete map.state.claims[key];
  return { id: key, status: pending ? 'Ready to integrate' : 'Done' };
}
