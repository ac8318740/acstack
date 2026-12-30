import { useEffect, useRef, useState } from 'react';
import { Table } from './map-design.js';
import type { PlanItem } from '../packs.js';
import { hoursLeft, planBacklinks, readyItems, stillToDecide } from './doc-model.js';
import { Switcher } from './controls.js';
import { Dropdown } from './dropdown.js';
import { SidebarMarkdown } from './sidebar-markdown.js';
import './plan.css';

export const planViews = ['List', 'Dependencies', 'Gantt', 'Kanban'];
export type PlanControls = { view?: number; setView?: (view: number) => void; scale?: string; setScale?: (scale: string) => void };
type Label = { id: string; label: string };
type Props = { pack: { graph: { nodes: Label[] }; designDocument?: { id?: string; rootId?: string; plan?: PlanItem[]; sections?: Label[] } }; active: { id: string } } & PlanControls;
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
  const sections = doc?.sections ?? [];
  const tasks = new Map(plan.map(item => [item.id, item]));
  const selected = tasks.get(active.id);
  const ready = new Set(readyItems(plan));
  const labels = new Map([...sections, ...pack.graph.nodes].map(item => [item.id, item.label]));
  const dependents = selected ? plan.filter(item => item.blockedBy.includes(selected.id)) : [];
  const stateOf = (item: PlanItem) => stillToDecide(item) ? 'Still to decide' : ready.has(item) ? 'Ready to start' : item.status === 'todo' ? 'Blocked' : status[item.status];
  function metadata(item: PlanItem) {
    const state = stateOf(item);
    return <small>{[item.kind !== 'work' && kind[item.kind], state, item.progressNote, item.estimate && `${item.estimate} h`].filter(Boolean).join(' · ')}
      {item.critical && <strong> · Critical path</strong>}</small>;
  }
  function reference(id: string) {
    const label = tasks.get(id)?.title ?? labels.get(id);
    if (label) return <a href={`#${id}`}>{label}</a>;
    if (id === doc?.rootId || id === doc?.id || id === 'design:root') return <a href="#brief">Overview</a>;
    return <span>{id}</span>;
  }
  function links(ids: string[]) {
    if (ids.length === 1) return reference(ids[0]);
    return <ul>{[...new Set(ids)].map(id => <li key={id}>{reference(id)}</li>)}</ul>;
  }
  function prerequisites(item: PlanItem) {
    const titles = (ids: string[]) => ids.map(id => tasks.get(id)?.title ?? labels.get(id) ?? id).join(', ');
    return <>{item.blockedBy.length > 0 && <small>Depends on: {titles(item.blockedBy)}</small>}
      {!!item.finishAfter?.length && <small>Finish after: {titles(item.finishAfter)}</small>}</>;
  }
  return { plan, sections, tasks, selected, dependents, metadata, links, stateOf, prerequisites };
}

export function PlanDocument(props: Props) {
  const { plan, sections, selected, dependents, metadata, links, stateOf, prerequisites } = planModel(props);
  const { view = 0, setView } = props;
  if (selected) {
    const { answers, blockers } = planBacklinks(selected, props.pack);
    return <>
      <div className="eyebrow">Plan / {kind[selected.kind]} {selected.id}</div>
      <h1>{selected.title}</h1>
      {selected.summary && <p className="lead" data-annotate-type="task" data-annotate-id={selected.id}>{selected.summary}</p>}
      <dl className="facts planFacts">
        <dt>Progress</dt><dd>{metadata(selected)}</dd>
        {answers && <><dt>{sections.some(section => section.id === answers) ? 'Overview section' : props.pack.graph.nodes.some(node => node.id === answers) ? 'Architecture' : 'Related to'}</dt><dd>{links([answers])}</dd></>}
        {blockers.length > 0 && <><dt>Depends on</dt><dd>{links(blockers)}</dd></>}
        {dependents.length > 0 && <><dt>Needed for</dt><dd>{links(dependents.map(item => item.id))}</dd></>}
      </dl>
      {selected.detail && <div className="markdown" data-annotate-type="task" data-annotate-id={selected.id}><SidebarMarkdown hideImages>{selected.detail}</SidebarMarkdown></div>}
      {selected.doneWhen && <section><h2>Done when</h2><div className="markdown"><SidebarMarkdown hideImages>{selected.doneWhen}</SidebarMarkdown></div></section>}
      <a className="return" href="#plan">All plan items</a>
    </>;
  }
  const groups = new Map([...sections, ...props.pack.graph.nodes].map(target => [target.id, [] as PlanItem[]]));
  const other: PlanItem[] = [];
  for (const item of plan) (groups.get(item.answers ?? '') ?? other).push(item);
  function section(items: PlanItem[], target?: string) {
    if (!items.length) return null;
    const owners = items.some(item => item.owner);
    const estimates = items.some(item => item.estimate);
    return <section key={target} className="planGroup records">
      {target ? <h2>{links([target])}</h2> : items.length !== plan.length && <h2>Other work</h2>}
      {items.length > 1 && items.length !== plan.length && <p>{progress(items)}</p>}
      <Table columns={['Task', 'State', ...(owners ? ['Owner'] : []), 'Dependencies', ...(estimates ? ['Estimate'] : [])]} rows={items.map(item => {
        const state = stateOf(item);
        return [
          <><a href={`#${item.id}`}><b>{item.title}</b></a>{item.kind !== 'work' && <small>{kind[item.kind]}</small>}</>,
          <><span className="progress-pill" data-status={state === 'Blocked' ? 'blocked' : item.status}>{state}</span>
            {item.critical && <small><strong>Critical path</strong></small>}{item.progressNote && <small>{item.progressNote}</small>}</>,
          ...(owners ? [item.owner ?? 'Unassigned'] : []),
          <>{item.blockedBy.length ? links(item.blockedBy) : !item.finishAfter?.length && 'None'}
            {!!item.finishAfter?.length && <div>Finish after: {links(item.finishAfter)}</div>}</>,
          ...(estimates ? [item.estimate ? `${item.estimate} h` : 'Unknown'] : []),
        ];
      })} />
    </section>;
  }
  return <>
    <h1>Plan</h1>
    <p className="lead">{plan.length ? progress(plan) : 'No work planned yet.'}</p>
    {setView && <div className="planTools"><Switcher label="Plan view" labels={planViews} selection={view} onChange={setView} /></div>}
    {view === 0 && <>{[...groups].map(([id, items]) => section(items, id))}{section(other)}</>}
    {view === 1 && <PlanCanvas {...props} />}
    {view === 2 && <Gantt plan={plan} scale={props.scale} setScale={props.setScale} />}
    {view === 3 && <div className="planBoard">
      {['Ready to start', 'In progress', 'Blocked', 'Still to decide', 'Done'].map(state => {
        const items = plan.filter(item => stateOf(item) === state);
        if (!items.length && state === 'Still to decide') return null;
        return <section key={state}><h2>{state}{'\u00a0'}<small>{items.length}</small></h2>
          {items.map(item => <a key={item.id} href={`#${item.id}`}><b>{item.title}</b>{metadata(item)}{prerequisites(item)}</a>)}
        </section>;
      })}
    </div>}
  </>;
}

