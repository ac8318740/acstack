import { createElement, act, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Drawer, mockScopeForSelection } from '../drawer.js';
import { DesignApproval, DesignApprovalProvider, ElementLock, useBlockerNavigation, useLockCapture } from '../design-approval.js';
import { pack, usePackRevision, useReviewAnnotations } from '../pack.js';
import { DesignQuestions, useQuestionCounts } from '../design-questions.js';
import type { DesignAnswer } from '../../lib/design-review.js';
import { MermaidDiagram } from '../sidebar-markdown.js';

vi.mock('../pack.js', () => {
  const syncState = { status: 'Saved' };
  return {
    diagramId: (target: { id: string }) => `item:${target.id}`,
    labelOf: (id: string) => id,
    targetLabel: (target: { id: string }) => target.id,
    pack: { graph: { nodes: [], edges: [], groups: [] }, source: { references: [] } },
    liveComments: true,
    token: 'test-token',
    usePackRevision: vi.fn(() => 0),
    useReviewAnnotations: () => ({ syncState, flush: () => Promise.resolve() }),
  };
});
vi.mock('../dropdown.js', () => ({ Dropdown: () => null }));

// Minimal host DOM for React's real reconciler; events call React's committed handlers.
class Host {
  nodeType = 1;
  tagName: string;
  nodeName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  parentNode: Host | null = null;
  childNodes: Host[] = [];
  style = { setProperty: vi.fn() };
  attributes: Record<string, string> = {};
  value = '';
  textContent = '';
  nodeValue: string | null = null;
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
  animate = vi.fn<(frames: Keyframe[], options: KeyframeAnimationOptions) => void>();
  getAnimations = vi.fn<() => { cancel: () => void }[]>(() => []);
  get parentElement() { return this.parentNode; }
  showModal() { this.setAttribute('open', ''); }
  close() { this.removeAttribute('open'); }
  get firstChild(): Host | null { return this.childNodes[0] ?? null; }
  get lastChild(): Host | null { return this.childNodes.at(-1) ?? null; }
}
type Handlers = { type?: string; children?: string; onClick?: (event?: { preventDefault: () => void; stopPropagation: () => void }) => void; onClose?: () => void; checked?: boolean; onChange?: (event: { target: { value: string; checked?: boolean } }) => void; onKeyDown?: (event: { key: string; preventDefault: () => void; stopPropagation: () => void }) => void };
function handlers(host: Host): Handlers {
  const key = Object.keys(host).find(key => key.startsWith('__reactProps$'))!;
  return (host as unknown as Record<string, Handlers>)[key];
}
function all(host: Host): Host[] { return [host, ...host.childNodes.flatMap(all)]; }
afterEach(() => vi.unstubAllGlobals());

it('mounts the commented element prose before revealing a comment from the Comments tab', () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const original = pack.graph.nodes;
  pack.designDocument = { id: 'doc', name: 'Design', summary: 'Design' };
  pack.graph.nodes = [{ id: 'quoted', groupId: 'design:root', label: 'Quoted element', summary: 'Visible summary.', technicalSummary: '## Outer\n\n### Inner\n\nSaved passage.', sourceRefs: [] }];
  const annotation = { id: 'saved', packVersion: 'v', target: { type: 'node' as const, id: 'quoted' }, selectedText: 'Saved passage.', comment: 'Clarify this.' };
  const reveal = vi.fn(() => {
    const hosts = all(container);
    expect(hosts.some(node => node.attributes['data-annotate-id'] === 'quoted' && node.attributes.class === 'markdown')).toBe(true);
    expect(hosts.filter(node => node.attributes.class === 'markdown-section')).toHaveLength(2);
    expect(hosts.some(node => node.textContent === 'Saved passage.' || node.nodeValue === 'Saved passage.')).toBe(true);
  });
  function Harness() {
    const [view, setView] = useState<ComponentProps<typeof Drawer>['view']>('comments');
    const [selected, setSelected] = useState<string | null>(null);
    return createElement(Drawer, { open: true, setOpen: vi.fn(), view, setView, selected, onSelect: (id, reveal) => { expect(reveal).toBe(true); setSelected(id); }, commentScope: 'all', setCommentScope: vi.fn(), questionScope: 'all', setQuestionScope: vi.fn(), diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0, annotations: [annotation], setAnnotations: vi.fn(), onEdit: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(), onShowComment: reveal });
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(all(container).some(node => node.attributes.class === 'markdown')).toBe(false);
    const button = all(container).find(node => node.tagName === 'BUTTON' && node.textContent === 'Show comment')!;
    const strip = all(container).find(node => node.attributes.class === 'drawer-tabs')!;
    const detailsTab = strip.childNodes[0];
    Object.assign(strip, { querySelector: () => detailsTab });
    const click = handlers(button).onClick as unknown as (event: { currentTarget: Host; detail: number }) => void;
    act(() => click({ currentTarget: button, detail: 0 }));
    // The original Comments button is detached; Escape returns focus to the surviving Details tab.
    expect(reveal).toHaveBeenCalledExactlyOnceWith(annotation, detailsTab, true);
  } finally { act(() => root.unmount()); pack.graph.nodes = original; delete pack.designDocument; }
});

