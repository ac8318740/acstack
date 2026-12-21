import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { projectDiagram, type Diagram, type DiagramEdge, type DiagramNode, type MeasuredGeometry, buildDiagram, CARD_WIDTH, type Box, type Point } from '../alignment-graph.js';
import { estimateGeometry, expandStates, layoutFixtures, scoreDiagram } from './layout-fixtures.js';
import { orderKept, placeDiagram } from '../layout-place.js';
import { designDocToPack } from '../../doc.js';
import { EX, exampleDesign } from '../../../test-project.js';
import { AlignmentPackSchema, type AlignmentGraph } from '../../packs.js';

// Geometry shared by the compact-layout and full-expansion checks.
const epsilon = 1e-6;
const overlap = (a: number, b: number, c: number, d: number) => Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d));
const overlaps = (a: Box, b: Box) => overlap(a.x, a.x + a.width, b.x, b.x + b.width) > epsilon
  && overlap(a.y, a.y + a.height, b.y, b.y + b.height) > epsilon;
const segments = (edge: DiagramEdge) => edge.points.slice(1).map((end, index) => ({ start: edge.points[index], end }));

describe('layout-place', () => {
  const node = (id: string, parentId?: string, kind: DiagramNode['kind'] = 'item'): DiagramNode =>
    ({ id, kind, refId: id, label: id, summary: id, parentId, x: 0, y: 0, width: 0, height: 0 });
  const edge = (source: string, target: string, id = `${source}->${target}`): DiagramEdge =>
    ({ id, source, target, label: '', childEdgeIds: [], points: [], path: '' });
  const diagram = (nodes: DiagramNode[], edges: DiagramEdge[]): Diagram => ({ nodes, edges, nodeToVisible: {} });
  // Cards 100 x 50, group headers 40 high; labels as given.
  const measure = (nodes: DiagramNode[], labels: MeasuredGeometry['labels'] = {}): MeasuredGeometry =>
    ({ nodes: Object.fromEntries(nodes.map(item => [item.id, item.kind === 'group' ? { width: 100, height: 40 } : { width: 100, height: 50 }])), labels });
  const place = (nodes: DiagramNode[], edges: DiagramEdge[], orientation: 'left-to-right' | 'top-to-bottom' = 'left-to-right', previous?: Parameters<typeof placeDiagram>[3], labels?: MeasuredGeometry['labels']) => {
    const placed = placeDiagram(diagram(nodes, edges), measure(nodes, labels), orientation, previous);
    return { ...placed, at: Object.fromEntries(placed.nodes.map(item => [item.id, item])) };
  };
  const chain = (count: number) => {
    const nodes = Array.from({ length: count }, (_, index) => node(`n${index}`));
    return { nodes, edges: nodes.slice(1).map((item, index) => edge(nodes[index].id, item.id)) };
  };
  const cardsOverlap = (a: DiagramNode, b: DiagramNode) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  describe('placeDiagram', () => {
    it('ranks along the flow and stacks siblings across it', () => {
      const { at } = place([node('a'), node('b'), node('c')], [edge('a', 'b'), edge('a', 'c')]);
      expect(at.b.x).toBeGreaterThan(at.a.x + at.a.width);
      expect(at.c.x).toBe(at.b.x);
      expect(at.c.y).not.toBe(at.b.y);
      const down = place([node('a'), node('b'), node('c')], [edge('a', 'b'), edge('a', 'c')], 'top-to-bottom').at;
      expect(down.b.y).toBeGreaterThan(down.a.y + down.a.height);
      expect(down.c.y).toBe(down.b.y);
    });

    it('places an expanded group with no visible children as a box around its header', () => {
      const { at } = place([node('a'), node('empty', undefined, 'group')], [edge('a', 'empty')]);
      expect(at.empty.width).toBeGreaterThanOrEqual(100);
      expect(at.empty.height).toBeGreaterThan(40);
      expect(at.empty.x).toBeGreaterThan(at.a.x + at.a.width);
    });

    it('moves a child fed only from outside to the first rank of its group', () => {
      const nodes = [node('outside'), node('g', undefined, 'group'), node('first', 'g'), node('second', 'g'), node('entry', 'g')];
      const { at } = place(nodes, [edge('first', 'second'), edge('outside', 'entry')], 'left-to-right', { bands: { '': 1, g: 1 } });
      expect(at.entry.x).toBe(at.first.x);
      expect(at.second.x).toBeGreaterThan(at.first.x);
    });

    it('wraps a long chain into bands that snake back, so each band continues under the last', () => {
      const { nodes, edges } = chain(8);
      const { at, bands } = place(nodes, edges);
      expect(bands['']).toBeGreaterThan(1);
      const perBand = Math.ceil(8 / bands['']);
      const last = at[`n${perBand - 1}`], next = at[`n${perBand}`];
      expect(next.y).toBeGreaterThan(last.y + last.height);
      expect(next.x).toBe(last.x);
    });

    it('does not leave an empty card gap for a shortcut that turns into the next band', () => {
      const { nodes, edges } = chain(4);
      const previous = { bands: { '': 2 } };
      const plain = place(nodes, edges, 'left-to-right', previous);
      const shortcut = place(nodes, [...edges, edge('n0', 'n2')], 'left-to-right', previous);
      expect(shortcut.at.n2.y).toBe(plain.at.n2.y);
    });

    it('keeps terminal branches aligned with their sources when a wrapped chain expands', () => {
      const { nodes, edges } = chain(4);
      nodes.push(node('left'), node('right'));
      edges.push(edge('n2', 'right'), edge('n3', 'left'), edge('n1', 'n3'));
      const labels = Object.fromEntries(edges.map(link => [link.id, { width: 120, height: 28 }]));
      const closed = place(nodes, edges, 'left-to-right', undefined, labels);
      const opened = place(nodes.map(item => item.id === 'n3' ? node(item.id, undefined, 'group') : item)
        .concat(node('inside', 'n3')), edges, 'left-to-right', closed, labels);
      for (const { at } of [closed, opened]) {
        expect(at.n2.y).toBe(at.n3.y);
        expect(at.left.y).toBe(at.right.y);
        for (const [leaf, source] of [[at.left, at.n3], [at.right, at.n2]]) {
          expect(leaf.x + leaf.width / 2).toBe(source.x + source.width / 2);
          expect(leaf.y).toBeGreaterThan(source.y + source.height);
        }
      }
    });

    it('keeps an outward path clear when two siblings share a destination in the next row', () => {
      const nodes = [node('g', undefined, 'group'), node('entry', 'g'), node('worker', 'g'), node('log', 'g'), node('outside')];
      const edges = [edge('entry', 'worker'), edge('entry', 'log'), edge('worker', 'log'), edge('worker', 'outside')];
      const { at } = place(nodes, edges, 'left-to-right', { bands: { g: 2 } });
      expect(at.log.y).toBeGreaterThan(at.entry.y);
      expect(at.log.x).toBe(at.entry.x);
    });

    it('lines up each external output with the child that calls it', () => {
      const { nodes, edges } = chain(3);
      nodes.push(node('g', undefined, 'group'), node('entry', 'g'), node('worker', 'g'), node('left'), node('right'));
      edges.push(edge('n2', 'entry'), edge('entry', 'worker'), edge('worker', 'left'), edge('n2', 'right'));
      const { at } = place(nodes, edges, 'left-to-right', { bands: { '': 3, g: 1 } });
      expect(at.left.x).toBe(at.worker.x);
      expect(at.left.y).toBeGreaterThan(at.g.y + at.g.height);
    });

    it('chooses the band count whose shape fits the screen', () => {
      const { nodes, edges } = chain(8);
      const wide = place(nodes, edges, 'left-to-right').bands[''];
      const tall = place(nodes, edges, 'top-to-bottom').bands[''];
      expect(wide).toBeGreaterThan(1);
      expect(tall).toBeGreaterThan(1);
      for (const orientation of ['left-to-right', 'top-to-bottom'] as const) {
        const placed = place(nodes, edges, orientation);
        const width = Math.max(...placed.nodes.map(item => item.x + item.width)), height = Math.max(...placed.nodes.map(item => item.y + item.height));
        expect(width / height).toBeGreaterThan(0.8);
        expect(width / height).toBeLessThan(3.2);
      }
    });

    it('keeps a previous band count while it fits within 4 times the best, and drops it beyond', () => {
      const { nodes, edges } = chain(12);
      expect(place(nodes, edges).bands['']).toBe(3);
      // Two bands fit within the slack; one band (a single long row) does not.
      expect(place(nodes, edges, 'left-to-right', { bands: { '': 2 } }).bands['']).toBe(2);
      expect(place(nodes, edges, 'left-to-right', { bands: { '': 1 } }).bands['']).toBe(3);
    });

    it('never wraps into bands of a single rank', () => {
      const { nodes, edges } = chain(3);
      expect(place(nodes, edges, 'left-to-right', { bands: { '': 3 } }).bands['']).not.toBe(3);
    });

    it('stacks the labels of links joining the same two cards in the gap between them', () => {
      const twice = [edge('a', 'b', 'first'), edge('a', 'b', 'second')];
      const at = place([node('a'), node('b')], twice, 'left-to-right', { bands: { '': 1 } }, { first: { width: 100, height: 20 }, second: { width: 120, height: 20 } }).at;
      expect(at.b.x - at.a.x - at.a.width).toBe(100 + 120 + 2 * 16);
      // A link back between the same two cards shares their stretch, so its label stacks too.
      const both = [edge('a', 'b', 'first'), edge('b', 'a', 'second')];
      const back = place([node('a'), node('b')], both, 'left-to-right', { bands: { '': 1 } }, { first: { width: 100, height: 20 }, second: { width: 120, height: 20 } }).at;
      expect(back.b.x - back.a.x - back.a.width).toBe(100 + 120 + 2 * 16);
    });

    it('widens a rank gap to fit the label leaving it and the arrows passing through it', () => {
      const plain = place([node('a'), node('b')], [edge('a', 'b')], 'left-to-right', { bands: { '': 1 } }).at;
      expect(plain.b.x - plain.a.x - plain.a.width).toBe(48);
      // Extra cards feeding b keep the layout in one band, so the gap is measured along a row.
      const fillers = ['f1', 'f2', 'f3', 'f4'].map(id => node(id));
      const feeds = fillers.map(item => edge(item.id, 'b'));
      const labelled = place([node('a'), node('b'), ...fillers], [edge('a', 'b'), ...feeds], 'left-to-right', undefined, { 'a->b': { width: 200, height: 20 } }).at;
      expect(labelled.b.x - labelled.a.x - labelled.a.width).toBe(200 + 2 * 16);
      const many = Array.from({ length: 8 }, (_, index) => edge('a', 'c', `a->c ${index}`));
      const busy = place([node('a'), node('b'), node('c'), ...fillers], [edge('a', 'b'), edge('b', 'c'), ...many, ...feeds]).at;
      // 13 arrows leave the first rank: one lane each, one spare, and 8 px clearance on both sides.
      expect(busy.b.x - busy.a.x - busy.a.width).toBe((13 + 1) * 12 + 16);
    });

    it('orders a group\'s children by where their neighbours outside the group sit', () => {
      const nodes = [node('top'), node('bottom'), node('g', undefined, 'group'), node('one', 'g'), node('two', 'g')];
      const { at } = place(nodes, [edge('top', 'two'), edge('bottom', 'one')], 'left-to-right', { bands: { '': 1, g: 1 } });
      expect(at.top.y).toBeLessThan(at.bottom.y);
      expect(at.two.y).toBeLessThan(at.one.y);
    });

    it('keeps every card\'s place across expanding and collapsing a group, making room for the group', () => {
      const outside = [node('hub'), node('side'), node('next'), node('last')];
      const links = [edge('hub', 'g'), edge('hub', 'side'), edge('g', 'next'), edge('side', 'last'), edge('hub', 'next')];
      const collapsed = [...outside, node('g')];
      const expanded = [...outside, node('g', undefined, 'group'), node('x', 'g'), node('y', 'g'), node('z', 'g')];
      for (const orientation of ['left-to-right', 'top-to-bottom'] as const) {
        const closed = place(collapsed, links, orientation);
        const opened = placeDiagram(diagram(expanded, links), measure(expanded), orientation, closed);
        const closedAgain = placeDiagram(diagram(collapsed, links), measure(collapsed), orientation, opened);
        expect(orderKept(closed, opened), orientation).toBe(1);
        expect(orderKept(opened, closedAgain), orientation).toBe(1);
      }
    });

    it('stays near a fresh layout\'s size across repeated toggles and card size changes', () => {
      // A fresh layout with the same band counts: a kept band count may legitimately change the shape.
      const extent = (nodes: DiagramNode[]) => [Math.max(...nodes.map(item => item.x + item.width)) - Math.min(...nodes.map(item => item.x)), Math.max(...nodes.map(item => item.y + item.height)) - Math.min(...nodes.map(item => item.y))];
      const steps = (label: string, views: [Diagram, MeasuredGeometry][], orientation: 'left-to-right' | 'top-to-bottom') => {
        let previous: ReturnType<typeof placeDiagram> | undefined;
        for (let step = 0; step < 16; step++) {
          const [projection, measured] = views[step % 2];
          const placed = placeDiagram(projection, measured, orientation, previous);
          const fresh = extent(placeDiagram(projection, measured, orientation, previous && { bands: previous.bands }).nodes);
          extent(placed.nodes).forEach((length, axis) => expect(length, `${label} ${orientation} step ${step} axis ${axis}`).toBeLessThanOrEqual(fresh[axis] * 1.1));
          previous = placed;
        }
      };
      for (const orientation of ['left-to-right', 'top-to-bottom'] as const) for (const [name, graph] of Object.entries(layoutFixtures)) {
        const all = graph.groups.filter(group => group.id !== 'design:root').map(group => group.id);
        const view = (expanded: string[]): [Diagram, MeasuredGeometry] => [projectDiagram(graph, expanded), estimateGeometry(graph, expanded)];
        // Expand then collapse each group, 8 times.
        for (const group of all) steps(`${name} ${group}`, [view([]), view([group])], orientation);
        // Only the card sizes change, as on zoom.
        const [projection, measured] = view(all);
        const grown = { ...measured, nodes: Object.fromEntries(Object.entries(measured.nodes).map(([id, size]) => [id, { width: size.width + 80, height: size.height + 80 }])) };
        steps(`${name} sizes`, [[projection, measured], [projection, grown]], orientation);
      }
    }, 120_000);

    it('packs a chain afresh when the previous layout wrapped it into a different band count', () => {
      const { nodes, edges } = chain(12);
      const fresh = place(nodes, edges);
      // The previous layout snaked two cards per band.
      const previous = nodes.map((item, index) => ({ ...item, width: 100, height: 50, x: (Math.floor(index / 2) % 2 ? 1 - (index % 2) : index % 2) * 148, y: Math.floor(index / 2) * 114 }));
      const again = place(nodes, edges, 'left-to-right', { nodes: previous });
      expect(Object.values(again.at).map(item => [item.x, item.y])).toEqual(Object.values(fresh.at).map(item => [item.x, item.y]));
    });

    it('reserves the entire expanded header row for its right-aligned control', () => {
      const nodes = [node('g', undefined, 'group'), node('a', 'g'), node('b', 'g')];
      const measured: MeasuredGeometry = {
        nodes: { g: { width: 300, height: 160, headers: [{ width: 640, height: 76 }] }, a: { width: 300, height: 100 }, b: { width: 300, height: 100 } }, labels: {},
      };
      const projection = diagram(nodes, [edge('a', 'b')]);
      const [wide, first] = placeDiagram(projection, measured, 'left-to-right', undefined, false).nodes;
      expect(wide).toMatchObject({ headerWidth: wide.width, headerHeight: 76 });
      expect(first.y - wide.y).toBe(76 + 40);
      const [narrow, top] = placeDiagram(projection, measured, 'top-to-bottom', undefined, false).nodes;
      expect(narrow).toMatchObject({ headerWidth: 300, headerHeight: 160 });
      expect(top.y - narrow.y).toBe(160 + 40);
    });

    it('sizes groups around their children with room for the header', () => {
      const nodes = [node('g', undefined, 'group'), node('a', 'g'), node('b', 'g')];
      const { at } = place(nodes, [edge('a', 'b')]);
      expect(at.g.headerHeight).toBe(40);
      for (const kid of [at.a, at.b]) {
        expect(kid.x).toBeGreaterThanOrEqual(at.g.x + 24);
        expect(kid.y).toBeGreaterThanOrEqual(at.g.y + 40 + 24);
        expect(kid.x + kid.width).toBeLessThanOrEqual(at.g.x + at.g.width - 24);
        expect(kid.y + kid.height).toBeLessThanOrEqual(at.g.y + at.g.height - 24);
      }
    });

    it('never overlaps two boxes that are not nested, on every fixture view', () => {
      for (const graph of Object.values(layoutFixtures)) {
        for (const [, expanded] of expandStates(graph)) {
          for (const orientation of ['left-to-right', 'top-to-bottom'] as const) {
            const placed = placeDiagram(projectDiagram(graph, expanded), estimateGeometry(graph, expanded), orientation);
            const byId = new Map(placed.nodes.map(item => [item.id, item]));
            const nested = (inner: DiagramNode, outer: DiagramNode) => {
              for (let parent = inner.parentId; parent; parent = byId.get(parent)?.parentId) if (parent === outer.id) return true;
              return false;
            };
            for (const [index, first] of placed.nodes.entries()) {
              for (const second of placed.nodes.slice(index + 1)) {
                if (!nested(first, second) && !nested(second, first)) expect(cardsOverlap(first, second), `${first.id} / ${second.id}`).toBe(false);
              }
            }
          }
        }
      }
    });
  });
});

