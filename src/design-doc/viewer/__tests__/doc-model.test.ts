import { describe, expect, it } from 'vitest';
import type { AlignmentPack, PlanItem } from '../../packs.js';
import type { Diagram } from '../alignment-graph.js';
import { traceConnection, elementBacklinks, formatRoute, hoursLeft, highlightFor, parseRoute, planBacklinks, projectHighlight, readyItems, resolveLink, routeForSelection, stepBacklinks, stillToDecide } from '../doc-model.js';

const item = (id: string, extra: Partial<PlanItem> = {}): PlanItem => ({ id, kind: 'work', title: id, status: 'todo', blockedBy: [], critical: false, ...extra });
// Hand-written pack: only the fields the reading model reads.
const pack = {
  packVersion: 'v1',
  source: { map: { id: 'map', version: '1' }, references: [] },
  viewState: {},
  graph: {
    nodes: [{ id: 'web', label: 'Web app' }, { id: 'api', label: 'API' }, { id: 'db', label: 'Database' }],
    groups: [{ id: 'g-api', ownerNodeId: 'api' }],
    edges: [{ id: 'web-api', fromNodeId: 'web', toNodeId: 'api' }, { id: 'api-db', fromNodeId: 'api', toNodeId: 'db' }],
  },
  designDocument: {
    id: 'root', name: 'Design', summary: 'Summary',
    sections: [{ id: 'fast', label: 'Fast' }],
    questions: [{ id: 'q-cache', question: 'Cache?', target: { type: 'node', id: 'api' } }, { id: 'q-edge', question: 'Retry?', target: { type: 'edge', id: 'api-db' } }],
    flows: [{ id: 'review', name: 'Review', example: 'A user saves.', steps: [
      { id: 'review.1', title: 'Open', elements: ['web'], edges: [] },
      { id: 'review.2', title: 'Save', elements: ['api'], edges: ['web-api'], steps: [{ id: 'review.2.1', title: 'Write', elements: ['db'], edges: ['api-db'] }] },
    ] }],
    plan: [
      item('t-db', { answers: 'db', status: 'done', estimate: 2 }),
      item('t-api', { answers: 'api', blockedBy: ['t-db'], estimate: 3, critical: true }),
      item('d-cache', { kind: 'decision', answers: 'api', blockedBy: ['t-db'] }),
      item('t-web', { answers: 'fast', blockedBy: ['t-api'], status: 'unclear', estimate: 1 }),
    ],
  },
} as unknown as AlignmentPack;

it('traces a return trip only on a two-way connection, preferring a direct route', () => {
  expect(traceConnection(pack, 'api', 'web')).toBeUndefined();
  const sample = structuredClone(pack);
  sample.graph.edges[0].direction = 'bidirectional';
  expect(traceConnection(sample, 'api', 'web')).toEqual({ id: 'web-api', reverse: true });
  sample.graph.edges.push({ ...sample.graph.edges[0], id: 'reply', fromNodeId: 'api', toNodeId: 'web' });
  expect(traceConnection(sample, 'api', 'web')).toEqual({ id: 'reply', reverse: false });
  sample.graph.edges[0].change = 'added';
  sample.graph.edges.at(-1)!.change = 'removed';
  expect(traceConnection(sample, 'api', 'web', 0)?.id).toBe('reply');
  expect(traceConnection(sample, 'api', 'web', 1)?.id).toBe('web-api');
});

