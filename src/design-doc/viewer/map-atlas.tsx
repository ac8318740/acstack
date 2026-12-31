import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AlignmentGraph, AlignmentNode } from '../packs.js';
import { DESIGN_ROOT_GROUP } from '../review-protocol.js';
import { TYPES } from './element-metadata.js';
import { GraphCanvas } from './map-architecture.js';
import { Rows, type Page, type Select } from './map-design.js';

type Status = NonNullable<AlignmentNode['progress']>[number]['status'];
type Atlas = { nodes: { id: string; title: string; type: string; summary?: string; status?: Status; state?: string }[]; edges: NonNullable<Page['atlas']>['edges'] };
// Card types in the order the filters list them. The Design pages draw the types after `task`.
export const types = ['outcome', 'question', 'task', 'page', 'overview', 'flow', 'step', 'mock', 'architecture', 'code'];
const inDesign = (type: string) => types.indexOf(type) > 2;
/** What each type of card is, in a sentence a reader new to maps understands. A filter shows it as its tooltip. */
export const ABOUT: Record<string, string> = {
  outcome: 'A result the work must deliver. The top one is the objective of the whole map.',
  question: 'A decision someone must make. Work that depends on it waits for the answer.',
  task: 'One piece of work, with a check that proves it is done.',
  page: 'One page of the design: Overview, Flows, UI mocks, Architecture, or Code structure.',
  overview: 'A section of the Overview page, which explains the proposal in plain words.',
  flow: 'One example followed from start to finish, as a series of steps.',
  step: 'One action in a flow: who passes what to whom, and what results.',
  architecture: 'A part of the system: a person, an application, a store, or an outside system.',
  mock: 'An interactive preview of a proposed screen with sample data.',
  code: 'A source file the work adds or changes, with what it offers other code.',
};
// The Design page that draws each type of design record.
const pageOf: Record<string, string> = { overview: 'overview', flow: 'flow', step: 'flow', mock: 'mock', architecture: 'architecture', code: 'code' };
const PAGE = 'page:';
// What each card fill means, in the order the key lists them.
const fills: [Status, string][] = [['todo', 'To do or awaiting review'], ['in-progress', 'In progress'], ['blocked', 'Waiting or open question'], ['done', 'Done, answered, or approved']];
/** Whether a Map card stands for a Design page, which is no record: the server stores nothing under its ID. */
export const isPage = (id?: string) => Boolean(id?.startsWith(PAGE));
// Every link stays on the Map; a Design page's card offers the way to its page.
const href = (id: string) => `#map/${id}`;

/**
 * The atlas with a card for each Design page that has records, so every design record traces up to the objective:
 * the objective is described by each page, and a page contains the design records that no other record contains.
 * `pages` gives each page's title and the question it answers by view, in the order the cards are drawn.
 */
export function withPages(atlas: Atlas, objective: string, pages: Record<string, { title: string; question?: string }>): Atlas {
  const parts = new Set(atlas.edges.flatMap(e => e.field === 'home' ? [e.to] : []));
  const tops = atlas.nodes.filter(n => pageOf[n.type] && !parts.has(n.id));
  const shown = Object.keys(pages).filter(view => tops.some(n => pageOf[n.type] === view));
  return {
    nodes: [...atlas.nodes, ...shown.map(view => ({ id: PAGE + view, title: pages[view].title, type: 'page', summary: pages[view].question }))],
    edges: [...atlas.edges, ...shown.map(view => ({ from: objective, to: PAGE + view, label: 'Described by', field: 'page', drawn: true })),
      ...tops.map(n => ({ from: PAGE + pageOf[n.type], to: n.id, label: 'Contains', field: 'page', drawn: true }))],
  };
}

