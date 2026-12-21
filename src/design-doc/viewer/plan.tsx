import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AlignmentPack, PlanItem } from '../packs.js';
import { hoursLeft, planBacklinks, readyItems, stillToDecide } from './doc-model.js';
import './plan.css';

type Props = { pack: AlignmentPack; active: { id: string } };
const status = { todo: 'To do', 'in-progress': 'In progress', done: 'Done', blocked: 'Blocked', unclear: 'Still to decide' };
const kind = { decision: 'Decision', research: 'Research', work: 'Task' };

function progress(items: PlanItem[]) {
  const tasks = items.filter(item => item.kind === 'work');
  const done = tasks.filter(item => item.status === 'done').length;
  return [tasks.length && `${done} of ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'} done`, hoursLeft(items)].filter(Boolean).join(' · ');
}

function planModel({ pack, active }: Props) {
  const doc = pack.designDocument;
  const plan = doc?.plan ?? [];
  const goals = doc?.goals ?? [];
  const tasks = new Map(plan.map(item => [item.id, item]));
  const selected = tasks.get(active.id);
  const ready = new Set(readyItems(plan));
  const labels = new Map([...goals, ...pack.graph.nodes].map(item => [item.id, item.label]));
  const dependents = selected ? plan.filter(item => item.blockedBy.includes(selected.id)) : [];
  function metadata(item: PlanItem) {
    const state = stillToDecide(item) ? 'Still to decide' : ready.has(item) ? 'Ready to start' : status[item.status];
    return <small>{[item.kind !== 'work' && kind[item.kind], state, item.estimate && `${item.estimate} h`].filter(Boolean).join(' · ')}
      {item.critical && <strong> · Critical path</strong>}</small>;
  }
  function reference(id: string) {
    const label = tasks.get(id)?.title ?? labels.get(id);
    if (label) return <a href={`#${id}`}>{label}</a>;
    if (id === doc?.rootId || id === doc?.id || id === 'design:root') return <a href="#brief">Design brief</a>;
    return <span>{id}</span>;
  }
  function links(ids: string[]) {
    if (ids.length === 1) return reference(ids[0]);
    return <ul>{[...new Set(ids)].map(id => <li key={id}>{reference(id)}</li>)}</ul>;
  }
  return { plan, goals, tasks, selected, dependents, metadata, links };
}

export function PlanDocument(props: Props) {
  const { plan, goals, selected, dependents, metadata, links } = planModel(props);
  if (selected) {
    const { answers, blockers } = planBacklinks(selected, props.pack);
    return <>
      <div className="eyebrow">Plan / {kind[selected.kind]} {selected.id}</div>
      <h1>{selected.title}</h1>
      {selected.summary && <p className="lead" data-annotate-type="task" data-annotate-id={selected.id}>{selected.summary}</p>}
      <dl className="facts planFacts">
        <dt>Progress</dt><dd>{metadata(selected)}</dd>
        {answers && <><dt>{goals.some(goal => goal.id === answers) ? 'Goal' : props.pack.graph.nodes.some(node => node.id === answers) ? 'Architecture' : 'Related to'}</dt><dd>{links([answers])}</dd></>}
        {blockers.length > 0 && <><dt>Depends on</dt><dd>{links(blockers)}</dd></>}
        {dependents.length > 0 && <><dt>Needed for</dt><dd>{links(dependents.map(item => item.id))}</dd></>}
      </dl>
      <a className="return" href="#plan">All plan items</a>
    </>;
  }
  const groups = new Map([...goals, ...props.pack.graph.nodes].map(target => [target.id, [] as PlanItem[]]));
  const other: PlanItem[] = [];
  for (const item of plan) (groups.get(item.answers ?? '') ?? other).push(item);
  function section(items: PlanItem[], target?: string) {
    if (!items.length) return null;
    return <section key={target} className="planGroup">
      <h2>{target ? links([target]) : items.length === plan.length ? 'All work' : 'Other work'}</h2>
      {items.length > 1 && items.length !== plan.length && <p>{progress(items)}</p>}
      <div className="rows">{items.map(item => <a key={item.id} href={`#${item.id}`}>
        <div><b>{item.title}</b>{metadata(item)}</div><ChevronRight size={16} aria-hidden="true" />
      </a>)}</div>
    </section>;
  }
  return <>
    <h1>Plan</h1>
    <p className="lead">{plan.length ? progress(plan) : 'No work planned yet.'}</p>
    {[...groups].map(([id, items]) => section(items, id))}
    {section(other)}
  </>;
}