it('filters questions by scope without discarding drafts or expansion, and scopes tab entry to the selection', () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const original = pack.designDocument;
  pack.designDocument = { id: 'scope', name: 'Design', summary: 'Design summary', questions: ['first', 'second'].map(id => ({ id, target: { type: 'node', id }, question: `Question ${id}` })) };
  let props: ComponentProps<typeof Drawer> = {
    open: true, setOpen: vi.fn(), view: 'questions', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), questionScope: 'selection:item:first', setQuestionScope: vi.fn(),
    selected: 'item:first', diagram: { nodes: [], edges: [], nodeToVisible: { first: 'item:first', second: 'item:second' } }, focusKey: 0,
    annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(),
  };
  const render = (next: Partial<ComponentProps<typeof Drawer>> = {}) => { props = { ...props, ...next }; act(() => root.render(createElement(Drawer, props))); };
  const ids = () => all(container).filter(node => node.attributes.class === 'question-card').map(node => node.attributes['data-question-id']);
  const firstSummary = () => all(container).find(node => node.tagName === 'BUTTON' && node.attributes['aria-label'] === 'Question first')!;
  try {
    render();
    expect(ids()).toEqual(['first']);
    expect(firstSummary().attributes['aria-expanded']).toBe('true');
    act(() => handlers(all(container).find(node => node.tagName === 'TEXTAREA')!).onChange?.({ target: { value: 'Keep this scoped draft' } }));
    render({ questionScope: 'item:second' });
    expect(ids()).toEqual(['second']);
    render({ questionScope: 'item:unknown' });
    expect(ids()).toEqual([]);
    expect(all(container).some(node => node.textContent === 'No open decisions or comments in this scope.')).toBe(true);
    render({ questionScope: 'all' });
    expect(ids()).toEqual(['first', 'second']);
    expect(firstSummary().attributes['aria-expanded']).toBe('true');
    expect(all(container).find(node => node.tagName === 'TEXTAREA')!.value).toBe('Keep this scoped draft');
    render({ view: 'comments', selected: 'item:second' });
    act(() => handlers(all(container).find(node => node.attributes.class === 'drawer-tabs')!.childNodes[2]).onClick?.());
    expect(props.setQuestionScope).toHaveBeenLastCalledWith('selection:item:second');
    expect(props.setView).toHaveBeenLastCalledWith('questions');
    render({ view: 'questions', selected: null, contextTitle: 'index.ts', contextId: 'checkout', annotations: [{ id: 'c', packVersion: 'v', target: { type: 'node', id: 'second' }, comment: 'Review timing' }] });
    expect(all(container).some(node => node.textContent === 'Open 3')).toBe(true);
    const add = () => all(container).find(node => node.tagName === 'BUTTON' && node.attributes.class === 'target')!;
    const comment = () => all(container).find(node => node.attributes.placeholder === 'Describe your feedback')!;
    act(() => handlers(add()).onClick!());
    act(() => handlers(comment()).onChange!({ target: { value: 'Check retries' } }));
    render({ contextTitle: 'index.ts', contextId: 'payment' });
    expect(comment()).toBeUndefined();
    act(() => handlers(add()).onClick!());
    expect(comment().value).toBe('');
    render({ contextTitle: 'renamed.ts', contextId: 'checkout' });
    act(() => handlers(add()).onClick!());
    expect(comment().value).toBe('Check retries');
    act(() => handlers(all(container).find(node => node.textContent === 'Post comment')!).onClick!());
    expect(props.onComment).toHaveBeenCalledExactlyOnceWith({ type: 'group', id: 'design:root' }, '[renamed.ts #checkout] Check retries');
  } finally { act(() => root.unmount()); if (original) pack.designDocument = original; else delete pack.designDocument; }
});

it('moves every selection-scoped filter to the container that a collapse folds the selection into', () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const { nodes, groups } = pack.graph;
  pack.graph.nodes = [{ id: 'shell', groupId: 'design:root', label: 'Shell', summary: '', sourceRefs: [] }, { id: 'app', groupId: 'shell-box', label: 'Application', summary: '', sourceRefs: [] }];
  pack.graph.groups = [{ id: 'shell-box', label: 'Shell', ownerNodeId: 'shell', parentGroupId: 'design:root' }] as typeof pack.graph.groups;
  const open = { nodes: [], edges: [], nodeToVisible: { shell: 'group:shell-box', app: 'item:app' } };
  const folded = { nodes: [{ id: 'group:shell-box', kind: 'folded-group', refId: 'shell-box', ownerNodeId: 'shell', label: 'Shell', x: 0, y: 0, width: 300, height: 120 }], edges: [], nodeToVisible: { shell: 'group:shell-box', app: 'group:shell-box' } } as unknown as ComponentProps<typeof Drawer>['diagram'];
  let props: ComponentProps<typeof Drawer> = {
    open: true, setOpen: vi.fn(), view: 'comments', setView: vi.fn(), commentScope: 'item:app', setCommentScope: vi.fn(), questionScope: 'selection:item:app', setQuestionScope: vi.fn(),
    selected: 'item:app', diagram: open, focusKey: 0, annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(),
  };
  const render = (next: Partial<ComponentProps<typeof Drawer>> = {}) => { props = { ...props, ...next }; act(() => root.render(createElement(Drawer, props))); };
  try {
    render();
    render({ selected: 'group:shell-box', diagram: folded });
    expect(props.setCommentScope).toHaveBeenLastCalledWith('selection:group:shell-box');
    expect(props.setQuestionScope).toHaveBeenLastCalledWith('selection:group:shell-box');
    // The container's filter shows what it hides, as its card's count does.
    expect(mockScopeForSelection('group:shell-box', folded)).toBe('selection:group:shell-box');
    render({ commentScope: 'selection:group:shell-box', annotations: [{ id: 'c1', packVersion: 'v', target: { type: 'node', id: 'app' }, comment: 'Name the app' }] });
    expect(all(container).some(node => node.nodeValue === 'Name the app' || node.textContent === 'Name the app')).toBe(true);
    // A filter the reviewer picked stays put.
    render({ commentScope: 'all', questionScope: 'all', selected: 'item:app', diagram: open, annotations: [] });
    expect(props.setCommentScope).toHaveBeenCalledTimes(1);
    expect(props.setQuestionScope).toHaveBeenCalledTimes(1);
  } finally { act(() => root.unmount()); pack.graph.nodes = nodes; pack.graph.groups = groups; }
});