/** The diagram the shared canvas draws: every card of a type that is not hidden, and each drawn link between two of them, from the card above to the one below. */
export function mapGraph(name: string, atlas: Atlas, hidden: ReadonlySet<string> = new Set()): AlignmentGraph {
  const nodes = atlas.nodes.filter(n => !hidden.has(n.type));
  const ids = new Set(nodes.map(n => n.id));
  return {
    aggregateEdges: [], groups: [{ id: DESIGN_ROOT_GROUP, label: name, summary: name, sourceRefs: [] }],
    // The canvas names a type it does not list by its own name, which is how a record's type reaches the card.
    nodes: nodes.map(n => ({ id: n.id, groupId: DESIGN_ROOT_GROUP, label: n.title, summary: '', sourceRefs: [],
      // A record's own state is its only progress entry, which the card fills with and names.
      elementKind: n.type as AlignmentNode['elementKind'], progress: n.status && n.state ? [{ id: n.id, title: n.state, status: n.status }] : undefined })),
    edges: atlas.edges.flatMap((e, index) => e.drawn && ids.has(e.from) && ids.has(e.to) ? [{ id: `${e.from}:${index}`, fromNodeId: e.from, toNodeId: e.to,
      relationship: e.field, label: e.label, summary: e.label, sourceRefs: [] }] : []),
  };
}

/**
 * The Map: every record and Design page as a card, laid out from the objective down along the links that place it.
 * A card's outline color is its type and its fill is its status, which the card also names.
 * A record selected outside the canvas, such as from a link in its details, has its type shown again and the canvas moves to its card.
 * A filter hides one type of card, with the links that touch it. A right-click on a filter, or the menu key, offers to show only that type.
 */
export function MapCanvas({ page, atlas, selected, select }: { page: Page; atlas: Atlas; selected?: string; select: Select }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ type: string; opener: HTMLElement; left: number; top: number }>();
  const graph = useMemo(() => mapGraph(page.name, atlas, hidden), [page.name, atlas, hidden]);
  // The selection the canvas already shows: the one the page opened with, or the card last chosen on the canvas.
  const seen = useRef(selected);
  const [reveal, setReveal] = useState<{ id: string }>();
  useEffect(() => {
    if (!selected || selected === seen.current) return;
    const type = atlas.nodes.find(n => n.id === selected)?.type;
    // The record's page may still be loading; the next load runs this again.
    if (!type) return;
    seen.current = selected;
    setHidden(hidden => hidden.has(type) ? new Set([...hidden].filter(t => t !== type)) : hidden);
    setReveal({ id: selected });
  }, [selected, atlas]);
  const toggle = (type: string) => setHidden(new Set(hidden.has(type) ? [...hidden].filter(t => t !== type) : [...hidden, type]));
  // Choosing or Escape returns focus to the filter the menu came from.
  const close = (hide?: string[]) => { if (hide) setHidden(new Set(hide)); menu?.opener.focus(); setMenu(undefined); };
  return <GraphCanvas className="atlas" label="Map" graph={graph} selected={selected} start={selected ?? page.objective.id} reveal={reveal}
    select={id => { seen.current = id; select(id); }} controls={<div className="atlasKey">
    <div role="group" aria-label="Card types shown">{types.map(type => {
      const count = atlas.nodes.filter(n => n.type === type).length;
      return count > 0 && <button key={type} type="button" data-kind={type} data-design={inDesign(type) || undefined} aria-pressed={!hidden.has(type)}
        data-tooltip={ABOUT[type]} data-tooltip-note={inDesign(type) ? 'On a Design page' : 'In Plan or Needs you, not on a Design page'} data-tooltip-hint="Right-click to show only this type"
        data-tooltip-mark={inDesign(type) ? 'flag' : undefined} onClick={() => toggle(type)} onContextMenu={event => {
        event.preventDefault();
        const box = event.currentTarget.getBoundingClientRect();
        // The menu key reports no pointer position, so the menu opens under the filter. It stays inside a narrow window.
        setMenu({ type, opener: event.currentTarget, left: Math.min(event.clientX || box.left, innerWidth - 200), top: event.clientY || box.bottom });
      }}>{TYPES[type]} · {count}</button>;
    })}</div>
    <small>Fill shows the status:{fills.map(([status, label]) => <span key={status}><i aria-hidden="true" data-status={status} />{label}</span>)}</small>
    {menu && <div role="menu" aria-label={TYPES[menu.type]} className="atlasMenu" style={{ left: menu.left, top: menu.top }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(undefined); }} onKeyDown={event => {
        if (event.key === 'Escape') close();
        if (!event.key.startsWith('Arrow')) return;
        // With two items, every arrow key moves to the other one.
        event.preventDefault();
        ([...event.currentTarget.children] as HTMLElement[]).find(item => item !== document.activeElement)?.focus();
      }}>
      <button type="button" role="menuitem" autoFocus onClick={() => close(types.filter(type => type !== menu.type))}>Only {TYPES[menu.type]}</button>
      <button type="button" role="menuitem" onClick={() => close([])}>Show all types</button>
    </div>}
  </div>} />;
}

