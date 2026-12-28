import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Maximize2, MessageSquarePlus, Minimize2 } from 'lucide-react';
import type { workspace } from '../../cli/maps.js';
import { SidebarMarkdown } from './sidebar-markdown.js';

/**
 * What the server sends for one screen. On a Design page, `figure` holds every design record with its review state.
 * `before` is the side of the change the reader chose to see: today's design when true, the proposed one otherwise.
 */
export type Page = ReturnType<typeof workspace> & { before?: boolean };
export type Design = Page['figure'][number]['record'];
/** Selects a record: its page stays on screen and the drawer opens on `panel` (details unless stated). */
export type Select = (id: string, panel?: 'details' | 'review') => void;
/**
 * One Design page. The workspace draws the title, `lead`, and `Figure` on the page, and `Facts` in the drawer once a record is selected.
 * A page without `Facts` already says everything in its figure, so the drawer offers only the review.
 */
export type DesignPage = {
  title: string;
  /** The question the page answers, shown where the reader chooses a page. */
  question: string;
  /** Set when the figure draws one side of the change at a time, so the Before and After control applies. */
  sides?: true;
  lead: (page: Page) => string | undefined;
  Figure: (props: { page: Page; selected?: string; select: Select }) => ReactNode;
  Facts?: (props: { page: Page; record: Design }) => ReactNode;
};

export const words = (value: string) => value[0].toUpperCase() + value.slice(1).replace('-', ' ');
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
/** Every record of one view, in the order written, whichever side of the change is on screen. */
export const every = <V extends Design['view']>(page: Page, view: V) =>
  page.figure.flatMap(({ record }) => record.view === view ? [record as Extract<Design, { view: V }>] : []);
/** The records of one view that exist on the side of the change on screen, in that side's words: before, a changed record says what it does today. */
export const only = <V extends Design['view']>(page: Page, view: V) => every(page, view).flatMap(r =>
  r.change === (page.before ? 'added' : 'removed') ? [] : [page.before && r.before ? { ...r, summary: r.before } : r]);
const title = (page: Page, id?: string) => page.figure.find(f => f.record.id === id)?.record.title ?? id;

export function Prose({ children }: { children?: string }) {
  return children ? <div className="markdown"><SidebarMarkdown hideImages>{children}</SidebarMarkdown></div> : null;
}
/** "Added", "Changed", or "Removed" in words and colour; nothing for a record that stays as it is. */
export function Change({ value }: { value?: Design['change'] }) {
  return value ? <span className="change" data-change={value}>{words(value)}</span> : null;
}
/** A link to a design record, which opens that record's page with it selected. */
export function Ref({ page, id }: { page: Page; id: string }) {
  return <a href={`#item/${id}`}>{title(page, id)}</a>;
}
/** The control that selects a record inside a figure. */
export function Pick({ id, selected, select, children }: { id: string; selected?: string; select: Select; children: ReactNode }) {
  return <a href={`#item/${id}`} aria-current={selected === id || undefined} onClick={e => { e.preventDefault(); select(id); }}>{children}</a>;
}
/** Opens the review for one block. It sits in the block's top right corner and shows on hover or keyboard focus. */
export function CommentButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="annotate comment" aria-label={`Comment on ${label}`} title={`Comment on ${label}`} onClick={onClick}>
    <MessageSquarePlus size={16} aria-hidden="true" /></button>;
}
/**
 * A figure with its controls in the top right corner: a comment button when `comment` is given, and an expand button.
 * Expanded, the figure fills the page area between the drawers until the reader collapses it or presses Escape.
 */
