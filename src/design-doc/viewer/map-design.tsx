import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight, Maximize2, MessageSquarePlus, Minimize2, RotateCcw } from 'lucide-react';
import type { workspace } from '../../cli/maps.js';
import { SidebarMarkdown } from './sidebar-markdown.js';

/**
 * What the server sends for one screen. On a Design page, `figure` holds every design record with its review state.
 * `before` is the side of the change the reader chose to see: today's design when true, the proposed one otherwise.
 */
export type Page = ReturnType<typeof workspace> & { before?: boolean };
export type Design = Page['figure'][number]['record'];
/** Selects a record: its page stays on screen and the drawer opens on `panel` (details unless stated). */
export type Select = (id: string, panel?: 'details' | 'comments' | 'approval') => void;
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
  Facts?: (props: { page: Page; record: Design; compact: boolean }) => ReactNode;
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
/** "Added", "Changed", or "Removed" in words and color; nothing for a record that stays as it is. */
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
/** Opens the comments for one block. It sits in the block's top right corner and shows on hover or keyboard focus. */
export function CommentButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="annotate comment" aria-label={`Comment on ${label}`} title={`Comment on ${label}`} onClick={onClick}>
    <MessageSquarePlus size={16} aria-hidden="true" /></button>;
}
/**
 * A figure with its controls in the top right corner: a comment button when `comment` is given, and an expand button.
 * Expand within the browser tab, preserving the live diagram or mock.
 */