const cardWidth = 220, cardHeight = 128, column = cardWidth + 24, row = cardHeight + 64;

/** A row can start once every prerequisite in the rows above it is done. */
function dependencyLayers(plan: PlanItem[]) {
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
  return { layers, next };
}

const units = { Minutes: 1 / 60, Hours: 1, Days: 24, Weeks: 168 };

export function timeline(plan: PlanItem[]) {
  const items = new Map(plan.map(item => [item.id, item]));
  const starts = new Map<string, number>();
  const ends = new Map<string, number>();
  const ordered: PlanItem[] = [];
  for (const id of dependencyLayers(plan).layers.flat()) {
    const item = items.get(id);
    if (!item) continue;
    ordered.push(item);
    // An unknown finish time also makes every downstream start unknown.
    if (!item.estimate || !item.blockedBy.every(key => ends.has(key))) continue;
    const start = Math.max(0, ...item.blockedBy.map(key => ends.get(key)!));
    starts.set(id, start);
    ends.set(id, start + item.estimate);
  }
  const duration = Math.max(0, ...ends.values());
  let unit: keyof typeof units = 'Hours';
  if (duration >= units.Weeks) unit = 'Weeks';
  else if (duration >= units.Days) unit = 'Days';
  else if (duration > 0 && duration < 1) unit = 'Minutes';
  return { ordered, starts, duration, unit };
}

function Gantt({ plan, scale = 'Auto', setScale }: { plan: PlanItem[] } & PlanControls) {
  const { ordered, starts, duration, unit } = timeline(plan);
  const options = Object.entries(units).map(([label, hours]) => ({ label, value: label, hours }));
  const { label, hours } = options.find(option => option.value === scale) ?? { label: unit, hours: units[unit] };
  const format = (time: number) => Number((time / hours).toPrecision(4));
  return <section className="planTimeline">
    <div className="planTools"><h2>Time from start</h2>
      {setScale && <Dropdown label="Timeline scale" value={scale} onChange={setScale} options={[{ label: `Auto (${unit.toLowerCase()})`, value: 'Auto' }, ...options]} />}
    </div>
    <p>Independent tasks can run in parallel. A day is 24 hours. A week is 7 days.</p>
    <div className="planScroll" role="region" aria-label="Relative timeline" tabIndex={0}>
      {duration > 0 && <div className="planAxis"><b>{label}</b><div>{[0, 1, 2, 3, 4].map(i => <span key={i}>{format(duration * i / 4)}</span>)}</div></div>}
      {ordered.map(item => {
        const start = starts.get(item.id);
        return <a key={item.id} href={`#${item.id}`}>
          <div><b>{item.title}</b><small>{start === undefined ? item.estimate ? 'Waiting on prerequisite timing' : 'Needs estimate' : `${format(start)} to ${format(start + item.estimate!)} ${label.toLowerCase()}`}{item.critical && ' · Critical path'}</small></div>
          <div className="planTrack">{start !== undefined && <span className={item.critical ? 'critical' : undefined} style={{ marginLeft: `${100 * start / duration}%`, width: `${100 * item.estimate! / duration}%` }} />}</div>
        </a>;
      })}
    </div>
  </section>;
}

export function dependencyLayout(plan: PlanItem[]) {
  const { layers, next } = dependencyLayers(plan);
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