export function Frame({ className, label, comment, children }: {
  className: string; label: string; comment?: () => void;
  /** A function receives whether the figure fills the page. */
  children: ReactNode | ((full: boolean) => ReactNode);
}) {
  const [full, setFull] = useState(false);
  const figure = useRef<HTMLElement>(null);
  useEffect(() => {
    // Collapsing brings the rest of the page back, so the figure returns to view.
    if (!full) { if (figure.current?.dataset.opened) figure.current.scrollIntoView({ block: 'nearest' }); return; }
    figure.current!.dataset.opened = 'true';
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target instanceof Element && e.target.closest('dialog'))) setFull(false); };
    addEventListener('keydown', close);
    return () => removeEventListener('keydown', close);
  }, [full]);
  const action = `${full ? 'Collapse' : 'Expand'} ${label}`;
  return <figure ref={figure} className={`designFigure ${className}`} data-full={full || undefined}>
    <div className="corner">
      {comment && <CommentButton label={label} onClick={comment} />}
      <button type="button" className="annotate" aria-label={action} title={action} aria-expanded={full} onClick={() => setFull(!full)}>
        {full ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}</button>
    </div>
    {typeof children === 'function' ? children(full) : children}
  </figure>;
}
/** Label and value rows; a row without a value is left out. */
export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  const filled = rows.filter(([, value]) => value);
  return filled.length ? <dl>{filled.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null;
}
/** A table whose first column names each row; a row with one cell is a heading across the table. On a narrow page each row stacks into labelled lines. */
export function Table({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return <div className="tableScroll"><table className="designTable">
    <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map(([name, ...cells], index) => <tr key={index}>
      <th scope={cells.length ? 'row' : 'rowgroup'} colSpan={cells.length ? undefined : columns.length}>{name}</th>
      {cells.map((cell, at) => <td key={at} data-label={columns[at + 1]}>{cell}</td>)}
    </tr>)}</tbody>
  </table></div>;
}
/** A titled list of links to records, each with optional words before it and a note under it; nothing when the list is empty. */
export function Refs({ title, page, links = [] }: { title: string; page: Page; links?: { id: string; before?: string; after?: string }[] }) {
  return links.length ? <><h3>{title}</h3><ul>{links.map((l, index) =>
    <li key={index}>{l.before && <span>{l.before} </span>}<Ref page={page} id={l.id} />{l.after && <small>{l.after}</small>}</li>)}</ul></> : null;
}

const kinds = { overview: 'section', flow: 'flow', step: 'step', architecture: 'component', code: 'file' };
/** Everything recorded about the selected record: what all records share, then its page's `Facts`. Nothing when `selected` is not a design record. */
export function Details({ page, selected, Facts }: { page: Page; selected?: string; Facts: NonNullable<DesignPage['Facts']> }) {
  const shown = page.figure.find(({ record }) => record.id === selected);
  if (!shown) return null;
  const r = shown.record;
  return <section className="designDetails" aria-label={r.title}>
    <div className="eyebrow">{words((r.view === 'architecture' && r.role) || kinds[r.view])}{r.change && <> · <Change value={r.change} /></>} · {shown.approved ? 'Approved' : 'Awaiting review'}</div>
    <h2>{r.title}</h2>
    {r.summary && <p>{r.summary}</p>}
    <Prose>{r.body}</Prose>
    {r.before && <><h3>Today</h3><p>{r.before}</p></>}
    <Facts page={page} record={r} />
    {shown.gaps.length > 0 && <><h3>Missing before approval</h3><ul>{shown.gaps.map(gap => <li key={gap}>{gap.slice(gap.indexOf(': ') + 2)}</li>)}</ul></>}
  </section>;
}

/** Overview page: why, in prose, then every part that changes with today beside proposed, then the open decisions. */
export const overview: DesignPage = {
  title: 'Overview',
  question: 'Why change it, and what changes?',
  lead: page => page.objective.summary,
  Figure({ page, selected, select }) {
    const changes = every(page, 'architecture').filter(r => r.change);
    const tally = (['changed', 'added', 'removed'] as const).map(change => [changes.filter(r => r.change === change).length, change] as const)
      .filter(([n]) => n).map(([n, change]) => `${n} ${change}`).join(', ');
    return <>
      <Prose>{page.objective.body}</Prose>
      {every(page, 'overview').map(r => <section key={r.id} className="commentable" aria-current={selected === r.id || undefined}>
        <CommentButton label={r.title} onClick={() => select(r.id, 'review')} />
        <h2>{r.title}</h2>
        {r.summary && <p>{r.summary}</p>}
        <Prose>{r.body}</Prose>
      </section>)}
      {changes.length > 0 && <section className="records"><h2>What changes</h2><p>{words(tally)}.</p>
        <Table columns={['Part', 'Change', 'Today', 'Proposed']} rows={changes.map(r =>
          [<Ref page={page} id={r.id} />, <Change value={r.change} />, r.before, r.change !== 'removed' && r.summary])} /></section>}
      {page.decisions.length > 0 && <section><h2>Decisions needed</h2>
        <ul>{page.decisions.map(d => <li key={d.id}><a href={`#item/${d.id}`}>{d.title}</a></li>)}</ul></section>}
    </>;
  },
};

/** A flow's steps, each after the steps its `after` names and otherwise in the order they were written. */
function stepsOf(page: Page, flow: string) {
  const steps = only(page, 'step').filter(s => s.home === flow);
  const seen = new Set<string>(), ordered: typeof steps = [];
  const place = (s: typeof steps[number]) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    for (const id of s.after ?? []) { const earlier = steps.find(other => other.id === id); if (earlier) place(earlier); }
    ordered.push(s);
  };
  steps.forEach(place);
  return ordered;
}

