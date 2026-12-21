import { describe, expect, it } from 'vitest';
import { type Box, type DiagramEdge, type DiagramNode, type Point, projectDiagram, buildDiagram, CARD_WIDTH, type Diagram } from '../alignment-graph.js';
import { placeDiagram } from '../layout-place.js';
import { routeDiagram } from '../layout-route.js';
import { estimateGeometry, expandStates, layoutFixtures } from './layout-fixtures.js';
import { AlignmentPackSchema, type AlignmentGraph, type DiagramOrientation } from '../../packs.js';
import { designDocToPack } from '../../doc.js';
import { exampleDesign } from '../../../test-project.js';
import { searchOrthogonalRoute, routeSegments, simplifyRoute } from '../orthogonal-route.js';

describe('layout-route', () => {
  const card = (id: string, x: number, y: number, width = 300, height = 118): DiagramNode =>
    ({ id, kind: 'item', refId: id, label: id, summary: '', x, y, width, height });
  const edge = (id: string, source: string, target: string, label = ''): DiagramEdge =>
    ({ id, source, target, label, childEdgeIds: [], points: [], path: '' });
  const runs = (points: Point[]) => points.slice(1).map((b, i) => [points[i], b] as const);
  const bends = (points: Point[]) => Math.max(0, points.length - 2);
  // Whether a run enters a box's interior (touching its border does not count).
  const through = ([a, b]: readonly [Point, Point], box: Box) =>
    Math.max(a.x, b.x) > box.x + 2 && Math.min(a.x, b.x) < box.x + box.width - 2
    && Math.max(a.y, b.y) > box.y + 2 && Math.min(a.y, b.y) < box.y + box.height - 2;
  const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  describe('routeDiagram', () => {
    it('draws aligned cards with one straight run between facing sides', () => {
      const [route] = routeDiagram([card('a', 0, 0), card('b', 500, 0)], [edge('ab', 'a', 'b')], {}, 'left-to-right');
      expect(route.unrouted).toBeUndefined();
      expect(route.points).toHaveLength(2);
      expect(route.points[0].x).toBe(300);
      expect(route.points[1].x).toBeGreaterThan(490);
      expect(route.points[1].x).toBeLessThanOrEqual(500);
      expect(route.path.startsWith('M')).toBe(true);
    });

    it('uses orthogonal runs with at most two bends for offset cards', () => {
      const [route] = routeDiagram([card('a', 0, 0), card('b', 500, 300)], [edge('ab', 'a', 'b')], {}, 'left-to-right');
      expect(route.unrouted).toBeUndefined();
      for (const [a, b] of runs(route.points)) expect(a.x === b.x || a.y === b.y).toBe(true);
      expect(bends(route.points)).toBeLessThanOrEqual(2);
    });

    it('keeps an incoming arrow and its label out of the right column of a group header', () => {
      const group = { ...card('g', 0, 240, 720, 300), kind: 'group' as const, headerWidth: 640, headerHeight: 80 };
      const header = { ...group, width: group.headerWidth, height: group.headerHeight };
      const nodes = [card('a', 330, 0), group, { ...card('b', 330, 360), parentId: 'g' }];
      const [route] = routeDiagram(nodes, [edge('ab', 'a', 'b', 'starts')], { ab: { width: 60, height: 24 } }, 'top-to-bottom');
      expect(route.unrouted).toBeUndefined();
      expect(runs(route.points).some(run => through(run, header))).toBe(false);
      expect(overlaps(route.labelBox!, header)).toBe(false);
    });

    it('routes around a card standing in the way', () => {
      const nodes = [card('a', 0, 0), card('block', 400, 0), card('b', 800, 0)];
      const [route] = routeDiagram(nodes, [edge('ab', 'a', 'b')], {}, 'left-to-right');
      expect(route.unrouted).toBeUndefined();
      expect(runs(route.points).some(run => through(run, nodes[1]))).toBe(false);
    });

    it('spreads arrows that share a side onto separate ports', () => {
      const routes = routeDiagram([card('a', 0, 0), card('b', 500, 0)], [edge('1', 'a', 'b'), edge('2', 'a', 'b')], {}, 'left-to-right');
      expect(routes[0].points[0].x).toBe(routes[1].points[0].x);
      expect(routes[0].points[0].y).not.toBe(routes[1].points[0].y);
    });

    it('keeps a label clear of every card, centred on a run of its arrow', () => {
      const nodes = [card('a', 0, 0), card('b', 600, 0)];
      const [route] = routeDiagram(nodes, [edge('ab', 'a', 'b', 'reads from')], { ab: { width: 100, height: 28 } }, 'left-to-right');
      const box = route.labelBox!;
      expect(route.labelUnplaced).toBeUndefined();
      expect(nodes.some(node => overlaps(box, node))).toBe(false);
      expect(box.y + box.height / 2).toBe(route.points[0].y);
    });

    it('flags a label with no clear spot and still gives it a box', () => {
      const nodes = [card('a', 0, 0), card('b', 340, 0)];
      const [route] = routeDiagram(nodes, [edge('ab', 'a', 'b', 'a label far wider than the gap')], { ab: { width: 400, height: 200 } }, 'left-to-right');
      expect(route.labelUnplaced).toBe(true);
      expect(route.labelBox).toBeDefined();
    });

    it('reroutes an arrow whose label fits nowhere clear on it, keeping every label on its own arrow, off cards, other labels, and other arrows', () => {
      const nodes = [card('a', 0, 0, 200, 60), card('b', 460, 60, 200, 60), card('c', 0, 100, 200, 60), card('d', 320, 140, 200, 60)];
      const edges = [edge('e1', 'a', 'b', 'e1'), edge('e2', 'a', 'c', 'e2'), edge('e3', 'c', 'b', 'e3'), edge('e4', 'c', 'd', 'e4')];
      const sizes = { e1: { width: 140, height: 28 }, e2: { width: 140, height: 44 }, e3: { width: 100, height: 28 }, e4: { width: 100, height: 44 } };
      const routes = routeDiagram(nodes, edges, sizes, 'left-to-right');
      const boxes = routes.map(route => route.labelBox!);
      expect(routes.some(route => route.labelUnplaced)).toBe(false);
      const runs = (points: Point[]) => points.slice(1).map((end, k) => ({ x: Math.min(points[k].x, end.x), y: Math.min(points[k].y, end.y), width: Math.abs(end.x - points[k].x) || 1, height: Math.abs(end.y - points[k].y) || 1 }));
      for (const [i, box] of boxes.entries()) {
        const points = routes[i].points;
        expect(points.slice(1).some((end, k) => overlaps(box, { x: Math.min(points[k].x, end.x), y: Math.min(points[k].y, end.y), width: Math.abs(end.x - points[k].x) || 1, height: Math.abs(end.y - points[k].y) || 1 })), `${routes[i].id} label leaves its arrow`).toBe(true);
        expect(nodes.some(node => overlaps(box, node))).toBe(false);
        expect(boxes.slice(i + 1).some(other => overlaps(box, other))).toBe(false);
        expect(routes.some((other, j) => j !== i && runs(other.points).some(run => overlaps(box, run))), `${routes[i].id} label covers another arrow`).toBe(false);
      }
    });

    it('flags an edge with a missing end instead of throwing', () => {
      const routes = routeDiagram([card('a', 0, 0)], [edge('gone', 'a', 'missing')], {}, 'left-to-right');
      expect(routes).toHaveLength(1);
      expect(routes[0].points).toEqual([]);
      expect(routes[0].unrouted).toBe(true);
    });

    it('never throws on empty, self-loop, or overlapping input', () => {
      const nodes = [card('a', 0, 0), card('b', 0, 0), card('c', 400, 0)];
      expect(routeDiagram([], [], {}, 'top-to-bottom')).toEqual([]);
      const routes = routeDiagram(nodes, [edge('1', 'a', 'a'), edge('2', 'a', 'b'), edge('3', 'b', 'c'), edge('4', 'b', 'c')], {}, 'top-to-bottom');
      expect(routes).toHaveLength(4);
      for (const route of routes) expect(typeof route.path).toBe('string');
    });

    it('flags every arrow through a card and every label on a card, on every fixture view', () => {
      for (const orientation of ['left-to-right', 'top-to-bottom'] as const) for (const graph of Object.values(layoutFixtures)) {
        for (const [, expanded] of expandStates(graph)) {
          const measured = estimateGeometry(graph, expanded);
          const placed = placeDiagram(projectDiagram(graph, expanded), measured, orientation);
          const cards = placed.nodes.filter(node => node.kind !== 'group');
          for (const route of routeDiagram(placed.nodes, placed.edges, measured.labels, orientation)) {
            const crossed = cards.some(node => node.id !== route.source && node.id !== route.target && runs(route.points).some(run => through(run, node)));
            if (crossed) expect(route.unrouted).toBe(true);
            if (route.labelBox && cards.some(node => overlaps(route.labelBox!, node))) expect(route.labelUnplaced).toBe(true);
          }
        }
      }
    }, 60_000);
  });
});

