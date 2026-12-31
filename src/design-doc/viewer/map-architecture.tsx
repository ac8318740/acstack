import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type { AlignmentGraph, AlignmentNode } from '../packs.js';
import { DESIGN_ROOT_GROUP } from '../review-protocol.js';
import { buildDiagram, diagramBounds, projectDiagram, type Diagram as Layout, type MeasuredGeometry } from './alignment-graph.js';
import { Diagram, MeasureDiagram } from './diagram.js';
import { count, every, Frame, only, Refs, Rows, Table, type Design, type DesignPage, type Select } from './map-design.js';

type Component = Extract<Design, { view: 'architecture' }>;
const container = (id: string) => `design:container:${id}`;
// Each role's name and meaning, in the order the key lists them.
const roles = {
  person: ['Person', 'Uses the system'],
  application: ['Application', 'Runs on its own'],
  component: ['Component', 'Part of an application'],
  store: ['Store', 'Keeps data'],
  'external-system': ['External system', 'Run by someone else'],
};

/** The diagram the shared canvas draws: a component with parts becomes a frame around them. */
export function systemGraph(name: string, records: Component[]): AlignmentGraph {
  const ids = new Set(records.map(r => r.id));
  const parents = new Set(records.flatMap(r => r.home && ids.has(r.home) ? [r.home] : []));
  const frame = (id?: string) => id && parents.has(id) ? container(id) : DESIGN_ROOT_GROUP;
  return {
    aggregateEdges: [],
    groups: [{ id: DESIGN_ROOT_GROUP, label: name, summary: name, sourceRefs: [] }, ...records.filter(r => parents.has(r.id)).map(r => (
      { id: container(r.id), parentGroupId: frame(r.home), ownerNodeId: r.id, label: r.title, summary: r.summary ?? r.title, sourceRefs: [] }))],
    nodes: records.map(r => ({
      id: r.id, groupId: parents.has(r.id) ? container(r.id) : frame(r.home), label: r.title, summary: r.summary ?? r.title, sourceRefs: [],
      // The canvas labels a role it does not list by its own name, which is how "person" reaches the card.
      elementKind: r.role as AlignmentNode['elementKind'], change: r.change, tables: r.tables,
      technology: [r.platform, r.technology].filter(value => value !== undefined), ...(r.before && { before: { summary: r.before } }),
    })),
    edges: records.flatMap(r => (r.connections ?? []).filter(c => ids.has(c.to)).map((c, index) => ({
      id: `${r.id}:${index}`, fromNodeId: r.id, toNodeId: c.to, direction: c.both ? 'bidirectional' as const : 'one-way' as const,
      change: c.change, relationship: 'design', label: c.label, summary: c.label, sourceRefs: [],
    }))),
  };
}

/** Architecture page: every component in one diagram, with where each runs, what it stores, and what it connects to. */
export const architecture: DesignPage = {
  title: 'Architecture',
  question: 'Which parts exist, where do they run, and how do they connect?',
  sides: true,
  lead: page => `${count(only(page, 'architecture').length, 'component')}. Select one to see where it runs, what it stores, and what it connects to.`,
  Figure: Canvas,
  Facts({ page, record: r, compact }) {
    if (r.view !== 'architecture') return null;
    const records = every(page, 'architecture');
    const incoming = records.flatMap(other => (other.connections ?? []).filter(c => c.to === r.id).map(c => ({ ...c, from: other.id })));
    return <>
      {!compact && <>
        <Rows rows={[['Platform', r.platform], ['Technology', r.technology], ['Place', r.place]]} />
        {r.tables?.map(table => <div key={table.name}><h3>Table <code>{table.name}</code></h3>
          {table.summary && <p>{table.summary}</p>}
          <Table columns={['Column', 'Type', 'Notes']} rows={table.columns.map(c => [<code>{c.name}</code>, `${c.type}${c.nullable ? ', optional' : ''}`,
            [c.key && 'Primary key', c.references && `Refers to ${c.references}`, c.notes].filter(Boolean).join('. ')])} /></div>)}
        {r.objects && <><h3>Files</h3><ul>{r.objects.map(o => <li key={o.path}><code>{o.path}</code><br />{o.format}. {o.holds}</li>)}</ul></>}
      </>}
      <Refs title="Connections" page={page} links={[
        ...(r.connections ?? []).map(c => ({ id: c.to, before: c.both ? 'Both ways with' : 'To', after: c.label })),
        ...incoming.map(c => ({ id: c.from, before: c.both ? 'Both ways with' : 'From', after: c.label }))]} />
      <Refs title="Parts" page={page} links={records.filter(other => other.home === r.id).map(part => ({ id: part.id }))} />
      <Refs title="Steps" page={page} links={every(page, 'step').filter(s => s.from === r.id || s.to === r.id).map(s => ({ id: s.id }))} />
      <Refs title="Code" page={page} links={every(page, 'code').filter(file => file.references?.includes(r.id)).map(file => ({ id: file.id }))} />
    </>;
  },
};

