import { useEffect, useId, useRef, useState } from 'react';
import type { MapQuestion } from '../lib/alignment-packs.js';
import { Check, ChevronRight, ListTodo, Maximize2, MessageSquare, PanelRightClose, PanelRightOpen, Plus } from 'lucide-react';
import { revealHighlights } from './markdown-highlights.js';
import { SidebarMarkdown } from './sidebar-markdown.js';
import { reconcileSelection, type Diagram } from './alignment-graph.js';
import { type Annotation, diagramId, labelOf, pack, targetLabel } from './pack.js';
import { findStep } from './doc-model.js';
import { GoalDetail, StepDetail } from './doc-views.js';
import { DesignApproval, ElementLock, useDesignReview } from './design-approval.js';
import { DesignQuestions, type AnswerDraft } from './design-questions.js';
import { questionScopeForSelection, questionsForScope } from './question-targets.js';
import { ElementMetadata, ProgressList } from './element-metadata.js';
import { CommentEditor } from './comment-editor.js';
import { Comments, ReviewScope, commentContext, commentScopeForSelection, commentScopeOptions, folded, reviewScopeOptions, scopeContext, scopeLabel, type CommentScope, type ShowComment } from './comments.js';
import { DESIGN_ROOT_GROUP } from '../lib/alignment-review-protocol.js';
import { MocksTab, mocksFor, useMockCaptures, type MockLink } from './mocks-modal.js';

export const drawerWidthLimit = (viewportWidth: number) => Math.max(280, Math.min(720, viewportWidth - 320));
export const clampDrawerWidth = (width: number, viewportWidth: number) => Math.max(280, Math.min(width, drawerWidthLimit(viewportWidth)));
export function drawerWidthForKey(key: string, width: number, viewportWidth: number): number | undefined {
  if (key === 'Home') return 280;
  if (key === 'End') return drawerWidthLimit(viewportWidth);
  if (key === 'ArrowLeft') return clampDrawerWidth(width + 20, viewportWidth);
  if (key === 'ArrowRight') return clampDrawerWidth(width - 20, viewportWidth);
  return undefined;
}

