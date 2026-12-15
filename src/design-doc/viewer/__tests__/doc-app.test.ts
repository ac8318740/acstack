import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Diagram as DiagramModel } from '../alignment-graph.js';

// Renders the real App with React's reconciler on a minimal host DOM, so state, effects, and unmounts behave as in the browser.
type Canvas = { props: Record<string, (...args: never[]) => unknown> & { selected?: string | null }; diagram: unknown; review: unknown };
const canvas = vi.hoisted((): Canvas => ({ props: {}, diagram: undefined, review: null }));
vi.mock('../diagram.js', async () => {
  const { useEffect } = await import('react');
  return {
    Diagram: (props: typeof canvas.props) => { canvas.props = props; return null; },
    MeasureDiagram: ({ onMeasured }: { onMeasured: (geometry: object) => void }) => { useEffect(() => onMeasured({})); return null; },
  };
});
vi.mock('../alignment-graph.js', async original => ({ ...await original<typeof import('../alignment-graph.js')>(), buildDiagram: () => Promise.resolve(canvas.diagram) }));
// Saved-quote highlights walk real DOM ranges; these tests cover the Review list instead.
vi.mock('../posted-comments.js', () => ({ usePostedComments: () => ({ content: null, show: () => {} }) }));
vi.mock('../design-approval.js', async original => ({ ...await original<typeof import('../design-approval.js')>(), useDesignReview: () => canvas.review }));

class Host {
  nodeType = 1;
  tagName: string;
  nodeName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  parentNode: Host | null = null;
  childNodes: Host[] = [];
  style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  attributes: Record<string, string> = {};
  value = '';
  textContent = '';
  nodeValue: string | null = null;
  scrollTop = 0;
  set defaultValue(value: string) { this.textContent = String(value); }
  get defaultValue() { return this.textContent; }
  ownerDocument!: Host;
  constructor(name: string) { this.tagName = this.nodeName = name.toUpperCase(); }
  appendChild(child: Host) { return this.insertBefore(child, null); }
  insertBefore(child: Host, before: Host | null) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: Host) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; return child; }
  setAttribute(name: string, value: string) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener() {}
  removeEventListener() {}
  focus = vi.fn();
  scrollIntoView = vi.fn();
  querySelector(selector: string) {
    const match = /^\[data-doc-id="(.+)"\]$/.exec(selector);
    return match ? all(this).find(node => node.attributes['data-doc-id'] === match[1]) ?? null : null;
  }
  closest() { return null; }
  get parentElement() { return this.parentNode; }
  get firstChild(): Host | null { return this.childNodes[0] ?? null; }
  get lastChild(): Host | null { return this.childNodes.at(-1) ?? null; }
}
const all = (host: Host): Host[] => [host, ...host.childNodes.flatMap(all)];
const text = (host: Host): string => host.nodeValue ?? (host.childNodes.length ? host.childNodes.map(text).join('') : host.textContent);
type Handlers = { onClick?: (event?: object) => void; onChange?: (event: { target: { value: string } }) => void };
const handlers = (host: Host) => (host as unknown as Record<string, Handlers>)[Object.keys(host).find(key => key.startsWith('__reactProps$'))!];

const designPack = {
  packVersion: 'v1', viewState: { globalDepth: 0, expandedGroups: [] }, source: { map: { id: 'design', version: '1' }, references: [] },
  graph: {
    nodes: [{ id: 'child', groupId: 'team', label: 'Child', summary: 'Hidden in Team.' }, { id: 'other', groupId: 'design:root', label: 'Other', summary: 'Visible.' }],
    groups: [{ id: 'team', label: 'Team' }],
    edges: [],
  },
  designDocument: {
    id: 'root', name: 'Design', summary: 'Summary',
    flows: [{ id: 'flow', name: 'Flow', example: 'Example.', steps: [{ id: 'flow.1', title: 'Outer', elements: ['other'], edges: [], steps: [{ id: 'flow.1.1', title: 'Inner', elements: ['other'], edges: [] }] }] }],
  },
};
it('opens a page with the same name as the map from a prose link', async () => {
  const app = await mount();
  const { replacePack } = await import('../pack.js');
  act(() => replacePack({ ...designPack, designDocument: { ...designPack.designDocument, detail: '[Checkout](#root)' },
    structure: [{ id: 'root', parent: 'code', kind: 'Package', name: 'Checkout', summary: 'Check out.' }] } as never));
  expect(app.find(node => node.attributes['data-doc-link'] === 'root')?.attributes.href).toBe('#root');
});

