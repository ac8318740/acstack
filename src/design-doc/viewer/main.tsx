import { StrictMode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import { Check } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './viewer.css';
import './workspace.css';
import './review.css';
import { MapWorkspace } from './map-workspace.js';
import { useWorkspace, Workspace } from './workspace.js';
import { buildDiagram, type Diagram as DiagramModel, initialExpandedGroups, projectDiagram, reconcileSelection, revealElement, type MeasuredGeometry } from './alignment-graph.js';
import { Diagram, MeasureDiagram, type ViewportAnchor, type Zoom } from './diagram.js';
import { Drawer, type DrawerView } from './drawer.js';
import { CommentEditor } from './comment-editor.js';
import { commentScopeForSelection, type CommentScope } from './comments.js';
import { HashLinkContext } from './sidebar-markdown.js';
import { highlightFor, projectHighlight, linkLabel, resolveLink } from './doc-model.js';
import { commentPosition } from './comment-position.js';
import { bindTextSelection } from './text-selection.js';
import { captureQuoteAnchor } from './quote-anchors.js';
import { usePostedComments } from './posted-comments.js';
import { AppTooltipLayer } from './tooltip.js';
import { ReviewHandoff } from './review-handoff.js';
import { useQuestionCounts } from './design-questions.js';
import { questionScopeForSelection } from './question-targets.js';
import type { MockLink } from './mocks-modal.js';
import { DesignApproval, DesignApprovalProvider, useBlockerNavigation, useDesignReview } from './design-approval.js';
import { type Annotation, type Draft, annotationId, diagramId, pack, liveComments, handoffPrompt, followLiveUpdates, usePackRevision, useReviewAnnotations } from './pack.js';

const orientation = pack.viewState?.orientation ?? 'top-to-bottom';

function DocLink({ id, children }: { id: string; children?: React.ReactNode }) {
  const route = resolveLink(id, pack);
  const target = route?.tab === 'workflow' ? `flow:${id}` : route?.tab === 'review' ? `review/${id}`
    : id === pack.designDocument?.rootId ? 'brief' : id;
  return <a href={`#${target}`} data-doc-link={id}>{children ?? linkLabel(id, pack)}</a>;
}

/** The id of the link under the pointer or keyboard focus, so its cards light on the canvas. */
function useHoveredLink(): string | null {
  const [hovered, setHovered] = useState<string | null>(null);
  useEffect(() => {
    const over = (event: Event) => setHovered((event.target as Element | null)?.closest?.<HTMLElement>('[data-doc-link]')?.dataset.docLink ?? null);
    document.addEventListener('mouseover', over);
    document.addEventListener('focusin', over);
    return () => { document.removeEventListener('mouseover', over); document.removeEventListener('focusin', over); };
  }, []);
  return hovered;
}

// Highlighting text inside anything marked data-annotate-* opens a comment popover, as in plannotator.
function useTextSelection(popover: React.RefObject<HTMLDivElement | null>, onDraft: (draft: Draft | null) => void) {
  const binding = useRef<ReturnType<typeof bindTextSelection> | null>(null);
  useEffect(() => {
    const current = bindTextSelection(popover, onDraft);
    binding.current = current;
    return () => { current.dispose(); binding.current = null; };
  }, [popover, onDraft]);
  return useCallback(() => binding.current?.dismiss(), []);
}

function App() {
  // A rebuilt pack re-renders the app in place, so selection, drawer, viewport, drafts, and modals all stay.
  const packRevision = usePackRevision();
  const { annotations, setAnnotations, syncState, flush, retry } = useReviewAnnotations();
  const workspace = useWorkspace(pack);
  const { active, go } = workspace;
  const graph = pack.graph;
  const [liveError, setLiveError] = useState<string | null>(null);
  const [openGroups, setExpanded] = useState(() => initialExpandedGroups(pack));
  const inlineStep = !workspace.fullScreen && active.step ? workspace.stops.find(stop => stop.page === active) : undefined;
  const trace = workspace.trace ?? workspace.previewStop ?? inlineStep;
  const previewId = !trace && workspace.preview?.id;
  const preview = useMemo(() => previewId ? revealElement(graph, previewId) : undefined, [graph, previewId]);
  const stops = trace ? workspace.stops : undefined;
  // Reveal the entire route once so changing the active step never rearranges the diagram.
  const expanded = useMemo(() => preview ? [...new Set([...openGroups, ...preview.groups])] : stops ? [...new Set([...openGroups, ...stops.flatMap(stop =>
    stop.endpoints.flatMap(id => revealElement(graph, id).groups))])] : openGroups, [openGroups, graph, stops, preview]);
  const [zoom, setZoom] = useState<Zoom>(pack.viewState.semanticZoom === 'technical' ? 'technical' : 'business');
  const [selected, setSelected] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerView, setDrawerView] = useState<DrawerView>('questions');
  const [commentScope, setCommentScope] = useState<CommentScope>('all');
  const [questionScope, setQuestionScope] = useState('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [diagram, setDiagram] = useState<DiagramModel>({ nodes: [], edges: [], nodeToVisible: {} });
  const [layoutKey, setLayoutKey] = useState('');
  const [layoutZoom, setLayoutZoom] = useState(zoom);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const requestedKey = `${[...expanded].sort().join('|')}:${zoom}${trace ? `:${workspace.flow!.id}` : ''}`;
  const previousLayout = useRef<{ key: string; diagram: DiagramModel } | null>(null);
  const acceptedLayout = useRef<DiagramModel | undefined>(undefined);
  const viewportAnchor = useRef<ViewportAnchor | null>(null);
  const changeExpanded = (ids: string[], anchorId?: string) => {
    generation.current += 1;
    const key = `${[...ids].sort().join('|')}:${zoom}`;
    const node = diagram.nodes.find(node => node.id === anchorId);
    previousLayout.current = { key, diagram };
    viewportAnchor.current = node ? { key, before: diagram, node: { id: node.id, x: node.x, y: node.y } } : null;
    setExpanded(ids);
  };
  const projection = useMemo(() => projectDiagram(graph, expanded), [graph, expanded]);
  const questionCounts = useQuestionCounts(projection);
  const [measurement, setMeasurement] = useState<{ key: string; revision: number; geometry: MeasuredGeometry } | null>(null);
  const onMeasured = useCallback((geometry: MeasuredGeometry) => {
    setMeasurement(previous => previous?.key === requestedKey && previous.revision === packRevision && JSON.stringify(previous.geometry) === JSON.stringify(geometry) ? previous : { key: requestedKey, revision: packRevision, geometry });
  }, [requestedKey, packRevision]);
  const generation = useRef(0);
  const popover = useRef<HTMLDivElement>(null);
  const dismissDraft = useTextSelection(popover, setDraft);
  const editComment = (id: string, comment: string) => {
    setAnnotations(annotations.map(annotation => annotation.id === id ? { ...annotation, comment } : annotation));
  };
  const postedComments = usePostedComments(annotations, Boolean(draft), dismissDraft, editComment);
  // Observe the visible canvas, not the window: resizing the drawer must move an open comment too.
  useLayoutEffect(() => {
    const element = popover.current;
    const app = element?.closest('.app');
    const canvas = app?.querySelector<HTMLElement>('.canvas');
    const drawer = app?.querySelector<HTMLElement>('.drawer');
    if (!draft || !element || !canvas) return;
    const range = draft.range;
    const fromDrawer = Boolean(range && drawer?.contains(range.commonAncestorContainer));
    const position = () => {
      const anchor = range?.startContainer.isConnected ? range.getBoundingClientRect() : draft.anchor;
      const canvasRect = canvas.getBoundingClientRect();
      const drawerRect = drawer?.getBoundingClientRect();
      const viewport = { width: innerWidth, height: innerHeight };
      const bounds = commentPosition(anchor, canvasRect, drawerRect, element.getBoundingClientRect(), viewport, fromDrawer);
      element.style.maxWidth = `${bounds.maxWidth}px`;
      element.style.maxHeight = `${bounds.maxHeight}px`;
      const placed = commentPosition(anchor, canvasRect, drawerRect, element.getBoundingClientRect(), viewport, fromDrawer);
      element.style.left = `${placed.left}px`;
      element.style.top = `${placed.top}px`;
      element.style.visibility = 'visible';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(canvas);
    observer.observe(element);
    if (drawer) observer.observe(drawer);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', position, true);
    };
  }, [draft, drawerOpen]);
  const previousCounts = useRef(new Map<string, number>());
  const commentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const annotation of annotations) {
      const id = diagramId(annotation.target);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    if (counts.size === previousCounts.current.size && [...counts].every(([id, count]) => previousCounts.current.get(id) === count)) return previousCounts.current;
    previousCounts.current = counts;
    return counts;
  }, [annotations]);
  useEffect(() => {
    const request = ++generation.current;
    // A swapped pack waits for its own measurement, so new cards never lay out with stale sizes.
    if (measurement?.key !== requestedKey || measurement.revision !== packRevision) return;
    const previous = previousLayout.current?.key === requestedKey ? previousLayout.current.diagram : acceptedLayout.current;
    void buildDiagram(graph, expanded, measurement.geometry, previous, orientation).then(next => {
      if (request !== generation.current) return;
      previousLayout.current = null;
      acceptedLayout.current = next;
      setDiagram(next);
      setLayoutKey(requestedKey);
      setLayoutZoom(zoom);
      setSelected(previous => reconcileSelection(previous, next, graph));
      setLayoutError(null);
    }).catch((error: unknown) => {
      if (request === generation.current) setLayoutError(error instanceof Error ? error.message : String(error));
    });
    return () => { generation.current += 1; };
  }, [expanded, measurement, requestedKey, zoom, commentCounts, questionCounts, packRevision, graph]);
  useEffect(() => liveComments ? followLiveUpdates(setLiveError) : undefined, []);
  const hovered = useHoveredLink();
  const highlight = useMemo(() => projectHighlight(trace ? { nodes: trace.endpoints, edges: [trace.connection.id] }
    : highlightFor(hovered ?? active.flowStep?.id, pack), diagram), [trace, hovered, active, diagram, packRevision]);
  const shown = useMemo(() => trace ? { ...diagram, edges: diagram.edges.map(edge => {
    if (!edge.childEdgeIds.includes(trace.connection.id)) return edge;
    const reverse = trace.connection.reverse;
    return { ...edge, label: trace.label, summary: trace.page.summary, bidirectional: false,
      source: reverse ? edge.target : edge.source, target: reverse ? edge.source : edge.target,
      points: reverse ? [...edge.points].reverse() : edge.points };
  }) } : diagram, [trace, diagram]);
  const context = active.flowStep ? `step:${active.flowStep.id}` : active.section || active.task ? `task:${active.id}` : selected;
  const addComment = (target: Annotation['target'], comment: string, selectedText?: string, quoteAnchor?: Annotation['quoteAnchor']) => {
    setAnnotations([
      ...annotations,
      {
        id: annotationId(),
        packVersion: pack.packVersion,
        target,
        selectedText,
        quoteAnchor,
        comment,
        time: new Date().toISOString(),
      },
    ]);
    setDrawerView('comments');
    setCommentScope(diagramId(target));
    setDrawerOpen(true);
  };
  const select = (id: string | null) => {
    if (!id) { if (!trace) go('architecture'); return; }
    if (id.startsWith('edge:')) {
      setDrawerView('details');
      setDrawerOpen(true);
    } else {
      const node = id.startsWith('group:') ? pack.graph.groups.find(group => `group:${group.id}` === id)?.ownerNodeId : id.slice(5);
      if (node) go(node);
    }
    setSelected(id);
  };
  // A blocker link opens its element; a question the page can answer also opens and focuses in Questions.
  const [questionRequest, setQuestionRequest] = useState<{ id: string }>();
  const [reveal, setReveal] = useState<{ id: string }>();
  const [mockLink, setMockLink] = useState<MockLink>();
  useEffect(() => { if (!drawerOpen || drawerView !== 'mocks') setMockLink(undefined); }, [drawerOpen, drawerView]);
  const review = useDesignReview();
  const openQuestions = (pack.designDocument?.questions ?? []).filter(q => review ? !review.answered.includes(q.id) : q.answer === undefined);
  const contextTitle = !active.node && active.id !== 'brief' ? active.title : undefined;
  const openReview = (view: DrawerView) => {
    setDrawerView(view);
    if (view === 'questions') setQuestionScope('all');
    if (view === 'comments') setCommentScope(commentScopeForSelection(context, diagram, contextTitle));
    setDrawerOpen(true);
  };
  const onQuestion = (id: string) => { openReview('questions'); setQuestionRequest({ id }); };
  useEffect(() => {
    if (active && drawerOpen && innerWidth < 1000) workspace.setNavigation(false);
  }, [drawerOpen, active]);
  useEffect(() => {
    if (!workspace.reviewRoute) return;
    setDrawerOpen(true);
    setDrawerView('questions');
    if (workspace.reviewRoute.id) setQuestionRequest({ id: workspace.reviewRoute.id });
  }, [workspace.reviewRoute]);
  useEffect(() => {
    if (!active.flowStep) return;
    const groups = highlightFor(active.flowStep.id, pack).nodes.flatMap(id => revealElement(pack.graph, id).groups);
    setExpanded(previous => groups.every(id => previous.includes(id)) ? previous : [...new Set([...previous, ...groups])]);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    if (!active.node) { setSelected(null); setReveal(undefined); return; }
    const { groups, selection } = revealElement(pack.graph, active.id);
    setExpanded(previous => groups.every(id => previous.includes(id)) ? previous : [...new Set([...previous, ...groups])]);
    setSelected(selection);
    setReveal({ id: selection });
  }, [active]);
  // Open the containers the element sits in, so its card, drawer, and Mocks view are the element's own.
  const showElement = (id: string) => {
    if (active) go(id);
    const { groups, selection } = revealElement(pack.graph, id);
    if (groups.some(id => !expanded.includes(id))) changeExpanded([...new Set([...expanded, ...groups])]);
    setSelected(selection);
    setReveal({ id: selection });
    setDrawerOpen(true);
  };
  const openMock = (link: MockLink) => { showElement(link.nodeId); setMockLink(link); setDrawerView('mocks'); };
  useBlockerNavigation(blocker => {
    if (blocker.kind === 'variant') { openMock({ nodeId: blocker.targetId, path: blocker.mock }); return; }
    showElement(blocker.targetId);
    if (blocker.kind === 'question' && review?.answerable.includes(blocker.nodeId)) setQuestionRequest({ id: blocker.nodeId });
    else setDrawerView('details');
  });

  const controls = <div className="row review-controls">
          {liveComments ? (
            <div className="actions">
              <span className="hint" role="status" tabIndex={0} data-tooltip={`Comments apply to version ${pack.packVersion.slice(-8)} of this design.`}>
                {active && syncState?.status === 'Saved' && <Check size={14} aria-hidden="true" />}
                {syncState?.status ?? 'Saving'}
              </span>
              {syncState?.status === 'Not synced' && <button type="button" className="btn" onClick={retry}>Retry</button>}
              <DesignApproval compact onReview={() => openQuestions.length ? onQuestion(openQuestions[0].id) : openReview('questions')} />
              {handoffPrompt && flush && <ReviewHandoff prompt={handoffPrompt} flush={flush} />}
            </div>
          ) : <span className="hint">Comments stay in this browser. Approval is not recorded.</span>}
        </div>;
  const measure = <MeasureDiagram diagram={projection} stops={stops} zoom={zoom} commentCounts={commentCounts} onMeasured={onMeasured} />;
  const notices = <>
        {liveComments && syncState?.error && <div className="layout-error" role="alert">{syncState.error}</div>}
        {liveError && <div className="layout-error" role="alert">The map has a problem, so this page stopped updating: {liveError}</div>}
      </>;
  const canvas = <div className="systemCanvas">
        {layoutError && <div className="layout-error" role="alert">{layoutError}</div>}
        <ReactFlowProvider>
          <Diagram
            highlight={preview ? null : highlight}
            reveal={preview ? undefined : reveal}
            focusId={preview?.selection}
            diagram={shown}
            tracing={Boolean(trace)}
            phase={workspace.phase}
            setPhase={active ? workspace.setPhase : undefined}
            inline={!!workspace.preview || !workspace.fullScreen}
            orientation={orientation}
            layoutKey={layoutKey}
            anchor={viewportAnchor.current}
            expanded={expanded}
            setExpanded={changeExpanded}
            zoom={zoom}
            contentZoom={layoutZoom}
            setZoom={value => {
              if (value === zoom) return;
              generation.current += 1;
              previousLayout.current = null;
              viewportAnchor.current = null;
              setZoom(value);
            }}
            selected={preview?.selection ?? selected}
            onSelect={select}
            onAnnotate={id => {
              select(id);
              setDrawerOpen(true);
              setCommentScope(commentScopeForSelection(id, diagram));
              setDrawerView('comments');
              setFocusKey(focusKey + 1);
            }}
            onQuestions={id => { if (id || !active) select(id); setQuestionScope(questionScopeForSelection(id)); setDrawerOpen(true); setDrawerView('questions'); }}
            commentCounts={commentCounts}
          />
        </ReactFlowProvider>
      </div>;
  const drawer = <Drawer
        contextTitle={contextTitle} contextId={active.id}
        open={drawerOpen}
        setOpen={setDrawerOpen}
        view={drawerView}
        mockLink={mockLink}
        onOpenMock={openMock}
        setView={setDrawerView}
        commentScope={commentScope}
        setCommentScope={setCommentScope}
        questionScope={questionScope}
        setQuestionScope={setQuestionScope}
        selected={context}
        diagram={diagram}
        focusKey={focusKey}
        annotations={annotations}
        setAnnotations={setAnnotations}
        onEdit={editComment}
        onShowComment={postedComments.show}
        questionRequest={questionRequest}
        onSelect={id => {
          setDrawerView('details');
          if (id?.startsWith('step:')) go(`flow:${id.slice(5)}`);
          else if (id?.startsWith('task:')) go(id.slice(5));
          else if (id?.startsWith('item:')) showElement(id.slice(5));
          else if (id === 'group:design:root') setSelected(null);
          else if (id?.startsWith('edge:')) setSelected(id);
          else setSelected(reconcileSelection(id, diagram, pack.graph));
          setDrawerOpen(true);
        }}
        onComment={addComment}
        onOpenGroup={groupId => {
          setSelected(null);
          changeExpanded([...expanded, groupId], `group:${groupId}`);
        }}
      />;
  const shell = `app shell${workspace.fullScreen ? ' fullScreen' : workspace.navigation ? ' visible' : ''}${drawerOpen ? ' reviewing' : ''}`;
  return (
    <div className={shell}>
      <AppTooltipLayer />
      <HashLinkContext.Provider value={DocLink}>
        <div className="systemCanvas measuring">{measure}</div>
        <Workspace state={workspace} controls={controls} notices={notices} canvas={canvas} drawer={drawer}
          reviewOpen={drawerOpen} setReviewOpen={setDrawerOpen} openReview={openReview} onQuestion={onQuestion}
          answerText={review?.answerText} openQuestions={openQuestions} commentCount={annotations.length} />
      </HashLinkContext.Provider>
      {postedComments.content}
      {draft && (
        <div ref={popover} className="popover" role="dialog" aria-label="Comment on selection">
          <blockquote>{draft.selectedText}</blockquote>
          <CommentEditor
            focusKey={1}
            onCancel={dismissDraft}
            onSave={comment => {
              addComment(draft.target, comment, draft.selectedText, draft.selectedText ? captureQuoteAnchor(draft.range, draft.target, draft.selectedText) ?? null : undefined);
              dismissDraft();
            }}
          />
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {'workspace' in pack && pack.workspace === 'maps' ? <MapWorkspace /> : <DesignApprovalProvider><App /></DesignApprovalProvider>}
  </StrictMode>
);