export function Frame({ className, label, comment, reset, children }: {
  className: string; label: string; comment?: () => void; reset?: () => void;
  /** A function receives whether the figure fills the page. */
  children: ReactNode | ((full: boolean, exit: () => void) => ReactNode);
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
  return <figure ref={figure} className={`designFigure ${className}`} data-full={full || undefined}
    onClickCapture={e => { if (full && (e.target as Element).closest('a, .comment')) setFull(false); }}>
    <div className="corner">
      {reset && <button className="annotate" type="button" title="Reset preview" aria-label="Reset preview" onClick={reset}><RotateCcw size={16} aria-hidden="true" /></button>}
      {comment && <CommentButton label={label} onClick={comment} />}
      <button type="button" className="annotate" aria-label={action} title={action} aria-expanded={full} onClick={() => setFull(!full)}>
        {full ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}</button>
    </div>
    {typeof children === 'function' ? children(full, () => setFull(false)) : children}
  </figure>;
}
/** Label and value rows; a row without a value is left out. */
export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  const filled = rows.filter(([, value]) => value);
  return filled.length ? <dl>{filled.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null;
}
/** A table whose first column names each row; a row with one cell is a heading across the table. On a narrow page each row stacks into labeled lines. */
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

const kinds = { overview: 'section', flow: 'flow', step: 'step', mock: 'UI mock', architecture: 'component', code: 'file' };
/** The inspector keeps the summary, review gaps, and related records. Full details adds the rationale and technical facts. */
export function Details({ page, selected, Facts, Title = 'h2', fullHref }: { page: Page; selected?: string; Facts: NonNullable<DesignPage['Facts']>; /** `h1` when the details are the page itself. */ Title?: 'h1' | 'h2';
  /** In the inspector, link to the body instead of squeezing it into the drawer. */ fullHref?: string }) {
  const shown = page.figure.find(({ record }) => record.id === selected);
  if (!shown) return null;
  const r = shown.record;
  return <section className="designDetails" aria-label={r.title}>
    <div className="eyebrow"><span>{words((r.view === 'architecture' && r.role) || kinds[r.view])}{r.change && <> · <Change value={r.change} /></>} · {shown.approved ? 'Approved' : 'Awaiting approval'}</span>
    </div>
    <Title>{r.title}</Title>
    {r.summary && <p>{r.summary}</p>}
    {fullHref ? <a className="openFull" href={fullHref}>View full details</a> : <>
      <Prose>{r.body}</Prose>
      {r.before && <><h3>Today</h3><p>{r.before}</p></>}
    </>}
    <MockLinks page={page} record={r} />
    <Facts page={page} record={r} compact={Boolean(fullHref)} />
    {!fullHref && page.questions?.length > 0 && page.selected.record.id === r.id && <><h3>Decisions</h3>
      <ul>{page.questions.map(({ record }) => <li key={record.id}><a href={`#item/${record.id}`}>{record.title}</a></li>)}</ul></>}
    {shown.gaps.length > 0 && <><h3>Missing before approval</h3><ul>{shown.gaps.map(gap => <li key={gap}>{gap.slice(gap.indexOf(': ') + 2)}</li>)}</ul></>}
  </section>;
}

function MockLinks({ page, record }: { page: Page; record: Design }) {
  if (page.before || !record.references) return null;
  const flow = record.view === 'step' && page.figure.find(f => f.record.id === record.home)?.record;
  return every(page, 'mock').filter(m => record.references!.includes(m.id) && !(flow && flow.references?.includes(m.id))).map(m =>
    <a className="tryMock" key={m.id} href={`#item/${m.id}`}>Try preview: {m.title}</a>);
}

export const mocks: DesignPage = {
  title: 'UI mocks', question: 'What will people see and do?',
  lead: () => 'Try the proposed screens with sample data. Changes inside a preview are temporary.',
  Figure({ page, selected, select }) {
    const [reset, restart] = useState(0);
    const screens = every(page, 'mock');
    const current = screens.find(m => m.id === selected);
    if (!current) return <div className="rows">{screens.map(m => <a key={m.id} href={`#item/${m.id}`}><div><b>{m.title}</b>{m.summary && <p>{m.summary}</p>}</div><small>Open preview</small></a>)}</div>;
    const source = page.selected.record.id === current.id && page.preview;
    const related = page.figure.flatMap(({ record }) => record.references?.includes(current.id) ? [{ id: record.id, before: `${words(kinds[record.view])}:` }] : []);
    return <>
      <Frame className="mockPreview" label={current.title} comment={() => select(current.id, 'comments')} reset={source ? () => restart(n => n + 1) : undefined}>
        <figcaption><h2>{current.title}</h2>{current.summary && <p>{current.summary}</p>}<Prose>{current.body}</Prose></figcaption>
        {source ? <iframe key={`${current.id}:${reset}`} title={current.title} sandbox="allow-scripts" referrerPolicy="no-referrer"
          srcDoc={`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'">${source}`} />
          : <p role="status">{source === false ? 'Loading preview...' : 'Preview unavailable. Ask your agent to attach a self-contained HTML file.'}</p>}
      </Frame>
      {related.length > 0 && <section className="records"><Refs title="Related design" page={page} links={related} /></section>}
    </>;
  },
};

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
        <CommentButton label={r.title} onClick={() => select(r.id, 'comments')} />
        <h2>{r.title}</h2>
        {r.summary && <p>{r.summary}</p>}
        <Prose>{r.body}</Prose>
        <MockLinks page={page} record={r} />
      </section>)}
      {changes.length > 0 && <section className="records"><h2>What changes</h2><p>{words(tally)}.</p>
        <Table columns={['Part', 'Change', 'Today', 'Proposed']} rows={changes.map(r =>
          [<Ref page={page} id={r.id} />, <Change value={r.change} />, r.before, r.change !== 'removed' && r.summary])} /></section>}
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
      return <Frame className="flow" key={flow.id} label={flow.title} comment={() => select(flow.id, 'comments')}>
        <figcaption><h2>{flow.title} <Change value={flow.change} /></h2>
          {flow.summary && <p>{flow.summary}</p>}
          {flow.example && <p>Example: {flow.example}</p>}<MockLinks page={page} record={flow} /></figcaption>
        {/* Past six components the columns are too narrow to read, so each step names its two components in words. */}
        <table className="designTable" data-lanes={lanes.length > 6 ? 'many' : undefined}>
          <thead><tr><th scope="col">Step</th>{lanes.map(id => <th key={id} scope="col"><Ref page={page} id={id} /></th>)}</tr></thead>
          <tbody>{rows.map((s, index) => {
            const from = lanes.indexOf(s.from ?? ''), to = lanes.indexOf(s.to ?? '');
            const [first, last] = from < 0 || to < 0 ? [-1, -1] : [Math.min(from, to), Math.max(from, to)];
            return <tr key={s.id}>
              <th scope="row"><div><span>{index + 1}</span><div><Pick id={s.id} selected={selected} select={select}>{s.title}</Pick> <Change value={s.change} />
                {s.from && s.to && <small>{title(page, s.from)} → {title(page, s.to)}</small>}<MockLinks page={page} record={s} /></div></div></th>
              {lanes.map((id, at) => at < first || at > last ? <td key={id} /> : at > first ? null :
                <td key={id} colSpan={last - first + 1} data-to={to > from ? 'end' : to < from ? 'start' : 'self'}
                  style={{ '--n': last - first + 1 } as CSSProperties}><i aria-hidden="true" /></td>)}
            </tr>;
          })}</tbody>
        </table>
      </Frame>;
    })}</>;
  },
  Facts({ page, record: r, compact }) {
    if (r.view === 'flow') return <>
      {!compact && r.example && <p>Example: {r.example}</p>}
      <Refs title="Steps" page={page} links={stepsOf(page, r.id).map(({ id }) => ({ id }))} />
    </>;
    return r.view === 'step' && <>
      <Rows rows={[['From', r.from && <Ref page={page} id={r.from} />], ['To', r.to && <Ref page={page} id={r.to} />],
        ['Carries', !compact && r.carries], ['Result', !compact && r.outcome], ['If it fails', !compact && r.exceptions]]} />
      <Refs title="Happens after" page={page} links={r.after?.map(id => ({ id }))} />
    </>;
  },
};

type Code = Extract<Design, { view: 'code' }>;
type Folder = { name: string; path: string; folders: Folder[]; files: Code[]; about?: Code };
const pathOf = (r: Code) => r.path ?? r.title;
/**
 * The directory tree of the code records, folders and files each sorted by name. The root has no name.
 * A record whose path ends in "/" describes that folder. A folder that holds only one folder, and has no record, joins it into one row ("src/maps").
 */
