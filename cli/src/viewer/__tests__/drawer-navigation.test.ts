import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Annotation } from '../pack.js';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
const root = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(hooks.slots[index]) : value; }];
  },
  useRef: (current: unknown) => ({ current }),
  useContext: () => null,
  useId: () => 'comment-field',
  useMemo: (compute: () => unknown) => compute(),
  useCallback: (callback: unknown) => callback,
  useEffect: vi.fn(),
  useLayoutEffect: vi.fn(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('react-dom/client', () => ({ createRoot: () => root }));
const go = vi.hoisted(() => vi.fn());
vi.mock('../workspace.js', () => ({ useWorkspace: () => ({ active: { id: 'architecture' }, go }), Workspace: () => null }));
vi.mock('../diagram.js', () => ({ Diagram: () => null, MeasureDiagram: () => null }));
vi.mock('../alignment-graph.js', async original => ({
  ...await original<typeof import('../alignment-graph.js')>(),
  initialExpandedGroups: () => [], projectDiagram: () => ({}), reconcileSelection: vi.fn((id: string) => id), buildDiagram: vi.fn(),
}));
vi.mock('../posted-comments.js', () => ({ usePostedComments: () => ({ content: null, show: vi.fn() }) }));
// The harness invokes real handlers and rerenders state without a DOM dependency.
type Props = { children?: ReactNode; drawer?: ReactNode; canvas?: ReactNode; 'aria-label'?: string; onClick?: () => void; onSelect: (id: string | null, reveal?: boolean) => void; onAnnotate: (id: string) => void; onQuestions: (id: string | null) => void; questionScope: string; setQuestionScope: (scope: string) => void; view: string; setView: (view: string) => void; commentScope: string; setCommentScope: (scope: string) => void; options: { value: string; label: string }[]; onChange: (value: string) => void; annotations?: Annotation[]; onDelete?: (id: string) => void; selected: string | null; focusKey: number; draftKey: string; label: string; onSave?: (text: string) => void; setOpen: (open: boolean) => void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.drawer), ...elements(node.props.canvas), ...Children.toArray(node.props.children).flatMap(elements)];
}
function rerender<T>(render: () => T): T { hooks.cursor = 0; return render(); }
afterEach(() => { vi.unstubAllGlobals(); hooks.slots = []; });

beforeEach(async () => {
  vi.stubGlobal('document', { querySelector: () => null, getElementById: () => ({ textContent: JSON.stringify({ packVersion: 'v1', designDocument: { name: 'Design overview' }, viewState: {}, source: { map: { id: 'design' } }, graph: { nodes: [], groups: [], edges: [] } }) }) });
  vi.stubGlobal('localStorage', { getItem: () => null });
  await import('../main.js');
});

it('opens contextual feedback from the canvas and preserves manually picked filters on navigation', async () => {
  const { Drawer } = await import('../drawer.js');
  const { Diagram } = await import('../diagram.js');
  const strict = root.render.mock.calls[0][0] as ReactElement<{ children: ReactElement }>;
  const provider = strict.props.children as ReactElement<{ children: ReactElement }>;
  const App = provider.props.children.type as () => ReactNode;
  const tree = () => elements(rerender(App));
  const drawer = () => tree().find(node => node.type === Drawer)!;
  const graph = () => tree().find(node => node.type === Diagram)!;
  graph().props.onAnnotate('item:author');
  expect(drawer().props).toMatchObject({ selected: 'item:author', view: 'comments', commentScope: 'item:author', focusKey: 1 });
  for (const scope of ['all', 'group:design:root', 'item:other']) {
    drawer().props.setCommentScope(scope);
    graph().props.onSelect('item:author');
    expect(go).toHaveBeenLastCalledWith('author');
    expect(drawer().props).toMatchObject({ selected: 'item:author', view: 'comments', commentScope: scope });
  }
  drawer().props.setCommentScope('all');
  graph().props.onSelect('edge:next');
  expect(drawer().props).toMatchObject({ selected: 'edge:next', view: 'details' });
  drawer().props.onSelect('item:author');
  expect(drawer().props).toMatchObject({ selected: 'item:author', view: 'details' });
  drawer().props.onSelect('group:design:root');
  expect(drawer().props).toMatchObject({ selected: null, view: 'details' });
  graph().props.onAnnotate('edge:next');
  expect(drawer().props).toMatchObject({ view: 'comments', commentScope: 'edge:next', focusKey: 2 });
  graph().props.onQuestions('item:author');
  expect(drawer().props).toMatchObject({ selected: 'item:author', view: 'questions', questionScope: 'selection:item:author' });
  drawer().props.setQuestionScope('all');
  graph().props.onSelect('item:other');
  expect(drawer().props).toMatchObject({ selected: 'item:other', view: 'questions', questionScope: 'all' });
  graph().props.onSelect(null);
  expect(go).toHaveBeenLastCalledWith('architecture');
  graph().props.onQuestions('edge:next');
  expect(drawer().props).toMatchObject({ selected: 'edge:next', view: 'questions', questionScope: 'selection:edge:next' });
});

