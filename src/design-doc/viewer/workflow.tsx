import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, Workflow } from 'lucide-react';
import { placeDiagram } from './layout-place.js';
import { routeDiagram } from './layout-route.js';
import type { DiagramEdge, DiagramNode, Size } from './alignment-graph.js';
import { BaseEdge, type EdgeProps, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Node, type Edge } from '@xyflow/react';
import { CanvasControls, canvasOptions, ExpandControls, fitShortcut } from './controls.js';
import { trail, type Page } from './doc-model.js';
import { Handoff } from './doc-views.js';

type Props = {
  pages: Map<string, Page>;
  active: Page;
  phase: number;
  go: (id: string) => void;
  openSteps?: Set<string>;
  setOpenSteps?: (steps: Set<string>) => void;
  expanded?: boolean;
};

export function workflowLayout(root: Page, open: Set<string>, sizes: Record<string, Size>) {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  function visit(parent: Page) {
    for (const page of parent.children) {
      const group = page.children.length > 0 && open.has(page.id);
      nodes.push({ id: page.id, refId: page.id, label: page.title, summary: page.summary, kind: group ? 'group' : 'item',
        parentId: parent === root ? undefined : parent.id, x: 0, y: 0, width: 360, height: 140 });
      for (const source of page.order!.after) edges.push({ id: `${source}:${page.id}`, source, target: page.id, label: '', points: [], path: '', childEdgeIds: [] });
      if (group) visit(page);
    }
  }
  visit(root);
  // Keep time running down the page. Wrapping would make later steps look parallel.
  const placed = placeDiagram({ nodes, edges, nodeToVisible: {} }, { nodes: Object.assign(Object.create(null), sizes), labels: {} }, 'top-to-bottom', undefined, false);
  return { nodes: placed.nodes, edges: routeDiagram(placed.nodes, edges, {}, 'top-to-bottom') };
}

const workflowEdges = {
  dependency: ({ data, markerEnd }: EdgeProps<Edge<{ path: string }>>) => <BaseEdge path={data!.path} markerEnd={markerEnd} />,
};

const workflowNodes = {
  workflowStep: ({ data }: { data: { card: ReactNode } }) => <>
    <Handle type="target" position={Position.Top} />{data.card}<Handle type="source" position={Position.Bottom} />
  </>,
};

export function WorkflowDiagram(props: Props) {
  const root = trail(props.pages, props.active).find(page => page.workflow);
  return root && <WorkflowCanvas key={root.id} {...props} root={root} />;
}

function WorkflowCanvas({ pages, active, phase, expanded, root, openSteps, setOpenSteps, go }: Props & { root: Page }) {
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [focus, setFocus] = useState(active.id);
  useEffect(() => setFocus(active.id), [active.id]);
  const version = root.change === 'removed' ? 0 : phase;
  const groups = root.sequence!.filter(page => page.children.length);
  function toggleAll(open: boolean) {
    const next = new Set(openSteps);
    for (const group of groups) {
      if (open) next.add(group.id); else next.delete(group.id);
    }
    setOpenSteps?.(next);
    const top = trail(pages, active).find(page => page.step);
    if (!open && top && top !== active) go(top.id);
    setFocus(top?.id ?? root.id);
  }
  const layout = useMemo(() => {
    const open = new Set(openSteps);
    for (const page of trail(pages, active)) if (page.step && page !== active) open.add(page.id);
    return workflowLayout(root, open, sizes);
  }, [root, pages, active, openSteps, sizes]);
  const nodes = layout.nodes.map(box => {
    const page = pages.get(box.id)!;
    const step = page.step!;
    const measured = Object.hasOwn(sizes, step.id) ? sizes[step.id] : undefined;
    const position = { x: box.x + (box.width - (measured?.width ?? box.width)) / 2, y: box.y };
    const current = active.id === step.id;
    const group = box.kind === 'group';
    const count = page.children.length;
    const card = <>
      {group && <div className="workflowFrame" style={{ width: box.width, height: box.height, left: box.x - position.x, top: 0 }} />}
      <div className={group ? 'workflowHeader' : `box${current ? ' selected' : ''}`}
        style={group ? { width: `min(${box.width}px, 90cqw)` } : undefined}>
      <div className="card-content nopan">
        <a href={`#${step.id}`} aria-current={current ? 'step' : undefined} className="box-heading">
          <span className="stepNumber">{page.order!.number}</span><span className="box-title">{step.title}</span>
        </a>
        {page.summary && <div className="box-sub">{page.summary}</div>}
        <Handoff pages={pages} step={step} phase={version} />
        {count > 0 && <button className="groupToggle" aria-expanded={group} onClick={() => {
          setFocus(step.id);
          const next = new Set(openSteps);
          if (group) next.delete(step.id); else next.add(step.id);
          setOpenSteps?.(next);
          if (group && trail(pages, active).includes(page) && !current) go(step.id);
        }}><ChevronRight size={16} />{group ? 'Collapse' : `Show ${count} ${count === 1 ? 'step' : 'steps'}`}</button>}
      </div>
    </div></>;
    return { id: step.id, type: 'workflowStep', position, measured, style: { width: 'min(360px, 86cqw)' }, data: { card } };
  });
  const edges = layout.edges.map(({ id, source, target, path }) => ({
    id, source, target, type: 'dependency', data: { path },
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--edge)' },
  }));
  return <ReactFlowProvider initialNodes={nodes}>
    <WorkflowFlow go={go} nodes={nodes} edges={edges} active={focus} expanded={expanded} toggleAll={groups.length ? toggleAll : undefined} measure={changes => setSizes(previous => ({ ...previous, ...changes }))} />
  </ReactFlowProvider>;
}

