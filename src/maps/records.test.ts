import { expect, it } from 'vitest';
import { graph, item, type Item } from './records.js';

const records: Item[] = [
  { id: 'O', kind: 'outcome', title: 'Reliable transfers', objective: true },
  { id: 'D', kind: 'design', view: 'architecture', title: 'Store' },
  { id: 'Q', kind: 'question', title: 'Retention?', affects: ['D'], responsibility: 'Human' },
  { id: 'T', kind: 'task', title: 'Resume', check: 'Compare rows', implements: ['D'], start: ['Q'], finish: ['U'] },
  { id: 'U', kind: 'task', title: 'Integrate', check: 'Restart' },
];
it('round trips four kinds, infers objective, keeps references separate from waits', () => {
  const g = graph(JSON.parse(JSON.stringify(records)));
  expect([...g.items.values()]).toEqual(records);
  expect(g.children.get('O')).toEqual(['T', 'U']);
  expect(g.backlinks.get('D')).toEqual(['Q', 'T']);
  expect(g.items.get('T')).toMatchObject({ start: ['Q'], finish: ['U'] });
});
it('keeps each design field on its own page and rejects broken design links', () => {
  const design = { kind: 'design', title: 'X' };
  const store = { ...design, id: 'S', view: 'architecture', role: 'store', platform: 'Supabase', technology: 'Postgres', place: 'schema public',
    tables: [{ name: 'receipts', columns: [{ name: 'id', type: 'uuid', key: 'primary' }] }] };
  const extra = (...more: object[]) => graph([...records, store, { ...design, id: 'A', view: 'architecture', role: 'application',
    connections: [{ to: 'S', label: 'Saves receipts in' }] }, { ...design, id: 'F', view: 'flow' },
  { ...design, id: 'S1', view: 'step', home: 'F', from: 'A', to: 'S', outcome: 'Saved' }, { ...design, id: 'C', view: 'code', path: 'src/a.ts' }, ...more]);
  expect(extra().backlinks.get('S')).toEqual(['A', 'S1']);
  expect(() => item.parse({ ...design, id: 'B', view: 'flow', tables: store.tables })).toThrow(/Unrecognized key.*tables/);
  expect(() => item.parse({ ...store, role: 'service' })).toThrow(/role/);
  expect(() => item.parse({ ...store, details: {} })).toThrow(/details/);
  expect(() => extra({ ...design, id: 'S2', view: 'step', home: 'F', to: 'C' })).toThrow(/S2\.to: C is not another architecture record/);
  expect(() => extra({ ...design, id: 'S2', view: 'step', home: 'F', after: ['S2'] })).toThrow(/S2\.after/);
  expect(() => extra({ ...design, id: 'S2', view: 'step', home: 'F', after: ['S3'] }, { ...design, id: 'S3', view: 'step', home: 'F', after: ['S2'] })).toThrow(/Cycle/);
  expect(() => extra({ ...design, id: 'G', view: 'flow' }, { ...design, id: 'S2', view: 'step', home: 'G', after: ['S1'] })).toThrow(/another flow/);
  expect(() => extra({ ...design, id: 'B', view: 'architecture', connections: [{ to: 'lost', label: 'Calls' }] })).toThrow(/B\.connections.*lost/);
  expect(() => extra({ ...design, id: 'B', view: 'architecture', tables: [{ name: 't', columns: [{ name: 'r', type: 'uuid', references: 'receipts.gone' }] }] }))
    .toThrow(/t\.r references missing column receipts\.gone/);
  expect(() => extra({ ...design, id: 'C2', view: 'code', uses: [{ to: 'A', label: 'Calls' }] })).toThrow(/C2\.uses/);
});
it('rejects forged authority, bad types and impossible combined waits with paths', () => {
  for (const key of ['approved', 'claim', 'done', 'authority']) expect(() => item.parse({ ...records[0], [key]: true })).toThrow();
  const extra = (fields: object) => graph([...records, { ...records[4], id: 'V', ...fields }]);
  expect(() => extra({ implements: ['Q'] })).toThrow(/V.*implements.*Q/);
  expect(() => extra({ start: ['lost'] })).toThrow(/V.*start.*lost/);
  expect(() => extra({ finish: ['O'] })).toThrow(/O -> V -> O/);
  expect(() => graph([...records.slice(0, 4), { ...records[4], start: ['T'] }])).toThrow(/T -> U -> T|U -> T -> U/);
});