// The team group is folded: its child shows only through the group's card.
const folded: DiagramModel = {
  nodes: [{ id: 'group:team', kind: 'folded-group', x: 0, y: 0 }, { id: 'item:other', kind: 'item', x: 0, y: 0 }] as DiagramModel['nodes'],
  edges: [], nodeToVisible: { child: 'group:team', other: 'item:other' },
};

let storage: Map<string, string>;
let documentHost: Host;
let rootHost: Host;
const windowListeners = new Map<string, Set<() => void>>();
const keyListeners = new Set<(event: object) => void>();
let hash = '';

beforeEach(() => {
  vi.resetModules();
  storage = new Map();
  hash = '';
  windowListeners.clear();
  keyListeners.clear();
  canvas.diagram = folded;
  canvas.review = null;
  documentHost = new Host('#document');
  documentHost.nodeType = 9;
  documentHost.ownerDocument = documentHost;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: documentHost });
  rootHost = create('div');
  Object.assign(documentHost, {
    createElement: create, createElementNS: (_: string, name: string) => create(name),
    createTextNode: (value: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: value }), activeElement: null,
    getElementById: (id: string) => id === 'root' ? rootHost : id === 'alignment-pack-data' ? { textContent: JSON.stringify(designPack) } : null,
    addEventListener: (type: string, listener: (event: object) => void) => { if (type === 'keydown') keyListeners.add(listener); },
    removeEventListener: (type: string, listener: (event: object) => void) => { if (type === 'keydown') keyListeners.delete(listener); },
  });
  documentHost.querySelector = () => null;
  vi.stubGlobal('document', documentHost);
  vi.stubGlobal('innerWidth', 1360);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('window', {
    document: documentHost, innerWidth: 1360, innerHeight: 900, HTMLIFrameElement: class {},
    addEventListener: (type: string, listener: () => void) => { if (type === 'keydown') keyListeners.add(listener); windowListeners.set(type, (windowListeners.get(type) ?? new Set()).add(listener)); },
    removeEventListener: (type: string, listener: () => void) => { if (type === 'keydown') keyListeners.delete(listener); windowListeners.get(type)?.delete(listener); },
  });
  vi.stubGlobal('location', { get hash() { return hash; }, set hash(value: string) { hash = value.startsWith('#') ? value : `#${value}`; for (const listener of windowListeners.get('hashchange') ?? []) listener(); } });
  vi.stubGlobal('history', { replaceState: (_: unknown, __: string, url: string) => { if (url) hash = url; } });
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('Element', Host);
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => vi.unstubAllGlobals());

async function mount(route = '') {
  hash = route;
  await act(async () => { await import('../main.js'); });
  await act(async () => {}); // Measure, lay out, and accept the diagram.
  return {
    find: (predicate: (node: Host) => boolean) => all(rootHost).find(predicate),
    button: (label: string) => all(rootHost).find(node => node.tagName === 'BUTTON' && (node.attributes['aria-label'] === label || text(node) === label)),
    text: () => text(rootHost),
    go: (next: string) => act(() => { location.hash = next; }),
  };
}

it('saves a comment on a folded group to the group and lists its hidden children\'s comments', async () => {
  storage.set('alignment-pack:v1:annotations', JSON.stringify([
    { id: 'on-child', packVersion: 'v1', target: { type: 'node', id: 'child' }, comment: 'Child note' },
    { id: 'on-other', packVersion: 'v1', target: { type: 'node', id: 'other' }, comment: 'Other note' },
  ]));
  const app = await mount('#architecture');
  act(() => { canvas.props.onAnnotate('group:team' as never); });
  expect(hash).toBe('#architecture');
  // The folded card stands for what it hides, as its comment count does.
  expect(app.text()).toContain('Child note');
  expect(app.text()).not.toContain('Other note');
  const field = app.find(node => node.tagName === 'TEXTAREA')!;
  act(() => handlers(field).onChange!({ target: { value: 'Group note' } }));
  act(() => handlers(app.button('Post comment')!).onClick!());
  const saved = JSON.parse(storage.get('alignment-pack:v1:annotations')!) as Array<{ target: object; comment: string }>;
  expect(saved.at(-1)).toMatchObject({ target: { type: 'group', id: 'team' }, comment: 'Group note' });
});

const press = (key: string, shiftKey = false) => act(() => { for (const listener of keyListeners) listener({ key, ctrlKey: true, shiftKey, preventDefault: () => {}, target: null }); });

