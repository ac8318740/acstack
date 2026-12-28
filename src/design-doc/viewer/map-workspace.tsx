import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PanelLeft, PanelRight } from 'lucide-react';
import { CommandPalette } from './command-palette.js';
import type { Command } from './command-ranking.js';
import type { PlanItem } from '../packs.js';
import { ANNOTATIONS_PATH, REVIEW_TOKEN_HEADER } from '../review-protocol.js';
import { architecture, systemGraph } from './map-architecture.js';
import { AtlasCanvas, RecordSheet } from './map-atlas.js';
import { code, Details, flows, only, overview, type DesignPage, type Page, type Select } from './map-design.js';
import { annotationId, pack, replacePack, token } from './pack.js';
import { PlanDocument, planViews } from './plan.js';
import { HashLinkContext, SidebarMarkdown } from './sidebar-markdown.js';

// The Design pages, keyed by the view their records carry; a step belongs to its flow's page.
const designs: Record<string, DesignPage> = { overview, flow: flows, architecture, code };
const needs = { '': 'All items', decisions: 'Decisions', checks: 'Human checks', approvals: 'Approvals and feedback' };
const route = () => location.hash.slice(1);
const narrow = () => innerWidth < 850;
const link = (id: string) => `#item/${id}`;
const pages = ['design', 'plan', 'needs', 'item', 'map'];
/** A `[text](#id)` link in a record's prose opens that record. */
function RecordLink({ id, children }: { id: string; children?: ReactNode }) {
  return <a href={link(id)}>{children ?? id}</a>;
}

