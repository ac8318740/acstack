import { expect, it } from 'vitest';
import { linkedColumns } from '../map-atlas.js';

it('puts the selected record between the records that link to it and the records it links to', () => {
  const nodes = ['A', 'B', 'C', 'D', 'E'].map(id => ({ id, title: id, type: 'task' as const }));
  const edge = (from: string, to: string) => ({ from, to, label: '', field: 'start' });
  const columns = linkedColumns({ nodes, edges: [edge('A', 'B'), edge('B', 'C'), edge('B', 'A'), edge('D', 'E'), edge('B', 'C')] }, nodes[1]);
  expect(columns.map(c => [c.label, c.ids])).toEqual([['Linked from · 1', ['A']], ['Task', ['B']], ['Links to · 1', ['C']]]);
  expect(linkedColumns({ nodes, edges: [] }, nodes[0]).map(c => c.ids)).toEqual([['A']]);
});