describe('edge-routing', () => {
  type Segment = { start: Point; end: Point; index: number };
  const epsilon = 1e-6;
  const segments = (route: DiagramEdge): Segment[] => route.points.slice(1).map((end, index) => ({ start: route.points[index], end, index }));
  const overlap = (a: number, b: number, c: number, d: number) => Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d));

  function parallelConflicts(routes: DiagramEdge[]) {
    const conflicts: string[] = [];
    for (const [index, a] of routes.entries()) for (const b of routes.slice(index + 1)) {
      for (const first of segments(a)) for (const second of segments(b)) {
        const vertical = Math.abs(first.start.x - first.end.x) < epsilon && Math.abs(second.start.x - second.end.x) < epsilon;
        const horizontal = Math.abs(first.start.y - first.end.y) < epsilon && Math.abs(second.start.y - second.end.y) < epsilon;
        if (!vertical && !horizontal) continue; // Perpendicular crossings are allowed.
        const run = vertical
          ? overlap(first.start.y, first.end.y, second.start.y, second.end.y)
          : overlap(first.start.x, first.end.x, second.start.x, second.end.x);
        const clearance = Math.abs(vertical ? first.start.x - second.start.x : first.start.y - second.start.y);
        if (run > 12 + epsilon && clearance < 12 - epsilon) {
          conflicts.push(`${a.childEdgeIds.join(',')} segment ${first.index} ${JSON.stringify([first.start, first.end])} vs ${b.childEdgeIds.join(',')} segment ${second.index} ${JSON.stringify([second.start, second.end])}: ${clearance}px clearance over ${run}px`);
        }
      }
    }
    return conflicts;
  }

  function entersBox({ start, end }: Segment, box: Box) {
    if (Math.abs(start.x - end.x) < epsilon) {
      return start.x > box.x + epsilon && start.x < box.x + box.width - epsilon
        && overlap(start.y, end.y, box.y, box.y + box.height) > epsilon;
    }
    return start.y > box.y + epsilon && start.y < box.y + box.height - epsilon
      && overlap(start.x, end.x, box.x, box.x + box.width) > epsilon;
  }

  function expectSafeRoutes(diagram: Diagram, graph: AlignmentGraph) {
    expect(diagram.edges.flatMap(route => route.childEdgeIds).sort()).toEqual(graph.edges.map(edge => edge.id).sort());
    for (const route of diagram.edges) {
      expect(route.points.length, route.id).toBeGreaterThanOrEqual(2);
      for (const childId of route.childEdgeIds) {
        const edge = graph.edges.find(edge => edge.id === childId)!;
        expect(route.source).toBe(diagram.nodeToVisible[edge.fromNodeId]);
        expect(route.target).toBe(diagram.nodeToVisible[edge.toNodeId]);
      }
      for (const [id, point] of [[route.source, route.points[0]], [route.target, route.points.at(-1)!]] as const) {
        const box = diagram.nodes.find(node => node.id === id)!;
        // Arrowheads can stop 2px outside the card; the attachment side remains unconstrained.
        const inset = 2 + epsilon;
        const onHorizontalSide = point.x >= box.x - epsilon && point.x <= box.x + box.width + epsilon
          && Math.min(Math.abs(point.y - box.y), Math.abs(point.y - box.y - box.height)) <= inset;
        const onVerticalSide = point.y >= box.y - epsilon && point.y <= box.y + box.height + epsilon
          && Math.min(Math.abs(point.x - box.x), Math.abs(point.x - box.x - box.width)) <= inset;
        expect(onHorizontalSide || onVerticalSide, `${route.childEdgeIds.join(',')} endpoint ${JSON.stringify(point)} must attach to ${id}`).toBe(true);
      }
      for (const segment of segments(route)) {
        expect([segment.start.x, segment.start.y, segment.end.x, segment.end.y].every(Number.isFinite), route.id).toBe(true);
        expect(Math.abs(segment.start.x - segment.end.x) < epsilon || Math.abs(segment.start.y - segment.end.y) < epsilon, `${route.id} must stay orthogonal`).toBe(true);
        for (const node of diagram.nodes) {
          const obstacle = node.kind === 'group' ? { ...node, width: Math.min(node.width, CARD_WIDTH), height: node.headerHeight! } : node;
          expect(Number.isFinite(obstacle.height), `${node.id} has a measured header`).toBe(true);
          expect(entersBox(segment, obstacle), `${route.childEdgeIds.join(',')} crosses ${node.id}`).toBe(false);
        }
      }
    }
  }

  function nestedGraph(bidirectional: boolean, reversed: boolean) {
    const edges = [
      { id: 'internal', fromNodeId: 'worker', toNodeId: 'screen', direction: bidirectional ? 'bidirectional' : 'one-way', label: 'Exchanges prepared data and comments with' },
      { id: 'boundary', fromNodeId: 'worker', toNodeId: 'source', direction: 'one-way', label: 'Reads the authored source' },
    ].map(edge => ({ ...edge, relationship: 'design', summary: edge.label, sourceRefs: [] }));
    return AlignmentPackSchema.parse({
      packVersion: 'routing@v1', source: { map: { id: 'routing', version: 'v1' } },
      graph: {
        groups: [
          { id: 'design:root', label: 'Design', summary: 'Design' },
          { id: 'system', parentGroupId: 'design:root', label: 'System', summary: 'System' },
          { id: 'service', parentGroupId: 'system', label: 'Service', summary: 'Service' },
        ],
        nodes: [
          { id: 'worker', groupId: 'service', label: 'Worker', summary: 'Prepares a review' },
          { id: 'screen', groupId: 'service', label: 'Screen', summary: 'Displays a review' },
          { id: 'source', groupId: 'system', label: 'Source', summary: 'Stores authored data' },
        ],
        edges: reversed ? edges.reverse() : edges,
        aggregateEdges: [],
      },
      viewState: { globalDepth: 1, expandedGroups: ['system', 'service'], semanticZoom: 'business' },
    }).graph;
  }

  function measuredGeometry(graph: AlignmentGraph, expanded: string[], tall: boolean) {
    const projection = projectDiagram(graph, expanded);
    return {
      nodes: Object.fromEntries(projection.nodes.map((node, index) => [node.id, {
        width: 300,
        height: node.kind === 'group' ? (tall ? 246 : 140) : (tall ? 164 + (index % 3) * 41 : 164),
      }])),
      labels: Object.fromEntries(projection.edges.map(route => [route.id, { width: 196, height: tall ? 96 : 72 }])),
    };
  }

  describe('compound edge routing clearance', () => {
    it.each(['top-to-bottom', 'left-to-right'] as const)('breaks out densely packed ingress ports safely in %s', async orientation => {
      const graph = nestedGraph(false, false);
      graph.edges = graph.edges.map(edge => ({ ...edge, fromNodeId: edge.toNodeId, toNodeId: edge.fromNodeId }));
      for (let index = 0; index < 6; index += 1) {
        const id = `reader-${index}`;
        graph.nodes.push({ ...graph.nodes.find(node => node.id === 'source')!, id, label: `Reader ${index}` });
        graph.edges.push({ ...graph.edges[1], id, fromNodeId: id, toNodeId: 'worker', label: 'Delivers batches' });
      }
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded, false);
      for (const size of Object.values(measured.nodes)) size.height = 94;
      for (const size of Object.values(measured.labels)) size.height = 28;
      const diagram = await buildDiagram(graph, expanded, measured, undefined, orientation);
      expectSafeRoutes(diagram, graph);
      expect(parallelConflicts(diagram.edges)).toEqual([]);
    }, 30_000);

    it.each(['top-to-bottom', 'left-to-right'] as const)('keeps rounded ports outside fractionally measured cards in %s', async orientation => {
      const graph = nestedGraph(false, false);
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded, false);
      for (const size of Object.values(measured.nodes)) { size.width += 0.033; size.height += 0.067; }
      for (const size of Object.values(measured.labels)) { size.width += 0.4; size.height += 0.3; }
      const diagram = await buildDiagram(graph, expanded, measured, undefined, orientation);
      expectSafeRoutes(diagram, graph);
      expect(parallelConflicts(diagram.edges)).toEqual([]);
    });

    it.each([
      { bidirectional: false, reversed: false, tall: false },
      { bidirectional: false, reversed: true, tall: true },
      { bidirectional: true, reversed: false, tall: true },
      { bidirectional: true, reversed: true, tall: false },
    ])('separates internal and boundary design runs with $bidirectional bidirectionality, reversed=$reversed, tall=$tall', async ({ bidirectional, reversed, tall }) => {
      const graph = nestedGraph(bidirectional, reversed);
      const expanded = graph.groups.map(group => group.id);
      const diagram = await buildDiagram(graph, expanded, measuredGeometry(graph, expanded, tall));
      expectSafeRoutes(diagram, graph);
      expect(Boolean(diagram.edges.find(route => route.childEdgeIds.includes('internal'))?.bidirectional)).toBe(bidirectional);
      // These are design edges with distinct ports, not a shared legacy port stub.
      expect(parallelConflicts(diagram.edges)).toEqual([]);
    });

    it.each([
      { bidirectional: false, reversed: false, tall: false, sibling: false },
      { bidirectional: false, reversed: true, tall: true, sibling: false },
      { bidirectional: true, reversed: false, tall: true, sibling: false },
      { bidirectional: true, reversed: true, tall: false, sibling: false },
      { bidirectional: true, reversed: true, tall: true, sibling: true },
    ])('separates common-target runs with $bidirectional bidirectionality, reversed=$reversed, tall=$tall, sibling=$sibling', async ({ bidirectional, reversed, tall, sibling }) => {
      const graph = nestedGraph(bidirectional, reversed);
      graph.edges = graph.edges.map(edge => ({ ...edge, fromNodeId: edge.toNodeId, toNodeId: edge.fromNodeId }));
      if (sibling) {
        graph.groups.push({ id: 'source-service', parentGroupId: 'system', label: 'Source service', summary: 'Owns the source', sourceRefs: [] });
        graph.nodes.find(node => node.id === 'source')!.groupId = 'source-service';
      }
      const expanded = graph.groups.map(group => group.id);
      const diagram = await buildDiagram(graph, expanded, measuredGeometry(graph, expanded, tall));
      expectSafeRoutes(diagram, graph);
      expect(Boolean(diagram.edges.find(route => route.childEdgeIds.includes('internal'))?.bidirectional)).toBe(bidirectional);
      expect(parallelConflicts(diagram.edges)).toEqual([]);
    });

    it.each([false, true])('separates multiple authored boundary ingress paths with reversed declaration order=%s', async reversed => {
      const graph = designDocToPack(exampleDesign()).graph;
      const readSource = graph.edges.find(edge => edge.id === '007-009')!;
      [readSource.fromNodeId, readSource.toNodeId] = [readSource.toNodeId, readSource.fromNodeId];
      if (reversed) graph.edges.reverse();
      const expanded = graph.groups.map(group => group.id);
      const diagram = await buildDiagram(graph, expanded, measuredGeometry(graph, expanded, false));
      const routes = diagram.edges.filter(route => route.childEdgeIds.some(id => ['002-004', '007-009'].includes(id)));
      expect(routes.flatMap(route => route.childEdgeIds).sort()).toEqual(['002-004', '007-009']);
      expectSafeRoutes(diagram, graph);
      expect(parallelConflicts(diagram.edges)).toEqual([]);
    });

    it('keeps both reversed authored relationships readable with fractional measured labels', async () => {
      const graph = designDocToPack(exampleDesign()).graph;
      for (const edge of graph.edges.filter(edge => ['007-009', '007-008'].includes(edge.id))) {
        [edge.fromNodeId, edge.toNodeId] = [edge.toNodeId, edge.fromNodeId];
      }
      const expanded = graph.groups.map(group => group.id);
      const measured = measuredGeometry(graph, expanded, false);
      for (const label of Object.values(measured.labels)) label.width = 202.4;
      const diagram = await buildDiagram(graph, expanded, measured);
      expectSafeRoutes(diagram, graph);
      expect(parallelConflicts(diagram.edges)).toEqual([]);
      for (const route of diagram.edges) {
        expect(route.labelBox?.lines.join(' ')).toBe(route.label);
        const label = route.labelBox!;
        const overlapsLabel = (box: Box) => overlap(label.x, label.x + label.width, box.x, box.x + box.width) > epsilon
          && overlap(label.y, label.y + label.height, box.y, box.y + box.height) > epsilon;
        for (const node of diagram.nodes) {
          expect(overlapsLabel(node.kind === 'group' ? { ...node, width: Math.min(node.width, CARD_WIDTH), height: node.headerHeight! } : node), `${route.id} label overlaps ${node.id}`).toBe(false);
        }
        for (const other of diagram.edges.filter(other => other !== route)) {
          expect(overlapsLabel(other.labelBox!), `${route.id} label overlaps ${other.id} label`).toBe(false);
          for (const segment of segments(other)) expect(entersBox(segment, label), `${other.id} crosses ${route.id} label`).toBe(false);
        }
      }
    });

    it.each([false, true])('separates the authored review-session and read-source paths with tall=%s', async tall => {
      const graph = designDocToPack(exampleDesign()).graph;
      const expanded = graph.groups.map(group => group.id);
      const diagram = await buildDiagram(graph, expanded, measuredGeometry(graph, expanded, tall));
      const routes = diagram.edges.filter(route => route.childEdgeIds.some(id => ['007-008', '007-009'].includes(id)));
      expect(routes.flatMap(route => route.childEdgeIds).sort()).toEqual(['007-008', '007-009']);
      expect(routes.find(route => route.childEdgeIds.includes('007-008'))?.bidirectional).toBe(true);
      expectSafeRoutes(diagram, graph);
      expect(parallelConflicts(routes)).toEqual([]);
    });
  });
});