async function request(path: string, body?: Record<string, unknown>) {
  if (!token) throw Error('Open the local review link to access this map.');
  const response = await fetch(ANNOTATIONS_PATH + path, { headers: { [REVIEW_TOKEN_HEADER]: token, 'content-type': 'application/json' },
    ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? 'Review unavailable');
  return result;
}

/** `whole` marks a page with nothing selected, where the drawer reviews the proposal and not one item. */
function Review({ page, refresh, whole, tabs }: { page: Page; refresh: () => void; whole: boolean; tabs: ReactNode }) {
  const { record: r, review, approved, verified } = page.selected;
  const blockers = [...page.selected.blockers, ...page.selected.gaps];
  const [note, setNote] = useState('');
  const [revision, setRevision] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(action: Record<string, unknown>) {
    setBusy(true);
    try {
      await request('', { actor: 'browser', requestId: annotationId(), expected: page.revision, action });
      setNote(''); setError(''); refresh();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  const id = r.id;
  const noted = Boolean(note.trim());
  return <aside aria-label="Review">{tabs}<h2>{whole ? page.objective.title : r.title}</h2>
    {whole && <p className="reviewState">Nothing is selected, so comments and approval apply to the whole map: its Design and its Plan.</p>}
    <p className="reviewState" data-approved={approved || undefined}><b>{approved ? 'Approved' : page.selected.covered ? 'Covered by scope' : 'Awaiting review'}</b> Revision {page.revision.slice(0, 10)}</p>
    {blockers.map(reason => <p className="reviewBlocker" key={reason}>{reason}</p>)}
    {error && <p role="alert">{error} <button className="btn" onClick={refresh}>Reload and compare</button></p>}
    <fieldset disabled={busy || Boolean(page.closed || page.external.length)}>
      <label>Feedback, answer, or reason<textarea rows={4} value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="reviewActions">
        {r.kind === 'task' && <button className="btn" disabled={!noted} onClick={() => send({ op: 'assign', id, responsibility: r.responsibility === 'Human' ? 'Agent' : 'Human', reason: note })}>Assign to {r.responsibility === 'Human' ? 'agent' : 'human'}</button>}
        {r.kind === 'question' && <button className="btn" disabled={!noted} onClick={() => send({ op: 'answer', id, answer: note })}>Save answer</button>}
        <button className="btn" disabled={!noted} onClick={() => send({ op: 'comment', id, text: note })}>Comment</button>
      </div>
      {r.kind === 'question' && review?.answers.length ? <p>{review.answers.join(' → ')}</p> : null}
      {review?.comments.length ? <ul className="reviewThread">{review.comments.map((c, index) => <li key={index}>{c.text}
        {c.disposition ? <small>{c.disposition}</small> : <button className="btn" disabled={!noted} onClick={() => send({ op: 'resolve', id, index, disposition: note })}>Resolve with reason</button>}</li>)}</ul> : null}
      {r.kind === 'design' && r.variants?.length ? <div className="segmented" role="group" aria-label="Variant">{r.variants.map(variant =>
        <button key={variant} aria-pressed={review?.variant === variant} onClick={() => send({ op: 'choose', id, variant })}>{variant}</button>)}</div> : null}
      {r.kind === 'task' && r.responsibility === 'Human' && !verified && <><label>Checked revision<input value={revision} onChange={e => setRevision(e.target.value)} /></label>
        <div className="reviewActions"><button className="btn" disabled={!noted || !revision.trim()} onClick={() => send({ op: 'confirm', id, evidence: note, revision, explicit: true })}>Confirm check with evidence</button></div></>}
      <div className="reviewApprove">
        {!whole && <button className="btn primary" disabled={(approved && r.kind !== 'design') || blockers.length > 0} onClick={() => send({ op: 'approve', selection: [id], explicit: true })}>Approve item{r.kind === 'design' && ' and contents'}</button>}
        <button className={whole ? 'btn primary' : 'btn'} onClick={() => send({ op: 'approve', selection: 'all', explicit: true })}>Approve whole map including Plan</button>
      </div>
    </fieldset>
    <small>Review runs on a local server. From another machine, use a private tunnel. Keep the server running to save changes.</small>
  </aside>;
}

function itemGroup({ record, verified }: Page['selected']) {
  if (record.kind === 'question') return 'Decisions';
  if (record.kind === 'task' && record.responsibility === 'Human' && !verified) return 'Human checks';
  return 'Approvals and feedback';
}

/** The plan in one view. The left drawer chooses the view, so the page carries no view switcher of its own. */
function Plan({ page, view }: { page: Page; view: number }) {
  const [scale, setScale] = useState('Auto');
  const done = new Set(page.links.filter(l => l.done).map(l => l.id));
  const plan: PlanItem[] = page.items.flatMap(({ record: r, verified, owner, result, conflicts, waits }) => r.kind === 'task' ? [{
    id: `item/${r.id}`, title: r.title, kind: 'work', estimate: r.estimate, critical: false,
    status: verified ? 'done' : owner ? 'in-progress' : conflicts.length || r.responsibility === 'Human' ? 'blocked' : 'todo', summary: r.summary,
    progressNote: result?.pending ? 'Ready to integrate' : conflicts[0] ?? (r.responsibility === 'Human' ? 'Human check' : undefined),
    finishAfter: (r.finish ?? []).filter(key => !done.has(key)).map(key => `item/${key}`),
    blockedBy: waits.map(key => `item/${key}`),
  }] : []);
  const nodes = page.links.map(ref => ({ id: `item/${ref.id}`, label: ref.title }));
  return <PlanDocument pack={{ graph: { nodes }, designDocument: { plan } }} active={{ id: 'plan' }} view={view} scale={scale} setScale={setScale} />;
}

export function MapWorkspace() {
  const [path, setPath] = useState(route);
  const [page, setPage] = useState<Page>();
  const [views, setViews] = useState<string[]>([]);
  const [menu, setMenu] = useState('');
  const revision = page?.revision;
  const loadItems = useMemo(() => {
    let cache: Command[] | undefined;
    return async () => {
      if (!cache) {
        const records: { id: string; title: string; kind: string }[] = await request(`?tab=palette&revision=${revision ?? ''}`);
        cache = records.map(({ id, title, kind }) => ({ id: `item/${id}`, title, group: `${kind} · ${id}`, keywords: id }));
      }
      return cache;
    };
  }, [revision]);
  const [changed, setChanged] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [left, setLeft] = useState(!narrow());
  const [right, setRight] = useState(false);
  const [panel, setPanel] = useState<'details' | 'review'>('details');
  // The record the page on screen was fetched for, which trails the address while the next page loads.
  const [shown, setShown] = useState<string>();
  const [before, setBefore] = useState(false);
  const [version, update] = useState(0);
  const refresh = () => update(n => n + 1);
  const [tab, key, cursor] = path.split('/');
  const offset = Number(cursor) || 0;
  const queryKey = tab === 'plan' ? '' : key;
  const planView = Math.max(0, planViews.findIndex(label => label.toLowerCase() === key));
  useEffect(() => {
    function navigate() {
      const next = route();
      // Moving within Design keeps the page on screen until the next one arrives, because every Design page draws from the same records.
      const drawn = (page?.atlas && next.startsWith('map')) || (page?.figure.length && (next.startsWith('design') || page.figure.some(f => next === link(f.record.id).slice(1))));
      if (!drawn && (tab !== 'plan' || next.split('/')[0] !== 'plan' || (Number(next.split('/')[2]) || 0) !== offset)) setPage(undefined);
      setPath(next); setMenu('');
      // On a narrow screen the drawer covers the page, so it stays open only while it describes a selection.
      if (narrow()) { setLeft(false); if (!drawn || !/^(item|map)\//.test(next)) setRight(false); }
    }
    function shortcut(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('dialog')) return;
      if (!e.ctrlKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      const next = e.key === 'ArrowRight' || e.key === 'ArrowDown';
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // Up and down move through the pages listed in the left drawer, from the current one, and stop at either end.
        const pages = [...document.querySelectorAll<HTMLAnchorElement>('.mapLeft .mapSection')];
        const at = pages.findIndex(a => a.ariaCurrent);
        if (!e.shiftKey) (at < 0 ? pages.at(next ? 0 : -1) : pages[at + (next ? 1 : -1)])?.click();
        return;
      }
      if (e.shiftKey) {
        if (e.repeat) return;
        (next ? setRight : setLeft)(v => !v);
        if (narrow()) (next ? setLeft : setRight)(false);
        return;
      }
      const tabs = views.length ? ['design', 'plan', 'needs'] : ['plan', 'needs'];
      const target = tabs[tabs.indexOf(tab) + (next ? 1 : -1)];
      if (target) location.hash = target;
    }
    addEventListener('hashchange', navigate); addEventListener('keydown', shortcut);
    return () => { removeEventListener('hashchange', navigate); removeEventListener('keydown', shortcut); };
  }, [tab, views, offset, page]);
  useEffect(() => {
    let current = true;
    if (tab && !pages.includes(tab)) { setError('This link does not lead to a page. Choose one from the navigation.'); return; }
    const params = new URLSearchParams({ tab: tab || 'design', offset: String(offset) });
    if (queryKey) {
      try { params.set(tab === 'item' || tab === 'map' ? 'id' : 'view', decodeURIComponent(queryKey)); }
      catch { setError('Invalid link. Choose another page.'); return; }
    }
    request(`?${params}`).then((data: Page) => {
      if (!current) return;
      if (!tab) { location.replace(data.design ? '#design' : '#plan'); return; }
      try {
        const visit = `map:${data.name}:${path}`;
        const previous = JSON.parse(localStorage.getItem(visit) ?? 'null') as Record<string, string> | null;
        const visible = [data.selected, ...data.items];
        const versions = Object.fromEntries(visible.map(v => [v.record.id, `${v.version}:${v.verified}:${v.approved}:${v.owner ?? ''}`]));
        setChanged(previous ? visible.filter(v => previous[v.record.id] !== versions[v.record.id]).map(v => v.record.title) : []);
        localStorage.setItem(visit, JSON.stringify(versions));
      } catch { /* Private windows may disable storage. */ }
      // The shared canvas reads the diagram from the pack.
      const components = only(data, 'architecture');
      if (components.length) replacePack({ ...pack, graph: systemGraph(data.name, components) });
      setViews(data.views); setPage(data); setShown(queryKey); setError('');
    }).catch(e => { if (current) setError(String(e)); });
    return () => { current = false; };
  }, [tab, queryKey, offset, version]);
  const r = page?.selected.record;
  const picked = page?.figure.find(f => tab === 'item' && f.record.id === key)?.record;
  const section = picked ? picked.view === 'step' ? 'flow' : picked.view : tab === 'design' ? key || 'overview' : undefined;
  const design = page?.figure.length && section ? designs[section] ?? overview : undefined;
  const detail = tab === 'item' && !design;
  // The drawer offers a tab only for what the page can show: details exist once a record with facts of its own is selected.
  const Facts = picked && design?.Facts;
  // The full map shows any record's stored fields, so a selected node always has details.
  const atlas = tab === 'map' ? page?.atlas : undefined;
  // The drawer keeps its tabs and the last record while the next one loads, so moving between records swaps the content in place.
  const sheet = Boolean(atlas && key);
  const loaded = sheet && Boolean(shown);
  const panels = (Facts || sheet) && <div className="mapTabs">{(['details', 'review'] as const).map(id =>
    <button key={id} aria-pressed={panel === id} onClick={() => setPanel(id)}>{id === 'details' ? 'Details' : 'Review'}</button>)}</div>;
  const select: Select = (id, next = 'details') => { location.hash = link(id).slice(1); setPanel(next); setRight(true); if (narrow()) setLeft(false); };
  const tabs = { ...(views.length ? { design: 'Design' } : {}), plan: 'Plan', needs: 'Needs you' };
  const home = tab === 'map' ? views.length ? 'design' : 'plan' : tab === 'item' ? r?.kind === 'question' ? 'needs' : section ? 'design' : 'plan' : tab;
  const active = menu || home;
  const menus = {
    design: Object.entries(designs).filter(([id]) => id === 'overview' || views.includes(id)).map(([id, { title }]) => [id, title]),
    plan: planViews.map(label => [label.toLowerCase(), label]),
    needs: Object.entries(needs),
  };
  const links = menus[active as keyof typeof menus] ?? [];
  // Where to read on from a Design page: the pages after this one, then the Plan, then the pages before it.
  const others = menus.design.map(([id]) => ({ href: `#design/${id}`, ...designs[id] }));
  const here = others.findIndex(other => other.title === design?.title);
  const guide = [...others.slice(here + 1), { href: '#plan', title: 'Plan', question: 'What gets built, in what order, and who does each task?' }, ...others.slice(0, here)];
  // Where the page on screen sits: its tab, its page in the left drawer, then the selected item.
  const crumbs = tab === 'map' ? [['All records', '#map'], ...(sheet ? [[r!.title, '']] : [])] : [
    [tabs[home as keyof typeof tabs], `#${home}`],
    ...(design ? [[design.title, `#design/${section}`]] : tab === 'plan' ? [[planViews[planView], '']] : tab === 'needs' ? [[needs[(key ?? '') as keyof typeof needs] ?? needs[''], '']] : []),
    ...(tab === 'item' && r ? [[r.title, '']] : []),
  ];
  const sides = design?.sides && page?.figure.some(f => f.record.change || f.record.before);
  const commands: Command[] = Object.entries(tabs).flatMap(([id, title]) => [
    { id, title, group: 'Navigate' },
    ...menus[id as keyof typeof menus].filter(([key]) => key).map(([key, label]) => ({ id: `${id}/${key}`, title: label, group: title })),
  ]);
  commands.push({ id: 'map', title: 'All records', group: 'Navigate', keywords: 'full map source of truth graph links' }, { id: 'toggle-left', title: 'Toggle navigation', group: 'Action' }, { id: 'toggle-right', title: 'Toggle details and review', group: 'Action' });
  if (tab === 'map') commands.push({ id: 'toggle-linked', title: 'Show only linked records', group: 'Action', keywords: 'filter focus neighbours hide toggle' },
    { id: 'toggle-full', title: 'Toggle full screen', group: 'Action', keywords: 'expand collapse maximize fullscreen' });
  // Only the pages that draw a figure with an expand button offer it.
  if (design?.sides) commands.push({ id: 'toggle-full', title: 'Toggle full screen', group: 'Action', keywords: 'expand collapse maximize fullscreen' });
  const selected = active === 'design' ? section : active !== tab ? undefined : tab === 'plan' ? planViews[planView].toLowerCase() : key ?? '';
  return <HashLinkContext.Provider value={RecordLink}><div className="shell mapWorkspace">
    <header className="workspaceHeader">
      <span className="crumbs">{page?.name}</span>
      <CommandPalette commands={commands} loadItems={loadItems} placeholder="Search map or run a command" onSelect={({ id }) => {
        if (id === 'toggle-left') { setLeft(!left); if (narrow()) setRight(false); }
        else if (id === 'toggle-right') { setRight(!right); if (narrow()) setLeft(false); }
        else if (id === 'toggle-full') document.querySelector<HTMLElement>('.designFigure[data-full] .corner [aria-expanded], .designFigure .corner [aria-expanded]')?.click();
        else if (id === 'toggle-linked') document.querySelector<HTMLElement>('.atlasFocus input')?.click();
        else {
          // On the full map a record found by search is selected there, where its links show.
          const record = tab === 'map' && id.startsWith('item/');
          setMenu(''); location.hash = record ? `map/${id.slice(5)}` : id;
          if (record) { setPanel('details'); setRight(true); }
        }
      }} />
    </header>
    <div className="mapDrawer mapLeft" data-open={left}>
      <button aria-label="Navigation" title="Toggle navigation (Ctrl+Shift+Left)" aria-keyshortcuts="Control+Shift+ArrowLeft" aria-expanded={left} onClick={() => { setLeft(!left); if (narrow()) setRight(false); }}><PanelLeft size={17} aria-hidden="true" /></button>
      <nav aria-label="Navigation" aria-keyshortcuts="Control+ArrowUp Control+ArrowDown" inert={!left}>
      <div className="mapTabs">
        {Object.entries(tabs).map(([id, title]) =>
          <button key={id} aria-pressed={active === id} onClick={() => setMenu(id)}>{title}</button>)}
      </div>
      {links.map(([id, title]) => <a className="mapSection" aria-current={selected === id ? 'page' : undefined} key={id} href={`#${active}${id && `/${id}`}`} onClick={() => { if (narrow()) setLeft(false); }}>{title}</a>)}
      <a className="mapAll" href="#map" aria-current={tab === 'map' ? 'page' : undefined} onClick={() => { if (narrow()) setLeft(false); }}>All records</a>
      </nav>
    </div>
    <main>{page && r && <div className="pageBar">
      <nav className="trail" aria-label="Breadcrumb">{crumbs.map(([title, href], i) =>
        i < crumbs.length - 1 ? <a key={i} href={href}>{title}</a> : <span key={i} aria-current="page">{title}</span>)}</nav>
      {sides ? <div className="segmented sides" role="group" aria-label="Design state">{['Before', 'After'].map(side =>
        <button key={side} aria-pressed={before === (side === 'Before')} onClick={() => setBefore(side === 'Before')}>{side}</button>)}</div>
        : !design && <span>{tab === 'plan' ? `${page.proven}/${page.outcomes} outcomes verified` : `${page.done}/${page.total} tasks done · ${page.effort === null ? 'Effort unknown' : `~${page.effort}% effort left`}`}</span>}
    </div>}<article><div className="paper">
      {error && <p role="alert">{error} <button onClick={refresh}>Retry</button></p>}
      {page && r && <>
        {page.external.length > 0 && <p role="alert">Review external edits in chat: {page.external.join(', ')}</p>}
        {page.closed && <p>Map {page.closed.status}</p>}
        {changed.length > 0 && <small>Changed since your last visit: {changed.slice(0, 5).join(', ')}{changed.length > 5 && ` and ${changed.length - 5} more`}.</small>}
        {tab === 'plan' && <>
          <Plan page={page} view={planView} />
          {page.outcomes > 1 && <section><h2>Outcomes</h2><ul>{page.outcomeSummary.map(o => <li key={o.id}><a href={link(o.id)}>{o.title}</a> · {o.verified ? 'Verified' : 'Awaiting evidence'}</li>)}</ul></section>}
          <small>Effort estimates exclude waiting time.{page.count > 100 && ` Showing tasks ${offset + 1} to ${offset + page.items.length} of ${page.count}.`}</small></>}
        {detail && <><h1>{r.title}</h1>{r.summary && <p>{r.summary}</p>}
          {r.body && <div className="markdown"><SidebarMarkdown hideImages>{r.body}</SidebarMarkdown></div>}
          {r.kind === 'task' && <><p>{[r.responsibility ?? 'Agent', r.reason].filter(Boolean).join(' · ')}</p><p>Done when: {r.check}</p><p>Start after: {r.start?.join(', ') || 'No prerequisites'}. Finish after: {r.finish?.join(', ') || 'No additional checks'}.</p></>}
          {page.selected.conflicts.map(c => <p key={c}>{c}</p>)}
          {page.selected.result && <p>{page.selected.verified ? 'Verified' : page.selected.result.pending ? 'Ready to integrate' : 'Recheck required'} at {page.selected.result.revision}: {page.selected.result.evidence}</p>}
          {r.kind === 'question' && <p>{page.selected.verified ? page.selected.review?.answers.at(-1) : 'Awaiting a current answer'}</p>}
          <div className="rows">{page.links.map((ref, i) => <a key={ref.id} href={link(ref.id)} data-approved={ref.approved}><span>{offset + i + 1}</span>{ref.title}<small>{ref.approved ? 'Approved' : 'Review'}</small></a>)}</div></>}
        {design && <><h1>{design === overview ? page.objective.title : design.title}</h1>
          {design.lead(page) && <p>{design.lead(page)}</p>}
          <design.Figure page={{ ...page, before: sides && before }} selected={picked?.id} select={select} />
          <nav className="guide" aria-label="Other pages"><h2>Other pages</h2>
            {guide.map(other => <a key={other.href} href={other.href}><b>{other.title}</b>{other.question}</a>)}</nav></>}
        {atlas && <><h1>All records</h1>
          <p>The {atlas.nodes.length} records this map stores and the {atlas.edges.length} links between them. Design, Plan, and Needs you are all drawn from these. Select a record to see its fields.</p>
          <AtlasCanvas atlas={atlas} selected={key} open={() => { setRight(true); if (narrow()) setLeft(false); }} /></>}
        {tab === 'needs' && <><h1>Needs you</h1>
          <p>{page.objective.title} · {page.count} {page.count === 1 ? 'item' : 'items'}</p>
          <div className="rows">{page.items.map((row, i) => {
            const { record, approved, verified } = row;
            const group = !i || itemGroup(page.items[i - 1]) !== itemGroup(row);
            return <div key={record.id}>{group && <h2>{itemGroup(row)}</h2>}
              <a href={link(record.id)}><span>{offset + i + 1}</span><div>{record.title}</div><small>{record.kind === 'question' ? 'Decision' : record.kind === 'task' && record.responsibility === 'Human' && !verified ? 'Human check' : approved ? 'Approved' : 'Review'}</small></a></div>;
          })}</div></>}
        {page.count > 100 && <div className="heading">{offset > 0 && <a href={`#${tab}/${key ?? ''}/${offset - 100}`}>Previous page</a>}{offset + 100 < page.count && <a href={`#${tab}/${key ?? ''}/${offset + 100}`}>Next page</a>}</div>}
      </>}
    </div></article></main>
    <div className="mapDrawer mapRight" data-open={right}>
      <button aria-label="Details and review" title="Toggle details and review (Ctrl+Shift+Right)" aria-keyshortcuts="Control+Shift+ArrowRight" aria-expanded={right} onClick={() => { setRight(!right); if (narrow()) setLeft(false); }}><PanelRight size={17} aria-hidden="true" /></button>
      {page && <div inert={!right} className="mapReview">{(Facts || sheet) && panel === 'details'
        ? <aside aria-label="Details">{panels}{Facts ? <Details page={page} selected={key} Facts={Facts} /> : loaded && <RecordSheet page={page} atlas={atlas!} />}</aside>
        : <Review key={page.selected.record.id} page={page} refresh={refresh} whole={tab !== 'item' && !loaded} tabs={panels} />}</div>}
    </div>
  </div></HashLinkContext.Provider>;
}