it.each([false, true])('scrolls, focuses, and briefly emphasizes each navigation request without changing drafts (reduced motion=%s)', reduced => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const original = pack.designDocument;
  pack.designDocument = { id: 'test', name: 'Test', summary: 'Test', questions: ['first', 'second'].map(id => ({ id, question: id, target: { type: 'node', id: 'app' } })) };
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const onDraft = vi.fn();
  Object.assign(window, { matchMedia: vi.fn(() => ({ matches: reduced })) });
  let focusQuestion = { id: 'second' };
  const render = () => root.render(createElement(DesignQuestions, { selected: null, diagram: { nodes: [], edges: [], nodeToVisible: {} }, drafts: { second: { answer: 'Keep my draft' } }, onDraft, onDetails: vi.fn(), focusQuestion }));
  const summary = () => all(container).find(node => node.attributes['aria-label'] === 'second')!;
  try {
    act(render);
    expect(summary().attributes['aria-expanded']).toBe('true');
    expect(summary().focus).toHaveBeenCalledOnce();
    expect(summary().scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    const card = summary().parentNode!;
    const frames = card.animate.mock.calls[0][0];
    expect(frames[0].backgroundColor).toBe('var(--accent-soft)');
    expect(frames[0] === frames[1]).toBe(reduced);
    const cancel = vi.fn();
    card.getAnimations.mockReturnValue([{ cancel }]);
    expect(all(container).find(node => node.tagName === 'TEXTAREA')?.value).toBe('Keep my draft');
    act(() => handlers(summary()).onClick?.());
    act(render);
    expect(summary().attributes['aria-expanded']).toBe('false');
    focusQuestion = { id: 'second' };
    act(render);
    expect(summary().attributes['aria-expanded']).toBe('true');
    expect(summary().focus).toHaveBeenCalledTimes(2);
    expect(card.animate).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledOnce();
    expect(onDraft).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); if (original) pack.designDocument = original; else delete pack.designDocument; }
});

it('defers Mermaid execution until its enclosing disclosure is visible and cleans up observation', () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  // The diagram listens for its frame's height report, and must stop listening on unmount.
  const addEventListener = vi.fn(), removeEventListener = vi.fn();
  vi.stubGlobal('window', { document, HTMLIFrameElement: class {}, addEventListener, removeEventListener });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let notify: (width: number) => void = () => {};
  const observe = vi.fn(), disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: { contentRect: { width: number } }[]) => void) { notify = width => callback([{ contentRect: { width } }]); }
    observe = observe;
    disconnect = disconnect;
  });
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const documents = () => Object.values(all(container).find(node => node.tagName === 'IFRAME')!.attributes).filter(value => value.includes('Content-Security-Policy'));
  try {
    act(() => root.render(createElement(MermaidDiagram, { source: 'flowchart LR\n A --> B' })));
    expect(observe).toHaveBeenCalledOnce();
    expect(documents()).toHaveLength(0);
    act(() => notify(0));
    expect(documents()).toHaveLength(0);
    act(() => notify(300));
    expect(documents()).toHaveLength(1);
    expect(disconnect).toHaveBeenCalledOnce();
  } finally { act(() => root.unmount()); }
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(removeEventListener).toHaveBeenCalledWith('message', addEventListener.mock.calls.find(([type]) => type === 'message')?.[1]);
});

it('retains composer and posted-comment edits through actual child unmounts, scoped navigation, save, and cancel', () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  let props: ComponentProps<typeof Drawer> = {
    open: true, setOpen: vi.fn(), view: 'comments', setView: vi.fn(), questionScope: 'all', setQuestionScope: vi.fn(), commentScope: 'item:first', setCommentScope: vi.fn(),
    selected: 'item:first', diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0,
    annotations: ['first', 'second'].map(id => ({ id, packVersion: 'v1', target: { type: 'node', id }, comment: `Saved ${id}` })),
    setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(),
  };
  const render = (next: Partial<ComponentProps<typeof Drawer>> = {}) => { props = { ...props, ...next }; act(() => root.render(createElement(Drawer, props))); };
  const fields = () => all(container).filter(node => node.tagName === 'TEXTAREA');
  const button = (label: string) => all(container).find(node => node.tagName === 'BUTTON' && (handlers(node).children === label || node.attributes['aria-label'] === label))!;
  const click = (label: string) => { act(() => handlers(button(label)).onClick!()); };
  const type = (index: number, text: string) => { act(() => handlers(fields()[index]).onChange!({ target: { value: text } })); };
  try {
    render();
    type(0, 'Draft first');
    click('Edit comment');
    type(1, 'Edit first');
    const unmounted = fields();
    expect(unmounted.map(field => field.value)).toEqual(['Draft first', 'Edit first']);
    render({ view: 'details', selected: null });
    expect(fields()).toHaveLength(0);
    expect(unmounted.every(field => field.parentNode === null || !all(container).includes(field))).toBe(true);
    render({ view: 'comments' });
    expect(fields().map(field => field.value)).toEqual(['Draft first', 'Edit first']);
    expect(fields()[0]).not.toBe(unmounted[0]);
    render({ commentScope: 'item:second', selected: 'item:second' });
    type(0, 'Draft second');
    click('Edit comment');
    type(1, 'Edit second');
    render({ commentScope: 'all' });
    expect(fields().map(field => field.value)).toEqual(['Edit first', 'Edit second']);
    render({ open: false });
    expect(fields()).toHaveLength(0);
    render({ open: true, commentScope: 'item:first', selected: 'item:first' });
    expect(fields().map(field => field.value)).toEqual(['Draft first', 'Edit first']);
    click('Post comment');
    click('Save');
    expect(props.onComment).toHaveBeenCalledExactlyOnceWith({ type: 'node', id: 'first' }, 'Draft first');
    expect(props.onEdit).toHaveBeenCalledExactlyOnceWith('first', 'Edit first');
    expect(fields().map(field => field.value)).toEqual(['']);
    render({ commentScope: 'item:second' });
    expect(fields().map(field => field.value)).toEqual(['Draft second', 'Edit second']);
    click('Cancel');
    click('Edit comment');
    expect(fields()[1].value).toBe('Saved second');
    type(1, 'Discard with Escape');
    act(() => handlers(fields()[1]).onKeyDown!({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
    click('Edit comment');
    expect(fields()[1].value).toBe('Saved second');
    expect(props.onEdit).toHaveBeenCalledTimes(1);
    expect(props.onComment).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});

it('retries approval after a temporary input check failure without changing saved comments or reloading', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'comments-1', mapInputsDigest: 'map-1' };
  const status = (valid: boolean) => ({ ok: true, json: () => Promise.resolve({ ...expected, approval: { valid } }) });
  const fetch = vi.fn<(_url: string, options: RequestInit) => Promise<ReturnType<typeof status>>>()
    .mockResolvedValueOnce(status(false))
    .mockRejectedValueOnce(new Error('Temporary connection failure'))
    .mockResolvedValueOnce(status(false))
    .mockResolvedValueOnce(status(true));
  vi.stubGlobal('fetch', fetch);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const button = (scope: Host, label: string) => all(scope).find(node => node.tagName === 'BUTTON' && handlers(node).children === label)!;
  try {
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, {
      children: createElement('div', null,
        createElement('header', null, createElement(DesignApproval, { compact: true })),
        createElement(DesignApproval)),
    }))));
    const header = all(container).find(node => node.tagName === 'HEADER')!;
    const details = all(container).find(node => node.attributes['aria-label'] === 'Design approval')!;
    const dialog = all(container).find(node => node.tagName === 'DIALOG')!;
    act(() => handlers(button(details, 'Approve this version')).onClick!());
    await act(() => Promise.resolve(handlers(button(dialog, 'Approve this version')).onClick!()));
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'GET']);
    expect(button(header, 'Approve design').attributes).not.toHaveProperty('disabled');
    expect(button(details, 'Approve this version').attributes).not.toHaveProperty('disabled');

    act(() => handlers(button(header, 'Approve design')).onClick!());
    await act(() => Promise.resolve(handlers(button(dialog, 'Approve this version')).onClick!()));
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'GET', 'GET', 'POST']);
    const body = fetch.mock.calls[3][1].body;
    if (typeof body !== 'string') throw new Error('Approval must send a JSON string');
    expect(JSON.parse(body)).toEqual({ decision: 'approved', expected });
    expect(all(header).filter(node => node.tagName === 'BUTTON').map(node => handlers(node).children)).toContain('Approved');
    expect(all(details).filter(node => node.tagName === 'BUTTON').map(node => handlers(node).children)).toContain('Approved');
  } finally {
    act(() => root.unmount());
  }
});

