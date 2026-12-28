import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  BaseEdge, type Edge, EdgeLabelRenderer, type EdgeProps,
  Handle, MarkerType, type Node, type NodeProps, Panel, Position, ReactFlow, useInternalNode, useReactFlow,
} from '@xyflow/react';
import { ChevronDown, ListTodo, MessageSquarePlus } from 'lucide-react';
import { useQuestionCounts } from './design-questions.js';
import { CanvasControls, canvasOptions, ExpandControls, fitShortcut, Switcher } from './controls.js';
import { ElementMetadata } from './element-metadata.js';
import { CARD_WIDTH, commentsOn, diagramBounds, fitViewport, LABEL_WIDTH, neighbour, revealViewport, type Diagram as DiagramModel, type DiagramEdge, type DiagramNode, type MeasuredGeometry } from './alignment-graph.js';
import type { DiagramOrientation } from '../packs.js';
import { architectureRef, present } from './doc-model.js';
import { labelOf, pack } from './pack.js';
import type { VisibleHighlight } from './doc-model.js';
import { DESIGN_ROOT_GROUP } from '../review-protocol.js';

// Module cards navigate to code pages and have no architecture review targets.
export const ModuleCanvas = createContext(false);
export type Zoom = 'business' | 'technical';
export type ViewportAnchor = { key: string; before: DiagramModel; node: Pick<DiagramNode, 'id' | 'x' | 'y'> };
type Actions = { onToggle: (groupId: string) => void; onSelect: (id: string) => void; onAnnotate: (id: string) => void; onQuestions: (id: string) => void };
type BoxData = DiagramNode & Actions & { alternate?: DiagramNode; zoom: Zoom; dimmed: boolean; highlighted?: boolean; comments: number; questions: number; orientation?: DiagramOrientation };
type RouteData = DiagramEdge & Actions & { state: 'idle' | 'active' | 'dimmed'; selectId: string; comments: number; questions: number; selected: boolean };
const ACCENT = 'oklch(42% 0.14 262)';
const EDGE = 'oklch(55% 0.035 262)';
const itemsText = (count = 0) => `${count} item${count === 1 ? '' : 's'}`;
const commentsText = (count: number) => `${count} comment${count === 1 ? '' : 's'}`;
const noActions: Actions = { onToggle: () => {}, onSelect: () => {}, onAnnotate: () => {}, onQuestions: () => {} };

function sourceFile(nodeId: string): string | undefined {
  const refs = pack.graph.nodes.find(node => node.id === nodeId)?.sourceRefs ?? [];
  return pack.source.references.filter(ref => refs.includes(ref.id))
    // The pack falls back to "Map node <id>" when a node has no file; readers see its title instead.
    .map(ref => ref.uri.replace(/^Map node (.+)$/, (_, id: string) => labelOf(id))).join(' · ');
}
function AnnotateButton({ onClick, label }: { onClick: () => void; label: string }) {
  return <div className="annotation-actions nodrag nopan" role="group" aria-label={label.replace('Comment on ', 'Actions for ')}>
    <button type="button" className="annotate nodrag nopan" data-tooltip={label} aria-label={label} onClick={event => { event.stopPropagation(); onClick(); }}><MessageSquarePlus size={16} strokeWidth={2} /></button>
  </div>;
}

function QuestionBadge({ count, onClick }: { count: number; onClick: () => void }) {
  return count > 0 ? <button type="button" className="question-badge nodrag nopan" aria-label={`${count} design question${count === 1 ? ' needs' : 's need'} input`} data-tooltip={`${count} question${count === 1 ? ' needs' : 's need'} input`} onClick={event => { event.stopPropagation(); onClick(); }}><ListTodo size={14} aria-hidden="true" /><span>{count}</span></button> : null;
}