function WorkflowFlow({ nodes, edges, active, expanded, measure, toggleAll, go }: {
  toggleAll?: (open: boolean) => void; go: Props['go'];
  nodes: Node[]; edges: Edge[]; active: string; expanded?: boolean; measure: (sizes: Record<string, Size>) => void;
}) {
  const { fitView, setViewport, setCenter, getZoom } = useReactFlow();
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  // Start at reading size, even when fitting the whole sequence would shrink the text.
  const selected = nodes.find(node => node.id === active);
  const left = Math.min(...nodes.map(node => node.position.x));
  const right = Math.max(...nodes.map(node => node.position.x + (node.measured?.width ?? 360)));
  const zoom = Math.max(0.8, Math.min(1, (width - 48) / (right - left)));
  const center = selected && (right - left) * zoom > width ? selected.position.x + (selected.measured?.width ?? 360) / 2 : (left + right) / 2;
  const top = (toggleAll ? 80 : 64) - (selected?.position.y ?? 0) * zoom;
  useEffect(() => {
    if (width && height) void setViewport({ x: width / 2 - center * zoom, y: top, zoom });
  }, [width, height, top, center, zoom, setViewport]);
  const fit = () => void fitView({ padding: { top: toggleAll ? '80px' : '60px', bottom: '84px', x: '20px' }, maxZoom: 1.25 });
  return <div className="systemCanvas workflow"><div className="diagram-canvas">
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={workflowNodes} edgeTypes={workflowEdges} {...canvasOptions(!!expanded)}
      elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
      onNodeClick={(event, node) => { if (!(event.target as Element).closest('a,button')) go(node.id); }}
      onFocus={event => {
        if (!event.target.matches(':is(a,button):focus-visible')) return;
        const id = event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
        const node = nodes.find(item => item.id === id);
        if (!node) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const link = event.target.getBoundingClientRect();
        if (link.top < bounds.top || link.bottom > bounds.bottom - 68 || link.left < bounds.left || link.right > bounds.right) {
          void setCenter(node.position.x + (node.measured?.width ?? 360) / 2, node.position.y + (node.measured?.height ?? 140) / 2, { zoom: getZoom() });
        }
      }}
      onKeyDown={event => fitShortcut(event, fit)}
      onNodesChange={changes => {
        const measured: Record<string, Size> = {};
        for (const change of changes) if (change.type === 'dimensions' && change.dimensions) measured[change.id] = change.dimensions;
        if (Object.keys(measured).length) measure(measured);
      }}>
      <Panel position="top-left" className="toolbar">{toggleAll ? <ExpandControls toggle={toggleAll} /> : <><Workflow size={16} /> Flowchart</>}</Panel>
      <CanvasControls fit={fit} />
    </ReactFlow>
  </div></div>;
}