it('reveals a saved quote on a hidden child instead of reconciling it to the collapsed owner', async () => {
  const { Drawer } = await import('../drawer.js');
  const { Diagram } = await import('../diagram.js');
  const { pack } = await import('../pack.js');
  const graphModule = await import('../alignment-graph.js');
  const actualGraph = await vi.importActual<typeof import('../alignment-graph.js')>('../alignment-graph.js');
  const original = pack.graph;
  pack.graph = {
    nodes: [{ id: 'child', groupId: 'inner', label: 'Child', summary: 'Child summary', technicalSummary: '## Evidence\n\nSaved child passage.', sourceRefs: [] }],
    groups: [{ id: 'outer', label: 'Outer', summary: '', sourceRefs: [], parentGroupId: 'design:root' }, { id: 'inner', label: 'Inner', summary: '', sourceRefs: [], parentGroupId: 'outer' }],
    edges: [], aggregateEdges: [],
  };
  vi.mocked(graphModule.reconcileSelection).mockImplementation(actualGraph.reconcileSelection);
  const strict = root.render.mock.calls[0][0] as ReactElement<{ children: ReactElement }>;
  const provider = strict.props.children as ReactElement<{ children: ReactElement }>;
  const App = provider.props.children.type as () => ReactNode;
  const tree = () => elements(rerender(App));
  const drawer = () => tree().find(node => node.type === Drawer)!;
  const graph = () => tree().find(node => node.type === Diagram)!;
  try {
    tree();
    const diagramSlot = hooks.slots.findIndex(value => value && typeof value === 'object' && 'nodeToVisible' in value);
    hooks.slots[diagramSlot] = { nodes: [{ id: 'group:outer', kind: 'folded-group', refId: 'outer' }], edges: [], nodeToVisible: { child: 'group:outer' } };
    // Workspace detail navigation opens the actual page, not the visible owner.
    drawer().props.onSelect('item:child');
    expect(go).toHaveBeenLastCalledWith('child');
    expect(drawer().props.selected).toBe('item:child');
    drawer().props.setView('comments');
    drawer().props.setCommentScope('all');
    // Show comment requests the real element through the same App callback.
    drawer().props.onSelect('item:child', true);
    expect(drawer().props).toMatchObject({ selected: 'item:child', view: 'details', commentScope: 'all' });
    expect(graph().props).toMatchObject({ expanded: ['inner', 'outer'], reveal: { id: 'item:child' } });
    // Once the expanded layout arrives, real reconciliation keeps the child selected.
    expect(actualGraph.reconcileSelection(drawer().props.selected, { nodes: [], edges: [], nodeToVisible: { child: 'item:child' } }, pack.graph)).toBe('item:child');
  } finally {
    pack.graph = original;
    vi.mocked(graphModule.reconcileSelection).mockImplementation((id: string | null) => id);
  }
});

