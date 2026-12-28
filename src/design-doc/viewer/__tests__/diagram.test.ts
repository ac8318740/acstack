import { afterEach, expect, it, vi } from 'vitest';
import { createElement, type KeyboardEvent, type KeyboardEventHandler, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Diagram, MeasureDiagram } from '../diagram.js';
import { diagramOverlap } from '../controls.js';
import { Position, ReactFlowProvider, type ReactFlowProps } from '@xyflow/react';
import { adoptUserNodes, updateAbsolutePositions } from '@xyflow/system';

let keyDown: KeyboardEventHandler<HTMLDivElement> | undefined;
let edgeNames: (string | undefined)[] = [];
let flowProps: ReactFlowProps;
let toggleGroup: ((groupId: string) => void) | undefined;
const { mockPack, setViewport } = vi.hoisted(() => ({ setViewport: vi.fn(), mockPack: {
  graph: { groups: [], edges: [], nodes: [{ id: 'app', sourceRefs: ['source-app'], change: 'changed' }] },
  source: { references: [{ id: 'source-app', uri: 'elements/app.yaml' }] },
} }));
vi.mock('@xyflow/react', async importOriginal => ({
  ...await importOriginal<typeof import('@xyflow/react')>(),
  useReactFlow: () => ({ fitView: vi.fn(), setViewport, getViewport: () => ({ x: 10, y: 20, zoom: 1 }) }),
  useStore: (select: (state: { transform: number[] }) => unknown) => select({ transform: [0, 0, 0.4] }),
  useInternalNode: () => undefined, // SSR has no mounted nodes or DOM measurements.
  Controls: () => null, Background: () => null,
  Handle: (props: { type: string; position: string }) => createElement('span', { 'data-handle': props.type, 'data-position': props.position }),
  Panel: (props: { children?: ReactNode }) => props.children,
  ReactFlow: (props: ReactFlowProps) => {
    flowProps = props;
    toggleGroup = props.nodes?.[0]?.data.onToggle as typeof toggleGroup;
    keyDown = props.onKeyDown;
    edgeNames = props.edges?.map(edge => edge.ariaLabel) ?? [];
    return createElement('div', {}, props.children);
  },
}));
vi.mock('../pack.js', () => ({ pack: mockPack }));
afterEach(() => { vi.unstubAllGlobals(); });

it('reports the two overlapping labels, ignoring zero-sized and touching boxes', () => {
  const card = (textContent: string, left: number, width = 100) => ({
    querySelector: () => ({ textContent }),
    getBoundingClientRect: () => ({ left, top: 0, width, height: 40, right: left + width, bottom: 40 }),
  });
  const boxes = [card('Sender', 0), card('Hidden', 20, 0), card('Queue', 100)];
  const canvas = { querySelectorAll: () => boxes } as unknown as HTMLElement;
  expect(diagramOverlap(canvas)).toBeUndefined();
  boxes.push(card('Reads', 175));
  expect(diagramOverlap(canvas)).toMatch(/Queue.*overlaps.*Reads.*shortening/);
});