export function Details({
  selected,
  diagram,
  onSelect,
  onOpenGroup,
  highlightQuestion,
  onQuestion,
  onInspect,
  expanded = false,
  openQuestions = pack.designDocument?.questions ?? [],
}: {
  onInspect?: (selected: string) => void;
  expanded?: boolean;
  openQuestions?: MapQuestion[];
  highlightQuestion?: MapQuestion;
  onQuestion?: (id: string) => void;
  selected: string;
  diagram: Diagram;
  onSelect: (id: string) => void;
  onOpenGroup: (groupId: string) => void;
}) {
  const questions = highlightQuestion && !openQuestions.some(question => question.id === highlightQuestion.id) ? [...openQuestions, highlightQuestion] : openQuestions;
  let [kind, refId] = [selected.slice(0, selected.indexOf(':')), selected.slice(selected.indexOf(':') + 1)];
  const owner = kind === 'group' ? pack.graph.groups.find(group => group.id === refId)?.ownerNodeId : undefined;
  if (owner) { kind = 'item'; refId = owner; }

  if (kind === 'step' || kind === 'task') {
    const step = kind === 'step' ? findStep(pack, refId)?.step : undefined;
    const goal = kind === 'task' ? pack.designDocument?.goals?.find(item => item.id === refId) : undefined;
    const summary = kind === 'task' && (goal?.summary ?? pack.designDocument?.plan?.find(item => item.id === refId)?.summary);
    return <section className="section">
      <h2>{targetLabel({ type: kind, id: refId })}</h2>
      {summary && <p data-annotate-type="task" data-annotate-id={refId}>{summary}</p>}
      {goal && <GoalDetail goal={goal} />}
      {step && <StepDetail step={step} />}
    </section>;
  }
  if (kind === 'edge') {
    const childIds = diagram.edges.find(edge => edge.childEdgeIds.includes(refId))?.childEdgeIds ?? [refId];
    const links = pack.graph.edges.filter(edge => childIds.includes(edge.id));
    return (
      <section className="section">
        <p className="kicker">Relationship</p>
        <h2>{links.length > 1 ? `${links.length} relationships` : links[0]?.label}</h2>
        {links.map(edge => (
          <div key={edge.id} className="link-card" data-annotate-type="edge" data-annotate-id={edge.id}>
            <dl className="link-endpoints">
              <dt>From:</dt>
              <dd><button type="button" className="relationship-link" onClick={() => onSelect(`item:${edge.fromNodeId}`)}><span>{labelOf(edge.fromNodeId)}</span><ChevronRight size={16} aria-hidden="true" /></button></dd>
              <dt>To:</dt>
              <dd><button type="button" className="relationship-link" onClick={() => onSelect(`item:${edge.toNodeId}`)}><span>{labelOf(edge.toNodeId)}</span><ChevronRight size={16} aria-hidden="true" /></button></dd>
            </dl>
            {edge.direction === 'bidirectional' && <p className="muted">Bidirectional</p>}
            {links.length > 1 && <p className="muted">{edge.label}</p>}
          </div>
        ))}
      </section>
    );
  }
  if (kind === 'group') {
    const group = pack.graph.groups.find(item => item.id === refId);
    if (!group) return null;
    return (
      <section className="section">
        <p className="kicker">Group</p>
        <h2>{group.label}</h2>
        <p className="muted" data-annotate-type="group" data-annotate-id={group.id}>
          {group.summary}
        </p>
        <button type="button" className="btn" onClick={() => onOpenGroup(group.id)}>
          Open group
        </button>
      </section>
    );
  }
  const node = pack.graph.nodes.find(item => item.id === refId);
  if (!node) return null;
  const links = pack.graph.edges.filter(edge => edge.fromNodeId === node.id || edge.toNodeId === node.id);
  const sources = pack.source.references.filter(ref => node.sourceRefs.includes(ref.id));
  const highlights = questions.flatMap(question => (question.highlights ?? []).filter(highlight => highlight.element === node.id).map(highlight => ({ ...highlight, questionId: question.id })));
  const linkedQuestions = openQuestions.filter(question => highlights.some(highlight => highlight.questionId === question.id));
  return (
    <section className="section">
      <h2>{node.label}</h2>
      <ElementMetadata kind={node.elementKind} channels={node.channels} progress={node.progress} change={node.change} />
      <ElementLock id={node.id} locked={node.locked} />
      <p data-annotate-type="node" data-annotate-id={node.id}>
        {node.summary}
      </p>
      <ProgressList progress={node.progress} />
      {(node.technicalLabel || node.technicalSummary) && (
        // Collapsed by default: the business definition above is what most reviewers need.
        <details className="technical" open={expanded || undefined}>
          <summary>
            <ChevronRight size={14} strokeWidth={2.25} className="chevron" aria-hidden="true" />
            <span>{Boolean(pack.designDocument) ? 'Design detail and concerns' : 'Technical definition'}</span>
            {onInspect && <button type="button" className="icon-btn detail-popout" aria-label="Open details in modal" aria-haspopup="dialog" data-tooltip="Open details in modal" onClick={event => { event.preventDefault(); event.stopPropagation(); onInspect(selected); }}><Maximize2 size={16} aria-hidden="true" /></button>}
          </summary>
          {node.technicalLabel && <p className="technical-title">{node.technicalLabel}</p>}
          {node.technicalSummary && (
            <div className="markdown" data-annotate-type="node" data-annotate-id={node.id}>
              <SidebarMarkdown hideImages={Boolean(pack.designDocument)} foldHeadings={Boolean(pack.designDocument)} highlights={highlights} navigation={onQuestion && linkedQuestions.length ? { questions: linkedQuestions, onQuestion } : null}>{node.technicalSummary}</SidebarMarkdown>
            </div>
          )}
        </details>
      )}
      <dl className="facts">
        {links.length > 0 && <dt>Relationships</dt>}
        {links.map(edge => {
          const outgoing = edge.fromNodeId === node.id;
          const other = outgoing ? edge.toNodeId : edge.fromNodeId;
          return (
            <dd key={edge.id}>
              <button type="button" className="relationship-link" onClick={() => onSelect(`edge:${edge.id}`)} data-tooltip={edge.summary}>
                <span><span className="relationship-label">{edge.label}</span><span className="relationship-endpoint">{edge.direction === 'bidirectional' ? `Both ways ↔ ${labelOf(other)}` : outgoing ? `To → ${labelOf(other)}` : `From ← ${labelOf(other)}`}</span></span><ChevronRight size={16} aria-hidden="true" />
              </button>
            </dd>
          );
        })}
        {sources.length > 0 && <dt>Source</dt>}
        {sources.map(ref => (
          <dd key={ref.id}>
            {ref.uri}
          </dd>
        ))}
      </dl>
    </section>
  );
}