it('opens All from the rail, preserves active scope, and scopes the Details tab to selection', async () => {
  const { Drawer } = await import('../drawer.js');
  const { CommentEditor } = await import('../comment-editor.js');
  const props = { questionScope: 'all', setQuestionScope: vi.fn(), open: false, setOpen: vi.fn(), view: 'details' as const, setView: vi.fn(), commentScope: 'all', setCommentScope: vi.fn(), selected: null, diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 8, annotations: [], setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn() };
  const rail = elements(rerender(() => Drawer(props)));
  rail.find(node => node.props['aria-label']?.startsWith('All comments'))!.props.onClick!();
  expect(props.setView).toHaveBeenCalledExactlyOnceWith('comments');
  expect(props.setCommentScope).toHaveBeenCalledExactlyOnceWith('all');
  expect(props.setOpen).toHaveBeenCalledExactlyOnceWith(true);
  props.setView.mockClear();
  rail.find(node => node.props['aria-label'] === 'Open details panel')!.props.onClick!();
  expect(props.setView).toHaveBeenCalledExactlyOnceWith('details');
  for (const scope of ['all', 'group:design:root']) {
    const pane = elements(rerender(() => Drawer({ ...props, open: true, view: 'comments', commentScope: scope, selected: 'item:author' })));
    expect(pane.filter(node => node.props['aria-label']?.startsWith('All comments'))).toHaveLength(0);
    const form = pane.find(node => node.type === CommentEditor)!;
    expect(form.props.label).toBe('Comment on document');
    expect(form.props.focusKey).toBe(8);
    form.props.onSave!('General feedback');
    expect(props.onComment).toHaveBeenLastCalledWith({ type: 'group', id: 'design:root' }, 'General feedback');
    props.setView.mockClear(); props.setCommentScope.mockClear();
    pane.find(node => node.type === 'button' && node.props.children === 'Comments')!.props.onClick!();
    expect(props.setView).not.toHaveBeenCalled();
    expect(props.setCommentScope).not.toHaveBeenCalled();
  }
  for (const [contextTitle, scope] of [[undefined, 'all'], ['Checkout', 'group:design:root']] as const) {
    const page = elements(rerender(() => Drawer({ ...props, open: true, contextTitle })));
    page.find(node => node.type === 'button' && node.props.children === 'Comments')!.props.onClick!();
    expect(props.setCommentScope).toHaveBeenLastCalledWith(scope);
  }
  const details = elements(rerender(() => Drawer({ ...props, open: true, selected: 'item:author' })));
  expect(details.filter(node => node.props['aria-label']?.startsWith('All comments'))).toHaveLength(0);
  details.find(node => node.type === 'button' && node.props.children === 'Comments')!.props.onClick!();
  expect(props.setView).toHaveBeenLastCalledWith('comments');
  expect(props.setCommentScope).toHaveBeenLastCalledWith('item:author');
});

it('filters and composes to an unselected target, then removes and adds options with actual comments', async () => {
  const { Drawer } = await import('../drawer.js');
  const { CommentEditor } = await import('../comment-editor.js');
  const { Comments } = await import('../comments.js');
  let annotations: Annotation[] = [
    { id: 'node-note', packVersion: 'v1', target: { type: 'node', id: 'other' }, comment: 'Other feedback' },
    { id: 'edge-note', packVersion: 'v1', target: { type: 'edge', id: 'next' }, comment: 'Edge feedback' },
  ];
  let commentScope = 'item:author';
  const onSelect = vi.fn();
  const onComment = vi.fn((target: Annotation['target'], comment: string) => { annotations = [...annotations, { id: `new-${annotations.length}`, packVersion: 'v1', target, comment }]; });
  const pane = () => elements(rerender(() => Drawer({ questionScope: 'all', setQuestionScope: vi.fn(), open: true, setOpen: vi.fn(), view: 'comments', setView: vi.fn(), commentScope, setCommentScope: scope => { commentScope = scope; }, selected: 'item:author', diagram: { nodes: [], edges: [], nodeToVisible: {} }, focusKey: 8, annotations, setAnnotations: next => { annotations = next; }, onEdit: vi.fn(), onSelect, onComment, onOpenGroup: vi.fn() })));
  const options = () => pane().find(node => node.props.label === 'Comment scope')!.props.options;
  expect(options().map(option => option.value)).toEqual(['all', 'edge:next', 'item:other']);
  expect(pane().find(node => node.type === CommentEditor)!.props.label).toBe('Comment on author');
  pane().find(node => node.type === CommentEditor)!.props.onSave!('First author comment');
  expect(options().map(option => option.value)).toContain('item:author');
  pane().find(node => node.props.label === 'Comment scope')!.props.onChange('item:other');
  expect(onSelect).not.toHaveBeenCalled();
  expect(pane().find(node => node.type === Comments)!.props.annotations?.map(note => note.id)).toEqual(['node-note']);
  pane().find(node => node.type === CommentEditor)!.props.onSave!('New other comment');
  expect(onComment).toHaveBeenLastCalledWith({ type: 'node', id: 'other' }, 'New other comment');
  for (const id of ['node-note', 'new-3']) pane().find(node => node.type === Comments)!.props.onDelete!(id);
  expect(options().map(option => option.value)).not.toContain('item:other');
  expect(annotations.map(note => note.id)).toEqual(['edge-note', 'new-2']);
  expect(pane().find(node => node.type === CommentEditor)!.props.label).toBe('Comment on other');
  pane().find(node => node.props.label === 'Comment scope')!.props.onChange('edge:next');
  pane().find(node => node.type === CommentEditor)!.props.onSave!('More edge feedback');
  expect(onComment).toHaveBeenLastCalledWith({ type: 'edge', id: 'next' }, 'More edge feedback');
});