it('keeps question drafts through tab and drawer unmounts, saves exact-input answers, and preserves stale drafts', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'before', mapInputsDigest: 'map-1' };
  let answer: string | undefined;
  let conflict = false;
  const fetch = vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST') {
      if (conflict) return Promise.resolve({ ok: false, json: () => Promise.resolve({ error: 'Stale design answer; reload and reconcile.' }) });
      if (typeof options.body !== 'string') throw new Error('Answer must send JSON');
      answer = (JSON.parse(options.body) as { answer: string }).answer;
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, mapInputsDigest: answer ? 'map-2' : 'map-1', openQuestions: answer ? [] : ['retry'], approval: { valid: false } }) });
  });
  vi.stubGlobal('fetch', fetch);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  let props: ComponentProps<typeof Drawer> = {
    open: true, setOpen: vi.fn(), view: 'questions', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(),
    questionScope: 'all', setQuestionScope: vi.fn(),
    selected: 'item:first', diagram: { nodes: [], edges: [], nodeToVisible: { first: 'item:first' } }, focusKey: 0,
    annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(),
  };
  const render = async (next: Partial<ComponentProps<typeof Drawer>> = {}) => {
    props = { ...props, ...next };
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { children: createElement(Drawer, props) }))));
  };
  const field = () => all(container).find(node => node.tagName === 'TEXTAREA')!;
  const button = (label: string) => all(container).find(node => node.tagName === 'BUTTON' && handlers(node).children === label)!;
  const type = (text: string) => act(() => handlers(field()).onChange!({ target: { value: text } }));
  pack.designDocument = { id: 'document', name: 'Design', summary: 'Design summary', questions: [{ id: 'retry', target: { type: 'node', id: 'first' }, question: 'Retry after a conflict?' }] };
  try {
    await render();
    expect(field().value).toBe('');
    type('Keep my pending answer.');
    await render({ view: 'details', selected: null });
    expect(field()).toBeUndefined();
    await render({ view: 'questions', selected: 'item:first' });
    expect(field().value).toBe('Keep my pending answer.');
    await render({ open: false });
    await render({ open: true });
    expect(field().value).toBe('Keep my pending answer.');
    conflict = true;
    type('Never discard this conflicting draft.');
    await act(() => Promise.resolve(handlers(button('Save answer')).onClick!()));
    expect(all(container).some(node => node.attributes.role === 'alert')).toBe(true);
    expect(field().value).toBe('Never discard this conflicting draft.');
    const target = all(container).find(node => node.attributes['aria-label'] === 'View target details: first')!;
    expect(target.attributes['aria-haspopup']).toBe('dialog');
    act(() => handlers(target).onClick!());
    const dialog = all(container).find(node => node.tagName === 'DIALOG')!;
    expect(dialog?.attributes.open).toBe('');
    expect(props.setView).not.toHaveBeenCalled();
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(field().value).toBe('Never discard this conflicting draft.');
    const stopPropagation = vi.fn();
    act(() => handlers(dialog).onKeyDown!({ key: 'Escape', preventDefault: vi.fn(), stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    act(() => { handlers(button('Close')).onClick!(); handlers(dialog).onClose!(); });
    expect(all(container).some(node => node.attributes.class?.includes('target-details-modal'))).toBe(false);
    expect(field().value).toBe('Never discard this conflicting draft.');
    conflict = false;
    await act(() => Promise.resolve(handlers(button('Save answer')).onClick!()));
    const posts = fetch.mock.calls.filter(([, options]) => options.method === 'POST');
    const body = posts.at(-1)![1].body;
    if (typeof body !== 'string') throw new Error('Answer must send JSON');
    expect(JSON.parse(body)).toEqual({ questionId: 'retry', answer: 'Never discard this conflicting draft.', expected });
    // An answer resolves the node, so the question closes rather than offering an update.
    expect(field()).toBeUndefined();
    expect(button('Save answer')).toBeUndefined();
    expect(button('Open 0')).toBeDefined();
    act(() => handlers(button('Resolved')).onClick!());
    expect(button('Change answer')).toBeDefined();
  } finally { act(() => root.unmount()); delete pack.designDocument; }
});

it.each([true, false])('opens the shared inspector from detail sections without a question or changing the source disclosure (design=%s)', design => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const nodes = pack.graph.nodes, original = pack.designDocument;
  pack.designDocument = design ? { id: 'doc', name: 'Design', summary: 'Design' } : undefined;
  pack.graph.nodes = [{ id: 'app', groupId: 'root', label: 'Application', summary: 'App summary', sourceRefs: [], technicalSummary: 'Canonical detail and concerns.' }];
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const props: ComponentProps<typeof Drawer> = { questionScope: 'all', setQuestionScope: vi.fn(), open: true, setOpen: vi.fn(), view: 'details', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), selected: 'item:app', diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0, annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn() };
  try {
    act(() => root.render(createElement(Drawer, props)));
    const disclosure = all(container).find(node => node.attributes.class === 'technical')!;
    const popout = all(disclosure).find(node => node.attributes['aria-label'] === 'Open details in modal')!;
    expect(popout, 'Detail sections need the same inspector as questions').toBeDefined();
    expect(popout.attributes['aria-haspopup']).toBe('dialog');
    expect(disclosure.attributes).not.toHaveProperty('open');
    const preventDefault = vi.fn(), stopPropagation = vi.fn();
    act(() => handlers(popout).onClick!({ preventDefault, stopPropagation }));
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
    const modal = all(container).find(node => node.attributes.class?.includes('target-details-modal'))!;
    expect(modal.attributes.open).toBe('');
    expect(all(modal).find(node => node.attributes.class === 'technical')?.attributes.open).toBe('');
    expect(all(modal).some(node => node.textContent === 'Canonical detail and concerns.' || node.nodeValue === 'Canonical detail and concerns.')).toBe(true);
    expect(all(modal).some(node => node.attributes['aria-label'] === 'Open details in modal')).toBe(false);
    expect(disclosure.attributes).not.toHaveProperty('open');
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(props.setView).not.toHaveBeenCalled();
    act(() => handlers(modal).onClose!());
    expect(all(container).some(node => node.attributes.class?.includes('target-details-modal'))).toBe(false);
    expect(disclosure.attributes).not.toHaveProperty('open');
  } finally { act(() => root.unmount()); pack.graph.nodes = nodes; pack.designDocument = original; }
});