export function codeTree(records: Code[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], files: [] };
  const at = (path: string) => path.split('/').slice(0, -1).reduce((parent, name) => {
    let found = parent.folders.find(f => f.name === name);
    if (!found) parent.folders.push(found = { name, path: `${parent.path}${name}/`, folders: [], files: [] });
    return found;
  }, root);
  for (const r of records) if (pathOf(r).endsWith('/')) at(pathOf(r)).about = r; else at(pathOf(r)).files.push(r);
  const tidy = (f: Folder): Folder => {
    const folders = f.folders.map(tidy).sort((a, b) => a.name.localeCompare(b.name));
    return f.name && folders.length === 1 && !f.files.length && !f.about ? { ...folders[0], name: `${f.name}/${folders[0].name}` }
      : { ...f, folders, files: f.files.sort((a, b) => pathOf(a).localeCompare(pathOf(b))) };
  };
  return tidy(root);
}
const inside = (f: Folder): Folder[] => f.folders.flatMap(child => [child, ...inside(child)]);
const filesIn = (f: Folder): number => f.files.length + f.folders.reduce((n, child) => n + filesIn(child), 0);
/** Code structure page: the files the change touches as a directory tree, one line each, with what each is responsible for. A file's details name the parts it belongs to. */
export const code: DesignPage = {
  title: 'Code structure',
  question: 'Which files change, and what is each responsible for?',
  sides: true,
  lead: page => `${count(only(page, 'code').filter(r => !pathOf(r).endsWith('/')).length, 'file')}. Select one to see its interface, what uses it, and how it fails.`,
  Figure({ page, selected, select }) {
    const root = codeTree(only(page, 'code'));
    const folders = inside(root);
    // Every folder starts open, so the page shows the whole structure.
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
    const path = every(page, 'code').find(r => r.id === selected)?.path;
    // A file selected from elsewhere, such as a link in another record's details, has its folders opened.
    useEffect(() => { if (path) setClosed(closed => new Set([...closed].filter(folder => !path.startsWith(folder) || path === folder))); }, [path]);
    // A row that stands for a record carries its own comment button, shown while the row is hovered or holds focus.
    const name = (depth: number, children: ReactNode, r?: Code) => <><div className="treeName" style={{ '--depth': depth } as CSSProperties}>{children}</div>
      {r && <CommentButton label={r.title} onClick={() => select(r.id, 'comments')} />}</>;
    const rows = (f: Folder, depth: number): ReactNode[][] => [
      ...f.folders.flatMap(child => {
        const open = !closed.has(child.path), label = <code>{child.name}/</code>;
        return [[name(depth, <>
          <button type="button" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${child.path}`}
            onClick={() => setClosed(new Set(open ? [...closed, child.path] : [...closed].filter(p => p !== child.path)))}><ChevronRight size={14} aria-hidden="true" /></button>
          {child.about ? <Pick id={child.about.id} selected={selected} select={select}>{label}</Pick> : label}
          <small>{count(filesIn(child), 'file')}</small></>, child.about), <Change value={child.about?.change} />, child.about?.summary],
        ...open ? rows(child, depth + 1) : []];
      }),
      ...f.files.map(r => [name(depth, <><span /><Pick id={r.id} selected={selected} select={select}><code>{pathOf(r).slice(f.path.length)}</code></Pick></>, r),
        <Change value={r.change} />, r.summary]),
    ];
    return <Frame className="codeTree records" label="Code structure">
      {folders.length > 0 && <div className="treeTools">
        <button type="button" className="btn" disabled={!closed.size} onClick={() => setClosed(new Set())}>Expand all</button>
        <button type="button" className="btn" disabled={folders.every(f => closed.has(f.path))} onClick={() => setClosed(new Set(folders.map(f => f.path)))}>Collapse all</button>
      </div>}
      <Table columns={['Path', 'Change', 'Responsibility']} rows={rows(root, 0)} /></Frame>;
  },
  Facts({ page, record: r, compact }) {
    return r.view === 'code' && <>
      {!compact && <>
        <Rows rows={[['Path', r.path && <code>{r.path}</code>], ['If it fails', r.failures]]} />
        {Boolean(r.interfaces?.length) && <h3>Interface</h3>}
        {r.interfaces?.map(i => <div key={i.signature}><p><code>{i.signature}</code>{i.existing && ' (unchanged)'}</p>
          {i.results && <Table columns={['Result', 'When']} rows={i.results.map(o => [o.result, o.when])} />}</div>)}
      </>}
      <Refs title="Uses" page={page} links={r.uses?.map(u => ({ id: u.to, after: u.label }))} />
      <Refs title="Used by" page={page} links={every(page, 'code').flatMap(o => (o.uses ?? []).filter(u => u.to === r.id).map(u => ({ id: o.id, after: u.label })))} />
      <Refs title="Part of" page={page} links={r.references?.map(id => ({ id }))} />
    </>;
  },
};