/** A field's value as written: lists and nested objects stay lists. */
function value(v: unknown): ReactNode {
  if (Array.isArray(v)) return v.every(x => typeof x !== 'object') ? v.join(', ') : <ul>{v.map((x, i) => <li key={i}>{value(x)}</li>)}</ul>;
  if (v && typeof v === 'object') return <ul>{Object.entries(v).map(([k, x]) => <li key={k}>{k}: {value(x)}</li>)}</ul>;
  return String(v);
}

/**
 * The selected card's summary and links. Expand Record fields to inspect the stored values.
 * A Design page's card has no record, so it shows the question the page answers and a link that opens the page.
 */
export function RecordSheet({ page, atlas, selected }: { page: Page; atlas: Atlas; selected?: string }) {
  const { record: r, approved, verified, owner } = page.selected;
  const card = isPage(selected) ? atlas.nodes.find(n => n.id === selected) : undefined;
  const id = card?.id ?? r.id;
  const out = atlas.edges.filter(e => e.from === id), into = atlas.edges.filter(e => e.to === id);
  // A field that names another record is listed as a link, under whichever record the link starts from.
  const skip = new Set(['title', 'summary', 'body', 'kind', ...[...out, ...into].map(e => e.field)]);
  const node = (id: string) => atlas.nodes.find(n => n.id === id);
  // A link reads from the record it starts at: "Needs X" among that record's outgoing links, "X needs this" among the incoming links of the record it reaches.
  // The linked record's type sits at the row's end, since two records of different types can share a title.
  const list = (heading: string, edges: Atlas['edges'], end: 'from' | 'to') => edges.length > 0 && <><h3>{heading}</h3>
    <ul className="links">{edges.map((e, i) => <li key={i}><div>{end === 'to' && `${e.label} `}<a href={node(e[end])?.type === 'question' ? `#item/${e[end]}` : href(e[end])}>{node(e[end])?.title ?? e[end]}</a>{end === 'from' && ` ${e.label.toLowerCase()} this`}</div>
      <small>{TYPES[node(e[end])?.type ?? '']}</small></li>)}</ul></>;
  return <section className="designDetails" aria-label={card?.title ?? r.title}>{card ? <>
    <div className="eyebrow">{TYPES.page}</div>
    <h2>{card.title}</h2>
    {card.summary && <p>{card.summary}</p>}
    <p><a href={`#design/${card.id.slice(PAGE.length)}`}>Open the {card.title} page</a></p>
  </> : <>
    <div className="eyebrow">{TYPES[r.kind === 'design' ? r.view : r.kind]} · {approved ? 'Approved' : 'Awaiting approval'}</div>
    <h2>{r.title}</h2>
    {r.summary && <p>{r.summary}</p>}
    {r.kind === 'design' || r.body ? <a className="openFull" href={`#item/${r.id}/full`}>View full details</a> : null}
    <Rows rows={[['State', [verified && 'Verified', owner && `Claimed by ${owner}`].filter(Boolean).join(' · ')]]} />
    <details><summary>Record fields</summary>
      <Rows rows={Object.entries(r).filter(([field]) => !skip.has(field)).map(([field, v]) => [field, value(v)])} />
    </details>
  </>}
    {list('Outgoing links', out, 'to')}
    {list('Incoming links', into, 'from')}
  </section>;
}