it.each([false, true])('saves choice selections and Other through collapsed rows (multiple=%s)', async multiple => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'before', mapInputsDigest: 'map-1' };
  let saved: DesignAnswer | undefined;
  const fetch = vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST') {
      if (typeof options.body !== 'string') throw new Error('Answer must send JSON');
      const body = JSON.parse(options.body) as DesignAnswer;
      saved = { questionId: body.questionId, answer: body.answer, choices: body.choices };
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, openQuestions: saved ? [] : ['retry'], approval: { valid: false } }) });
  });
  vi.stubGlobal('fetch', fetch);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const props: ComponentProps<typeof Drawer> = {
    open: true, setOpen: vi.fn(), view: 'questions', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(),
    questionScope: 'all', setQuestionScope: vi.fn(),
    selected: null, diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0,
    annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(),
  };
  const countsSeen: Map<string, number>[] = [];
  function CountsProbe() { countsSeen.push(useQuestionCounts(props.diagram)); return null; }
  const button = (label: string) => all(container).find(node => node.tagName === 'BUTTON' && handlers(node).children === label)!;
  const inputs = () => all(container).filter(node => node.tagName === 'INPUT');
  const select = (index: number) => act(() => handlers(inputs()[index]).onChange!({ target: { value: '', checked: true } }));
  pack.designDocument = { id: 'document', name: 'Design', summary: 'Design summary', questions: [{ id: 'retry', target: { type: 'node', id: 'first' }, question: 'How should retry work?', choices: ['Yes', 'No'], multiple }] };
  try {
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { children: createElement('div', null, createElement(CountsProbe), createElement(Drawer, props)) }))));
    expect(countsSeen.length).toBeGreaterThan(1);
    expect(new Set(countsSeen).size).toBe(1);
    expect(inputs().map(input => handlers(input).type)).toEqual(Array<string>(3).fill(multiple ? 'checkbox' : 'radio'));
    expect(button('Save answer').attributes).toHaveProperty('disabled');
    // A hot reload's resync reads Saving for a moment; answering must stay clickable through it.
    const sync = useReviewAnnotations().syncState as { status: string };
    sync.status = 'Saving';
    select(0);
    select(1);
    expect(handlers(inputs()[0]).checked).toBe(multiple);
    select(2);
    act(() => handlers(all(container).find(node => node.tagName === 'TEXTAREA')!).onChange!({ target: { value: 'Keep the draft and ask again.' } }));
    act(() => handlers(button('Collapse all')).onClick!());
    expect(inputs()).toHaveLength(0);
    act(() => handlers(button('Expand all')).onClick!());
    expect(all(container).find(node => node.tagName === 'TEXTAREA')?.value).toBe('Keep the draft and ask again.');
    expect(button('Save answer').attributes).not.toHaveProperty('disabled');
    await act(() => Promise.resolve(handlers(button('Save answer')).onClick!()));
    sync.status = 'Saved';
    expect(saved).toEqual({ questionId: 'retry', answer: 'Keep the draft and ask again.', choices: multiple ? ['Yes', 'No'] : [] });
    expect(countsSeen.at(-1)?.size).toBe(0);
    expect(inputs()).toHaveLength(0);
    const firstPost = fetch.mock.calls.find(([, options]) => options.method === 'POST')?.[1].body;
    if (typeof firstPost !== 'string') throw new Error('Missing answer request');
    expect(JSON.parse(firstPost)).toEqual({ questionId: 'retry', answer: 'Keep the draft and ask again.', choices: multiple ? ['Yes', 'No'] : [], expected });
  } finally { act(() => root.unmount()); delete pack.designDocument; }
});