function TechnicalFacts({ node, technical, source }: { node: DiagramNode; technical: boolean; source?: string }) {
  const showInterfaces = technical || !node.location;
  const rows: [string, string[] | undefined][] = [
    ['Location', node.location ? [node.location] : undefined],
    ['Technology', technical || (showInterfaces && !node.interfaces?.length) ? node.technology : undefined],
    ['Interfaces', showInterfaces ? node.interfaces : undefined],
    ['Tables', node.tables?.map(table => table.name)],
    ['Source', source ? [source] : undefined],
  ];
  if (!rows.some(([, values]) => values?.length)) return null;
  return <dl className="technicalFacts">{rows.map(([label, values]) => values?.length ?
    <div key={label}><dt>{label}</dt><dd>{technical ? values.map((value, i) => <div key={i}>{value}</div>) :
      values.slice(0, 3).join(', ') + (values.length > 3 ? ` +${values.length - 3} more` : '')}</dd></div> : null)}</dl>;
}

// Both the live canvas and the inert measuring tree use this exact content and constrained width.
function BoxContent({ data }: { data: BoxData }) {
  const framed = data.kind === 'group';
  const folded = data.kind === 'folded-group';
  const ref = data.ownerNodeId ?? data.refId;
  const modules = useContext(ModuleCanvas);
  const badge = !modules && architectureRef(pack, ref);
  const technical = data.zoom === 'technical';
  const meta = technical ? sourceFile(ref) || undefined : undefined;
  const target = data.ownerNodeId || !framed && !folded ? 'node' : 'group';
  const headerWidth = framed ? data.headerWidth ?? CARD_WIDTH : undefined;
  // A progress entry about the card itself is the card's own state, which it shows at every zoom.
  const own = data.progress?.length === 1 && data.progress[0].id === ref ? data.progress[0] : undefined;
  return <div data-role={data.elementKind} data-status={own?.status} style={{ width: headerWidth }} className={`architectureCard ${framed ? 'group-content' : 'card-content'}${headerWidth && headerWidth > CARD_WIDTH ? ' wide-header' : ''}${data.questions ? ' has-questions' : ''}`}>
    {/* Reserve the taller version in the same grid cell so controls and routes stay put. */}
    {[data, data.alternate].map((version, index) => version && <div key={index} className="box-text nodrag nopan" inert={Boolean(index)} aria-hidden={Boolean(index)} data-annotate-type={index || modules ? undefined : target} data-annotate-id={index || modules ? undefined : ref}>
      <div className="box-heading">
        {badge && <span className="architectureRef">{badge}</span>}
        {(data.elementKind || data.channels?.length || data.change || (technical && data.progress?.length)) ?
          <ElementMetadata kind={data.elementKind} channels={data.channels} progress={technical || own ? data.progress : undefined} change={data.change} state={own?.title} /> : null}
        {(folded || framed) && <button type="button" className="link group-toggle nodrag nopan" data-group-toggle={index ? undefined : data.refId} aria-expanded={framed} onClick={event => { event.stopPropagation(); data.onToggle(data.refId); }}>
          {framed ? <><ChevronDown size={14} /> Collapse</> : <>Expand <span className="box-kind">{itemsText(data.itemCount)}</span></>}
        </button>}
      </div>
      {framed ? <button type="button" className="header-select" onClick={() => data.onSelect(data.id)}>{data.label}</button>
        : <div className="box-title">{technical ? data.technicalLabel ?? data.label : data.label}</div>}
      {version.summary && <div className="box-sub">{version.summary}</div>}
      <TechnicalFacts node={version} technical={technical} source={meta} />
    </div>)}
    {!modules && <>
      <QuestionBadge count={data.questions} onClick={() => data.onQuestions(data.id)} />
      <AnnotateButton label={`Comment on ${data.label}`} onClick={() => data.onAnnotate(data.id)} />
    </>}
    {data.comments > 0 && <div className="card-controls"><span className="count-pill">{commentsText(data.comments)}</span></div>}
  </div>;
}
function ItemBox({ data, selected }: NodeProps<Node<BoxData>>) {
  const modules = useContext(ModuleCanvas);
  return <div className={`box${data.kind === 'folded-group' ? ' folded' : ''}${selected ? ' selected' : ''}${data.dimmed ? ' dimmed' : ''}${data.highlighted ? ' highlighted' : ''}`} data-change={data.change} onClick={modules ? undefined : () => !window.getSelection()?.toString() && data.onSelect(data.id)}>
    <Handle type="target" position={data.orientation === 'left-to-right' ? Position.Left : Position.Top} /><BoxContent data={data} /><Handle type="source" position={data.orientation === 'left-to-right' ? Position.Right : Position.Bottom} />
  </div>;
}
function GroupFrame({ data, selected }: NodeProps<Node<BoxData>>) {
  return <div className={`frame${selected ? ' selected' : ''}`} data-change={data.change}><Handle type="target" position={data.orientation === 'left-to-right' ? Position.Left : Position.Top} /><BoxContent data={data} /><Handle type="source" position={data.orientation === 'left-to-right' ? Position.Right : Position.Bottom} /></div>;
}
function LabelContent({ edge, actions = noActions, comments = 0, questions = 0 }: { edge: DiagramEdge; actions?: Actions; comments?: number; questions?: number }) {
  const modules = useContext(ModuleCanvas);
  const selectId = `edge:${edge.childEdgeIds[0]}`;
  return <div className={`label-content${questions ? ' has-questions' : ''}`} tabIndex={modules ? undefined : 0} role="group" aria-label={`Relationship: ${edge.label}`} style={{ width: 'max-content', maxWidth: LABEL_WIDTH }}>
    <div className="edge-text nodrag nopan" onClick={() => !window.getSelection()?.toString() && actions.onSelect(selectId)} data-annotate-type={modules ? undefined : 'edge'} data-annotate-id={modules ? undefined : edge.childEdgeIds[0]}>
      {edge.label}
      {edge.change && <span className="change-pill" data-change={edge.change}>{edge.change}</span>}
    </div>
    {!modules && <>
      <AnnotateButton label={`Comment on ${edge.label}`} onClick={() => actions.onAnnotate(selectId)} />
      <QuestionBadge count={questions} onClick={() => actions.onQuestions(selectId)} />
    </>}
    {comments > 0 && <span className="count-pill">{comments}</span>}
  </div>;
}
export function MeasureDiagram({ diagram, zoom, onMeasured, commentCounts, stops }: { diagram: DiagramModel; stops?: { connection: { id: string }; label: string }[]; zoom: Zoom; onMeasured: (geometry: MeasuredGeometry) => void; commentCounts?: Map<string, number> }) {
  const questionCounts = useQuestionCounts(diagram);
  const tree = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let current = true;
    void document.fonts.ready.then(() => {
      if (!current || !tree.current) return;
      const geometry: MeasuredGeometry = { nodes: {}, labels: {} };
      for (const element of tree.current.querySelectorAll<HTMLElement>('[data-measure]')) {
        const key = element.dataset.key!;
        const size = { width: element.offsetWidth, height: element.offsetHeight };
        if (element.dataset.measure === 'header') (geometry.nodes[key].headers ??= []).push(size);
        else if (element.dataset.measure === 'node') geometry.nodes[key] = size;
        else {
          // Reserve space for every step using this connection so playback never moves the cards.
          const previous = geometry.labels[key];
          geometry.labels[key] = previous ? { width: Math.max(previous.width, size.width), height: Math.max(previous.height, size.height) } : size;
        }
      }
      onMeasured(geometry);
    });
    return () => { current = false; };
  }, [diagram, zoom, onMeasured, commentCounts, questionCounts, stops]);
  return <div ref={tree} className="measurement" aria-hidden="true" inert>
    {diagram.nodes.map(node => {
      const data = { ...node, alternate: node.before && { ...node, ...node.before }, ...noActions, zoom, dimmed: false, questions: questionCounts.get(node.id) ?? 0, comments: commentsOn(node, commentCounts, diagram, pack.graph) };
      const widths = node.kind === 'group' ? [CARD_WIDTH, 640, 960] : [CARD_WIDTH];
      return widths.map(width => <div key={width} data-measure={width === CARD_WIDTH ? 'node' : 'header'} data-key={node.id} className={node.kind === 'group' ? 'measure-header' : 'box'} style={{ width }}>
        <BoxContent data={{ ...data, headerWidth: width }} />
      </div>);
    })}
    {diagram.edges.map(edge => {
      const actions = stops?.filter(stop => edge.childEdgeIds.includes(stop.connection.id)).map(stop => stop.label) ?? [];
      return [edge.label, ...actions].map((label, index) => <div key={index} data-measure="label" data-key={edge.id} className="edge-label" style={{ width: 'max-content' }}>
        <LabelContent edge={{ ...edge, label }} questions={questionCounts.get(`edge:${edge.childEdgeIds[0]}`) ?? 0} comments={edge.childEdgeIds.reduce((sum, id) => sum + (commentCounts?.get(`edge:${id}`) ?? 0), 0)} />
      </div>);
    })}
  </div>;
}
function RoutedEdge({ id, data, markerEnd, markerStart }: EdgeProps<Edge<RouteData>>) {
  if (!data) return null;
  const box = data.labelBox;
  return <>
    <BaseEdge id={id} path={data.path} className={data.unrouted ? `${data.state} unrouted` : data.state} interactionWidth={16} />
    <path d={data.points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')} fill="none" stroke="none" strokeWidth={data.state === 'active' ? 2 : 1.5} opacity={data.state === 'dimmed' ? 0.2 : 1} markerStart={markerStart} markerEnd={markerEnd} pointerEvents="none" />
    {box && <EdgeLabelRenderer><div className={`edge-label ${data.state}`} data-selected={data.selected} data-tooltip={data.summary} style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, height: box.height }}><LabelContent edge={data} actions={data} comments={data.comments} questions={data.questions} /></div></EdgeLabelRenderer>}
  </>;
}
const nodeTypes = { item: ItemBox, 'folded-group': ItemBox, group: GroupFrame };
const edgeTypes = { routed: RoutedEdge };
const expansionKey = (ids: string[]) => [...ids].sort().join('|');
const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