describe('compact-layout', () => {
  const authoredGraph = () => designDocToPack(exampleDesign()).graph;

  // Browser-measured content sizes, in diagram pixels; no saved positions or layout settings.
  const contentHeights: Record<string, number> = {
    [`group:design:container:${EX['acstack']}`]: 106,
    [`group:design:container:${EX['cli']}`]: 107,
    [`item:${EX['user']}`]: 94,
    [`item:${EX['design-source']}`]: 94,
    [`item:${EX['github']}`]: 94,
    [`item:${EX['skills']}`]: 94,
    [`item:${EX['host']}`]: 136,
    [`item:${EX['review-runtime']}`]: 136,
    [`item:${EX['viewer']}`]: 117,
  };

  function measuredGeometry(graph: AlignmentGraph, expanded: string[]): MeasuredGeometry {
    const projection = projectDiagram(graph, expanded);
    return {
      nodes: Object.fromEntries(projection.nodes.map(node => [node.id, {
        width: 300,
        height: node.kind === 'folded-group' ? 140 : contentHeights[node.id],
      }])),
      labels: Object.fromEntries(projection.edges.map(edge => [edge.id, {
        width: 196,
        height: edge.childEdgeIds.some(id => ['002-010', '007-008'].includes(id)) ? 44 : 28,
      }])),
    };
  }

  function metrics(diagram: Diagram) {
    const boxes = [...diagram.nodes, ...diagram.edges.map(edge => edge.labelBox!)];
    const points = [...boxes.flatMap(box => [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }]), ...diagram.edges.flatMap(edge => edge.points)];
    const width = Math.max(...points.map(point => point.x)) - Math.min(...points.map(point => point.x));
    const height = Math.max(...points.map(point => point.y)) - Math.min(...points.map(point => point.y));
    const routeLength = diagram.edges.reduce((sum, edge) => sum + edge.points.slice(1).reduce((length, point, index) =>
      length + Math.abs(point.x - edge.points[index].x) + Math.abs(point.y - edge.points[index].y), 0), 0);
    return { width, height, area: width * height, routeLength };
  }

  function expectReadable(diagram: Diagram, graph: AlignmentGraph, measured: MeasuredGeometry) {
    expect(diagram.edges.flatMap(edge => edge.childEdgeIds).sort()).toEqual(graph.edges.map(edge => edge.id).sort());
    for (const node of diagram.nodes) {
      const size = measured.nodes[node.id];
      if (node.kind === 'group') {
        expect(node.headerHeight, node.id).toBe(size.height);
        expect(node.width, node.id).toBeGreaterThanOrEqual(size.width);
      } else {
        expect({ width: node.width, height: node.height }, node.id).toEqual(size);
      }
      if (node.parentId) {
        const parent = diagram.nodes.find(candidate => candidate.id === node.parentId)!;
        expect(node.x, node.id).toBeGreaterThanOrEqual(parent.x);
        expect(node.x + node.width, node.id).toBeLessThanOrEqual(parent.x + parent.width);
        expect(node.y, node.id).toBeGreaterThanOrEqual(parent.y + parent.headerHeight!);
        expect(node.y + node.height, node.id).toBeLessThanOrEqual(parent.y + parent.height);
      }
    }
    const obstacles = diagram.nodes.map(node => node.kind === 'group' ? { ...node, width: Math.min(node.width, CARD_WIDTH), height: node.headerHeight! } : node);
    for (const [index, obstacle] of obstacles.entries()) {
      for (const other of obstacles.slice(index + 1)) expect(overlaps(obstacle, other), `${obstacle.id} overlaps ${other.id}`).toBe(false);
    }
    for (const edge of diagram.edges) {
      expect(edge.points.length, edge.id).toBeGreaterThanOrEqual(2);
      for (const id of edge.childEdgeIds) {
        const relationship = graph.edges.find(candidate => candidate.id === id)!;
        expect(edge.source, id).toBe(diagram.nodeToVisible[relationship.fromNodeId]);
        expect(edge.target, id).toBe(diagram.nodeToVisible[relationship.toNodeId]);
      }
      const label = edge.labelBox!;
      expect(label.lines.join(' '), edge.id).toBe(edge.label);
      expect({ width: label.width, height: label.height }, edge.id).toEqual(measured.labels[edge.id]);
      for (const obstacle of obstacles) expect(overlaps(label, obstacle), `${edge.id} label overlaps ${obstacle.id}`).toBe(false);
      for (const other of diagram.edges.filter(other => other !== edge)) {
        expect(overlaps(label, other.labelBox!), `${edge.id} label overlaps ${other.id}`).toBe(false);
      }
      for (const { start, end } of segments(edge)) {
        expect([start.x, start.y, end.x, end.y].every(Number.isFinite), edge.id).toBe(true);
        const vertical = Math.abs(start.x - end.x) < epsilon;
        expect(vertical || Math.abs(start.y - end.y) < epsilon, edge.id).toBe(true);
        const boxes = [...obstacles, ...diagram.edges.filter(other => other !== edge).map(other => other.labelBox!)];
        for (const box of boxes) {
          const enters = vertical
            ? start.x > box.x + epsilon && start.x < box.x + box.width - epsilon && overlap(start.y, end.y, box.y, box.y + box.height) > epsilon
            : start.y > box.y + epsilon && start.y < box.y + box.height - epsilon && overlap(start.x, end.x, box.x, box.x + box.width) > epsilon;
          expect(enters, `${edge.id} crosses a card, header, or another label`).toBe(false);
        }
      }
    }
    for (const [index, a] of diagram.edges.entries()) for (const b of diagram.edges.slice(index + 1)) {
      for (const first of segments(a)) for (const second of segments(b)) {
        const vertical = Math.abs(first.start.x - first.end.x) < epsilon && Math.abs(second.start.x - second.end.x) < epsilon;
        const horizontal = Math.abs(first.start.y - first.end.y) < epsilon && Math.abs(second.start.y - second.end.y) < epsilon;
        if (!vertical && !horizontal) continue;
        const run = vertical
          ? overlap(first.start.y, first.end.y, second.start.y, second.end.y)
          : overlap(first.start.x, first.end.x, second.start.x, second.end.x);
        const clearance = Math.abs(vertical ? first.start.x - second.start.x : first.start.y - second.start.y);
        if (run > 12 + epsilon) expect(clearance, `${a.id} and ${b.id} parallel runs`).toBeGreaterThanOrEqual(12 - epsilon);
      }
    }
  }

  describe('measured compact design layout', () => {
    it('keeps a measured nested fan-out compact without sacrificing route or label clearance', async () => {
      const graph = AlignmentPackSchema.parse({
        packVersion: 'compact@v1', source: { map: { id: 'compact', version: 'v1' } },
        graph: {
          groups: [
            { id: 'design:root', label: 'Root', summary: 'Root' },
            { id: 'outer', parentGroupId: 'design:root', label: 'Outer', summary: 'Outer' },
            { id: 'inner', parentGroupId: 'outer', label: 'Inner', summary: 'Inner' },
          ],
          nodes: [
            { id: 'z', groupId: 'design:root', label: 'Receiver', summary: 'Receives data' },
            { id: 's', groupId: 'outer', label: 'Sender', summary: 'Sends data' },
            ...Array.from({ length: 3 }, (_, i) => ({ id: `n${i}`, groupId: 'inner', label: `Worker ${i}`, summary: 'Prepares data' })),
          ],
          edges: [
            ...Array.from({ length: 3 }, (_, i) => ({ id: `e${i}`, fromNodeId: 's', toNodeId: `n${i}`, relationship: 'design', label: 'Transfers prepared data', summary: 'Data' })),
            { id: 'boundary', fromNodeId: 'n0', toNodeId: 'z', relationship: 'design', label: 'Sends external data', summary: 'Data' },
          ],
          aggregateEdges: [],
        },
        viewState: { globalDepth: 1, expandedGroups: ['outer', 'inner'], semanticZoom: 'business' },
      }).graph;
      const expanded = ['outer', 'inner'];
      const projection = projectDiagram(graph, expanded);
      const measured: MeasuredGeometry = {
        nodes: Object.fromEntries(projection.nodes.map(node => [node.id, { width: 300, height: node.kind === 'group' ? 246 : 164 }])),
        labels: Object.fromEntries(projection.edges.map(edge => [edge.id, { width: 220, height: 96 }])),
      };
      const diagram = await buildDiagram(graph, expanded, measured);
      expect(diagram.nodes).toHaveLength(7);
      expect(diagram.edges).toHaveLength(4);
      expectReadable(diagram, graph, measured);
      const outer = diagram.nodes.find(node => node.id === 'group:outer')!;
      // Five million pixels leaves ample routing space without accepting a mostly empty frame.
      expect(outer.width * outer.height).toBeLessThanOrEqual(5_000_000);
    });

    it('shrinks expanded dimensions and area without exceeding the original connector length', async () => {
      const graph = authoredGraph();
      const expanded = graph.groups.map(group => group.id);
      const diagram = await buildDiagram(graph, expanded, measuredGeometry(graph, expanded));
      expect(diagram.nodes).toHaveLength(9);
      expect(diagram.edges).toHaveLength(6);
      const result = metrics(diagram);
      // Baseline: 1759 x 2016, area 3546144, and 4898px of connectors.
      // Budgets demand improvement on both axes, not a taller or wider rearrangement.
      expect.soft(result.width).toBeLessThanOrEqual(1759 * 0.95);
      expect.soft(result.height).toBeLessThanOrEqual(2016 * 0.95);
      expect.soft(result.area).toBeLessThanOrEqual(3546144 * 0.8);
      // Aligned cards may need longer connector bends, within the original total length.
      expect.soft(result.routeLength).toBeLessThanOrEqual(4898);
    });

    it.each([false, true])('orders ports by local departure and approach, reversed declarations=%s', async reversed => {
      const graph = authoredGraph();
      if (reversed) graph.edges.reverse();
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded);
      const diagram = await buildDiagram(graph, expanded, measured);
      for (const node of diagram.nodes.filter(node => node.kind !== 'group')) {
        for (const role of ['source', 'target'] as const) {
          const connected = diagram.edges.filter(edge => edge[role] === node.id).map(edge => {
            const points = role === 'source' ? edge.points : [...edge.points].reverse();
            return { edge, points };
          });
          if (connected.length < 2 || connected.some(({ points }) => points.length < 4
            || points[0].x !== points[1].x || points[1].y !== points[2].y)) continue;
          connected.sort((a, b) => a.points[0].x - b.points[0].x);
          for (let index = 1; index < connected.length; index += 1) {
            expect(connected[index - 1].points[2].x, `${node.id} ${role} port order`)
              .toBeLessThanOrEqual(connected[index].points[2].x + epsilon);
          }
        }
      }
      // The actor's boundary ingress and the host's local approach reach the target at separate ports without crossing.
      const actor = diagram.edges.find(edge => edge.childEdgeIds.includes('002-004'))!;
      const host = diagram.edges.find(edge => edge.childEdgeIds.includes('005-004'))!;
      expect(actor.points.at(-1)).not.toEqual(host.points.at(-1));
      expect(scoreDiagram({ ...diagram, edges: [actor, host] }).crossings).toBe(0);
      expectReadable(diagram, graph, measured);
    });

    it.each([false, true])('removes endpoint micro-jogs without crossings between actor departures, reversed declarations=%s', async reversed => {
      const graph = authoredGraph();
      if (reversed) graph.edges.reverse();
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded);
      const diagram = await buildDiagram(graph, expanded, measured);
      const left = diagram.edges.find(edge => edge.childEdgeIds.includes('002-004'))!;
      const right = diagram.edges.find(edge => edge.childEdgeIds.includes('002-010'))!;
      for (const [edge, direction] of [[left, -1], [right, 1]] as const) {
        const departure = segments(edge).find(({ start, end }) => start.y === end.y && Math.abs(end.x - start.x) >= 12)!;
        expect.soft(Math.sign(departure.end.x - departure.start.x), edge.id).toBe(direction);
      }
      for (const a of segments(left)) for (const b of segments(right)) {
        if ((a.start.x === a.end.x) === (b.start.x === b.end.x)) continue;
        const [vertical, horizontal] = a.start.x === a.end.x ? [a, b] : [b, a];
        const crosses = vertical.start.x > Math.min(horizontal.start.x, horizontal.end.x) + epsilon
          && vertical.start.x < Math.max(horizontal.start.x, horizontal.end.x) - epsilon
          && horizontal.start.y > Math.min(vertical.start.y, vertical.end.y) + epsilon
          && horizontal.start.y < Math.max(vertical.start.y, vertical.end.y) - epsilon;
        expect.soft(crosses, 'actor departures must not cross').toBe(false);
      }
      expectReadable(diagram, graph, measured);
    });

    it('keeps measured content, hierarchy, relationships, labels, and 12px connector clearance intact', async () => {
      const graph = authoredGraph();
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded);
      const diagram = await buildDiagram(graph, expanded, measured);
      expect(diagram.nodes.find(node => node.id === `item:${EX['viewer']}`)?.parentId).toBe(`group:design:container:${EX['cli']}`);
      expect(diagram.nodes.find(node => node.id === `group:design:container:${EX['cli']}`)?.parentId).toBe(`group:design:container:${EX['acstack']}`);
      expect(diagram.edges.find(edge => edge.childEdgeIds.includes('007-008'))?.bidirectional).toBe(true);
      expectReadable(diagram, graph, measured);
    });

    it('does not enlarge the already compact four-card collapsed view', async () => {
      const graph = authoredGraph();
      const expanded = ['design:root'];
      const diagram = await buildDiagram(graph, expanded, measuredGeometry(graph, expanded));
      expect(diagram.nodes).toHaveLength(4);
      const result = metrics(diagram);
      expect(result.width).toBeLessThanOrEqual(664);
      expect(result.height).toBeLessThanOrEqual(568);
    });

    it('keeps longer measured labels readable when relationship declaration order changes', async () => {
      const graph = authoredGraph();
      graph.edges.reverse();
      for (const edge of graph.edges) edge.label = `${edge.label} during the local design review`;
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded);
      for (const label of Object.values(measured.labels)) { label.width = 220; label.height = 92; }
      const diagram = await buildDiagram(graph, expanded, measured);
      expectReadable(diagram, graph, measured);
    });
  });
});