it('keeps grouped canvas edges scoped together but a dropdown edge exact', async () => {
  const { Drawer } = await import('../drawer.js');
  const { Comments, commentScopeForSelection } = await import('../comments.js');
  const annotations: Annotation[] = ['first', 'second', 'unrelated'].map(id => ({ id, packVersion: 'v1', target: { type: 'edge', id }, comment: id }));
  const diagram = { nodes: [], nodeToVisible: {}, edges: [{ id: 'merged', source: 'item:a', target: 'item:b', label: '2 links', childEdgeIds: ['first', 'second'], points: [], path: '' }] };
  const comments = (commentScope: string) => elements(rerender(() => Drawer({ questionScope: 'all', setQuestionScope: vi.fn(), open: true, setOpen: vi.fn(), view: 'comments', setView: vi.fn(), commentScope, setCommentScope: vi.fn(), selected: 'edge:first', diagram, focusKey: 0, annotations, setAnnotations: vi.fn(), onEdit: vi.fn(), onSelect: vi.fn(), onComment: vi.fn(), onOpenGroup: vi.fn() }))).find(node => node.type === Comments)!.props.annotations;
  expect(comments(commentScopeForSelection('edge:first', diagram))?.map(note => note.id)).toEqual(['first', 'second']);
  expect(comments('edge:first')?.map(note => note.id)).toEqual(['first']);
});

it('matches singleton and unknown canvas relationship scopes to their menu values', async () => {
  vi.stubGlobal('document', { getElementById: () => ({ textContent: JSON.stringify({ graph: { nodes: [], groups: [], edges: [] } }) }) });
  const { commentScopeForSelection, commentScopeOptions } = await import('../comments.js');
  const diagram = { nodes: [], nodeToVisible: {}, edges: [{ id: 'edge:first', source: 'item:a', target: 'item:b', label: 'Link', childEdgeIds: ['first'], points: [], path: '' }] };
  const annotations: Annotation[] = [{ id: 'note', packVersion: 'v1', target: { type: 'edge', id: 'first' }, comment: 'Feedback' }];
  const scope = commentScopeForSelection('edge:first', diagram);
  expect(scope).toBe('edge:first');
  expect(commentScopeOptions(annotations).some(option => option.value === scope)).toBe(true);
  expect(commentScopeForSelection('edge:unknown', diagram)).toBe('edge:unknown');
  const grouped = { ...diagram, edges: [{ ...diagram.edges[0], childEdgeIds: ['first', 'second'] }] };
  expect(commentScopeForSelection('edge:first', grouped)).toBe('selection:edge:first');
});

it('keeps a separate composer draft for each target', async () => {
  const { CommentEditor } = await import('../comment-editor.js');
  const onSave = vi.fn();
  const form = (draftKey: string) => elements(rerender(() => CommentEditor({ draftKey, onSave })));
  const field = () => form('item:first').find(node => node.type === 'textarea')!;
  const textarea = field() as unknown as ReactElement<{ value: string; onChange: (event: { target: { value: string } }) => void }>;
  textarea.props.onChange({ target: { value: 'Keep this draft' } });
  expect((form('item:second').find(node => node.type === 'textarea')!.props as unknown as { value: string }).value).toBe('');
  expect((field().props as unknown as { value: string }).value).toBe('Keep this draft');
});