it('shares one confirmation and approval result between header and document controls', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let approved = false;
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'comments-1', mapInputsDigest: 'map-1' };
  const fetch = vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST') approved = true;
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, approval: { valid: approved } }) });
  });
  vi.stubGlobal('fetch', fetch);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  try {
    const render = () => act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, {
      children: createElement('div', null,
        createElement('header', null, createElement(DesignApproval, { compact: true })),
        createElement(DesignApproval)),
    }))));
    await render();
    expect(fetch).toHaveBeenCalledTimes(1);
    const confirmation = () => all(container).find(node => node.attributes['aria-labelledby'] === 'design-approval-title')!;
    const dialog = confirmation();
    const button = (scope: Host, label: string) => all(scope).find(node => node.tagName === 'BUTTON' && handlers(node).children === label)!;
    const header = all(container).find(node => node.tagName === 'HEADER')!;
    const details = all(container).find(node => node.attributes['aria-label'] === 'Design approval')!;
    act(() => handlers(button(header, 'Approve design')).onClick!());
    expect(dialog.attributes.open).toBe('');
    expect(fetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
    act(() => handlers(button(dialog, 'Cancel')).onClick!());
    expect(dialog.attributes.open).toBeUndefined();
    act(() => handlers(button(details, 'Approve this version')).onClick!());
    expect(all(container).filter(node => node.tagName === 'DIALOG' && node.attributes['aria-labelledby'] === 'design-approval-title')).toHaveLength(1);
    expect(dialog.attributes.open).toBe('');
    // A live rebuild must not transfer an open confirmation to an unseen design.
    expected.sourceRevision = 'source-2';
    vi.mocked(usePackRevision).mockReturnValue(1);
    await render();
    expect(confirmation().attributes.open).toBeUndefined();
    act(() => handlers(button(header, 'Approve design')).onClick!());
    await act(() => Promise.resolve(handlers(button(confirmation(), 'Approve this version')).onClick!()));
    const posts = fetch.mock.calls.filter(([, options]) => options.method === 'POST');
    expect(posts).toHaveLength(1);
    const body = posts[0][1].body;
    if (typeof body !== 'string') throw new Error('Approval must send a JSON string');
    expect(JSON.parse(body)).toEqual({ decision: 'approved', expected });
    expect(button(header, 'Approved')).toBeDefined();
    expect(button(details, 'Approved')).toBeDefined();
    expect(confirmation().attributes.open).toBeUndefined();
    vi.mocked(usePackRevision).mockReturnValue(0);
  } finally {
    act(() => root.unmount());
  }
});

it('shows no per-element state or lock control until an element changes after approval', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'before', mapInputsDigest: 'map-1' };
  let locked: string[] = [];
  const fetch = vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST' && typeof options.body === 'string') locked = [(JSON.parse(options.body) as { lock: string }).lock];
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, openQuestions: [], locked, approval: { valid: false } }) });
  });
  vi.stubGlobal('fetch', fetch);
  const nodes = pack.graph.nodes;
  pack.graph.nodes = [{ id: 'app', groupId: 'root', label: 'Application', summary: 'App summary', sourceRefs: [], locked: false }];
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const props: ComponentProps<typeof Drawer> = { questionScope: 'all', setQuestionScope: vi.fn(), open: true, setOpen: vi.fn(), view: 'details', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), selected: 'item:app', diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0, annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn() };
  const text = () => all(container).map(node => node.nodeValue ?? node.textContent).join(' ');
  try {
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { children: createElement(Drawer, props) }))));
    // Approving the design approves every element, so a single element offers no Lock, Loose, or Locked state.
    expect(all(container).some(node => node.attributes.class === 'element-lock')).toBe(false);
    expect(text()).not.toMatch(/\bLock(ed)?\b|\bLoose\b/);
    expect(fetch.mock.calls.some(([, options]) => options.method === 'POST')).toBe(false);
    expect(locked).toEqual([]);
  } finally { act(() => root.unmount()); pack.graph.nodes = nodes; }
});

