import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Frame, Prose, Rows, type Page } from './map-design.js';

type Atlas = NonNullable<Page['atlas']>;
// Each record type's name, in the order the columns appear.
const types: Record<string, string> = { outcome: 'Outcome', question: 'Question', task: 'Task', overview: 'Overview section', flow: 'Flow',
  step: 'Step', architecture: 'Component', code: 'Code file' };
const width = 200, height = 48, column = width + 88, row = height + 12, top = 32, reach = 40;
const href = (id: string) => `#map/${id}`;

type Column = { key: string; label: string; type?: string; ids: string[] };
/** The selected record between the records that link to it and the records it links to. A record linked both ways sits with the first group. */
export function linkedColumns(atlas: Atlas, picked: Atlas['nodes'][number]): Column[] {
  const from = [...new Set(atlas.edges.flatMap(e => e.to === picked.id && e.from !== picked.id ? [e.from] : []))];
  const to = [...new Set(atlas.edges.flatMap(e => e.from === picked.id && e.to !== picked.id && !from.includes(e.to) ? [e.to] : []))];
  return [{ key: 'from', label: `Linked from · ${from.length}`, ids: from }, { key: 'picked', label: types[picked.type], type: picked.type, ids: [picked.id] },
    { key: 'to', label: `Links to · ${to.length}`, ids: to }].filter(c => c.ids.length);
}
const place = (columns: Column[]) => new Map(columns.flatMap((c, x) => c.ids.map((id, y) => [id, { x: x * column, y: top + y * row }] as const)));

/**
 * The full map: every record as a node in its type's column, and every declared link as an arrow. Selecting a node keeps the canvas on screen.
 * With "Only linked records" on, a selected record's neighbours move beside it and every other record hides.
 */
export function AtlasCanvas({ atlas, selected, open }: { atlas: Atlas; selected?: string; /** Called when the reader picks a node. */ open: () => void }) {
  const [linked, setLinked] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const all = useMemo(() => {
    const columns: Column[] = Object.keys(types).map(type => ({ key: type, type, ids: atlas.nodes.filter(n => n.type === type).map(n => n.id) }))
      .filter(c => c.ids.length).map(c => ({ ...c, label: `${types[c.type]} · ${c.ids.length}` }));
    return { columns, at: place(columns) };
  }, [atlas]);
  const picked = atlas.nodes.find(n => n.id === selected);
  const focus = linked ? picked : undefined;
  const columns = focus ? linkedColumns(atlas, focus) : all.columns;
  const at = focus ? place(columns) : all.at;
  const size = { width: columns.length * column - 88 + reach, height: top + Math.max(...columns.map(c => c.ids.length)) * row };
  const edges = focus ? atlas.edges.filter(e => e.from === focus.id || e.to === focus.id) : atlas.edges;
  const near = new Set(atlas.edges.flatMap(e => e.from === selected ? [e.to] : e.to === selected ? [e.from] : []).concat(selected ?? []));
  // The linked view starts at the top left; leaving it returns to where the selected record sits among all records.
  useEffect(() => {
    const home = picked && all.at.get(picked.id);
    if (linked) scroll.current!.scrollTo({ left: 0, top: 0 });
    else if (home) scroll.current!.scrollTo({ left: home.x - column, top: home.y - 2 * row });
  }, [linked, linked && selected]);
  return <Frame className="atlas" label="All records">
    <label className="atlasFocus"><input type="checkbox" role="switch" checked={linked} onChange={e => setLinked(e.target.checked)} />Only linked records</label>
    <div ref={scroll} className="atlasScroll" role="region" aria-label="All records and their links" tabIndex={0}>
      <div className="atlasGraph" style={size} data-picked={picked && !focus || undefined}>
        <svg key={focus?.id} {...size} aria-hidden="true">
          <defs><marker id="atlasArrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8Z" fill="context-stroke" /></marker></defs>
          {edges.map((e, i) => {
            const a = at.get(e.from), b = at.get(e.to);
            if (!a || !b) return null;
            // An arrow leaves the side facing its target; within one column it loops out to the right.
            const back = a.x > b.x, x1 = a.x + (back ? 0 : width), x2 = b.x + (a.x < b.x ? 0 : width), y1 = a.y + height / 2, y2 = b.y + height / 2;
            return <path key={i} className={e.from === selected || e.to === selected ? 'active' : undefined} markerEnd="url(#atlasArrow)" fill="none"
              d={`M${x1} ${y1} C${x1 + (back ? -reach : reach)} ${y1} ${x2 + (a.x < b.x ? -reach : reach)} ${y2} ${x2} ${y2}`} />;
          })}
        </svg>
        {columns.map(({ key, type, label }, x) => <b key={key} className="atlasColumn" data-type={type} style={{ left: x * column }}>{type && <i aria-hidden="true" />}{label}</b>)}
        {atlas.nodes.map(n => {
          // A hidden record waits where it sits among all records, so it returns from there.
          const shown = at.get(n.id), spot = shown ?? all.at.get(n.id);
          return spot && <a key={n.id} className="atlasNode" data-type={n.type} data-near={near.has(n.id) || undefined} data-hidden={!shown || undefined} inert={!shown}
            style={{ left: spot.x, top: spot.y }} href={href(n.id)} title={n.title} aria-current={n.id === selected || undefined} onClick={open}><i aria-hidden="true" /><span>{n.title}</span></a>;
        })}
      </div>
    </div>
  </Frame>;
}

/** A field's value as written: lists and nested objects stay lists. */
function value(v: unknown): ReactNode {
  if (Array.isArray(v)) return v.every(x => typeof x !== 'object') ? v.join(', ') : <ul>{v.map((x, i) => <li key={i}>{value(x)}</li>)}</ul>;
  if (v && typeof v === 'object') return <ul>{Object.entries(v).map(([k, x]) => <li key={k}>{k}: {value(x)}</li>)}</ul>;
  return String(v);
}

/** Everything the selected record stores: its own fields by name, then the records it links to and the records that link to it. */
export function RecordSheet({ page, atlas }: { page: Page; atlas: Atlas }) {
  const { record: r, approved, verified, owner } = page.selected;
  const out = atlas.edges.filter(e => e.from === r.id), into = atlas.edges.filter(e => e.to === r.id);
  const skip = new Set(['title', 'summary', 'body', 'kind', ...out.map(e => e.field)]);
  const title = (id: string) => atlas.nodes.find(n => n.id === id)?.title ?? id;
  const list = (heading: string, edges: Atlas['edges'], end: 'from' | 'to') => edges.length > 0 && <><h3>{heading}</h3>
    <ul>{edges.map((e, i) => <li key={i}><span>{e.label} </span><a href={href(e[end])}>{title(e[end])}</a></li>)}</ul></>;
  return <section className="designDetails" aria-label={r.title}>
    <div className="eyebrow">{types[r.kind === 'design' ? r.view : r.kind]} · {approved ? 'Approved' : 'Awaiting review'}</div>
    <h2>{r.title}</h2>
    {r.summary && <p>{r.summary}</p>}
    <Prose>{r.body}</Prose>
    <Rows rows={[...Object.entries(r).filter(([field]) => !skip.has(field)).map(([field, v]) => [field, value(v)] as [string, ReactNode]),
      ['state', [verified && 'Verified', owner && `Claimed by ${owner}`].filter(Boolean).join(' · ')]]} />
    {list('Links to', out, 'to')}
    {list('Linked from', into, 'from')}
  </section>;
}