describe('routes and links', () => {
  it('parses tab routes, round-trips ids, and defaults to the overview', () => {
    expect(parseRoute('', pack)).toEqual({ tab: 'overview' });
    expect(parseRoute('#plan/t-api', pack)).toEqual({ tab: 'plan', id: 't-api' });
    expect(parseRoute('#review', pack)).toEqual({ tab: 'review' });
    expect(parseRoute(formatRoute({ tab: 'workflow', id: 'review.2.1' }), pack)).toEqual({ tab: 'workflow', id: 'review.2.1' });
    expect(parseRoute('#nothing-here', pack)).toEqual({ tab: 'overview' });
    // A malformed escape from a typed hash or reviewer prose must not throw during render.
    expect(parseRoute('#%E0', pack)).toEqual({ tab: 'overview' });
    expect(parseRoute('#plan/%E0', pack)).toEqual({ tab: 'plan', id: '%E0' });
  });

  it('resolves a bare id to the tab that owns it', () => {
    expect(parseRoute('#api', pack)).toEqual({ tab: 'architecture', id: 'api' });
    expect(resolveLink('review.2.1', pack)).toEqual({ tab: 'workflow', id: 'review.2.1' });
    expect(resolveLink('t-web', pack)).toEqual({ tab: 'plan', id: 't-web' });
    expect(resolveLink('fast', pack)).toEqual({ tab: 'overview', id: 'fast' });
    expect(resolveLink('q-cache', pack)).toEqual({ tab: 'review', id: 'q-cache' });
    expect(resolveLink('root', pack)).toEqual({ tab: 'overview' });
    expect(resolveLink('unknown', pack)).toBeUndefined();
  });

  it('sends a container selection to the element that owns it', () => {
    expect(routeForSelection('group:g-api', pack)).toEqual({ tab: 'architecture', id: 'api' });
    expect(routeForSelection('item:db', pack)).toEqual({ tab: 'architecture', id: 'db' });
  });
});

describe('highlights', () => {
  it('lights a step with its nested steps, a plan item through what it answers, and a question through its target', () => {
    expect(highlightFor('review.2', pack)).toEqual({ nodes: ['api', 'db'], edges: ['web-api', 'api-db'] });
    expect(highlightFor('t-api', pack)).toEqual({ nodes: ['api'], edges: [] });
    expect(highlightFor('q-edge', pack)).toEqual({ nodes: ['api', 'db'], edges: ['api-db'] });
    expect(highlightFor('fast', pack)).toEqual({ nodes: [], edges: [] });
  });

  it('projects hidden elements onto their visible container and keeps its ancestors', () => {
    const diagram = {
      nodes: [{ id: 'group:g-api' }, { id: 'item:api', parentId: 'group:g-api' }, { id: 'item:web' }],
      edges: [{ id: 'agg', source: 'item:web', target: 'item:api', childEdgeIds: ['web-api'] }],
      nodeToVisible: { db: 'group:g-api' },
    } as unknown as Diagram;
    const lit = projectHighlight({ nodes: ['db'], edges: ['web-api'] }, diagram)!;
    expect([...lit.nodes].sort()).toEqual(['group:g-api', 'item:api', 'item:web']);
    expect([...lit.edges]).toEqual(['agg']);
    expect(projectHighlight({ nodes: [], edges: [] }, diagram)).toBeNull();
  });
});

describe('backlinks', () => {
  it('lists the steps, plan items, and questions that point at an element', () => {
    const api = elementBacklinks('api', pack);
    expect(api.steps.map(step => step.id)).toEqual(['review.2']);
    expect(api.plan.map(item => item.id)).toEqual(['t-api', 'd-cache']);
    expect(api.questions.map(question => question.id)).toEqual(['q-cache', 'q-edge']);
  });

  it('gives a step its plan items and a plan item its blockers', () => {
    const step = pack.designDocument!.flows![0].steps[1];
    expect(stepBacklinks(step, pack).plan.map(item => item.id)).toEqual(['t-api', 'd-cache']);
    expect(planBacklinks(pack.designDocument!.plan![3], pack)).toEqual({ answers: 'fast', blockers: ['t-api'] });
    // A blocker outside the plan (an element awaiting approval) still shows.
    expect(planBacklinks(item('x', { blockedBy: ['api', 't-db'] }), pack).blockers).toEqual(['t-db', 'api']);
  });
});

describe('plan readiness', () => {
  it('counts ready work, hours left, and what is still to decide', () => {
    const plan = pack.designDocument!.plan!;
    expect(readyItems(plan).map(item => item.id)).toEqual(['t-api', 'd-cache']);
    expect(plan.filter(stillToDecide).map(item => item.id)).toEqual(['d-cache', 't-web']);
    expect(hoursLeft(plan)).toBe('4 h left, 1 item not estimated');
  });

  it('never reads missing estimates as zero hours', () => {
    expect(hoursLeft([item('a', { estimate: 2 }), item('b', { estimate: 1, status: 'done' })])).toBe('2 h left');
    expect(hoursLeft([item('a'), item('b')])).toBe('2 items not estimated');
    expect(hoursLeft([])).toBe('0 h left');
  });
});
