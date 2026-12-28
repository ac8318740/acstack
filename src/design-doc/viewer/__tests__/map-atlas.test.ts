import { expect, it, vi } from 'vitest';
import { ABOUT, mapGraph, types, withPages } from '../map-atlas.js';
import { TYPES } from '../element-metadata.js';

// The canvas reads the page's embedded data when it loads; this test draws nothing.
vi.mock('../pack.js', () => ({ pack: {} }));

it('draws every record of a shown type and only the drawn links between two of them', () => {
  const node = (id: string, type: string) => ({ id, title: `Record ${id}`, type });
  const edge = (from: string, to: string, label: string, drawn = true) => ({ from, to, label, field: 'start', drawn });
  const atlas = { nodes: [node('O', 'outcome'), node('A', 'task'), node('Q', 'question'), node('W', 'architecture')],
    edges: [edge('O', 'A', 'Needs'), edge('A', 'Q', 'Starts after'), edge('Q', 'W', 'Affects'), edge('A', 'W', 'Refers to', false)] };
  const all = mapGraph('demo', atlas);
  expect(all.nodes.map(n => [n.id, n.label, n.elementKind])).toEqual([['O', 'Record O', 'outcome'], ['A', 'Record A', 'task'], ['Q', 'Record Q', 'question'], ['W', 'Record W', 'architecture']]);
  expect(all.edges.map(e => [e.fromNodeId, e.label, e.toNodeId])).toEqual([['O', 'Needs', 'A'], ['A', 'Starts after', 'Q'], ['Q', 'Affects', 'W']]);
  // Hiding questions removes the question and both links that touch it.
  // A record's state reaches its card as the record's own progress entry.
  expect(mapGraph('demo', { nodes: [{ ...node('A', 'task'), status: 'blocked' as const, state: 'Waiting' }], edges: [] }).nodes[0].progress).toEqual([{ id: 'A', title: 'Waiting', status: 'blocked' }]);
  const filtered = mapGraph('demo', atlas, new Set(['question']));
  expect(filtered.nodes.map(n => n.id)).toEqual(['O', 'A', 'W']);
  expect(filtered.edges.map(e => [e.fromNodeId, e.toNodeId])).toEqual([['O', 'A']]);
});

it('adds a card for each Design page that has records and hangs the top records from it', () => {
  const node = (id: string, type: string) => ({ id, title: id, type });
  const atlas = { nodes: [node('O', 'outcome'), node('A', 'task'), node('F', 'flow'), node('S', 'step'), node('W', 'architecture')],
    edges: [{ from: 'O', to: 'A', label: 'Needs', field: 'requiredFor', drawn: true }, { from: 'F', to: 'S', label: 'Contains', field: 'home', drawn: true },
      { from: 'A', to: 'W', label: 'Implements', field: 'implements', drawn: true }] };
  const paged = withPages(atlas, 'O', { overview: { title: 'Overview' }, flow: { title: 'Flows' }, architecture: { title: 'Architecture' } });
  // No Overview card: the map has no overview record.
  expect(paged.nodes.slice(5)).toEqual([{ id: 'page:flow', title: 'Flows', type: 'page' }, { id: 'page:architecture', title: 'Architecture', type: 'page' }]);
  // A step stays under its flow, and a component a task builds still hangs from its page.
  expect(paged.edges.slice(3).map(e => `${e.from} ${e.label} ${e.to}`)).toEqual(['O Described by page:flow', 'O Described by page:architecture',
    'page:flow Contains F', 'page:architecture Contains W']);
});

it('names and describes every type a filter can show', () => {
  for (const type of types) expect([type, TYPES[type], ABOUT[type]].every(Boolean), type).toBe(true);
});
