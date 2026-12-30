import { afterEach, expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { take, transaction, type Snapshot } from './store.js';
import { hash, type Item } from './records.js';
import { approvalScope, reviewState, submitReview } from './consent.js';

const folders: string[] = [];
function setup(...extra: Item[]) {
  const p = mkdtempSync(join(tmpdir(), 'records-'));
  folders.push(p);
  const items: Item[] = [{ id: 'O', title: 'Resume', kind: 'outcome', objective: true }, { id: 'T', title: 'Save', kind: 'task', check: 'Restart' }, ...extra];
  transaction(p, 'demo', { actor: 'a', requestId: 'init', expected: 'new', action: items }, () => true, items);
  const read = () => transaction(p, 'demo', null, map => map);
  return { p, read, items };
}
afterEach(() => { for (const p of folders.splice(0)) rmSync(p, { recursive: true }); });
it('keeps one claim across retry, stale writes, lost index, reassignment and missing ownership', () => {
  const { p, read } = setup();
  const req = { actor: 'a', expected: read().revision, requestId: 'one', action: 'take' };
  const claim = (map: Snapshot) => take(map, 'T', 'a', 'first');
  const first = transaction(p, 'demo', req, claim);
  expect(transaction(p, 'demo', req, claim)).toEqual(first);
  expect(() => transaction(p, 'demo', { ...req, requestId: 'two' }, claim)).toThrow(/Stale/);
  rmSync(join(p, 'coordination/index'), { recursive: true });
  expect(read().state.claims.T).toEqual(first);
  const second = { ...req, expected: read().revision, requestId: 'two' };
  expect(() => transaction(p, 'demo', second, claim)).toThrow(/conflict/);
  transaction(p, 'demo', second, map => take(map, 'T', 'b', 'next', first));
  expect(read().state.claims.T.generation).toBe(2);
  expect(() => take(read(), 'T', 'c', 'lost', first)).toThrow(/conflict/);
  rmSync(join(p, 'coordination/claims/demo.json'));
  expect(read).toThrow(/ownership/);
});
it('rolls forward interrupted writes and refuses to overwrite an outside change', () => {
  const { p, items, read } = setup();
  const { state } = read();
  const writes = items.map(value => ({ key: value.id, before: hash(value), value: { ...value, title: 'Revised' } }));
  for (const w of writes) state.versions[w.key] = hash(w.value);
  const file = join(state.directory, 'T.json');
  writeFileSync(join(state.directory, 'O.json'), JSON.stringify(writes[0].value));
  writeFileSync(join(p, 'coordination/claims/demo.json.pending'), JSON.stringify({ state, writes }));
  expect(read().items.get('T')?.title).toBe('Revised');
  const outside = JSON.stringify({ ...items[1], title: 'Outside' });
  writeFileSync(file, outside);
  const map = read();
  expect(map.external).toEqual(['T']);
  expect(() => transaction(p, 'demo', { actor: 'a', expected: map.revision, requestId: 'edit', action: 'take' }, () => true)).toThrow(/external/);
  expect(readFileSync(file, 'utf8')).toBe(outside);
});

const mock = { id: 'M', title: 'Screen', kind: 'design', view: 'mock', path: 'screen.html' } as const;
const page = { id: 'P', title: 'Form', kind: 'design', view: 'overview', ui: true } as const;
function previews(...extra: Item[]) {
  const { p, read } = setup(...extra);
  const dir = join(read().state.directory, '..', 'mocks');
  mkdirSync(dir);
  let n = 0;
  const send = (action: unknown, expected = read().revision) => submitReview(p, 'demo', { actor: 'user', expected, requestId: `r${++n}`, action });
  const state = (id: string) => { const map = read(); return reviewState(map, map.items.get(id)!); };
  return { dir, file: join(dir, mock.path), read, send, state };
}
const approve = { op: 'approve', selection: 'all', explicit: true };
it('requires a fresh answer after a directly referenced mock changes', () => {
  const { file, send, state } = previews(mock, { kind: 'question', id: 'Q', title: 'Keep this?', references: ['M'], affects: ['T'] });
  writeFileSync(file, 'First');
  send({ ...approve, answers: { Q: 'Yes' } });
  expect(state('T').approved).toBe(true);
  writeFileSync(file, 'Second');
  expect(state('T').blockers).toContain('Answer Q');
  send({ op: 'answer', id: 'Q', answer: 'Still yes' });
  expect(state('T').blockers).toEqual([]);
  writeFileSync(file, 'Third');
  expect(state('T').blockers).toContain('Answer Q');
});
it('binds approval to the displayed HTML only for the mock and its references', () => {
  const { file, read, send, state } = previews(mock, { ...page, references: ['M'] });
  expect(() => send(approve)).toThrow(/mock/);
  writeFileSync(file, '<p>First</p>');
  expect(read().previews.get('M')).toBe('<p>First</p>');
  send(approve);
  const { revision, items } = read();
  expect(state('T').version).toBe(hash([items.get('T'), undefined, [], []]));
  expect(state('P').approved).toBe(true);
  writeFileSync(file, '<p>Other</p>');
  expect(() => send(approve, revision)).toThrow(/Stale/);
  expect(state('M').approved).toBe(false);
  expect(state('P').approved).toBe(false);
  expect(state('T').approved).toBe(true);
});
it('requires an explicit reason scoped to one UI design and version', () => {
  const { send, state, read } = previews(page, { ...page, id: 'B' }, mock);
  const waive = { op: 'waive', id: 'P', reason: 'Text-only change', explicit: true };
  for (const invalid of [{ explicit: false }, { reason: ' ' }, { id: 'M' }, { id: 'T' }]) expect(() => send({ ...waive, ...invalid })).toThrow();
  send(waive);
  expect(state('P').waiver).toBe(waive.reason);
  expect(state('B').gaps.join()).toMatch(/mock/);
  send({ ...approve, selection: ['P'] });
  expect(state('P').approved).toBe(true);
  writeFileSync(join(read().state.directory, 'P.json'), JSON.stringify({ ...page, title: 'New form' }));
  expect(state('P').waiver).toBeUndefined();
  expect(state('P').gaps.join()).toMatch(/mock/);
});
it('links each blocker to its action and expands nested approval targets', () => {
  const { send, state, read } = previews({ ...page, variants: ['A', 'B'] }, { ...page, id: 'Child', home: 'P' },
    { ...mock, home: 'Child' }, { id: 'Q', kind: 'question', title: 'When?', affects: ['P'] });
  send({ op: 'comment', id: 'Q', text: 'Clarify' });
  expect(state('P').actions).toEqual([{ id: 'Q', op: 'answer' }, { id: 'Q', op: 'resolve' }, { id: 'P', op: 'choose' }]);
  expect(approvalScope(read(), ['P'])).toEqual(new Set(['P', 'Child', 'M']));
});
it('keeps unsafe or invalid previews out of the snapshot', () => {
  const { file, dir, read } = previews(mock, { ...mock, id: 'Escape', path: '../outside.html' });
  const outside = join(dir, '..', 'outside.html');
  writeFileSync(outside, '<p>Outside</p>');
  for (const bad of [' ', Buffer.from([255]), 'a'.repeat(1048577)]) {
    writeFileSync(file, bad);
    expect(read().previews.size).toBe(0);
  }
  rmSync(file);
  symlinkSync(outside, file);
  expect(read().previews.size).toBe(0);
  rmSync(dir, { recursive: true });
  symlinkSync(join(dir, '..'), dir, 'dir');
  writeFileSync(join(dir, '..', mock.path), '<p>Outside</p>');
  expect(read().previews.size).toBe(0);
});