type DetailInspection = { selected: string; question?: MapQuestion };

function TargetDetailsDialog({ inspection, diagram, onClose, onQuestion, openQuestions }: { inspection: DetailInspection; diagram: Diagram; onClose: () => void; onQuestion: (id: string) => void; openQuestions: MapQuestion[] }) {
  const { question } = inspection;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [selected, setSelected] = useState(inspection.selected);
  const [missingHighlight, setMissingHighlight] = useState(false);
  const highlights = question?.highlights ?? [];
  const context = [...new Set(highlights.map(highlight => highlight.element))].filter(id => selected !== `item:${id}`);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    if (!question?.highlights?.length) return;
    setMissingHighlight(!revealHighlights(modal, question.id));
  }, [question, selected]);
  return (
    <dialog ref={dialog} className="modal target-details-modal" aria-labelledby={titleId} onClose={onClose}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onMouseUp={event => event.stopPropagation()}>
      <header className="target-details-head">
        <div><h2 id={titleId}>Target details</h2>{highlights.length > 0 && <p className="hint">Highlighted passages relate to this question.</p>}</div>
        <button type="button" className="btn" aria-label="Close target details" autoFocus onClick={() => dialog.current?.close()}>Close</button>
      </header>
      <div className="target-details-body">
        {missingHighlight && <p role="status">These ranges contain no rendered text. Check the question's Markdown positions.</p>}
        <Details selected={selected} diagram={diagram} expanded openQuestions={openQuestions} highlightQuestion={question} onQuestion={onQuestion} onSelect={setSelected} onOpenGroup={id => setSelected(`group:${id}`)} />
        {context.length > 0 && <h3>Question context</h3>}
        {context.map(id => <Details key={id} selected={`item:${id}`} diagram={diagram} expanded openQuestions={openQuestions} highlightQuestion={question} onQuestion={onQuestion} onSelect={setSelected} onOpenGroup={id => setSelected(`group:${id}`)} />)}
      </div>
    </dialog>
  );
}

export function DocumentOverview() {
  const document = pack.designDocument;
  if (!document) return null;
  return (
    <section className="section">
      <div className="section document-overview" data-annotate-type="group" data-annotate-id={DESIGN_ROOT_GROUP}>
        <h2>{document.name}</h2>
        <p>{document.summary}</p>
        {document.detail && <div className="markdown"><SidebarMarkdown hideImages foldHeadings>{document.detail}</SidebarMarkdown></div>}
      </div>
      <DesignApproval />
      <p className="muted">Select a component or relationship to inspect its responsibilities and concerns.</p>
    </section>
  );
}

export type DrawerView = 'details' | 'comments' | 'questions' | 'mocks';
export const mockScopeForSelection = (selected: string | null, diagram: Diagram): string => {
  if (!selected || selected === `group:${DESIGN_ROOT_GROUP}`) return 'all';
  if (folded(selected, diagram)) return `selection:${selected}`;
  const node = selected.startsWith('item:') ? selected.slice(5) : selected.startsWith('group:') ? pack.graph.groups.find(group => group.id === selected.slice(6))?.ownerNodeId : undefined;
  return node ? `item:${node}` : 'all';
};

