import { afterEach, expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { take, transaction, type Snapshot } from './store.js';
import { hash, type Item } from './records.js';

const folders: string[] = [];
function setup() {
  const p = mkdtempSync(join(tmpdir(), 'records-'));
  folders.push(p);
  const items: Item[] = [{ id: 'O', title: 'Resume', kind: 'outcome', objective: true }, { id: 'T', title: 'Save', kind: 'task', check: 'Restart' }];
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