describe('orthogonal-route', () => {
  function expectSafe(points: Point[] | undefined, obstacles: Box[]) {
    expect(points).toBeDefined();
    for (const { a, b } of routeSegments(points!)) {
      expect(a.x === b.x || a.y === b.y).toBe(true);
      expect(a).not.toEqual(b);
      for (const box of obstacles) {
        expect(Math.min(a.x, b.x) < box.x + box.width + 8 && Math.max(a.x, b.x) > box.x - 8
          && Math.min(a.y, b.y) < box.y + box.height + 8 && Math.max(a.y, b.y) > box.y - 8).toBe(false);
      }
    }
  }

  describe('orthogonal visibility search', () => {
    it('adds multiple bends around staggered obstacles instead of shifting one existing track', () => {
      const obstacles = [
        { x: 60, y: -140, width: 60, height: 180 },
        { x: 180, y: -40, width: 60, height: 180 },
        { x: -20, y: -160, width: 340, height: 20 },
        { x: -20, y: 140, width: 340, height: 20 },
      ];
      const points = searchOrthogonalRoute({ x: 0, y: 0 }, { x: 300, y: 0 }, obstacles, []);
      expectSafe(points, obstacles);
      expect(points!.length).toBeGreaterThanOrEqual(6);
      expect(points![0]).toEqual({ x: 0, y: 0 });
      expect(points!.at(-1)).toEqual({ x: 300, y: 0 });
    });

    it('keeps twelve-pixel parallel clearance while permitting a perpendicular crossing', () => {
      const other = [{ x: -40, y: 0 }, { x: 160, y: 0 }];
      const points = searchOrthogonalRoute({ x: 0, y: -40 }, { x: 100, y: 40 }, [], [other]);
      expectSafe(points, []);
      for (const { a, b } of routeSegments(points!)) if (a.y === b.y) expect(Math.abs(a.y)).toBeGreaterThanOrEqual(12);
      expect(routeSegments(points!).some(({ a, b }) => a.x === b.x && a.y * b.y < 0)).toBe(true);
    });

    it('includes the fixed terminal stub in parallel-clearance checks', () => {
      const end = { x: 110, y: 6 };
      const points = searchOrthogonalRoute({ x: 0, y: 50 }, { x: 100, y: 6 }, [], [[{ x: -20, y: 0 }, { x: 200, y: 0 }]], [{ x: 0, y: 50 }, end]);
      expect(points).toBeDefined();
      for (const { a, b } of routeSegments(simplifyRoute([...points!, end]))) {
        if (a.y === b.y && Math.abs(a.y) < 12) expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(12);
      }
    });

    it('stops when the caller search budget is exhausted', () => {
      const budget = { remaining: 1 };
      expect(searchOrthogonalRoute({ x: 0, y: 0 }, { x: 300, y: 100 }, [], [], undefined, budget)).toBeUndefined();
      expect(budget.remaining).toBe(0);
    });

    it('reports an enclosed endpoint rather than crossing a hard obstacle', () => {
      expect(searchOrthogonalRoute({ x: 0, y: 0 }, { x: 100, y: 0 }, [{ x: -10, y: -10, width: 20, height: 20 }], [])).toBeUndefined();
    });
  });
});