export function Drawer({
  open,
  setOpen,
  view,
  setView,
  commentScope,
  setCommentScope,
  questionScope,
  setQuestionScope,
  selected,
  diagram,
  focusKey,
  annotations,
  setAnnotations,
  onEdit,
  onShowComment,
  onSelect,
  onComment,
  onOpenGroup,
  mockLink,
  onOpenMock,
  questionRequest,
  contextTitle, contextId,
}: {
  /** Workflow and code pages have no server-side annotation target of their own. */
  contextTitle?: string; contextId?: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  view: DrawerView;
  setView: (view: DrawerView) => void;
  commentScope: CommentScope;
  setCommentScope: (scope: CommentScope) => void;
  questionScope: string;
  setQuestionScope: (scope: string) => void;
  selected: string | null;
  diagram: Diagram;
  focusKey: number;
  annotations: Annotation[];
  setAnnotations: (annotations: Annotation[]) => void;
  onEdit: (id: string, comment: string) => void;
  onShowComment?: ShowComment;
  // Quoted comments reveal the real element even when its graph ancestors are collapsed.
  onSelect: (id: string | null, reveal?: boolean) => void;
  onComment: (target: Annotation['target'], comment: string) => void;
  onOpenGroup: (groupId: string) => void;
  // Opens the Mocks modal on one mock and variant; the caller also selects the element and shows the Mocks view.
  mockLink?: MockLink;
  // Opens a comment's mock in the Mocks modal; the app owns selection and the drawer view.
  onOpenMock?: (link: MockLink) => void;
  /** A request from outside the drawer, such as an approval blocker, to open and focus one question. */
  questionRequest?: { id: string };
}) {
  const review = useDesignReview();
  useMockCaptures();
  const authoredQuestions = pack.designDocument?.questions ?? [];
  const openQuestions = authoredQuestions.filter(question => !(review ? review.answered.includes(question.id) : question.answer !== undefined));
  const scopedQuestions = questionsForScope(authoredQuestions, questionScope, diagram, pack.graph);
  const questionOptions = reviewScopeOptions([...authoredQuestions, ...annotations].map(item => item.target));
  const questionTarget = questionScope.startsWith('selection:') ? questionScope.slice(10) : questionScope;
  const questionContext = questionScope === 'all' ? null : commentContext(questionTarget, diagram);
  const questionLabel = questionContext ? scopeLabel(questionContext.target) : 'All targets';
  const needsInput = openQuestions.length;
  // The tab strip scrolls when its tabs outgrow the drawer; fades mark the hidden side.
  const tabStrip = useRef<HTMLDivElement>(null);
  const [tabFade, setTabFade] = useState({ start: false, end: false });
  const measureTabs = () => {
    const strip = tabStrip.current;
    if (!strip) return;
    const next = { start: strip.scrollLeft > 1, end: strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1 };
    setTabFade(previous => previous.start === next.start && previous.end === next.end ? previous : next);
  };
  useEffect(() => {
    const strip = tabStrip.current;
    if (!strip || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureTabs);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [open]);
  // Tabs come and go with the selection, so check the fit after every render; the state only changes when it does.
  useEffect(measureTabs);
  useEffect(() => {
    tabStrip.current?.querySelector?.<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [view]);
  const answeredCount = authoredQuestions.length - needsInput;
  const [inspection, setInspection] = useState<DetailInspection | null>(null);
  const [commentReveal, setCommentReveal] = useState<{ annotation: Annotation; element: HTMLElement; keyboard: boolean }>();
  useEffect(() => {
    if (!commentReveal) return;
    // The Comments tab unmounts the prose. Reveal only after Details mounts it again.
    const anchor = tabStrip.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? commentReveal.element;
    onShowComment?.(commentReveal.annotation, anchor, commentReveal.keyboard);
    setCommentReveal(undefined);
  }, [commentReveal, onShowComment]);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, AnswerDraft>>({});
  const setAnswerDraft = (id: string, draft?: AnswerDraft) => setAnswerDrafts(previous => {
    const next = { ...previous };
    if (draft === undefined) delete next[id]; else next[id] = draft;
    return next;
  });
  const [questionFocus, setQuestionFocus] = useState<{ id: string }>();
  const openQuestion = (id: string) => {
    const question = authoredQuestions.find(question => question.id === id);
    if (!question) return;
    setInspection(null); setQuestionScope(diagramId(question.target)); setQuestionFocus({ id }); setView('questions'); setOpen(true);
  };
  useEffect(() => { if (questionRequest) openQuestion(questionRequest.id); }, [questionRequest]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editDrafts, setEditDrafts] = useState<Record<string, string>>({});
  const setEditDraft = (id: string, text: string | undefined) => setEditDrafts(previous => {
    const next = { ...previous };
    if (text === undefined) delete next[id];
    else next[id] = text;
    return next;
  });
  const [width, setWidth] = useState(pack.designDocument ? 350 : 440);
  const [composing, setComposing] = useState<string>();
  const [viewportWidth, setViewportWidth] = useState(() => typeof window === 'undefined' ? 1360 : window.innerWidth);
  const drag = useRef<{ x: number; width: number; pointer: number; handle: HTMLDivElement } | null>(null);
  useEffect(() => {
    const stop = () => {
      const active = drag.current;
      drag.current = null;
      if (active?.handle.hasPointerCapture(active.pointer)) active.handle.releasePointerCapture(active.pointer);
    };
    const resize = () => { stop(); setViewportWidth(window.innerWidth); };
    window.addEventListener('resize', resize);
    return () => { stop(); window.removeEventListener('resize', resize); };
  }, []);
  const visibleWidth = clampDrawerWidth(width, viewportWidth);
  useEffect(() => {
    const shell = tabStrip.current?.closest?.<HTMLElement>('.shell');
    shell?.style.setProperty('--review-width', `${visibleWidth}px`);
    return () => { shell?.style.removeProperty('--review-width'); };
  }, [visibleWidth, open]);
  const queue = view === 'questions';
  const scope = queue ? questionScope : commentScope;
  const context = queue && scope === 'all' ? commentContext(selected, diagram) : scopeContext(scope, diagram);
  const visibleComments = scope === 'all' ? annotations : annotations.filter(annotation => context?.matches(annotation.target));
  const exactScope = context && diagramId(context.target);
  const displayScope = exactScope && questionScope.startsWith('selection:') && [...scopedQuestions, ...visibleComments].every(item => diagramId(item.target) === exactScope) ? exactScope : questionScope;
  const page = context?.target.type === 'group' && context.target.id === DESIGN_ROOT_GROUP ? contextTitle : undefined;
  const draftKey = context ? `${diagramId(context.target)}:${page ? contextId ?? page : ''}` : '';
  const earlierComments = (review?.earlier ?? []).flatMap(entry => entry.annotations.map(annotation => ({ ...annotation, label: entry.label })))
    .filter(annotation => commentScope === 'all' || context?.matches(annotation.target));
  const options = commentScopeOptions(annotations);
  const currentLabel = commentScope !== 'all' && context ? scopeLabel(context.target) : 'All targets';
  // Mocks filter like Comments and Questions: the selected element, or every mock with nothing selected.
  const mockNodes = pack.graph.nodes.filter(node => node.mocks?.length).map(node => node.id);
  const [mockScope, setMockScope] = useState(() => mockScopeForSelection(selected, diagram));
  // One rule for every tab: a filter still on the selection's own scope follows the selection, also when a
  // layout change moves it to a container. A filter the reviewer picked stays.
  const followed = useRef<{ comment: string; question: string; mock: string } | undefined>(undefined);
  useEffect(() => {
    const next = { comment: commentScopeForSelection(selected, diagram, contextTitle), question: questionScopeForSelection(selected), mock: mockScopeForSelection(selected, diagram) };
    const before = followed.current;
    followed.current = next;
    if (!before) return;
    if (commentScope === before.comment) setCommentScope(next.comment);
    if (questionScope === before.question) setQuestionScope(next.question);
    if (mockScope === before.mock) setMockScope(next.mock);
  }, [selected, diagram, contextTitle]);
  const scopedMocks = mockScope === 'all' ? mockNodes : mockScope.startsWith('selection:') ? mockNodes.filter(id => reconcileSelection(`item:${id}`, diagram, pack.graph) === mockScope.slice(10)) : [mockScope.slice(5)];
  const mockCount = scopedMocks.reduce((sum, id) => sum + mocksFor(id).length, 0);
  const mockOptions = reviewScopeOptions(mockNodes.flatMap(id => mocksFor(id).map((): Annotation['target'] => ({ type: 'node', id }))));
  const mockContext = mockScope.startsWith('selection:') ? commentContext(mockScope.slice(10), diagram) : null;
  const mockLabel = mockScope === 'all' ? 'All targets' : mockContext ? scopeLabel(mockContext.target) : scopeLabel({ type: 'node', id: mockScope.slice(5) });
  const openAllComments = () => { setCommentScope('all'); setView('comments'); setOpen(true); };
  if (!open) {
    return (
      <aside className="rail" aria-label="Details panel, collapsed">
        <button type="button" className="icon-btn" data-tooltip="Open details panel" aria-label="Open details panel" onClick={() => { setView('details'); setOpen(true); }}>
          <PanelRightOpen size={18} />
        </button>
        <button type="button" className="icon-btn rail-count" data-tooltip="All comments" aria-label={`All comments (${annotations.length})`} aria-pressed={view === 'comments' && commentScope === 'all'} onClick={openAllComments}>
          <MessageSquare size={18} />
          {annotations.length > 0 && <span className="badge">{annotations.length}</span>}
        </button>
        {pack.designDocument && <button type="button" className="icon-btn rail-count" data-tooltip="Design questions" aria-label={`Questions (${needsInput} ${needsInput === 1 ? 'needs' : 'need'} input)`} onClick={() => { setQuestionScope('all'); setView('questions'); setOpen(true); }}><ListTodo size={18} aria-hidden="true" />{needsInput > 0 && <span className="badge">{needsInput}</span>}</button>}
      </aside>
    );
  }
  const composer = context ? <CommentEditor text={drafts[draftKey] ?? ''} onTextChange={text => setDrafts(previous => ({ ...previous, [draftKey]: text }))}
    draftKey={draftKey} label={`Comment on ${page ?? (context.target.type === 'group' && context.target.id === DESIGN_ROOT_GROUP ? 'document' : scopeLabel(context.target))}`}
    focusKey={queue ? 1 : focusKey} onCancel={queue ? () => setComposing(undefined) : undefined}
    onSave={comment => { onComment(context.target, page ? `[${page}${contextId ? ` #${contextId}` : ''}] ${comment}` : comment); setComposing(undefined); }} /> : <p className="muted">Select a box or relationship to comment on it.</p>;
  const comments = <Comments editDrafts={editDrafts} onEditDraft={setEditDraft} annotations={visibleComments} earlier={queue ? [] : earlierComments}
    onSelect={id => { setView('details'); onSelect(id); }} onEdit={onEdit} onShowComment={onShowComment || onOpenMock ? (annotation, element, keyboard) => {
      if (annotation.mock && onOpenMock) onOpenMock({ nodeId: annotation.target.id, path: annotation.mock.path, variant: annotation.mock.variant, comment: annotation.id });
      else if (annotation.selectedText) {
        setInspection(null); setView('details'); setOpen(true); onSelect(diagramId(annotation.target), true);
        setCommentReveal({ annotation, element, keyboard });
      } else onShowComment?.(annotation, element, keyboard);
    } : undefined} onDelete={id => setAnnotations(annotations.filter(item => item.id !== id))} />;
  return (
    <aside id="drawer" className="drawer" aria-label={pack.designDocument ? 'Review' : 'Details panel'} style={{ '--drawer-width': `${visibleWidth}px` } as React.CSSProperties}>
      <div
        className="drawer-resize"
        role="separator"
        aria-label="Details panel width"
        aria-orientation="vertical"
        aria-controls="drawer"
        aria-valuemin={280}
        aria-valuemax={drawerWidthLimit(viewportWidth)}
        aria-valuenow={visibleWidth}
        aria-valuetext={`${visibleWidth} pixels`}
        tabIndex={0}
        onKeyDown={event => {
          const next = drawerWidthForKey(event.key, visibleWidth, window.innerWidth);
          if (next === undefined) return;
          event.preventDefault();
          setWidth(next);
        }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width: visibleWidth, pointer: event.pointerId, handle: event.currentTarget };
        }}
        onPointerMove={event => {
          const active = drag.current;
          if (active?.pointer !== event.pointerId) return;
          event.preventDefault();
          setWidth(clampDrawerWidth(active.width + active.x - event.clientX, window.innerWidth));
        }}
        onPointerUp={event => {
          if (drag.current?.pointer !== event.pointerId) return;
          drag.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}
      />
      {pack.designDocument && <div className="reviewHead">
        <h2 id="review-heading" tabIndex={-1}>Review</h2>
      </div>}
      <div className="drawer-head">
        <div ref={tabStrip} className="drawer-tabs" aria-label="Panel view" data-fade-start={tabFade.start || undefined} data-fade-end={tabFade.end || undefined} onScroll={measureTabs}>
          <button type="button" aria-pressed={view === 'details'} onClick={() => setView('details')}>Details</button>
          <button type="button" aria-pressed={view === 'comments'} onClick={() => { if (view !== 'comments') { setCommentScope(commentScopeForSelection(selected, diagram, contextTitle)); setView('comments'); } }}>Comments</button>
          {pack.designDocument && <button type="button" aria-pressed={view === 'questions'} onClick={() => { if (view !== 'questions') { setQuestionScope(questionScopeForSelection(selected)); setView('questions'); } }}>Queue
            {needsInput > 0 && <span className="tab-count" aria-label={`${needsInput} open ${needsInput === 1 ? 'decision' : 'decisions'}`}>{needsInput}</span>}
            {needsInput === 0 && answeredCount > 0 && <span className="tab-count" data-answered aria-label={`${answeredCount} answered`}><Check size={12} aria-hidden="true" />{answeredCount}</span>}
          </button>}
          {pack.designDocument && <button type="button" aria-pressed={view === 'mocks'} onClick={() => { if (view !== 'mocks') { setMockScope(mockScopeForSelection(selected, diagram)); setView('mocks'); } }}>Mocks{mockCount > 0 && <span className="tab-count" aria-label={`${mockCount} mock${mockCount === 1 ? '' : 's'}`}>{mockCount}</span>}</button>}
        </div>
        {!pack.designDocument && <button type="button" className="icon-btn" data-tooltip="Collapse details panel" aria-label="Collapse details panel" onClick={() => setOpen(false)}>
          <PanelRightClose size={18} />
        </button>}
      </div>
      <div className={queue ? 'reviewQueue' : 'drawer-body'}>
        {view === 'details' ? (
          selected && selected !== `group:${DESIGN_ROOT_GROUP}` ? <Details selected={selected} diagram={diagram} openQuestions={openQuestions} onQuestion={openQuestion} onInspect={selected => setInspection({ selected })} onSelect={onSelect} onOpenGroup={onOpenGroup} /> :
            pack.designDocument ? <DocumentOverview /> : <p className="muted">Select a box or relationship to see its details.</p>
        ) : view === 'mocks' ? <div className="drawer-mocks">
          <div className="review-toolbar"><ReviewScope label="Mock scope" value={mockScope} currentLabel={mockLabel} count={mockCount} options={mockOptions} onChange={setMockScope} /></div>
          <MocksTab onNavigate={() => setOpen(false)} nodeIds={scopedMocks} empty={mockNodes.length ? 'No mocks match this filter.' : 'This design has no mocks.'} link={mockLink} annotations={annotations} setAnnotations={setAnnotations} />
        </div> : queue ? <DesignQuestions questions={scopedQuestions} commentCount={visibleComments.length}
          scopeControl={<ReviewScope label="Review scope" value={displayScope} currentLabel={questionLabel} count={scopedQuestions.length + visibleComments.length} options={questionOptions} onChange={setQuestionScope} />}
          selected={selected} diagram={diagram} focusQuestion={questionFocus} drafts={answerDrafts} onDraft={setAnswerDraft} onDetails={question => setInspection({ selected: diagramId(question.target), question })}>
          <section className="discussion">
            <h3>Comments <span>{visibleComments.length}</span></h3>
            {visibleComments.length > 0 && comments}
            {composing === draftKey ? composer : <button type="button" className="target" onClick={() => setComposing(draftKey)}><Plus size={14} aria-hidden="true" />Add comment</button>}
          </section>
        </DesignQuestions> : (
          <div className="drawer-comments">
            <div className="review-toolbar"><ReviewScope label="Comment scope" value={commentScope} currentLabel={currentLabel} count={visibleComments.length} options={options} onChange={setCommentScope} /></div>
            {composer}
            {comments}
          </div>
        )}
      </div>
      {inspection && <TargetDetailsDialog inspection={inspection} diagram={diagram} openQuestions={openQuestions} onQuestion={openQuestion} onClose={() => setInspection(null)} />}
    </aside>
  );
}
