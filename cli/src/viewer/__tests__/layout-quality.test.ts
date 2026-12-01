import { describe, expect, it } from 'vitest';
import { type DiagramOrientation, AlignmentPackSchema } from '../../lib/alignment-packs.js';
import { buildDiagram, projectDiagram, type Diagram, type DiagramEdge, type DiagramNode, type Point, type MeasuredGeometry } from '../alignment-graph.js';
import { estimateGeometry, expandStates, layoutFixtures, scoreDiagram, stressGraphs } from './layout-fixtures.js';
import { orderKept } from '../layout-place.js';

describe('layout scoring', () => {
  const card = (id: string, x: number, y: number, extra: Partial<DiagramNode> = {}): DiagramNode =>
    ({ id, kind: 'item', refId: id, label: id, summary: id, x, y, width: 100, height: 50, ...extra });
  const arrow = (source: string, target: string, points: Point[], extra: Partial<DiagramEdge> = {}): DiagramEdge =>
    ({ id: `${source}->${target}`, source, target, label: '', childEdgeIds: [], points, path: '', ...extra });
  const diagram = (nodes: DiagramNode[], edges: DiagramEdge[]): Diagram => ({ nodes, edges, nodeToVisible: {} });

  describe('scoreDiagram', () => {
    it('measures the box around everything drawn and the share of it covered by cards', () => {
      const score = scoreDiagram(diagram([card('a', 0, 0), card('b', 300, 0)], [arrow('a', 'b', [{ x: 100, y: 25 }, { x: 300, y: 25 }])]));
      expect(score).toMatchObject({ width: 400, height: 50, bends: 0, crossings: 0, overlaps: 0 });
      expect(score.fill).toBeCloseTo(0.5);
    });

    it('counts direction changes, not route points', () => {
      const route = [{ x: 100, y: 25 }, { x: 150, y: 25 }, { x: 200, y: 25 }, { x: 200, y: 225 }, { x: 300, y: 225 }];
      expect(scoreDiagram(diagram([card('a', 0, 0), card('b', 300, 200)], [arrow('a', 'b', route)])).bends).toBe(2);
    });

    it('counts arrows crossing, but not arrows meeting at an end', () => {
      const nodes = [card('a', 0, 100), card('b', 400, 100), card('c', 200, 0), card('d', 200, 300)];
      const across = arrow('a', 'b', [{ x: 100, y: 125 }, { x: 400, y: 125 }]);
      const down = arrow('c', 'd', [{ x: 250, y: 50 }, { x: 250, y: 300 }]);
      const touching = arrow('c', 'a', [{ x: 210, y: 50 }, { x: 210, y: 90 }, { x: 100, y: 90 }]);
      expect(scoreDiagram(diagram(nodes, [across, down])).crossings).toBe(1);
      expect(scoreDiagram(diagram(nodes, [across, touching])).crossings).toBe(0);
    });

    it('counts cards on cards, arrows through cards or along arrows, and labels on cards or labels', () => {
      const label = { x: 0, y: 0, width: 50, height: 20, lines: [] };
      expect(scoreDiagram(diagram([card('a', 0, 0), card('b', 50, 0)], [])).overlaps).toBe(1);
      expect(scoreDiagram(diagram([card('a', 0, 0), card('b', 400, 0), card('c', 200, 0)], [arrow('a', 'b', [{ x: 100, y: 25 }, { x: 400, y: 25 }])])).overlaps).toBe(1);
      const nodes = [card('a', 0, 0), card('b', 400, 0)];
      const twin = [{ x: 100, y: 25 }, { x: 400, y: 25 }];
      expect(scoreDiagram(diagram(nodes, [arrow('a', 'b', twin), arrow('b', 'a', twin)])).overlaps).toBe(1);
      expect(scoreDiagram(diagram(nodes, [arrow('a', 'b', twin, { labelBox: { ...label, x: 80 } })])).overlaps).toBe(1);
      expect(scoreDiagram(diagram(nodes, [arrow('a', 'b', twin, { labelBox: { ...label, x: 200 } }), arrow('b', 'a', [{ x: 400, y: 40 }, { x: 100, y: 40 }], { labelBox: { ...label, x: 220 } })])).overlaps).toBe(1);
    });

    it('lets cards sit inside their own containers', () => {
      const group = card('g', 0, 0, { kind: 'group', width: 400, height: 300 });
      expect(scoreDiagram(diagram([group, card('a', 20, 60, { parentId: 'g' })], [])).overlaps).toBe(0);
    });
  });

  describe('orderKept', () => {
    it('counts pairs that keep their sides, treating near-level centres as level', () => {
      const before = diagram([card('a', 0, 0), card('b', 300, 0), card('c', 600, 0)], []);
      expect(orderKept(before, diagram([card('a', 0, 20), card('b', 300, 0), card('c', 600, 0)], []))).toBe(1);
      expect(orderKept(before, diagram([card('a', 0, 0), card('b', 300, 0), card('c', 0, 200)], []))).toBeCloseTo(1 / 3);
    });

    it('ignores cards that appear in only one layout', () => {
      expect(orderKept(diagram([card('a', 0, 0), card('b', 300, 0)], []), diagram([card('a', 0, 0), card('b', 300, 0), card('new', 0, 300)], []))).toBe(1);
    });
  });

  describe('expandStates', () => {
    it('opens each group with its ancestors and skips repeated views', () => {
      const states = expandStates(layoutFixtures['deep nesting']);
      const views = Object.fromEntries(states);
      expect(views['only design:container:middle']).toEqual(['design:container:outer', 'design:container:middle']);
      const keys = states.map(([, expanded]) => [...expanded].sort().join('|'));
      expect(new Set(keys).size).toBe(keys.length);
    });
  });

  describe('layout fixtures', () => {
    it('project to diagrams with every connection visible when fully expanded', () => {
      for (const graph of Object.values(layoutFixtures)) {
        const all = graph.groups.map(group => group.id);
        expect(projectDiagram(graph, all).edges).toHaveLength(graph.edges.length);
      }
    });
  });

  const orientations: DiagramOrientation[] = ['left-to-right', 'top-to-bottom'];

  describe('layout quality', () => {
    it('lays out every fixture view with nothing overlapping, every arrow routed, and ports apart', async () => {
      for (const orientation of orientations) for (const [name, graph] of Object.entries(layoutFixtures)) {
        for (const [view, expanded] of expandStates(graph)) {
          const score = scoreDiagram(await buildDiagram(graph, expanded, estimateGeometry(graph, expanded), undefined, orientation));
          expect({ overlaps: score.overlaps, unrouted: score.unrouted, crowdedPorts: score.crowdedPorts }, `${name} ${orientation} ${view}`)
            .toEqual({ overlaps: 0, unrouted: 0, crowdedPorts: 0 });
        }
      }
    }, 120_000);

    it('keeps that quality when a view is laid out with another view as the previous layout', async () => {
      for (const orientation of orientations) for (const [name, graph] of Object.entries(layoutFixtures)) {
        const states = expandStates(graph);
        // Every third pair of views, which keeps the run short and still covers every kind of transition.
        for (const [from, [fromView, fromExpanded]] of states.entries()) {
          const previous = await buildDiagram(graph, fromExpanded, estimateGeometry(graph, fromExpanded), undefined, orientation);
          for (const [to, [view, expanded]] of states.entries()) {
            if ((from + to) % 3) continue;
            const score = scoreDiagram(await buildDiagram(graph, expanded, estimateGeometry(graph, expanded), previous, orientation));
            expect({ overlaps: score.overlaps, unrouted: score.unrouted, crowdedPorts: score.crowdedPorts }, `${name} ${orientation} ${fromView} to ${view}`)
              .toEqual({ overlaps: 0, unrouted: 0, crowdedPorts: 0 });
          }
        }
      }
    }, 180_000);

    it('spreads a star wider than one card side over other sides without failures', async () => {
      for (const orientation of orientations) for (const name of ['star10', 'star12', 'star24', 'star40']) {
        const graph = stressGraphs[name];
        const score = scoreDiagram(await buildDiagram(graph, [], estimateGeometry(graph, []), undefined, orientation));
        expect({ overlaps: score.overlaps, unrouted: score.unrouted, crowdedPorts: score.crowdedPorts }, `${name} ${orientation}`)
          .toEqual({ overlaps: 0, unrouted: 0, crowdedPorts: 0 });
      }
    }, 60_000);

    it('keeps dense graphs within the time budget, degrading instead of throwing', async () => {
      for (const orientation of orientations) for (const graph of Object.values(stressGraphs)) {
        const measured = estimateGeometry(graph, []);
        await buildDiagram(graph, [], measured, undefined, orientation);
        const started = performance.now();
        const diagram = await buildDiagram(graph, [], measured, undefined, orientation);
        // Far above the 300 ms target: the vmThreads test pool runs several times slower, and a busy CI machine slower still.
        // Unbudgeted routing took tens of seconds here, so this still catches a lost budget.
        expect(performance.now() - started).toBeLessThan(10_000);
        expect(diagram.edges.every(edge => edge.points.length >= 2)).toBe(true);
      }
    }, 60_000);
  });
});