it.each([{ expanded: [] }, { expanded: ['app-group'] }])('requests a model anchor for group toggles from $expanded', ({ expanded }) => {
  const setExpanded = vi.fn();
  const html = renderToStaticMarkup(createElement(Diagram, {
    diagram: { nodeToVisible: {}, nodes: [{ id: 'group:app-group', kind: expanded.length ? 'group' : 'folded-group', refId: 'app-group', label: 'App', summary: 'Runs commands', x: -100, y: 250, width: 300, height: 120 }], edges: [] },
    expanded, setExpanded, zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  expect(html).toContain('aria-label="Zoom in"');
  expect(html).toContain('aria-label="Zoom out"');
  expect(html).toContain('aria-label="Diagram viewport"');
  expect(html).toContain('Fit diagram');
  expect(html).toContain('Restore reading size');
  expect(html).not.toContain(' title=');
  toggleGroup!('app-group');
  expect(setExpanded).toHaveBeenCalledExactlyOnceWith(expanded.length ? [] : ['app-group'], 'group:app-group');
  expect(flowProps).toMatchObject({ panOnScroll: true, zoomOnScroll: false, zoomOnPinch: true, panOnDrag: true });
});
it('lets readers scroll past inline diagrams and omits group controls on a flat map', () => {
  const html = renderToStaticMarkup(createElement(Diagram, {
    diagram: { nodeToVisible: {}, nodes: [], edges: [] }, inline: true,
    expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  expect(flowProps).toMatchObject({ panOnScroll: false, preventScrolling: false, panOnDrag: true });
  const expanded = renderToStaticMarkup(createElement(Diagram, {
    diagram: { nodeToVisible: {}, nodes: [], edges: [] },
    expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  expect(expanded).toContain('Show technical details');
  expect(expanded).not.toContain('Expand all');
  expect(html).not.toContain('Expand all');
  expect(html).toContain('Fit diagram');
});

it('keeps selected frames below routes and cards without disabling selection', () => {
  renderToStaticMarkup(createElement(Diagram, {
    diagram: { nodeToVisible: {}, nodes: [
      { id: 'group:root', kind: 'group', refId: 'root', label: 'Root', summary: 'Owns the app', x: 0, y: 0, width: 800, height: 700 },
      { id: 'group:app', kind: 'group', parentId: 'group:root', refId: 'app', label: 'App', summary: 'Runs commands', x: 60, y: 160, width: 600, height: 400 },
    ], edges: [] },
    expanded: ['app'], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: 'group:app', onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  expect(flowProps.elevateNodesOnSelect).toBe(false);
  expect(flowProps.nodes?.[1]).toMatchObject({ selected: true, selectable: true });
  expect(flowProps.nodes?.[1].zIndex).toBeLessThan(0);
  const nodes: Parameters<typeof adoptUserNodes>[1] = new Map();
  const parents: Parameters<typeof adoptUserNodes>[2] = new Map();
  const options = { elevateNodesOnSelect: flowProps.elevateNodesOnSelect, zIndexMode: flowProps.zIndexMode };
  adoptUserNodes(flowProps.nodes ?? [], nodes, parents, options);
  // ReactFlow's measurement path omits elevateNodesOnSelect; manual layering must still hold.
  updateAbsolutePositions(nodes, parents, { zIndexMode: flowProps.zIndexMode });
  expect(nodes.get('group:app')?.internals.z).toBe(flowProps.nodes?.[1].zIndex);
  expect(nodes.get('group:root')?.internals.z).toBeLessThan(nodes.get('group:app')!.internals.z);
});
it('measures full folded responsibilities, source metadata, and native controls without duplicate handles', () => {
  const diagram = { nodeToVisible: { app: 'group:app-group' }, nodes: [{ id: 'group:app-group', refId: 'app-group', ownerNodeId: 'app', kind: 'folded-group' as const, technology: ['Node.js'], label: 'App', summary: 'The full responsibility remains available on folded cards.', itemCount: 3, x: 0, y: 0, width: 300, height: 200 }], edges: [] };
  const html = renderToStaticMarkup(createElement(MeasureDiagram, { diagram, zoom: 'technical', onMeasured: vi.fn() }));
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain('inert=""');
  expect(html).toContain('The full responsibility remains available on folded cards.');
  expect(html).toContain('3 items');
  const overview = renderToStaticMarkup(createElement(MeasureDiagram, { diagram, zoom: 'business', onMeasured: vi.fn() }));
  expect(overview).toContain('Node.js');
  expect(overview).not.toContain('elements/app.yaml');
  expect(html).toContain('elements/app.yaml');
  expect(html).toContain('data-group-toggle="app-group"');
  expect(html).not.toContain('class="card-controls"');
  expect(html).not.toContain('react-flow__handle');
});

it('distinguishes the selected relationship from links highlighted by a selected node', () => {
  const props = {
    diagram: { nodeToVisible: { app: 'item:app', data: 'item:data' }, nodes: [
      { id: 'item:app', kind: 'item' as const, refId: 'app', label: 'App', summary: '', x: 0, y: 0, width: 300, height: 100 },
      { id: 'item:data', kind: 'item' as const, refId: 'data', label: 'Data', summary: '', x: 400, y: 0, width: 300, height: 100 },
    ], edges: [{ id: 'route', source: 'item:app', target: 'item:data', childEdgeIds: ['reads'], label: 'Reads', points: [], path: '' }] },
    expanded: [], setExpanded: vi.fn(), zoom: 'business' as const, setZoom: vi.fn(), onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  };
  renderToStaticMarkup(createElement(Diagram, { ...props, selected: 'edge:reads' }));
  expect(flowProps.edges?.[0].data).toMatchObject({ state: 'active', selected: true });
  renderToStaticMarkup(createElement(Diagram, { ...props, selected: 'item:app' }));
  expect(flowProps.edges?.[0].data).toMatchObject({ state: 'active', selected: false });
  renderToStaticMarkup(createElement(Diagram, { ...props, selected: null }));
  expect(flowProps.edges?.[0].data).toMatchObject({ state: 'idle', selected: false });
  const highlight = { nodes: new Set(['item:data']), edges: new Set<string>() };
  renderToStaticMarkup(createElement(Diagram, { ...props, selected: 'edge:reads', highlight }));
  expect(flowProps.nodes?.[1].data.highlighted).toBe(true);
  expect(flowProps.nodes?.[0].data.dimmed).toBe(true);
  expect(flowProps.edges?.[0].data?.state).toBe('dimmed');
});

it('switches metadata and hides changed subtrees and routes without moving the layout', () => {
  const base = { kind: 'item' as const, label: 'App', summary: 'Web app', x: 20, y: 10, width: 300, height: 100 };
  const route = { source: 'item:app', label: 'Reads', points: [], path: '' };
  const diagram = { nodeToVisible: {}, nodes: [
    { ...base, id: 'item:app', refId: 'app', technology: ['React'], interfaces: ['Web'], before: { summary: 'Old app', technology: ['Qt'], interfaces: ['Desktop'] } },
    { ...base, id: 'group:new', refId: 'new', kind: 'group' as const, change: 'added' as const },
    { ...base, id: 'item:child', refId: 'child', parentId: 'group:new' },
    { ...base, id: 'item:db', refId: 'db', location: 'Local', interfaces: ['Add task'], tables: ['tasks', 'lists', 'tags', 'owners'].map(name => ({ name, columns: [{ name: 'id', type: 'int' }] })) },
  ], edges: [
    { ...route, id: 'old', childEdgeIds: ['old'], target: 'item:db', change: 'removed' as const },
    { ...route, id: 'child', childEdgeIds: ['child'], target: 'item:child' },
  ] };
  const render = (phase: number) => renderToStaticMarkup(createElement(Diagram, {
    diagram, phase, setPhase: vi.fn(), expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  const simple = renderToStaticMarkup(createElement(MeasureDiagram, { diagram, zoom: 'business', onMeasured: vi.fn() }));
  expect(simple).toContain('Web app');
  for (const text of ['Desktop', 'Local', 'tasks']) expect(simple).toContain(text);
  expect(simple).toContain('tasks, lists, tags +1 more');
  expect(simple).not.toMatch(/Qt|React|elements\/app.yaml|Add task|owners/);
  const measured = renderToStaticMarkup(createElement(MeasureDiagram, { diagram, zoom: 'technical', onMeasured: vi.fn() }));
  for (const text of ['Old app', 'Desktop', 'Qt', 'Web app', 'React', 'Local', 'tasks', 'owners', 'Add task']) expect(measured).toContain(text);
  for (const label of ['Interfaces', 'Technology', 'Location', 'Tables']) expect(measured).toContain(`<dt>${label}</dt>`);
  expect(render(0)).toContain('aria-label="Design state"');
  expect(flowProps.nodes?.[0].data).toMatchObject({ summary: 'Old app', interfaces: ['Desktop'], technology: ['Qt'] });
  expect(flowProps.nodes?.filter(n => n.hidden).map(n => n.id)).toEqual(['group:new', 'item:child']);
  expect(flowProps.edges?.filter(e => e.hidden).map(e => e.id)).toEqual(['child']);
  const positions = flowProps.nodes?.map(n => n.position);
  render(1);
  expect(flowProps.nodes?.[0].data).toMatchObject({ summary: 'Web app', interfaces: ['Web'], technology: ['React'] });
  expect(flowProps.nodes?.map(n => n.position)).toEqual(positions);
  expect(flowProps.edges?.filter(e => e.hidden).map(e => e.id)).toEqual(['old']);
  render(2);
  expect(flowProps.edges?.some(e => e.hidden)).toBe(false);
});

it('marks architecture cards with the same reference used by workflow links', () => {
  const diagram = { nodeToVisible: {}, nodes: [{ id: 'item:app', refId: 'app', label: 'App', kind: 'item' as const, summary: 'Runs', x: 0, y: 0, width: 300, height: 120 }], edges: [] };
  const html = renderToStaticMarkup(createElement(MeasureDiagram, { diagram, zoom: 'business', onMeasured: vi.fn() }));
  expect(html).toContain('>A1</span>');
});

it('renders endpoint arrows only at the real ends of a route with text gaps', () => {
  const path = 'M 0 0 L 40 0 M 60 0 L 120 0 M 160 0 L 200 0';
  renderToStaticMarkup(createElement(Diagram, {
    diagram: { nodeToVisible: {}, nodes: [], edges: [{
      id: 'route', source: 'item:app', target: 'item:data', childEdgeIds: ['reads'], label: 'Reads',
      points: [{ x: 0, y: 0 }, { x: 200, y: 0 }], path, bidirectional: true,
    }] },
    expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  const html = renderToStaticMarkup(createElement(ReactFlowProvider, null,
    createElement('svg', null, createElement(flowProps.edgeTypes!.routed, {
      ...flowProps.edges![0], type: 'routed', data: flowProps.edges![0].data!,
      sourceX: 0, sourceY: 0, targetX: 200, targetY: 0,
      sourcePosition: Position.Right, targetPosition: Position.Left,
      markerStart: 'url(#start)', markerEnd: 'url(#end)',
    })),
  ));
  const paths = [...html.matchAll(/<path\b[^>]*>/g)].map(([tag]) => ({
    tag, d: /\bd="([^"]*)"/.exec(tag)?.[1] ?? '',
  }));
  const gapped = paths.filter(({ d }) => d === path);
  expect(gapped.map(({ d }) => d)).toContain(path);
  for (const { tag, d } of paths) {
    if ((d.match(/[Mm]/g)?.length ?? 0) > 1) expect(tag).not.toMatch(/marker-(?:start|mid|end)=/);
  }
  for (const marker of ['start', 'end']) {
    const marked = paths.filter(({ tag }) => tag.includes(`marker-${marker}="url(#${marker})"`));
    expect(marked).toHaveLength(1);
    for (const { tag, d } of marked) {
      expect(d.match(/[Mm]/g)).toHaveLength(1);
      const coordinates = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number);
      expect(marker === 'start' ? coordinates?.slice(0, 2) : coordinates?.slice(-2)).toEqual(marker === 'start' ? [0, 0] : [200, 0]);
      expect(tag).toMatch(/(?:stroke="(?:transparent|none)"|stroke:(?:transparent|none)|(?:stroke-)?opacity[=:]"?0(?:[;" ]))/);
    }
  }
});

it('keeps comment actions separate from card controls and relationship text', () => {
  const html = renderToStaticMarkup(createElement(MeasureDiagram, {
    diagram: { nodeToVisible: {}, nodes: [{ id: 'item:app', refId: 'app', kind: 'item', label: 'App', summary: 'Runs commands', x: 0, y: 0, width: 300, height: 100 }], edges: [{ id: 'reads', source: 'item:app', target: 'item:data', childEdgeIds: ['reads'], label: 'Reads', points: [], path: '' }] },
    zoom: 'business', onMeasured: vi.fn(),
  }));
  expect(html).toContain('class="annotation-actions nodrag nopan" role="group" aria-label="Actions for App"');
  expect(html).toContain('class="annotation-actions nodrag nopan" role="group" aria-label="Actions for Reads"');
  expect(html).toContain('aria-label="Comment on App"');
  expect(html).toContain('aria-label="Comment on Reads"');
  expect(html).toContain('class="label-content" tabindex="0"');
  expect(html).toContain('width:max-content;max-width:196px');
  expect(html).not.toContain('class="card-controls"');
});

it('activates focused node and edge wrappers with Enter or Space, not nested controls', () => {
  // No DOM test environment is installed; model only the native target API this handler reads.
  class Target {
    constructor(private wrapper: boolean, private id: string) {}
    matches() { return this.wrapper; }
    getAttribute() { return this.id; }
    closest() { return null; }
  }
  vi.stubGlobal('Element', Target);
  const onSelect = vi.fn();
  renderToStaticMarkup(createElement(Diagram, {
    diagram: {
      nodeToVisible: { app: 'item:app' },
      nodes: [{ id: 'item:app', kind: 'item', refId: 'app', label: 'App', summary: 'Runs commands', x: 0, y: 0, width: 200, height: 100 }, { id: 'item:data', kind: 'item', refId: 'data', label: 'Data', summary: 'Keeps records', x: 300, y: 0, width: 200, height: 100 }],
      edges: [{ id: 'route', source: 'item:app', target: 'item:data', childEdgeIds: ['reads'], label: 'Reads', summary: 'Reads data', points: [], path: '', bidirectional: false }],
    },
    expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect, onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  expect(edgeNames).toEqual(['App Reads Data (source to target)']);
  expect(keyDown).toBeTypeOf('function');
  const press = (key: string, target: Target, modifiers = {}) => {
    const preventDefault = vi.fn();
    keyDown!({ key, target, preventDefault, ...modifiers } as unknown as KeyboardEvent<HTMLDivElement>);
    return preventDefault;
  };
  for (const key of ['Enter', ' ']) {
    expect(press(key, new Target(true, 'item:app'))).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith('item:app');
    expect(press(key, new Target(true, 'route'))).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenLastCalledWith('edge:reads');
    onSelect.mockClear();
    expect(press(key, new Target(false, 'item:app'))).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  }
  // Arrows move the view without selecting; with Ctrl they stay free for the page's navigation.
  expect(press('ArrowDown', new Target(true, 'item:app'))).toHaveBeenCalledOnce();
  expect(setViewport).toHaveBeenLastCalledWith({ x: 10, y: -60, zoom: 1 });
  setViewport.mockClear();
  expect(press('ArrowDown', new Target(true, 'item:app'), { ctrlKey: true })).not.toHaveBeenCalled();
  expect(setViewport).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
});

it.each(['top-to-bottom', 'left-to-right'] as const)('places card and frame handles for %s flow', orientation => {
  renderToStaticMarkup(createElement(Diagram, {
    diagram: { nodeToVisible: {}, nodes: [{ id: 'item:app', kind: 'item', refId: 'app', label: 'App', summary: 'Runs commands', x: 0, y: 0, width: 300, height: 100 }], edges: [] },
    orientation, expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(),
    selected: null, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map(),
  }));
  for (const type of ['item', 'folded-group', 'group']) {
    const html = renderToStaticMarkup(createElement(flowProps.nodeTypes![type], {
      ...flowProps.nodes![0], type, selected: false, selectable: true, deletable: false, draggable: false, isConnectable: false, dragging: false, zIndex: 1, positionAbsoluteX: 0, positionAbsoluteY: 0,
    }));
    expect(html).toContain(`data-handle="target" data-position="${orientation === 'left-to-right' ? 'left' : 'top'}"`);
    expect(html).toContain(`data-handle="source" data-position="${orientation === 'left-to-right' ? 'right' : 'bottom'}"`);
  }
});
it('keeps each node measured across re-renders, so ReactFlow keeps handle bounds and edges', () => {
  const diagram = { nodeToVisible: {}, nodes: [
    { id: 'item:app', kind: 'item' as const, refId: 'app', label: 'App', summary: 'Runs commands', x: 0, y: 0, width: 300, height: 94 },
    { id: 'item:data', kind: 'item' as const, refId: 'data', label: 'Data', summary: 'Keeps records', x: 0, y: 200, width: 300, height: 94 },
  ], edges: [] };
  const render = (selected: string | null) => {
    renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(Diagram, { diagram, expanded: [], setExpanded: vi.fn(), zoom: 'business', setZoom: vi.fn(), selected, onSelect: vi.fn(), onAnnotate: vi.fn(), commentCounts: new Map() })));
    return flowProps.nodes ?? [];
  };
  const lookup: Parameters<typeof adoptUserNodes>[1] = new Map();
  const parents: Parameters<typeof adoptUserNodes>[2] = new Map();
  adoptUserNodes(render(null), lookup, parents);
  const bounds = { source: [], target: [] };
  for (const node of lookup.values()) node.internals.handleBounds = bounds;
  // A hot-reload swap or a status update hands ReactFlow fresh node objects for the same cards.
  adoptUserNodes(render('item:app'), lookup, parents);
  for (const node of lookup.values()) {
    expect(node.measured).toEqual({ width: 300, height: 94 });
    expect(node.internals.handleBounds).toBe(bounds);
  }
});