it('keeps the released step link, split, highlight and scroll when a rebuilt pack swaps in', async () => {
  storage.set('acstack-design-doc:split', '0.25');
  const app = await mount('#workflow/flow.1');
  const pane = app.find(node => node.tagName === 'ARTICLE')!;
  press('ArrowRight');
  pane.scrollTop = 120;
  const scrolls = all(rootHost).reduce((sum, node) => sum + node.scrollIntoView.mock.calls.length, 0);
  const { replacePack } = await import('../pack.js');
  act(() => {
    replacePack({ ...designPack, designDocument: { ...designPack.designDocument, flows: [{ ...designPack.designDocument.flows[0], steps: [...designPack.designDocument.flows[0].steps, { id: 'flow.2', title: 'Added', elements: [], edges: [] }] }] } } as never);
  });
  expect(app.text()).toContain('Added');
  expect(app.find(node => node.attributes.role === 'separator')!.attributes['aria-valuenow']).toBe('25');
  expect(app.find(node => node.attributes.href === '#flow:flow.1' && node.attributes['aria-current'] === 'page')).toBeDefined();
  expect(canvas.props.highlight).toMatchObject({ nodes: new Set(['item:other']) });
  expect(app.find(node => node.tagName === 'ARTICLE')).toBe(pane);
  expect(pane.scrollTop).toBe(120);
  expect(all(rootHost).reduce((sum, node) => sum + node.scrollIntoView.mock.calls.length, 0)).toBe(scrolls);
});

it('switches layout without duplicating panes or changing page', async () => {
  await mount('#other');
  for (const [key, articles, canvases] of [['ArrowRight', 1, 1], ['ArrowRight', 0, 1], ['ArrowLeft', 1, 1], ['ArrowLeft', 1, 0]] as const) {
    press(key);
    expect(all(rootHost).filter(node => node.tagName === 'ARTICLE')).toHaveLength(articles);
    expect(all(rootHost).filter(node => node.attributes['aria-label'] === 'Design canvas')).toHaveLength(canvases);
    expect(hash).toBe('#other');
  }
});

it('keeps the canvas beside Review', async () => {
  const app = await mount('#review');
  press('ArrowRight');
  expect(app.find(node => node.attributes['aria-label'] === 'Design canvas')).toBeDefined();
  expect(app.button('Comments')).toBeDefined();
});

it('keeps unsent comment and edit text when the review drawer closes', async () => {
  storage.set('alignment-pack:v1:annotations', JSON.stringify([{ id: 'saved', packVersion: 'v1', target: { type: 'node', id: 'other' }, comment: 'Saved note' }]));
  const app = await mount('#review');
  act(() => handlers(app.button('Comments')!).onClick!());
  act(() => handlers(app.find(node => node.tagName === 'TEXTAREA')!).onChange!({ target: { value: 'Unsent comment' } }));
  act(() => handlers(app.button('Edit comment')!).onClick!());
  const editor = () => app.find(node => node.tagName === 'TEXTAREA' && node.value !== 'Unsent comment')!;
  act(() => handlers(editor()).onChange!({ target: { value: 'Unsent edit' } }));
  press('ArrowRight', true);
  expect(app.find(node => node.tagName === 'TEXTAREA')).toBeUndefined();
  press('ArrowRight', true);
  act(() => handlers(app.button('Comments')!).onClick!());
  expect(all(rootHost).filter(node => node.tagName === 'TEXTAREA').map(node => node.value).sort()).toEqual(['Unsent comment', 'Unsent edit']);
});

it('lists earlier-version comments read-only beside current ones, including a task no longer in the plan', async () => {
  storage.set('alignment-pack:v1:annotations', JSON.stringify([{ id: 'now', packVersion: 'v1', target: { type: 'node', id: 'other' }, comment: 'Current note' }, { id: 'resolved', packVersion: 'v1', target: { type: 'task', id: '099' }, comment: 'Task note' }]));
  canvas.review = { answered: [], answerable: [], changed: [], agentWork: [], captures: { current: new Map() }, earlier: [{ label: 'before Other changed', annotations: [{ packVersion: 'v0', target: { type: 'node', id: 'other' }, comment: 'Old note' }] }] };
  const app = await mount('#review');
  act(() => handlers(app.button('Comments')!).onClick!());
  expect(app.text()).toContain('Current note');
  expect(app.text()).toContain('Old note');
  expect(app.text()).toContain('On an earlier version, before Other changed');
  // A task comment outlives its plan item: the server accepts any node id.
  expect(app.text()).toContain('A task no longer in the plan');
  expect(all(rootHost).filter(node => node.attributes['aria-label'] === 'Delete comment')).toHaveLength(2);
});
