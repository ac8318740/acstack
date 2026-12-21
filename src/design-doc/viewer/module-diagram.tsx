import { useCallback, useMemo, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type { AlignmentGraph } from '../packs.js';
import { DESIGN_ROOT_GROUP } from '../review-protocol.js';
import { buildDiagram, projectDiagram, type Diagram as Layout, type MeasuredGeometry } from './alignment-graph.js';
import { Diagram, MeasureDiagram, ModuleCanvas } from './diagram.js';
import { codePath, present, summary, type Page } from './doc-model.js';

type Props = { pages: Map<string, Page>; active: Page; phase: number; fullScreen?: boolean; go: (id: string) => void };
type Connection = { from: string; to: string; label: string };

export function moduleConnections(pages: Map<string, Page>, active: Page, phase: number): Connection[] {
  const connections: Connection[] = [];
  for (const page of pages.values()) {
    if (!page.entry || !present(page, phase) || (phase === 0 && page.change !== 'removed')) continue;
    for (const { target, label } of page.entry.dependencies ?? []) {
      if (active.id !== 'code' && page.id !== active.id && target !== active.id) continue;
      const other = pages.get(target);
      if (other?.entry && target !== page.id && present(other, phase)) connections.push({ from: page.id, to: target, label });
    }
  }
  return connections;
}

function moduleGraph(pages: Map<string, Page>, active: Page, phase: number): AlignmentGraph {
  const connections = moduleConnections(pages, active, phase);
  const ids = new Set(connections.flatMap(({ from, to }) => [from, to]));
  return {
    groups: [], aggregateEdges: [],
    nodes: [...ids].map(id => {
      const page = pages.get(id)!;
      return { id, groupId: DESIGN_ROOT_GROUP, label: codePath(pages, page, phase), summary: summary(page, phase), change: page.change, sourceRefs: [] };
    }),
    edges: connections.map(({ from, to, label }, index) => ({
      id: `dependency:${index}`, fromNodeId: from, toNodeId: to, relationship: 'design', label, summary: label, sourceRefs: [],
    })),
  };
}

export function ModuleDiagram(props: Props) {
  return <div className="systemCanvas"><ModuleCanvas.Provider value>
    <Dependencies {...props} />
  </ModuleCanvas.Provider></div>;
}

function Dependencies({ pages, active, phase, go, fullScreen }: Props) {
  const graph = useMemo(() => moduleGraph(pages, active, phase), [pages, active, phase]);
  const projection = useMemo(() => projectDiagram(graph, []), [graph]);
  const [built, setBuilt] = useState<{ graph: AlignmentGraph; layout: Layout | null }>();
  const measure = useCallback((geometry: MeasuredGeometry) => {
    void buildDiagram(graph, [], geometry).then(
      layout => setBuilt({ graph, layout }),
      () => setBuilt({ graph, layout: null }),
    );
  }, [graph]);
  const layout = built?.graph === graph ? built.layout : undefined;
  if (!graph.edges.length) return <div role="status">No dependencies in this view.</div>;
  if (layout === null) return <div role="alert">Could not draw module dependencies.</div>;
  if (!layout) return <MeasureDiagram diagram={projection} zoom="business" onMeasured={measure} />;
  function select(id: string | null) {
    if (id?.startsWith('item:')) go(id.slice(5));
    if (id?.startsWith('edge:')) {
      const edge = graph.edges.find(edge => edge.id === id.slice(5));
      if (edge) go(edge.toNodeId === active.id ? edge.fromNodeId : edge.toNodeId);
    }
  }
  return <ReactFlowProvider><Diagram inline={!fullScreen} diagram={layout} phase={phase} selected={layout.nodeToVisible[active.id] ?? null}
    expanded={[]} setExpanded={() => {}} zoom="business" setZoom={() => {}} onSelect={select} onAnnotate={() => {}} commentCounts={new Map()} />
  </ReactFlowProvider>;
}