it('lists approval blockers in a modal that links to each one, and sends captures with re-approval and approval', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'before', mapInputsDigest: 'map-1' };
  const blocker = { kind: 'question', targetId: 'app', label: 'Retry after a conflict?', nodeId: '104' };
  let blockers = [blocker, { kind: 'work', targetId: 'app', label: 'Check recovery ownership', nodeId: '105' }, { kind: 'changed', targetId: 'app', label: 'Application', nodeId: 'app' }];
  const posts: unknown[] = [];
  const fetch = vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST' && typeof options.body === 'string') posts.push(JSON.parse(options.body));
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, openQuestions: ['104'], locked: [], blockers, approval: { valid: false, reason: blockers.length ? 'Open questions target this design' : 'This revision is not approved' } }) });
  });
  vi.stubGlobal('fetch', fetch);
  const nodes = pack.graph.nodes;
  pack.graph.nodes = [{ id: 'app', groupId: 'root', label: 'Application', summary: 'App summary', sourceRefs: [], locked: false }];
  const navigated: unknown[] = [];
  const capture = () => ({ variant: 'compact' });
  function Probe() { useBlockerNavigation(target => navigated.push(target)); useLockCapture('app', capture); return null; }
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const button = (label: string) => all(container).find(node => node.tagName === 'BUTTON' && handlers(node).children === label);
  const dialog = () => all(container).find(node => node.tagName === 'DIALOG' && node.attributes['aria-labelledby'] === 'design-blockers-title')!;
  const onReview = vi.fn();
  const render = () => act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { key: blockers.length, children: createElement('div', null, createElement(Probe), createElement(DesignApproval, { compact: true, onReview }), createElement(DesignQuestions, { selected: null, diagram: { nodes: [], edges: [], nodeToVisible: {} }, drafts: {}, onDraft: vi.fn(), onDetails: vi.fn(), questions: [] }), createElement(ElementLock, { id: 'app', locked: false })) }))));
  try {
    await render();
    act(() => handlers(button('Reapproval required')!).onClick!());
    expect(onReview).not.toHaveBeenCalled();
    expect(dialog().attributes.open).toBe('');
    const text = () => all(container).map(node => node.nodeValue ?? node.textContent).join(' ');
    expect(text()).toContain('Agent work pending');
    expect(text()).toContain('No open decisions or comments in this scope.');
    expect(text()).toContain('1 agent work item still blocks design approval. The agent must settle it on the map.');
    act(() => handlers(all(container).filter(node => node.attributes.class === 'blocker-link')[1]).onClick!());
    expect(navigated).toEqual([blockers[1]]);
    act(() => handlers(button('View approval blockers')!).onClick!());
    expect(dialog().attributes.open).toBe('');
    act(() => handlers(all(container).find(node => node.attributes.class === 'blocker-link')!).onClick!());
    expect(navigated).toEqual([blockers[1], blocker]);
    expect(dialog().attributes).not.toHaveProperty('open');
    blockers = [blocker];
    await act(() => Promise.resolve(handlers(button('Re-approve')!).onClick!()));
    expect(posts.at(-1)).toEqual({ lock: 'app', capture: { variant: 'compact' }, expected });
    expect(button('Review 1 question')!.attributes['data-primary']).toBe('false');
    act(() => handlers(button('Review 1 question')!).onClick!());
    expect(onReview).toHaveBeenCalledOnce();
    expect(posts).toHaveLength(1);
    blockers = [];
    await render();
    act(() => handlers(button('Approve design')!).onClick!());
    await act(() => Promise.resolve(handlers(button('Approve this version')!).onClick!()));
    expect(posts.at(-1)).toEqual({ decision: 'approved', captures: { app: { variant: 'compact' } }, expected });
  } finally { act(() => root.unmount()); pack.graph.nodes = nodes; }
});

it('offers one-click re-approval for an element changed since approval', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 'source-1', reviewRevision: 0, commentsDigest: 'before', mapInputsDigest: 'map-1' };
  let blockers = [{ kind: 'changed', targetId: 'app', label: 'Application', nodeId: 'app', changes: [{ label: 'Summary changed', before: 'Old summary', after: 'App summary' }, { label: 'Mock orders.json changed' }] }];
  const posts: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST' && typeof options.body === 'string') { posts.push(JSON.parse(options.body)); blockers = []; }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, openQuestions: [], locked: blockers.length ? [] : ['app'], blockers, approval: { valid: false } }) });
  }));
  const nodes = pack.graph.nodes;
  pack.graph.nodes = [{ id: 'app', groupId: 'root', label: 'Application', summary: 'App summary', sourceRefs: [], locked: false }];
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const buttons = (label: string) => all(container).filter(node => node.tagName === 'BUTTON' && handlers(node).children === label);
  const pill = () => all(container).find(node => node.attributes.class === 'element-changes-title');
  try {
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { children: createElement('div', null, createElement(DesignApproval), createElement(ElementLock, { id: 'app', locked: false })) }))));
    expect(handlers(pill()!).children).toBe('Changed since approval');
    // The drawer says what changed, with before and after for short text.
    const text = () => all(container).map(node => node.nodeValue ?? node.textContent).join(' ');
    expect(text()).toContain('Summary changed');
    expect(text()).toContain('Old summary');
    expect(text()).toContain('Mock orders.json changed');
    act(() => handlers(buttons('Approve this version')[0]).onClick!());
    expect(text()).toContain('1 item to settle before approving');
    expect(text()).toContain('Summary changed, and 1 more');
    // One Re-approve in the blocker modal and one in the element's drawer.
    expect(buttons('Re-approve')).toHaveLength(2);
    await act(() => Promise.resolve(handlers(buttons('Re-approve')[0]).onClick!()));
    expect(posts).toEqual([{ lock: 'app', expected }]);
    expect(pill()).toBeUndefined();
    expect(buttons('Re-approve')).toHaveLength(0);
  } finally { act(() => root.unmount()); pack.graph.nodes = nodes; }
});

