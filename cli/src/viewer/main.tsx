import { StrictMode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './viewer.css';
import { ChevronsLeft, ChevronsRight, PanelLeftOpen, PanelRightOpen } from 'lucide-react';
import { buildDiagram, type Diagram as DiagramModel, initialExpandedGroups, projectDiagram, reconcileSelection, revealElement, type MeasuredGeometry } from './alignment-graph.js';
import { Diagram, MeasureDiagram, type ViewportAnchor, type Zoom } from './diagram.js';
import { CommentEditor } from './comment-editor.js';
import { commentScopeForSelection } from './comments.js';
import { commentPosition } from './comment-position.js';
import { bindTextSelection } from './text-selection.js';
import { captureQuoteAnchor } from './quote-anchors.js';
import { usePostedComments } from './posted-comments.js';
import { AppTooltipLayer } from './tooltip.js';
import { ReviewHandoff } from './review-handoff.js';
import { useQuestionCounts, type AnswerDraft } from './design-questions.js';
import { useMockCaptures, type MockLink } from './mocks-modal.js';
import { DesignApproval, DesignApprovalProvider, useBlockerNavigation, useDesignReview } from './design-approval.js';
import { HashLinkContext } from './sidebar-markdown.js';
import { TABS, formatRoute, highlightFor, parseRoute, projectHighlight, routeForSelection, splitForDrag, splitForKey, type Route, type Tab } from './doc-model.js';
import { Architecture, DocLink, FocusBar, Overview, Plan, Review, Workflow } from './doc-views.js';
import { type Annotation, type Draft, annotationId, diagramId, pack, liveComments, handoffPrompt, followLiveUpdates, usePackRevision, useReviewAnnotations } from './pack.js';

const orientation = pack.viewState.orientation ?? 'top-to-bottom';
const TAB_LABELS: Record<Tab, string> = { overview: 'Overview', architecture: 'Architecture', workflow: 'Workflow', plan: 'Plan', review: 'Review' };
const SPLIT_KEY = 'acstack-design-doc:split';
const navigate = (route: Route) => { location.hash = formatRoute(route); };
const typing = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable="true"], dialog'));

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

