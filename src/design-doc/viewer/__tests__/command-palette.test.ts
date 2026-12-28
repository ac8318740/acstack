import { expect, it } from 'vitest';
import { rankCommands } from '../command-ranking.js';

const commands = [
  { id: 'T11', title: 'Verify warehouse receipts', group: 'Task' },
  { id: 'T1', title: 'Receipt', group: 'Task' },
  { id: 'T2', title: 'Receipt history', group: 'Task' },
  { id: 'nav', title: 'Dependencies', group: 'Plan', keywords: 'graph' },
];
const ids = (query: string) => rankCommands(commands, query).map(c => c.id);
it('puts exact identifiers, titles and word starts first', () => {
  expect(ids('t1')[0]).toBe('T1');
  expect(ids('receipt')).toEqual(['T1', 'T2', 'T11']);
  expect(ids('  graph plan ')).toEqual(['nav']);
});
it('allows abbreviations, transpositions and unordered terms but requires every word', () => {
  expect(ids('rcpt')[0]).toBe('T1');
  expect(ids('reciept warehouse')).toEqual(['T11']);
  expect(ids('receipt absent')).toEqual([]);
  expect(ids('t99')).toEqual([]);
});
it('ranks before limiting even beyond the first page', () => {
  const all = Array.from({ length: 10000 }, (_, i) => ({ id: `T${i}`, title: `Batch ${i}`, group: 'Task' }));
  expect(rankCommands(all, 'T9999')[0].id).toBe('T9999');
  expect(rankCommands(all, 'batch').length).toBeLessThanOrEqual(50);
});