const cardWidth = 220, cardHeight = 128, column = cardWidth + 24, row = cardHeight + 64;

/** A row can start once every prerequisite in the rows above it is done. */
export function dependencyLayout(plan: PlanItem[]) {
  const waiting = new Map(plan.map(item => [item.id, new Set(item.blockedBy)]));
  const next = new Map<string, string[]>();
  for (const [target, blockers] of waiting) for (const source of blockers) {
    if (!waiting.has(source)) waiting.set(source, new Set());
    if (!next.has(source)) next.set(source, []);
    next.get(source)!.push(target);
  }
  const layers: string[][] = [];
  let ready = [...waiting.keys()].filter(id => !waiting.get(id)!.size);
  while (ready.length) {
    layers.push(ready);
    ready = ready.flatMap(id => {
      waiting.delete(id);
      return (next.get(id) ?? []).filter(target => {
        const blockers = waiting.get(target)!;
        blockers.delete(id);
        return !blockers.size;
      });
    });
  }
  // Settled items may retain cyclic links. Keep those visible without following them forever.
  if (waiting.size) layers.push([...waiting.keys()]);
  const columns = Math.max(1, ...layers.map(layer => layer.length));
  const nodes = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, i) => layer.forEach((id, j) => {
    nodes.set(id, { x: 24 + (j + (columns - layer.length) / 2) * column, y: 32 + i * row });
  }));
  const edges = [...next].flatMap(([source, targets]) => targets.map(target => {
    const a = nodes.get(source)!, b = nodes.get(target)!;
    const x = a.x + cardWidth / 2, y = a.y + cardHeight, end = b.x + cardWidth / 2;
    // Skip-level edges travel around intervening cards.
    const path = b.y === a.y + row ? `M${x} ${y} C${x} ${y + 40} ${end} ${b.y - 40} ${end} ${b.y}`
      : `M${x} ${y} v20 H8 V${b.y - 20} H${end} V${b.y}`;
    return { source, target, path };
  }));
  return { nodes, edges, width: columns * column + 24, height: layers.length * row };
}

export function PlanCanvas(props: Props) {
  const { plan, tasks, selected, dependents, metadata, links } = planModel(props);
  const { nodes, edges, width, height } = dependencyLayout(plan);
  const current = useRef<HTMLAnchorElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const frame = viewport.current!;
    const observer = new ResizeObserver(() => setScale(Math.max(.75, Math.min(1, frame.clientWidth / width, frame.clientHeight / height))));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [width, height]);
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [selected, scale]);
  return <div className="board planCanvas">
    <div className="heading"><h2>Dependencies</h2>{selected && <a href="#plan">All dependencies</a>}</div>
    {selected && <div className="planSummary">
      <h2>{selected.title}</h2>{metadata(selected)}
      {selected.summary && <p>{selected.summary}</p>}
      {!!selected.blockedBy.length && <div>Depends on: {links(selected.blockedBy)}</div>}
      {!!dependents.length && <div>Needed for: {links(dependents.map(item => item.id))}</div>}
    </div>}
    <div ref={viewport} className="planViewport" role="region" aria-label="Task dependency graph" tabIndex={0}><div className="planGraph" style={{ width, height, zoom: scale }}>
      <svg width={width} height={height} aria-hidden="true">
        <defs><marker id="planArrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8Z" fill="context-stroke" /></marker></defs>
        {edges.map(({ source, target, path }, i) => <path key={i} d={path} markerEnd="url(#planArrow)" fill="none"
          className={selected?.id === source || selected?.id === target ? 'active' : undefined} />)}
      </svg>
      {[...nodes].map(([id, { x, y }]) => {
        const item = tasks.get(id);
        const style = { left: x, top: y, width: cardWidth, height: cardHeight };
        if (!item) return <div key={id} className="planNode" style={style}>{links([id])}<small>Prerequisite</small></div>;
        return <a key={id} className="planNode" style={style} href={`#${id}`} title={item.title}
          ref={item === selected ? current : undefined} aria-current={item === selected ? 'page' : undefined}>
          <b>{item.title}</b>{metadata(item)}
        </a>;
      })}
    </div></div>
  </div>;
}