describe('full-expansion', () => {
  // Wholly invented orchard fixture; retains all ten elements and seven relationships.
  function fixture() {
    const groupId = (id: string) => `design:container:${id}`;
    return AlignmentPackSchema.parse({
      packVersion: 'full-expansion@v1', source: { map: { id: 'full-expansion', version: 'v1' } },
      graph: {
        groups: [
          { id: 'design:root', label: 'Invented orchard workshop', summary: 'Independent synthetic fixture' },
          ...[
            ['orchard', 'design:root', 'Orchard cluster'],
            ['sorting', groupId('orchard'), 'Sorting room'],
            ['ledger', 'design:root', 'Ledger cluster'],
          ].map(([id, parentGroupId, label]) => ({ id: groupId(id), ownerNodeId: id, parentGroupId, label, summary: label })),
        ],
        nodes: [
          ['orchard', 'orchard', 'Orchard cluster'],
          ['sorting', 'sorting', 'Sorting room'],
          ['seed', 'sorting', 'Seed reader'],
          ['grade', 'sorting', 'Grade calculator'],
          ['basket', 'orchard', 'Basket maker'],
          ['ledger', 'ledger', 'Ledger cluster'],
          ['archive', 'ledger', 'Archive shelf'],
          ['index', 'ledger', 'Index builder'],
          ['courier', '', 'Courier kiosk'],
          ['observer', '', 'Weather observer'],
        ].map(([id, parent, label]) => ({
          id, groupId: parent ? groupId(parent) : 'design:root', label, summary: label,
          elementKind: id === 'archive' ? 'store' : 'component', channels: ['cli'],
        })),
        edges: [
          ['a', 'seed', 'grade', 'Scores batches'],
          ['e', 'courier', 'seed', 'Requests seed scan'],
          ['b', 'grade', 'basket', 'Prepares baskets'],
          ['g', 'grade', 'index', 'Updates grade index'],
          ['c', 'basket', 'archive', 'Stores basket counts'],
          ['d', 'basket', 'archive', 'Checks stored counts'],
          ['f', 'observer', 'index', 'Sends weather notes'],
        ].map(([id, fromNodeId, toNodeId, label]) => ({
          id, fromNodeId, toNodeId, label, summary: label, relationship: 'design', direction: 'one-way',
        })),
        aggregateEdges: [],
      },
      viewState: { globalDepth: 1, expandedGroups: [], semanticZoom: 'business' },
    }).graph;
  }

  // Browser-measured sizes in diagram pixels, without saved node positions.
  function measured(graph: ReturnType<typeof fixture>, expanded: string[], mode: 'business' | 'technical' | 'collapsed'): MeasuredGeometry {
    const projection = projectDiagram(graph, expanded);
    return {
      nodes: Object.fromEntries(projection.nodes.map(node => [node.id, {
        width: 300,
        height: mode === 'collapsed' ? (node.kind === 'folded-group' ? 152 : 118)
          : node.kind === 'group' ? (mode === 'business' ? 126 : 150) : (mode === 'business' ? 94 : 118),
      }])),
      labels: Object.fromEntries(projection.edges.map(edge => [edge.id, { width: 196, height: 28 }])),
    };
  }

  function entersBox({ start, end }: { start: Point; end: Point }, box: Box) {
    return Math.abs(start.x - end.x) < epsilon
      ? start.x > box.x + epsilon && start.x < box.x + box.width - epsilon && overlap(start.y, end.y, box.y, box.y + box.height) > epsilon
      : start.y > box.y + epsilon && start.y < box.y + box.height - epsilon && overlap(start.x, end.x, box.x, box.x + box.width) > epsilon;
  }

  function expectReadable(diagram: Diagram, sizes: MeasuredGeometry, graph = fixture(), expanded = graph.groups.map(group => group.id)) {
    const projection = projectDiagram(graph, expanded);
    expect(diagram.nodes.map(node => node.id).sort()).toEqual(projection.nodes.map(node => node.id).sort());
    expect(diagram.nodeToVisible).toEqual(projection.nodeToVisible);
    expect(diagram.edges.flatMap(edge => edge.childEdgeIds).sort()).toEqual(projection.edges.flatMap(edge => edge.childEdgeIds).sort());
    for (const node of diagram.nodes) {
      const size = sizes.nodes[node.id];
      if (node.kind === 'group') {
        expect(node.headerHeight, node.id).toBe(size.height);
        expect(node.width, node.id).toBeGreaterThanOrEqual(size.width);
      } else {
        expect({ width: node.width, height: node.height }, node.id).toEqual(size);
      }
      if (node.parentId) {
        const parent = diagram.nodes.find(candidate => candidate.id === node.parentId)!;
        expect(node.x, node.id).toBeGreaterThanOrEqual(parent.x);
        expect(node.y, node.id).toBeGreaterThanOrEqual(parent.y + parent.headerHeight!);
        expect(node.x + node.width, node.id).toBeLessThanOrEqual(parent.x + parent.width);
        expect(node.y + node.height, node.id).toBeLessThanOrEqual(parent.y + parent.height);
      }
    }
    const obstacles = diagram.nodes.map(node => node.kind === 'group' ? { ...node, width: Math.min(node.width, CARD_WIDTH), height: node.headerHeight! } : node);
    for (const [index, box] of obstacles.entries()) {
      for (const other of obstacles.slice(index + 1)) expect(overlaps(box, other), `${box.id} overlaps ${other.id}`).toBe(false);
    }
    for (const edge of diagram.edges) {
      const projected = projection.edges.find(candidate => candidate.id === edge.id)!;
      expect(edge.source, edge.id).toBe(projected.source);
      expect(edge.target, edge.id).toBe(projected.target);
      expect(edge.points.length, edge.id).toBeGreaterThanOrEqual(2);
      for (const [id, point] of [[edge.source, edge.points[0]], [edge.target, edge.points.at(-1)!]] as const) {
        const box = diagram.nodes.find(node => node.id === id)!;
        // Existing arrowheads can stop 2px outside a card; no attachment side is prescribed.
        const horizontal = point.x >= box.x - epsilon && point.x <= box.x + box.width + epsilon
          && Math.min(Math.abs(point.y - box.y), Math.abs(point.y - box.y - box.height)) <= 2 + epsilon;
        const vertical = point.y >= box.y - epsilon && point.y <= box.y + box.height + epsilon
          && Math.min(Math.abs(point.x - box.x), Math.abs(point.x - box.x - box.width)) <= 2 + epsilon;
        expect(horizontal || vertical, `${edge.id} must attach to ${id}`).toBe(true);
      }
      const label = edge.labelBox!;
      expect(label.lines.join(' '), edge.id).toBe(projected.label);
      expect({ width: label.width, height: label.height }, edge.id).toEqual(sizes.labels[edge.id]);
      const otherLabels = diagram.edges.filter(other => other !== edge).map(other => other.labelBox!);
      for (const box of [...obstacles, ...otherLabels]) expect(overlaps(label, box), `${edge.id} label overlap`).toBe(false);
      for (const segment of segments(edge)) {
        const { start, end } = segment;
        expect([start.x, start.y, end.x, end.y].every(Number.isFinite), edge.id).toBe(true);
        expect(Math.abs(start.x - end.x) + Math.abs(start.y - end.y), `${edge.id} has a zero-length segment`).toBeGreaterThan(epsilon);
        expect(Math.abs(start.x - end.x) < epsilon || Math.abs(start.y - end.y) < epsilon, `${edge.id} must stay axis-aligned`).toBe(true);
        for (const box of [...obstacles, ...otherLabels]) {
          expect(entersBox(segment, box), `${edge.id} crosses a card, header, or another label`).toBe(false);
        }
      }
      // These ordinary relationships have no authored self-loops; each route must be a simple walk.
      const routeSegments = segments(edge);
      for (const [index, first] of routeSegments.entries()) {
        for (let next = index + 1; next < routeSegments.length; next += 1) {
          const second = routeSegments[next];
          const xOverlap = overlap(first.start.x, first.end.x, second.start.x, second.end.x);
          const yOverlap = overlap(first.start.y, first.end.y, second.start.y, second.end.y);
          if (next === index + 1) {
            expect(xOverlap > epsilon || yOverlap > epsilon, `${edge.id} backtracks over its preceding segment`).toBe(false);
          } else {
            expect(xOverlap >= -epsilon && yOverlap >= -epsilon, `${edge.id} intersects or retraces itself`).toBe(false);
          }
        }
      }
    }
    for (const [index, a] of diagram.edges.entries()) for (const b of diagram.edges.slice(index + 1)) {
      for (const first of segments(a)) for (const second of segments(b)) {
        const vertical = Math.abs(first.start.x - first.end.x) < epsilon && Math.abs(second.start.x - second.end.x) < epsilon;
        const horizontal = Math.abs(first.start.y - first.end.y) < epsilon && Math.abs(second.start.y - second.end.y) < epsilon;
        if (!vertical && !horizontal) continue;
        const run = vertical
          ? overlap(first.start.y, first.end.y, second.start.y, second.end.y)
          : overlap(first.start.x, first.end.x, second.start.x, second.end.x);
        const clearance = Math.abs(vertical ? first.start.x - second.start.x : first.start.y - second.start.y);
        if (run > 12 + epsilon) expect(clearance, `${a.id} and ${b.id} parallel clearance`).toBeGreaterThanOrEqual(12 - epsilon);
      }
    }
  }

  describe('full expansion of an invented nested design', () => {
    it.each([
      { orientation: 'top-to-bottom' as const, reversed: false },
      { orientation: 'top-to-bottom' as const, reversed: true },
      { orientation: 'left-to-right' as const, reversed: false },
      { orientation: 'left-to-right' as const, reversed: true },
    ])('keeps every ancestor-valid expansion readable in $orientation, reversed=$reversed', async ({ orientation, reversed }) => {
      const graph = fixture();
      if (reversed) graph.edges.reverse();
      let previous: Diagram | undefined;
      for (const open of [[], ['orchard'], ['ledger'], ['orchard', 'ledger'], ['orchard', 'sorting'], ['orchard', 'sorting', 'ledger']]) {
        const expanded = open.map(id => `design:container:${id}`);
        const sizes = measured(graph, expanded, 'business');
        const snapshot = structuredClone({ graph, expanded, sizes, previous });
        const diagram = await buildDiagram(graph, expanded, sizes, previous, orientation);
        expect({ graph, expanded, sizes, previous }).toEqual(snapshot);
        expectReadable(diagram, sizes, graph, expanded);
        previous = diagram;
      }
    }, 30_000);

    it.each([
      { mode: 'business' as const, prior: false },
      { mode: 'technical' as const, prior: false },
      { mode: 'business' as const, prior: true },
      { mode: 'technical' as const, prior: true },
    ])('fully expands with readable measured geometry in $mode mode, prior collapsed layout=$prior', async ({ mode, prior }) => {
      const graph = fixture();
      const previous = prior ? await buildDiagram(graph, [], measured(graph, [], 'collapsed')) : undefined;
      const expanded = graph.groups.map(group => group.id);
      const sizes = measured(graph, expanded, mode);
      const diagram = await buildDiagram(graph, expanded, sizes, previous);
      expectReadable(diagram, sizes);
    });
  });
});