describe('crossing-layout', () => {
  // Synthetic planar fan-out/fan-in, with opposite declaration orders at its ends.
  function fixture(nested: boolean, reversed: boolean): AlignmentGraph {
    const graph: AlignmentGraph = {
      groups: [
        { id: 'design:root', label: 'Root', summary: '', sourceRefs: [] },
        ...(nested ? [{ id: 'frame', parentGroupId: 'design:root', label: 'Frame', summary: '', sourceRefs: [] }] : []),
      ],
      nodes: ['start', 'a', 'b', 'c', 'finish'].map(id => ({
        id, groupId: nested ? 'frame' : 'design:root', label: id, summary: '', sourceRefs: [],
      })),
      edges: [['start', 'a'], ['start', 'b'], ['start', 'c'], ['c', 'finish'], ['b', 'finish'], ['a', 'finish']].map(([fromNodeId, toNodeId], index) => ({
        id: `link-${index}`, fromNodeId, toNodeId, label: 'Connects', summary: '', relationship: 'design', sourceRefs: [],
      })),
      aggregateEdges: [],
    };
    if (reversed) graph.edges.reverse();
    return graph;
  }

  function routeQuality(diagram: Diagram) {
    const runs = diagram.edges.map(edge => edge.points.slice(1).map((b, index) => ({ a: edge.points[index], b })));
    let crossings = 0;
    let sharedLength = 0;
    for (const [index, first] of runs.entries()) for (const second of runs.slice(index + 1)) {
      for (const a of first) for (const b of second) {
        if ((a.a.x === a.b.x) === (b.a.x === b.b.x)) {
          const along = a.a.x === a.b.x ? 'y' : 'x';
          const across = along === 'x' ? 'y' : 'x';
          if (a.a[across] === b.a[across]) sharedLength += Math.max(0,
            Math.min(Math.max(a.a[along], a.b[along]), Math.max(b.a[along], b.b[along]))
            - Math.max(Math.min(a.a[along], a.b[along]), Math.min(b.a[along], b.b[along])));
          continue;
        }
        const [v, h] = a.a.x === a.b.x ? [a, b] : [b, a];
        if (v.a.x > Math.min(h.a.x, h.b.x) && v.a.x < Math.max(h.a.x, h.b.x)
          && h.a.y > Math.min(v.a.y, v.b.y) && h.a.y < Math.max(v.a.y, v.b.y)) crossings += 1;
      }
    }
    return { crossings, sharedLength };
  }

  const cases = (['top-to-bottom', 'left-to-right'] as DiagramOrientation[]).flatMap(orientation =>
    [false, true].flatMap(nested => [false, true].map(reversed => ({ orientation, nested, reversed }))));
  it.each(cases)('avoids unnecessary crossings and bends in $orientation, nested=$nested, reversed=$reversed', async ({ orientation, nested, reversed }) => {
    const graph = fixture(nested, reversed);
    const expanded = nested ? ['frame'] : [];
    const projected = projectDiagram(graph, expanded);
    const measured = {
      nodes: Object.fromEntries(projected.nodes.map(node => [node.id, { width: 300, height: 120 }])),
      labels: Object.fromEntries(projected.edges.map(edge => [edge.id, { width: 96, height: 28 }])),
    };
    const diagram = await buildDiagram(graph, expanded, measured, undefined, orientation);
    expect(diagram.edges.flatMap(edge => edge.childEdgeIds).sort()).toEqual(graph.edges.map(edge => edge.id).sort());
    expect(routeQuality(diagram)).toEqual({ crossings: 0, sharedLength: 0 });
    expect(diagram.edges.reduce((sum, edge) => sum + edge.points.length - 2, 0)).toBeLessThanOrEqual(12);
  });
});