function Canvas({ page, selected, select }: Parameters<DesignPage['Figure']>[0]) {
  // Selecting, approving, or switching between before and after keeps the same records, so the diagram keeps its layout.
  const content = JSON.stringify(every(page, 'architecture'));
  const records = useMemo(() => JSON.parse(content) as Component[], [content]);
  const graph = useMemo(() => systemGraph(page.name, records), [page.name, records]);
  const used = Object.entries(roles).filter(([role]) => records.some(r => r.role === role));
  return <GraphCanvas label="Architecture" graph={graph} phase={page.before ? 0 : 1} selected={selected} select={select}>
    <figcaption><dl className="roleKey">{used.map(([role, [label, meaning]]) => <div key={role} data-role={role}><dt>{label}</dt><dd>{meaning}</dd></div>)}</dl></figcaption>
  </GraphCanvas>;
}

/**
 * A graph on the shared canvas, in a figure that can fill the page. A card or a frame selects the record it stands for.
 * While a changed graph is laid out, the previous drawing stays on screen.
 */
export function GraphCanvas({ className = '', label, graph, phase = 1, selected, select, start, reveal, controls, children }: {
  className?: string; label: string; graph: AlignmentGraph; /** 0 draws the system before the change. */ phase?: number; selected?: string; select: Select;
  /** The record the first view shows at reading size when the whole graph would be too small to read. */
  start?: string;
  /** A record to bring into view. The canvas moves once for each new object. */
  reveal?: { id: string };
  /** Drawn above the canvas, such as filters. */
  controls?: ReactNode;
  /** Drawn below the canvas, such as a key. */
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(() => graph.groups.map(group => group.id));
  const key = `${[...expanded].sort().join('|')}:business`;
  const projection = useMemo(() => projectDiagram(graph, expanded), [graph, expanded]);
  const [built, setBuilt] = useState<{ graph: AlignmentGraph; key: string; layout: Layout | null }>();
  const measure = useCallback((geometry: MeasuredGeometry) => {
    void buildDiagram(graph, expanded, geometry).then(layout => setBuilt({ graph, key, layout }), () => setBuilt({ graph, key, layout: null }));
  }, [graph, expanded, key]);
  const bounds = built?.layout && diagramBounds(built.layout);
  /** The canvas names a card or a frame; either one selects the record it stands for. */
  function pick(id: string | null, exit: () => void, panel?: 'comments') {
    const target = id?.startsWith('item:') ? id.slice(5) : id?.startsWith(`group:${container('')}`) ? id.slice(container('').length + 6) : undefined;
    if (target) { exit(); select(target, panel); }
  }
  const visible = (id?: string) => id && built?.layout ? built.layout.nodeToVisible[id] : undefined;
  // The same object until the request or the card that stands for the record changes, so a redraw does not move the canvas again.
  const shown = visible(reveal?.id);
  const revealed = useMemo(() => shown ? { id: shown } : undefined, [reveal, shown]);
  // Filling the page, the canvas takes the wheel; inside the page, the wheel keeps scrolling the page.
  return <Frame className={`architecture ${className}`} label={label}>{(full, exit) => <>
    {controls}
    {(built?.graph !== graph || built.key !== key) && <div className="systemCanvas measuring"><MeasureDiagram diagram={projection} zoom="business" onMeasured={measure} /></div>}
    <div className="systemCanvas" style={bounds ? { '--w': bounds.width, '--h': bounds.height } as CSSProperties : undefined}>
      {built?.layout === null && <div role="alert">Could not draw {label}.</div>}
      {built?.layout && <ReactFlowProvider><Diagram inline wheel={full} diagram={built.layout} layoutKey={built.key} phase={phase}
        selected={visible(selected) ?? null} focusId={visible(start)} reveal={revealed} expanded={expanded} setExpanded={setExpanded}
        zoom="business" setZoom={() => {}} onSelect={id => pick(id, exit)} onAnnotate={id => pick(id, exit, 'comments')} commentCounts={new Map()} /></ReactFlowProvider>}
    </div>
    {children}
  </>}</Frame>;
}