describe('incremental-layout', () => {
  function fixture() {
    return AlignmentPackSchema.parse({
      packVersion: 'stability@v1', source: { map: { id: 'stability', version: 'v1' } },
      graph: {
        groups: [
          { id: 'design:root', label: 'Root', summary: 'Root' },
          { id: 'a', parentGroupId: 'design:root', label: 'Workspace', summary: 'Independent workers' },
          { id: 'b', parentGroupId: 'a', label: 'Local component', summary: 'One worker' },
        ],
        nodes: ['a', 'b'].flatMap(groupId => Array.from({ length: groupId === 'a' ? 3 : 1 }, (_, i) => ({
          id: `${groupId}${i}`, groupId, label: `Worker ${i}`, summary: 'Processes data',
        }))),
        edges: [], aggregateEdges: [],
      },
      viewState: { globalDepth: 1, expandedGroups: [], semanticZoom: 'business' },
    }).graph;
  }

  function measured(graph: ReturnType<typeof fixture>, expanded: string[]): MeasuredGeometry {
    return {
      nodes: Object.fromEntries(projectDiagram(graph, expanded).nodes.map(node => [node.id, { width: 300, height: node.kind === 'group' ? 106 : 140 }])),
      labels: {},
    };
  }

  const unrelatedIds = ['item:a0', 'item:a1', 'item:a2'];
  const unrelated = (diagram: Diagram) => unrelatedIds.map(id => diagram.nodes.find(node => node.id === id)!);
  const order = (diagram: Diagram) => unrelated(diagram).sort((a, b) => a.x - b.x).map(node => node.id);
  const displacement = (before: Diagram, after: Diagram) => unrelated(before).reduce((sum, node, index) => {
    const next = unrelated(after)[index];
    return sum + Math.hypot(next.x - node.x, next.y - node.y);
  }, 0);

  function expectValidGeometry(diagram: Diagram, sizes: MeasuredGeometry) {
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
      for (const sibling of diagram.nodes.filter(other => other.id !== node.id && other.parentId === node.parentId)) {
        const overlaps = Math.min(node.x + node.width, sibling.x + sibling.width) - Math.max(node.x, sibling.x) > 1e-6
          && Math.min(node.y + node.height, sibling.y + sibling.height) - Math.max(node.y, sibling.y) > 1e-6;
        expect(overlaps, `${node.id} overlaps ${sibling.id}`).toBe(false);
      }
    }
  }

  async function acceptedPrior(graph: ReturnType<typeof fixture>) {
    // Equivalent declaration orders produce a valid prior arrangement without prescribing a new placement policy.
    const equivalent = { ...graph, nodes: [...graph.nodes].reverse() };
    return buildDiagram(equivalent, ['a'], measured(equivalent, ['a']));
  }

  describe('previous accepted diagram stability', () => {
    it('preserves safe unrelated sibling order and reduces movement versus fresh local expansion', async () => {
      const graph = fixture();
      const before = await acceptedPrior(graph);
      const sizes = measured(graph, ['a', 'b']);
      const fresh = await buildDiagram(graph, ['a', 'b'], sizes);
      const incremental = await buildDiagram(graph, ['a', 'b'], sizes, before);
      expectValidGeometry(before, measured(graph, ['a']));
      expectValidGeometry(incremental, sizes);
      expect(unrelated(before).map(node => node.y)).toEqual(Array(3).fill(unrelated(before)[0].y));
      expect(unrelated(incremental).map(node => node.y)).toEqual(Array(3).fill(unrelated(incremental)[0].y));
      expect(order(fresh)).not.toEqual(order(before));
      expect(order(incremental)).toEqual(order(before));
      expect(displacement(before, incremental)).toBeLessThan(displacement(before, fresh));
    });

    it('uses current measurements rather than previous sizes without mutating any input', async () => {
      const graph = fixture();
      const previous = await acceptedPrior(graph);
      const expanded = ['a', 'b'];
      const sizes = measured(graph, expanded);
      sizes.nodes['item:a0'] = { width: 348, height: 193 };
      sizes.nodes['item:b0'] = { width: 326, height: 181 };
      sizes.nodes['group:a'] = { width: 370, height: 159 };
      sizes.nodes['group:b'] = { width: 354, height: 147 };
      const snapshot = structuredClone({ graph, previous, expanded, sizes });
      const next = await buildDiagram(graph, expanded, sizes, previous);
      expectValidGeometry(next, sizes);
      expect(next.nodes.find(node => node.id === 'item:a0')).toMatchObject({ width: 348, height: 193 });
      expect(next.nodes.find(node => node.id === 'item:b0')).toMatchObject({ width: 326, height: 181 });
      expect(next.nodes.find(node => node.id === 'group:a')?.headerHeight).toBe(159);
      expect(next.nodes.find(node => node.id === 'group:b')?.headerHeight).toBe(147);
      expect({ graph, previous, expanded, sizes }).toEqual(snapshot);
    });

    it('does not accumulate unrelated sibling drift over repeated expand-collapse cycles', async () => {
      const graph = fixture();
      const initial = await acceptedPrior(graph);
      let previous = initial;
      for (let cycle = 0; cycle < 3; cycle += 1) {
        for (const expanded of [['a', 'b'], ['a']]) {
          const sizes = measured(graph, expanded);
          previous = await buildDiagram(graph, expanded, sizes, previous);
          expectValidGeometry(previous, sizes);
          expect(order(previous)).toEqual(order(initial));
        }
        for (const [index, node] of unrelated(previous).entries()) {
          expect(node.x, `${node.id} x drift after cycle ${cycle + 1}`).toBeCloseTo(unrelated(initial)[index].x, 6);
          expect(node.y, `${node.id} y drift after cycle ${cycle + 1}`).toBeCloseTo(unrelated(initial)[index].y, 6);
        }
      }
    });
  });
});