/** The route follows the URL hash, so back, forward, and shared links land on the same view. */
function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash, pack));
  useEffect(() => {
    const follow = () => {
      const next = parseRoute(location.hash, pack);
      // A prose link names only an id; rewrite it to the canonical route without a second history entry.
      if (location.hash && location.hash !== formatRoute(next)) history.replaceState(null, '', formatRoute(next));
      setRoute(previous => previous.tab === next.tab && previous.id === next.id ? previous : next);
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return route;
}

/** The reading pane's share of the body, from 0 (all canvas) to 1 (all pane), kept across reloads. */
function useSplit(): [number, (value: number) => void] {
  const [split, setSplit] = useState(() => {
    try { const saved = Number(localStorage.getItem(SPLIT_KEY)); return localStorage.getItem(SPLIT_KEY) !== null && saved >= 0 && saved <= 1 ? saved : 0.5; } catch { return 0.5; }
  });
  useEffect(() => { try { localStorage.setItem(SPLIT_KEY, String(split)); } catch { /* Storage can be off; the split then lasts for the session. */ } }, [split]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.ctrlKey || !event.shiftKey || event.metaKey || event.altKey || typing(event.target) || splitForKey(event.key, 0.5) === undefined) return;
      event.preventDefault();
      setSplit(current => splitForKey(event.key, current) ?? current);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return [split, setSplit];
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

function Tabs({ route, needsInput }: { route: Route; needsInput: number }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Ctrl+←/→ moves between tabs from anywhere; Ctrl+Shift+←/→ is the split.
    const onKey = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step || event.defaultPrevented || !event.ctrlKey || event.shiftKey || event.metaKey || event.altKey || typing(event.target)) return;
      event.preventDefault();
      navigate({ tab: TABS[(TABS.indexOf(route.tab) + step + TABS.length) % TABS.length] });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [route.tab]);
  return <div ref={list} className="doc-tabs" role="tablist" aria-label="Design document views" onKeyDown={event => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : step ? (TABS.indexOf(route.tab) + step + TABS.length) % TABS.length : -1;
    // Shift, Alt, and Meta chords belong to other shortcuts, such as Ctrl+Shift+arrows resizing the split.
    if (index === -1 || event.shiftKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    navigate({ tab: TABS[index] });
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
  }}>
    {TABS.map(tab => <a key={tab} id={`tab-${tab}`} role="tab" href={formatRoute({ tab })} aria-selected={route.tab === tab} aria-controls="doc-pane" tabIndex={route.tab === tab ? 0 : -1}>
      {TAB_LABELS[tab]}
      {tab === 'review' && needsInput > 0 && <span className="tab-count" aria-label={`${needsInput} ${needsInput === 1 ? 'question needs' : 'questions need'} input`}>{needsInput}</span>}
    </a>)}
  </div>;
}

function App() {
  // A rebuilt pack re-renders the app in place, so tab, split, selection, viewport, drafts, and modals all stay.
  const packRevision = usePackRevision();
  const route = useRoute();
  const [split, setSplit] = useSplit();
  const hovered = useHoveredLink();
  const review = useDesignReview();
  useMockCaptures();
  const [liveError, setLiveError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(() => initialExpandedGroups(pack));
  const [zoom, setZoom] = useState<Zoom>(pack.viewState.semanticZoom === 'technical' ? 'technical' : 'business');
  const [selected, setSelected] = useState<string | null>(null);
  const [inView, setInView] = useState<string>();
  const [commentScope, setCommentScope] = useState('all');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, AnswerDraft>>({});
  const setAnswerDraft = (id: string, draft?: AnswerDraft) => setAnswerDrafts(previous => {
    const next = { ...previous };
    if (draft === undefined) delete next[id]; else next[id] = draft;
    return next;
  });
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const setCommentDraft = (key: string, text?: string) => setCommentDrafts(previous => {
    const next = { ...previous };
    if (text === undefined) delete next[key]; else next[key] = text;
    return next;
  });
  const { annotations, setAnnotations, syncState, retry, flush } = useReviewAnnotations();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [diagram, setDiagram] = useState<DiagramModel>({ nodes: [], edges: [], nodeToVisible: {} });
  const [layoutKey, setLayoutKey] = useState('');
  const [layoutZoom, setLayoutZoom] = useState(zoom);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const requestedKey = `${[...expanded].sort().join('|')}:${zoom}`;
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
  const projection = useMemo(() => projectDiagram(pack.graph, expanded), [expanded, packRevision]);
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
  // Keep the comment inside the body area, which holds both the reading pane and the canvas.
  useLayoutEffect(() => {
    const element = popover.current;
    const body = element?.closest('.app')?.querySelector<HTMLElement>('.doc-body');
    if (!draft || !element || !body) return;
    const range = draft.range;
    const position = () => {
      const anchor = range?.startContainer.isConnected ? range.getBoundingClientRect() : draft.anchor;
      const viewport = { width: innerWidth, height: innerHeight };
      const bounds = commentPosition(anchor, body.getBoundingClientRect(), element.getBoundingClientRect(), viewport);
      element.style.maxWidth = `${bounds.maxWidth}px`;
      element.style.maxHeight = `${bounds.maxHeight}px`;
      const placed = commentPosition(anchor, body.getBoundingClientRect(), element.getBoundingClientRect(), viewport);
      element.style.left = `${placed.left}px`;
      element.style.top = `${placed.top}px`;
      element.style.visibility = 'visible';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(body);
    observer.observe(element);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', position, true);
    };
  }, [draft]);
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
    void buildDiagram(pack.graph, expanded, measurement.geometry, previous, orientation).then(next => {
      if (request !== generation.current) return;
      previousLayout.current = null;
      acceptedLayout.current = next;
      setDiagram(next);
      setLayoutKey(requestedKey);
      setLayoutZoom(zoom);
      setSelected(previous => reconcileSelection(previous, next, pack.graph));
      setLayoutError(null);
    }).catch((error: unknown) => {
      if (request === generation.current) setLayoutError(error instanceof Error ? error.message : String(error));
    });
    return () => { generation.current += 1; };
  }, [expanded, measurement, requestedKey, zoom, commentCounts, questionCounts, packRevision]);
  useEffect(() => liveComments ? followLiveUpdates(setLiveError) : undefined, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !(event.target as Element | null)?.closest?.('[data-review-handoff]') && !event.defaultPrevented && !(event.target instanceof HTMLTextAreaElement) && setSelected(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Highlight priority: the link under the pointer, then a card the reviewer picked, then what the tab is showing.
  const routeTarget = route.tab === 'architecture' ? inView ?? route.id : route.id;
  const highlight = useMemo(() => {
    const id = hovered ?? (selected ? undefined : routeTarget);
    return id ? projectHighlight(highlightFor(id, pack), diagram) : null;
  }, [hovered, selected, routeTarget, diagram, packRevision]);
  // A route names something to look at, so open the containers hiding its cards. Hover and scrolling never reshape the diagram.
  useEffect(() => {
    if (!route.id || route.tab === 'review') return;
    const groups = highlightFor(route.id, pack).nodes.flatMap(id => revealElement(pack.graph, id).groups);
    if (groups.some(id => !expanded.includes(id))) changeExpanded([...new Set([...expanded, ...groups])]);
  }, [route.tab, route.id]);
  // Bring the routed section, step, or item to the top of the reading pane.
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!route.id || route.tab === 'review') { if (!route.id) pane.current?.scrollTo?.({ top: 0 }); return; }
    const target = pane.current?.querySelector<HTMLElement>(`[data-doc-id="${CSS.escape(route.id)}"]`);
    target?.scrollIntoView?.({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [route.tab, route.id]);
  useEffect(() => { setSelected(null); }, [route.tab]);

  const addComment = (target: Annotation['target'], comment: string, selectedText?: string, quoteAnchor?: Annotation['quoteAnchor']) => {
    setAnnotations([...annotations, { id: annotationId(), packVersion: pack.packVersion, target, selectedText, quoteAnchor, comment, time: new Date().toISOString() }]);
  };
  // In Architecture a card opens its section; elsewhere it stays selected so the tab can show its relations.
  const select = (id: string | null) => {
    const target = reconcileSelection(id, diagram, pack.graph);
    if (target && route.tab === 'architecture') { setSelected(null); navigate(routeForSelection(target, pack)); return; }
    setSelected(target);
  };
  const focusElement = selected ? routeForSelection(selected, pack).id : undefined;
  const [reveal, setReveal] = useState<{ id: string }>();
  const [mockLink, setMockLink] = useState<MockLink>();
  const showElement = (id: string) => {
    const { groups, selection } = revealElement(pack.graph, id);
    if (groups.some(id => !expanded.includes(id))) changeExpanded([...new Set([...expanded, ...groups])]);
    setReveal({ id: selection });
    navigate({ tab: 'architecture', id });
  };
  useBlockerNavigation(blocker => {
    if (blocker.kind === 'variant') { setMockLink({ nodeId: blocker.targetId, path: blocker.mock }); showElement(blocker.targetId); return; }
    if (blocker.kind === 'question' && review?.answerable.includes(blocker.nodeId)) navigate({ tab: 'review', id: blocker.nodeId });
    else showElement(blocker.targetId);
  });
  // A quoted comment shows on its source text, so open the tab holding that text first.
  const [commentReveal, setCommentReveal] = useState<{ annotation: Annotation; keyboard: boolean }>();
  useEffect(() => {
    if (!commentReveal) return;
    const anchor = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (anchor) postedComments.show(commentReveal.annotation, anchor, commentReveal.keyboard);
    setCommentReveal(undefined);
  }, [commentReveal, postedComments.show]);
  const showComment = (annotation: Annotation, element: HTMLElement, keyboard: boolean) => {
    if (annotation.mock) { setMockLink({ nodeId: annotation.target.id, path: annotation.mock.path, variant: annotation.mock.variant, comment: annotation.id }); navigate({ tab: 'architecture', id: annotation.target.id }); return; }
    if (!annotation.selectedText) { postedComments.show(annotation, element, keyboard); return; }
    navigate(routeForSelection(diagramId(annotation.target), pack));
    setCommentReveal({ annotation, keyboard });
  };
  const openQuestions = (pack.designDocument?.questions ?? []).filter(question => !(review ? review.answered.includes(question.id) : question.answer !== undefined)).length;
  const share = split;
  // Review holds the composer and questions, so a canvas action that opens it also opens a hidden pane.
  const openReview = () => { if (split === 0) setSplit(0.5); navigate({ tab: 'review' }); };
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);

  let view: ReactNode;
  if (route.tab === 'overview') view = <Overview />;
  else if (route.tab === 'architecture') view = <Architecture diagram={diagram} onInView={setInView} drafts={answerDrafts} onDraft={setAnswerDraft} mockLink={mockLink} annotations={annotations} setAnnotations={setAnnotations} />;
  else if (route.tab === 'workflow') view = <Workflow route={route} focus={focusElement} />;
  else if (route.tab === 'plan') view = <Plan route={route} focus={focusElement} />;
  else view = <Review route={route} diagram={diagram} drafts={answerDrafts} onDraft={setAnswerDraft} annotations={annotations} setAnnotations={setAnnotations} onEdit={editComment} onShowComment={showComment} onComment={addComment} onSelect={id => navigate(routeForSelection(id, pack))} commentScope={commentScope} setCommentScope={setCommentScope} focusKey={focusKey} commentDrafts={commentDrafts} onCommentDraft={setCommentDraft} />;

  return (
    <HashLinkContext.Provider value={DocLink}>
    <div className="app">
      <AppTooltipLayer />
      <header className="masthead">
        <h1>{pack.designDocument?.name ?? pack.source.map.id}</h1>
        <Tabs route={route} needsInput={openQuestions} />
        <div className="row review-controls">
          <div className="row split-control" role="group" aria-label="Layout">
            <button type="button" className="icon-btn" aria-label="More document" data-tooltip="More document (Ctrl+Shift+→)" disabled={split >= 1} onClick={() => setSplit(splitForKey('ArrowRight', split) ?? split)}><ChevronsRight size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-btn" aria-label="More diagram" data-tooltip="More diagram (Ctrl+Shift+←)" disabled={split <= 0} onClick={() => setSplit(splitForKey('ArrowLeft', split) ?? split)}><ChevronsLeft size={16} aria-hidden="true" /></button>
          </div>
          {liveComments ? (
            <div className="actions">
              <span className="hint" role="status" tabIndex={0} data-tooltip={`Comments apply to version ${pack.packVersion.slice(-8)} of this design.`}>{syncState?.status ?? 'Saving'}</span>
              {syncState?.status === 'Not synced' && <button type="button" className="btn" onClick={retry}>Retry</button>}
              <DesignApproval compact />
              {handoffPrompt && flush && <ReviewHandoff prompt={handoffPrompt} flush={flush} />}
            </div>
          ) : (
            <span className="hint">Comments stay in this browser. Approval is not recorded.</span>
          )}
        </div>
      </header>
      <div ref={body} className="doc-body" style={{ '--pane': share } as React.CSSProperties}>
        {share === 0 && <button type="button" className="edge-strip" aria-label="Show document" data-tooltip="Show document ([)" onClick={() => setSplit(0.5)}><PanelLeftOpen size={16} aria-hidden="true" /></button>}
        <div ref={pane} id="doc-pane" className="pane" role="tabpanel" aria-labelledby={`tab-${route.tab}`} hidden={share === 0} tabIndex={-1}>
          {selected && route.tab !== 'architecture' && focusElement && <FocusBar focus={focusElement} onClear={() => setSelected(null)} />}
          {view}
        </div>
        {share > 0 && share < 1 && <div
          className="divider" role="separator" aria-orientation="vertical" aria-label="Document and diagram split" aria-controls="doc-pane"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-valuetext={`Document ${Math.round(share * 100)} percent`} tabIndex={0}
          onKeyDown={event => {
            const next = splitForKey(event.key, split);
            if (next === undefined) return;
            event.preventDefault();
            setSplit(next);
          }}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = event.pointerId;
          }}
          onPointerMove={event => {
            const rect = body.current?.getBoundingClientRect();
            if (drag.current !== event.pointerId || !rect) return;
            setSplit(splitForDrag(event.clientX, rect.left, rect.width));
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}
        />}
        <main className="canvas" hidden={share === 1} aria-label="Diagram">
          <MeasureDiagram diagram={projection} zoom={zoom} commentCounts={commentCounts} onMeasured={onMeasured} />
          {layoutError && <div className="layout-error" role="alert" data-tooltip={layoutError}>This view could not be drawn, so the previous layout stays.</div>}
          {liveComments && syncState?.error && <div className="layout-error" role="alert">{syncState.error}</div>}
          {liveError && <div className="layout-error" role="alert">The map has a problem, so this page stopped updating: {liveError}</div>}
          <ReactFlowProvider>
            <Diagram
              reveal={reveal}
              highlight={highlight}
              diagram={diagram}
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
              selected={selected}
              onSelect={select}
              onAnnotate={id => { setCommentScope(commentScopeForSelection(id, diagram)); openReview(); setFocusKey(focusKey + 1); }}
              onQuestions={openReview}
              commentCounts={commentCounts}
            />
          </ReactFlowProvider>
        </main>
        {share === 1 && <button type="button" className="edge-strip right" aria-label="Show diagram" data-tooltip="Show diagram (])" onClick={() => setSplit(0.5)}><PanelRightOpen size={16} aria-hidden="true" /></button>}
      </div>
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
    </HashLinkContext.Provider>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <DesignApprovalProvider><App /></DesignApprovalProvider>
  </StrictMode>
);