it('keeps the drawer view, expanded rows, and drafts when a rebuilt pack swaps in', () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = create('div');
  const root = createRoot(container as unknown as HTMLElement);
  const original = pack.designDocument;
  pack.designDocument = { id: 'live', name: 'Design', summary: 'Design summary', questions: [{ id: 'first', target: { type: 'node', id: 'first' }, question: 'Question first' }] };
  const props: ComponentProps<typeof Drawer> = {
    open: true, setOpen: vi.fn(), view: 'questions', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), questionScope: 'all', setQuestionScope: vi.fn(),
    selected: 'item:first', diagram: { nodes: [], edges: [], nodeToVisible: { first: 'item:first', second: 'item:second' } }, focusKey: 0,
    annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn(),
  };
  const render = () => act(() => root.render(createElement(Drawer, props)));
  const summary = (id: string) => all(container).find(node => node.tagName === 'BUTTON' && node.attributes['aria-label'] === `Question ${id}`);
  try {
    render();
    expect(summary('first')!.attributes['aria-expanded']).toBe('true');
    act(() => handlers(all(container).find(node => node.tagName === 'TEXTAREA')!).onChange?.({ target: { value: 'Unsent answer' } }));
    // The swap replaces the data and re-renders; nothing remounts.
    pack.designDocument = { ...pack.designDocument, questions: [...pack.designDocument.questions!, { id: 'second', target: { type: 'node', id: 'second' }, question: 'Question second' }] };
    render();
    expect(summary('second')).toBeDefined();
    expect(summary('first')!.attributes['aria-expanded']).toBe('true');
    expect(all(container).find(node => node.tagName === 'TEXTAREA')!.value).toBe('Unsent answer');
  } finally { act(() => root.unmount()); pack.designDocument = original; }
});

it('lists comments from an earlier version, tagged with the change, beside the current ones', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const earlier = [{ reviewPath: '/reviews/v1/review.json', packVersion: 'design@v1', label: 'before Application changed', annotations: [{ packVersion: 'design@v1', target: { type: 'node', id: 'app' }, comment: 'Name the command' }] }];
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ sourceRevision: 's', reviewRevision: 0, commentsDigest: 'c', mapInputsDigest: 'm', openQuestions: [], locked: [], blockers: [], earlier, approval: { valid: false } }) })));
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const current = { id: 'now', packVersion: 'design@v2', target: { type: 'node' as const, id: 'app' }, comment: 'Current note' };
  const props: ComponentProps<typeof Drawer> = { questionScope: 'all', setQuestionScope: vi.fn(), open: true, setOpen: vi.fn(), view: 'comments', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), selected: null, diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0, annotations: [current], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn() };
  const text = () => all(container).map(node => node.nodeValue ?? node.textContent).join(' ');
  try {
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { children: createElement(Drawer, props) }))));
    expect(text()).toContain('Current note');
    expect(text()).toContain('Name the command');
    expect(text()).toContain('On an earlier version, before Application changed');
    // Earlier comments are read-only: only the current comment can be edited or deleted.
    expect(all(container).filter(node => node.attributes['aria-label'] === 'Delete comment')).toHaveLength(1);
  } finally { act(() => root.unmount()); }
});

it('shows saved answers under Resolved, counts open items, and changes an answer', async () => {
  const document = new Host('#document');
  document.nodeType = 9;
  document.ownerDocument = document;
  const create = (name: string) => Object.assign(new Host(name), { ownerDocument: document });
  Object.assign(document, { createElement: create, createElementNS: (_: string, name: string) => create(name), createTextNode: (text: string) => Object.assign(create('#text'), { nodeType: 3, nodeValue: text }), activeElement: null });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, innerWidth: 1360, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const expected = { sourceRevision: 's', reviewRevision: 0, commentsDigest: 'c', mapInputsDigest: 'm' };
  let answers: Record<string, string> = { done: '- Refresh' };
  const posts: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
    if (options.method === 'POST' && typeof options.body === 'string') { const body = JSON.parse(options.body) as { choices: string[] }; posts.push(body); answers = { done: body.choices.map(choice => `- ${choice}`).join('\n') }; }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...expected, openQuestions: ['open'], answers, blockers: [], approval: { valid: false } }) });
  }));
  const original = pack.designDocument;
  pack.designDocument = { id: 'q', name: 'Design', summary: 'Design summary', questions: [
    { id: 'open', target: { type: 'node', id: 'app' }, question: 'Name the command?' },
    { id: 'done', target: { type: 'node', id: 'app' }, question: 'Retry on conflict?', choices: ['Refresh', 'Wait'], answer: '- Refresh' },
  ] };
  const container = create('div'), root = createRoot(container as unknown as HTMLElement);
  const props: ComponentProps<typeof Drawer> = { questionScope: 'all', setQuestionScope: vi.fn(), open: true, setOpen: vi.fn(), view: 'questions', setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), selected: null, diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 0, annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn() };
  const text = () => all(container).map(node => node.nodeValue ?? node.textContent).join(' ');
  const button = (label: string) => all(container).find(node => node.tagName === 'BUTTON' && (handlers(node).children === label || node.attributes['aria-label'] === label));
  try {
    await act(() => Promise.resolve(root.render(createElement(DesignApprovalProvider, { children: createElement(Drawer, props) }))));
    expect(text()).toContain('Open 1');
    expect(text()).not.toContain('Retry on conflict?');
    expect(text()).not.toContain('No questions');
    expect(text()).not.toContain('resolves the question on the map');
    expect(all(container).some(node => node.attributes['aria-label'] === '1 open decision')).toBe(true);
    expect(all(container).some(node => node.attributes['aria-label'] === '1 answered')).toBe(false); // One chip at a time keeps the tab compact; answered shows once nothing is open.
    act(() => handlers(button('Resolved')!).onClick!());
    expect(button('Name the command?')).toBeUndefined();
    expect(button('Retry on conflict?')!.attributes['aria-expanded']).toBe('true');
    expect(text()).toContain('Your answer');
    expect(text()).toContain('Refresh');
    act(() => handlers(button('Change answer')!).onClick!());
    // The form opens on the saved answer.
    const radios = all(container).filter(node => node.tagName === 'INPUT');
    expect(radios.map(radio => handlers(radio).checked)).toEqual([true, false, false]);
    act(() => handlers(radios[1]).onChange!({ target: { value: '', checked: true } }));
    await act(() => Promise.resolve(handlers(button('Save new answer')!).onClick!()));
    expect(posts.at(-1)).toEqual({ questionId: 'done', answer: '', choices: ['Wait'], expected });
    expect(button('Change answer')).toBeDefined();
    expect(text()).toContain('Wait');
  } finally { act(() => root.unmount()); pack.designDocument = original; }
});