type ToggleFocus = { groupId: string; key: string; before: DiagramModel; origin: HTMLElement };

// Keep readiness updates out of Diagram so they do not recreate ReactFlow's node inputs.
function RestoreToggleFocus({ diagram, layoutKey, requestedKey, expanded, pending, canvas }: {
  diagram: DiagramModel; layoutKey: string; requestedKey: string; expanded: string[];
  pending: RefObject<ToggleFocus | null>; canvas: RefObject<HTMLDivElement | null>;
}) {
  const target = useInternalNode(pending.current ? `group:${pending.current.groupId}` : '');
  const { getNodes } = useReactFlow();
  useEffect(() => {
    const cancel = (event: FocusEvent) => {
      const focus = pending.current;
      if (focus && event.target !== document.body && event.target !== focus.origin && !(event.target instanceof HTMLElement && canvas.current?.contains(event.target) && event.target.dataset.groupToggle === focus.groupId)) pending.current = null;
    };
    document.addEventListener('focusin', cancel);
    return () => document.removeEventListener('focusin', cancel);
  }, [pending, canvas]);
  useEffect(() => {
    const focus = pending.current;
    if (!focus) return;
    if (focus.key !== requestedKey) { pending.current = null; return; }
    if (focus.key !== layoutKey || diagram === focus.before || !target?.internals.handleBounds) return;
    // The target subscription retries when ReactFlow adopts and measures the replacement.
    const live = getNodes();
    if (live.length !== diagram.nodes.length || diagram.nodes.some(node => !live.some(current => current.id === node.id && current.type === node.kind && current.data.x === node.x && current.data.y === node.y))) return;
    const active = document.activeElement;
    if (active !== document.body && active !== focus.origin && !(active instanceof HTMLElement && canvas.current?.contains(active) && active.dataset.groupToggle === focus.groupId)) { pending.current = null; return; }
    const button = [...canvas.current?.querySelectorAll<HTMLElement>('[data-group-toggle]') ?? []].find(button => button.dataset.groupToggle === focus.groupId);
    if (button?.getAttribute('aria-expanded') !== String(expanded.includes(focus.groupId))) return;
    button.focus({ preventScroll: true });
    // Keep the request through the replacement commit; consume only sustained focus.
    const frame = requestAnimationFrame(() => {
      if (pending.current === focus && button.isConnected && document.activeElement === button) pending.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [diagram, layoutKey, target, requestedKey, expanded, getNodes, pending, canvas]);
  return null;
}

export function Diagram({ diagram, expanded, setExpanded, zoom, setZoom, selected: selection, onSelect, onAnnotate, onQuestions = () => {}, commentCounts, layoutKey = '', anchor, contentZoom = zoom, orientation = 'top-to-bottom', reveal, focusId, highlight, phase: controlledPhase, setPhase, inline = false, wheel = !inline, tracing = false }: {
  /** The wheel pans the canvas instead of scrolling the page. */
  wheel?: boolean;
  tracing?: boolean;
  phase?: number; setPhase?: (phase: number) => void; inline?: boolean;
  /** Cards and arrows to emphasise while the rest fades, such as a workflow step's elements. Wins over the selection. */
  highlight?: VisibleHighlight | null;
  /** A card to bring into view once the layout holds it, such as an approval blocker's element. */
  reveal?: { id: string };
  focusId?: string;
  diagram: DiagramModel; expanded: string[]; setExpanded: (ids: string[], anchorId?: string) => void; zoom: Zoom; setZoom: (zoom: Zoom) => void; anchor?: ViewportAnchor | null;
  selected: string | null; onSelect: (id: string | null) => void; onAnnotate: (id: string) => void; onQuestions?: (id: string | null) => void; commentCounts: Map<string, number>; layoutKey?: string; contentZoom?: Zoom; orientation?: DiagramOrientation;
}) {
  const questionCounts = useQuestionCounts(diagram);
  const modules = useContext(ModuleCanvas);
  const [localPhase, setLocalPhase] = useState(2);
  const phase = controlledPhase ?? localPhase;
  const compare = pack.graph.nodes.some(node => node.change || node.before) || pack.graph.edges.some(edge => edge.change);
  const { fitView, getViewport, setViewport, zoomIn, zoomOut } = useReactFlow();
  // fit() runs from long-lived callbacks, so it reads the latest diagram here.
  const latest = useRef(diagram);
  latest.current = diagram;
  const revealed = useRef<{ id: string } | undefined>(undefined);
  const revealedIn = useRef<DiagramModel | undefined>(undefined);
  const fitted = useRef(false);
  const appliedAnchor = useRef<ViewportAnchor | null>(null);
  const pending = useRef<ToggleFocus | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!reveal || revealed.current === reveal) return;
    const node = diagram.nodes.find(item => item.id === reveal.id);
    if (!node) return;
    revealed.current = reveal;
    revealedIn.current = diagram;
    const { top, bottom, x } = fitPadding();
    const area = { x, y: top, width: (canvas.current?.clientWidth ?? 0) - 2 * x, height: (canvas.current?.clientHeight ?? 0) - top - bottom };
    const view = revealViewport(node, [diagramBounds(diagram)], area);
    if (view === 'fit') fit(true, true);
    else void setViewport(view, { duration: reducedMotion() ? 0 : 200 });
  }, [reveal, diagram, setViewport]);
  // The view keeps clear of the toolbar above and the zoom controls below.
  const fitPadding = () => ({ top: (canvas.current?.querySelector<HTMLElement>('.toolbar')?.offsetHeight ?? 0) + 30, bottom: 80, x: 30 });
  // Refitting on resize stops once the reviewer pans or zooms; Fit diagram hands control back.
  const userMoved = useRef(false);
  const fit = (animate = true, keepFocus = false) => {
    if (!keepFocus) pending.current = null;
    userMoved.current = false;
    const { top, bottom, x } = fitPadding();
    // A collapsed canvas has no area to fit; the resize observer refits when it reopens.
    if (!latest.current.nodes.length || !canvas.current || canvas.current.clientWidth < 50) return;
    // React Flow's fitView sees only cards, so labels beside them could fall off screen.
    const area = { x, y: top, width: canvas.current.clientWidth - 2 * x, height: canvas.current.clientHeight - top - bottom };
    // Follow the handoff in a preview or on a phone. Fit still shows the entire diagram.
    const current = latest.current;
    const edge = tracing && keepFocus && (inline || area.width < 600) && current.edges.find(item => highlight?.edges.has(item.id));
    const bounds = edge ? diagramBounds({ ...current, edges: [edge], nodes: current.nodes.filter(node => node.id === edge.source || node.id === edge.target) }) : diagramBounds(current);
    const focus = keepFocus && focusId && current.nodes.find(node => node.id === focusId);
    const view = fitViewport(bounds, area, 0.15, 1.25);
    const near = focus && view.zoom < 0.75 && fitViewport(focus, area, 0.15, 1);
    // Centring a card near the top would leave the canvas empty above the diagram, so the diagram's top edge stays at the top.
    if (near) near.y = Math.min(near.y, area.y - bounds.y * near.zoom);
    void setViewport(near || view, { duration: animate && !focus && !reducedMotion() ? 200 : 0 });
  };
  // The canvas narrows when the drawer opens and with the window, so the fitted view follows it.
  useEffect(() => {
    const element = canvas.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let size = '';
    const observer = new ResizeObserver(([entry]) => {
      const next = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
      if (next === size) return;
      const first = !size;
      size = next;
      if (!first && fitted.current && !userMoved.current) fit(false, true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitView, tracing, highlight, focusId]);
  useEffect(() => {
    if (!diagram.nodes.length || fitted.current) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      fitted.current = true;
      fit(false, true);
    }); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [diagram, fitView, focusId]);
  // Expanding or collapsing changes the layout, so the view refits unless the reviewer has moved it.
  const laidOut = useRef(diagram);
  useEffect(() => {
    if (laidOut.current === diagram) return;
    laidOut.current = diagram;
    // A revealed element keeps its centring for the layout that brought it into view.
    if (fitted.current && !userMoved.current && revealedIn.current !== diagram) fit(true, true);
  }, [diagram, fitView]);
  useLayoutEffect(() => {
    if (!anchor || anchor === appliedAnchor.current || anchor.key !== layoutKey || diagram === anchor.before) return;
    const node = diagram.nodes.find(node => node.id === anchor.node.id);
    if (!node) return;
    const viewport = getViewport();
    // Keep the clicked component on screen without constraining its world position or changing zoom.
    void setViewport({ ...viewport, x: viewport.x + (anchor.node.x - node.x) * viewport.zoom, y: viewport.y + (anchor.node.y - node.y) * viewport.zoom }, { duration: 0 });
    appliedAnchor.current = anchor;
  }, [anchor, diagram, layoutKey, getViewport, setViewport]);
  const toggle = (groupId: string) => {
    const next = expanded.includes(groupId) ? expanded.filter(id => id !== groupId) : [...expanded, groupId];
    pending.current = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && document.activeElement.dataset.groupToggle === groupId ? { groupId, key: `${expansionKey(next)}:${zoom}`, before: diagram, origin: document.activeElement } : null;
    setExpanded(next, `group:${groupId}`);
  };
  const hidden = new Set<string>();
  for (const node of diagram.nodes) {
    if (!present(node, phase) || (node.parentId && hidden.has(node.parentId))) hidden.add(node.id);
  }
  const hiddenEdge = (edge: DiagramEdge) => !present(edge, phase) || hidden.has(edge.source) || hidden.has(edge.target);
  const selectedEdge = selection?.startsWith('edge:') ? diagram.edges.find(edge => edge.childEdgeIds.includes(selection.slice(5)) && !hiddenEdge(edge)) : undefined;
  const selected = selection && (hidden.has(selection) || (selection.startsWith('edge:') && !selectedEdge)) ? null : selection;
  const linked = new Set<string>(selectedEdge ? [selectedEdge.source, selectedEdge.target] : selected ? [selected] : []);
  for (const edge of diagram.edges) {
    if (hiddenEdge(edge)) continue;
    if (edge.source === selected) linked.add(edge.target);
    if (edge.target === selected) linked.add(edge.source);
  }
  const actions: Actions = { onToggle: toggle, onSelect, onAnnotate, onQuestions };
  const byId = new Map(diagram.nodes.map(node => [node.id, node]));
  const nodes: Node<BoxData>[] = diagram.nodes.map(node => {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const comments = commentsOn(node, commentCounts, diagram, pack.graph);
    let depth = 0;
    for (let ancestor = parent; ancestor; ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined) depth++;
    // ReactFlow puts children above their parents; keep every frame below routes at z-index 0.
    const zIndex = node.kind === 'group' ? depth - diagram.nodes.length : 1;
    const before = node.before && { ...node, ...node.before };
    return { id: node.id, hidden: hidden.has(node.id), type: node.kind, parentId: node.parentId, position: { x: node.x - (parent?.x ?? 0), y: node.y - (parent?.y ?? 0) }, initialWidth: node.width, initialHeight: node.height,
      // Every render passes new node objects; without `measured`, ReactFlow drops each node's handle bounds and hides its edges until that node happens to resize.
      measured: { width: node.width, height: node.height }, style: { width: node.width, height: node.height }, selectable: true, draggable: false, selected: node.id === selected, zIndex, data: { ...(before && phase === 0 ? before : node), alternate: before && phase === 0 ? node : before, ...actions, orientation, zoom: contentZoom, dimmed: highlight ? !highlight.nodes.has(node.id) : Boolean(selected) && !linked.has(node.id), highlighted: highlight?.nodes.has(node.id), comments, questions: questionCounts.get(node.id) ?? 0 } };
  });
  const edges: Edge<RouteData>[] = diagram.edges.map(edge => {
    const state = highlight ? highlight.edges.has(edge.id) ? 'active' : 'dimmed' : !selected ? 'idle' : edge === selectedEdge || edge.source === selected || edge.target === selected ? 'active' : 'dimmed';
    const comments = edge.childEdgeIds.reduce((sum, id) => sum + (commentCounts.get(`edge:${id}`) ?? 0), 0);
    const name = (id: string) => byId.get(id)?.label ?? id;
    return { id: edge.id, hidden: hiddenEdge(edge), source: edge.source, target: edge.target, type: 'routed', ariaLabel: `${name(edge.source)} ${edge.label} ${name(edge.target)} (${edge.bidirectional ? 'both directions' : 'source to target'})`, data: { ...edge, ...actions, state, selectId: `edge:${edge.childEdgeIds[0]}`, comments, questions: questionCounts.get(`edge:${edge.childEdgeIds[0]}`) ?? 0, selected: edge === selectedEdge }, markerStart: edge.bidirectional ? { type: MarkerType.ArrowClosed, width: 14, height: 14, color: state === 'active' ? ACCENT : EDGE } : undefined, markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: state === 'active' ? ACCENT : EDGE }, zIndex: state === 'active' ? 2 : 0 };
  });
  return <><div ref={canvas} className="diagram-canvas" data-tracing={tracing || undefined} data-phase={['before', 'after', 'changes'][phase]}><ReactFlow onMoveStart={event => { if (event) userMoved.current = true; }} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} colorMode="light" zIndexMode="manual" elevateNodesOnSelect={false} {...canvasOptions(wheel)} tabIndex={0} aria-label="Diagram"
    onNodeClick={(_, node) => onSelect(node.id)} onEdgeClick={(_, edge) => edge.data && onSelect(edge.data.selectId)}
    onKeyDown={event => {
      fitShortcut(event, fit);
      // Arrows move focus to the nearest card in that direction and plus or minus zoom the view; with Ctrl they belong to the page's navigation.
      const arrow = event.key.startsWith('Arrow');
      const scale = ({ '+': zoomIn, '=': zoomIn, '-': zoomOut } as Record<string, typeof zoomIn>)[event.key];
      if ((arrow || scale) && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.target as Element).closest('input,textarea,select,[contenteditable]')) {
        event.preventDefault();
        userMoved.current = true;
        if (scale) { void scale(); return; }
        // Frames are left to Tab: a frame surrounds its cards, so no direction leads to it.
        const cards = diagram.nodes.filter(node => node.kind !== 'group' && !hidden.has(node.id));
        const at = (event.target as Element).closest('.react-flow__node')?.getAttribute('data-id') ?? selected;
        const from = diagram.nodes.find(node => node.id === at);
        // With no card focused or selected, the first arrow starts at the top of the diagram.
        const next = from ? neighbour(cards, from, event.key) : cards.reduce<DiagramNode | undefined>((top, node) => !top || node.y < top.y || (node.y === top.y && node.x < top.x) ? node : top, undefined);
        // React Flow pans to a focused card that is off screen.
        if (next) canvas.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(next.id)}"]`)?.focus();
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target;
      if (!(target instanceof Element) || !target.matches('.react-flow__node, .react-flow__edge')) return;
      const id = target.getAttribute('data-id');
      const selectId = nodes.find(node => node.id === id)?.id ?? edges.find(edge => edge.id === id)?.data?.selectId;
      if (selectId) { event.preventDefault(); onSelect(selectId); }
    }} onPaneClick={inline ? undefined : () => onSelect(null)}>
    <RestoreToggleFocus diagram={diagram} layoutKey={layoutKey} requestedKey={`${expansionKey(expanded)}:${zoom}`} expanded={expanded} pending={pending} canvas={canvas} />
    <CanvasControls fit={fit} onZoom={() => { userMoved.current = true; }} />
    {!inline && !modules && !tracing && <Panel position="top-left" className="toolbar">
      <label className="metadata-toggle"><input type="checkbox" checked={zoom === 'technical'} onChange={event => { pending.current = null; setZoom(event.target.checked ? 'technical' : 'business'); }} /> Show technical details</label>
      {pack.graph.groups.some(group => group.id !== DESIGN_ROOT_GROUP) && <ExpandControls toggle={open => {
        pending.current = null;
        setExpanded(open ? pack.graph.groups.map(group => group.id) : [DESIGN_ROOT_GROUP]);
      }} />}
      {compare && controlledPhase === undefined && <Switcher labels={['Before', 'After', 'Changes']} label="Design state" selection={phase} onChange={setLocalPhase} />}
    </Panel>}
    {!inline && !modules && pack.designDocument?.questions?.length ? <Panel position="bottom-right" className="question-legend"><button type="button" className="btn" onClick={() => onQuestions(null)}><ListTodo size={14} aria-hidden="true" /> Design questions</button></Panel> : null}
  </ReactFlow></div>
    {compare && !focusId && !tracing && setPhase && !(inline && reveal) && <fieldset className="statusKey" aria-label="Design changes">
      <Switcher label="Design state" labels={['Before', 'After', 'Both']} selection={phase} onChange={setPhase} />
      <div className="swatches"><span>Existing</span><span data-change="added">Added</span><span data-change="changed">Changed</span><span data-change="removed">Removed</span></div>
    </fieldset>}
  </>;
}