/** Flows page: each flow's steps as rows against the components they touch, with an arrow from sender to receiver. */
export const flows: DesignPage = {
  title: 'Flows',
  question: 'What happens, step by step, including when something fails?',
  sides: true,
  lead: page => `${count(only(page, 'flow').length, 'flow')}. Select a step to see what it carries, its result, and what happens when it fails.`,
  Figure({ page, selected, select }) {
    return <>{only(page, 'flow').map(flow => {
      const rows = stepsOf(page, flow.id);
      const lanes = only(page, 'architecture').map(c => c.id).filter(id => rows.some(s => s.from === id || s.to === id));
      return <Frame className="flow" key={flow.id} label={flow.title} comment={() => select(flow.id, 'review')}>
        <figcaption><h2>{flow.title} <Change value={flow.change} /></h2>
          {flow.summary && <p>{flow.summary}</p>}
          {flow.example && <p>Example: {flow.example}</p>}</figcaption>
        {/* Past six components the columns are too narrow to read, so each step names its two components in words. */}
        <table className="designTable" data-lanes={lanes.length > 6 ? 'many' : undefined}>
          <thead><tr><th scope="col">Step</th>{lanes.map(id => <th key={id} scope="col"><Ref page={page} id={id} /></th>)}</tr></thead>
          <tbody>{rows.map((s, index) => {
            const from = lanes.indexOf(s.from ?? ''), to = lanes.indexOf(s.to ?? '');
            const [first, last] = from < 0 || to < 0 ? [-1, -1] : [Math.min(from, to), Math.max(from, to)];
            return <tr key={s.id}>
              <th scope="row"><div><span>{index + 1}</span><div><Pick id={s.id} selected={selected} select={select}>{s.title}</Pick> <Change value={s.change} />
                {s.from && s.to && <small>{title(page, s.from)} → {title(page, s.to)}</small>}</div></div></th>
              {lanes.map((id, at) => at < first || at > last ? <td key={id} /> : at > first ? null :
                <td key={id} colSpan={last - first + 1} data-to={to > from ? 'end' : to < from ? 'start' : 'self'}
                  style={{ '--n': last - first + 1 } as CSSProperties}><i aria-hidden="true" /></td>)}
            </tr>;
          })}</tbody>
        </table>
      </Frame>;
    })}</>;
  },
  Facts({ page, record: r }) {
    return r.view === 'step' && <>
      <Rows rows={[['From', r.from && <Ref page={page} id={r.from} />], ['To', r.to && <Ref page={page} id={r.to} />],
        ['Carries', r.carries], ['Result', r.outcome], ['If it fails', r.exceptions]]} />
      <Refs title="Happens after" page={page} links={r.after?.map(id => ({ id }))} />
    </>;
  },
};

const folder = (path = '') => path.slice(0, path.lastIndexOf('/') + 1);
/** Code structure page: the files the change touches, grouped by folder, with what each is responsible for and which part it belongs to. */
export const code: DesignPage = {
  title: 'Code structure',
  question: 'Which files change, and what is each responsible for?',
  sides: true,
  lead: page => `${count(only(page, 'code').length, 'file')}. Select one to see its interface, what uses it, and how it fails.`,
  Figure({ page, selected, select }) {
    const files = only(page, 'code').map(r => ({ r, path: r.path ?? r.title })).sort((a, b) => a.path.localeCompare(b.path));
    return <Frame className="codeTree records" label="Code structure"><Table columns={['Path', 'Change', 'Responsibility', 'Part of']} rows={files.flatMap(({ r, path }, index) => [
      ...folder(path) !== folder(files[index - 1]?.path) ? [[<code>{folder(path)}</code>]] : [],
      [<Pick id={r.id} selected={selected} select={select}><code>{path.slice(folder(path).length)}</code></Pick>, <Change value={r.change} />, r.summary,
        r.references?.map(id => <div key={id}><Ref page={page} id={id} /></div>)],
    ])} /></Frame>;
  },
  Facts({ page, record: r }) {
    return r.view === 'code' && <>
      <Rows rows={[['Path', r.path && <code>{r.path}</code>], ['If it fails', r.failures]]} />
      {r.interfaces && <h3>Interface</h3>}
      {r.interfaces?.map(i => <div key={i.signature}><p><code>{i.signature}</code>{i.existing && ' (unchanged)'}</p>
        {i.results && <Table columns={['Result', 'When']} rows={i.results.map(o => [o.result, o.when])} />}</div>)}
      <Refs title="Uses" page={page} links={r.uses?.map(u => ({ id: u.to, after: u.label }))} />
      <Refs title="Used by" page={page} links={every(page, 'code').flatMap(o => (o.uses ?? []).filter(u => u.to === r.id).map(u => ({ id: o.id, after: u.label })))} />
      <Refs title="Part of" page={page} links={r.references?.map(id => ({ id }))} />
    </>;
  },
};