describe('expand-all-layout', () => {
  // Real Chrome measurements of the worked example at 1920x1080.
  const measured = JSON.parse(readFileSync(new URL('./fixtures/expand-all-measured.json', import.meta.url), 'utf8')) as { geometry: MeasuredGeometry };

  describe('expanding every group of the worked example with measured sizes', () => {
    it('lays out, and slides the review-session label off-centre to clear the neighbouring route', async () => {
      const graph = designDocToPack(exampleDesign()).graph;
      const diagram = await buildDiagram(graph, graph.groups.map(group => group.id), measured.geometry, undefined, 'top-to-bottom');
      expect(diagram.edges).toHaveLength(6);
      const session = diagram.edges.find(edge => edge.childEdgeIds.includes(`${EX['review-runtime']}-${EX.viewer}`))!;
      const box = session.labelBox!;
      // Its own run still passes through the label, so the line breaks under the text.
      const runs = session.points.slice(1).map((end, index) => [session.points[index], end] as const);
      expect(runs.some(([a, b]) => a.x === b.x && a.x > box.x && a.x < box.x + box.width && Math.min(a.y, b.y) <= box.y && Math.max(a.y, b.y) >= box.y + box.height)).toBe(true);
      for (const other of diagram.edges.filter(edge => edge !== session)) {
        expect(overlaps(box, other.labelBox!)).toBe(false);
        for (const [a, b] of other.points.slice(1).map((end, index) => [other.points[index], end] as const)) {
          const segment = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x) || 1, height: Math.abs(b.y - a.y) || 1 };
          expect(overlaps(box, segment), `${other.label} crosses the review-session label`).toBe(false);
        }
      }
      for (const card of diagram.nodes.filter(node => node.kind !== 'group')) expect(overlaps(box, card)).toBe(false);
    });

    it('lays out every reachable expand state', async () => {
      const graph = designDocToPack(exampleDesign()).graph;
      const states = [['design:root'], ['design:root', `design:container:${EX.acstack}`], graph.groups.map(group => group.id)];
      for (const expanded of states) {
        const diagram = await buildDiagram(graph, expanded, measured.geometry, undefined, 'top-to-bottom');
        expect(diagram.edges.length, expanded.join(', ')).toBeGreaterThan(0);
      }
    });
  });

  describe('revealing an element from a blocker', () => {
    it('opens every container above an element, and only the ancestors of a container element', async () => {
      const { revealElement } = await import('../alignment-graph.js');
      const graph = designDocToPack(exampleDesign()).graph;
      // Browser review interface sits in CLI package, which sits in ACStack plugin.
      expect(revealElement(graph, EX.viewer)).toEqual({ groups: [`design:container:${EX.cli}`, `design:container:${EX.acstack}`], selection: `item:${EX.viewer}` });
      // CLI package is itself a container: open its parent and select its frame.
      expect(revealElement(graph, EX.cli)).toEqual({ groups: [`design:container:${EX.acstack}`], selection: `group:design:container:${EX.cli}` });
      expect(revealElement(graph, EX.github)).toEqual({ groups: [], selection: `item:${EX.github}` });
    });
  });

  describe('comment counts on a collapsed container', () => {
    it('totals the comments on everything the container hides', async () => {
      const { commentsOn } = await import('../alignment-graph.js');
      const graph = designDocToPack(exampleDesign()).graph;
      const diagram = await buildDiagram(graph, [], measured.geometry, undefined, 'top-to-bottom');
      const plugin = diagram.nodes.find(node => node.id === `group:design:container:${EX.acstack}`)!;
      const github = diagram.nodes.find(node => node.id === `item:${EX.github}`)!;
      const counts = new Map([[`item:${EX.viewer}`, 2], [`item:${EX.skills}`, 1], [`item:${EX.github}`, 4]]);
      expect(plugin.kind).toBe('folded-group');
      expect(commentsOn(plugin, counts, diagram, graph)).toBe(3);
      expect(commentsOn(github, counts, diagram, graph)).toBe(4);
    });
  });

  describe('the view after revealing a blocker element', () => {
    it('fits a diagram that reads at 0.75, else centres the element at full size in the clear area', async () => {
      const { revealViewport } = await import('../alignment-graph.js');
      const target = { x: 100, y: 900, width: 300, height: 100 };
      const nodes = [{ x: 0, y: 0, width: 600, height: 1200 }, target];
      expect(revealViewport(target, nodes, { x: 30, y: 110, width: 1000, height: 900 })).toBe('fit');
      expect(revealViewport(target, nodes, { x: 30, y: 110, width: 900, height: 600 })).toEqual({ x: 30 + 450 - 250, y: 110 + 300 - 950, zoom: 1 });
    });
  });
});
