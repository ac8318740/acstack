import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, PanelLeft, PanelRight } from 'lucide-react';
import { CommandPalette } from './command-palette.js';
import { TYPES } from './element-metadata.js';
import { Dropdown } from './dropdown.js';
import type { Command } from './command-ranking.js';
import type { PlanItem } from '../packs.js';
import { ANNOTATIONS_PATH, REVIEW_TOKEN_HEADER } from '../review-protocol.js';
import { architecture, systemGraph } from './map-architecture.js';
import { AppTooltipLayer } from './tooltip.js';
import { isPage, MapCanvas, RecordSheet, withPages } from './map-atlas.js';
import { code, Details, flows, only, overview, type DesignPage, type Page, type Select } from './map-design.js';
import { annotationId, pack, replacePack, token } from './pack.js';
import { PlanDocument, planViews } from './plan.js';
import { copy } from './review-handoff.js';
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

/**
 * The drawer's Comments or Approval panel for the selected record. Comments holds the discussion; Approval holds the decisions that change
 * the record's state. `whole` marks a page with nothing selected, where both apply to the whole map and not one item.
 */
type Waiting = { id: string; title: string; type: string }[];
/** A record's kind in a word or two, as the Map names it; the map's one objective is told apart from its other outcomes. */
const typeOf = (r: Page['selected']['record']) => r.kind === 'outcome' && r.objective ? 'Objective' : TYPES[r.kind === 'design' ? r.view : r.kind];
// One list per map revision, so selecting a record does not ask again.
let waiting: { revision?: string; list?: Promise<Waiting> } = {};

/** A gap starts with its record's ID, which the drawer's heading already names; the rest reads as a sentence. */
export function gapText(reason: string, id: string) {
  const text = reason.startsWith(`${id}: `) ? reason.slice(id.length + 2) : reason;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** `go` opens another record. Approval lists the records still awaiting it. Comments show the selected record's thread until the reader asks for every comment on the map. */
function Review({ page, refresh, whole, tabs, mode, go }: { page: Page; refresh: () => void; whole: boolean; tabs: ReactNode; mode: 'comments' | 'approval'; go: Select }) {
  const { record: r, review, approved, verified } = page.selected;
  // The reader clears blockers in this drawer (an answer, a variant, a comment); only an agent can fill a gap in the records.
  const { blockers: steps, gaps } = page.selected;
  const blockers = [...steps, ...gaps];
  const [copied, setCopied] = useState<boolean>();
  const [note, setNote] = useState('');
  const [revision, setRevision] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [awaiting, setAwaiting] = useState<Waiting>([]);
  async function send(action: Record<string, unknown>) {
    setBusy(true);
    try {
      await request('', { actor: 'browser', requestId: annotationId(), expected: page.revision, action });
      setNote(''); setError(''); refresh();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  const id = r.id;
  const noted = Boolean(note.trim());
  const comments = mode === 'comments';
  useEffect(() => {
    if (comments) return;
    // shortcut: lists the first 100 records awaiting approval, page it when a map has more.
    if (waiting.revision !== page.revision) waiting = { revision: page.revision, list: request('?tab=needs&view=approvals')
      .then((needs: Page) => needs.items.map(({ record }) => ({ id: record.id, title: record.title, type: typeOf(record) }))) };
    let live = true;
    // The picker is a shortcut; a failed list leaves the drawer's own record, and the page reports why the map cannot be read.
    void waiting.list!.then(list => { if (live) setAwaiting(list); }, () => { waiting = {}; });
    return () => { live = false; };
  }, [comments, page.revision]);
  const human = r.kind === 'task' && r.responsibility === 'Human';
  const prompt = `In the ACStack map "${page.name}", "${r.title}" (${id}) cannot be approved yet. Fix the map's records so it can be:\n${gaps.map(reason => `- ${reason}`).join('\n')}`;
  const box = (label: string) => <label>{label}<textarea rows={4} value={note} onChange={e => setNote(e.target.value)} /></label>;
  const title = whole ? page.objective.title : r.title;
  const own = review?.comments ?? [];
  const total = page.threads.reduce((sum, thread) => sum + thread.comments.length, 0);
  const shown = all ? page.threads : own.length ? [{ id, title, comments: own }] : [];
  // The heading is the scope picker, so the drawer spends no row on a filter.
  const scope = comments ? <Dropdown label="Comments shown" filter="Find comments by record" value={all ? '' : id}
    currentLabel={<>{all ? 'All comments' : title}<small>{all ? total : own.length}</small></>} onChange={value => value === id ? setAll(false) : value ? go(value) : setAll(true)}
    options={[{ value: '', label: `All comments (${total})` }, { value: id, label: `${title} (${own.length})` },
      ...page.threads.filter(thread => thread.id !== id).map(thread => ({ value: thread.id, label: `${thread.title} (${thread.comments.length})` }))]} />
    : <Dropdown label="Record to approve" filter="Find by title or type (e.g., task)" value={id} currentLabel={title} onChange={value => { if (value !== id) go(value); }}
      options={[{ value: id, label: title, note: typeOf(whole ? page.objective : r) }, ...awaiting.filter(row => row.id !== id).map(row => ({ value: row.id, label: row.title, note: row.type }))]} />;
  return <aside aria-label={comments ? 'Comments' : 'Approval'}>{tabs}<h2 className="reviewScope">{scope}</h2>
    {whole && <p className="reviewState">Nothing is selected, so {comments ? 'comments apply' : 'approval applies'} to the whole map: its Design and its Plan.</p>}
    {!comments && <p className="reviewState" data-approved={approved || undefined}><b>{approved ? 'Approved' : page.selected.covered ? 'Covered by scope' : 'Awaiting approval'}</b> Revision {page.revision.slice(0, 10)}</p>}
    {!comments && steps.length > 0 && <div className="reviewBlocker"><b>This item cannot be approved yet. Do this first:</b>
      <ul>{steps.map(reason => <li key={reason}>{reason}</li>)}</ul></div>}
    {!comments && gaps.length > 0 && <div className="reviewBlocker"><b>This item cannot be approved yet. Ask your agent to fix this in the chat:</b>
      <ul>{gaps.map(reason => <li key={reason}>{gapText(reason, id)}</li>)}</ul>
      <button className="btn" onClick={async () => setCopied(await copy(prompt))}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy prompt for agent'}</button>
      {/* Without clipboard access the reader copies the prompt by hand. */}
      {copied === false && <textarea readOnly rows={4} aria-label="Prompt for agent" value={prompt} onFocus={event => event.target.select()} />}</div>}
    {error && <p role="alert">{error} <button className="btn" onClick={refresh}>Reload and compare</button></p>}
    <fieldset disabled={busy || Boolean(page.closed || page.external.length)}>
      {comments ? <>
        {box(all ? `Comment on ${title}` : 'Comment')}
        <div className="reviewActions"><button className="btn" disabled={!noted} onClick={() => send({ op: 'comment', id, text: note })}>Comment</button></div>
        {shown.length ? <ul className="reviewThread">{shown.flatMap(thread => thread.comments.map((c, index) => <li key={`${thread.id} ${index}`}>
          {all && <a href={link(thread.id)} onClick={event => { event.preventDefault(); go(thread.id); }}>{thread.title}</a>}{c.text}
          {c.disposition ? <small>{c.disposition}</small> : <button className="btn" disabled={!noted} onClick={() => send({ op: 'resolve', id: thread.id, index, disposition: note })}>Resolve with reason</button>}</li>))}</ul>
          : <p className="reviewState">{all ? 'No comments on this map yet.' : 'No comments yet.'}</p>}
      </> : <>
        {r.kind === 'question' && <>{box('Answer')}
          <div className="reviewActions"><button className="btn" disabled={!noted} onClick={() => send({ op: 'answer', id, answer: note })}>Save answer</button></div>
          {review?.answers.length ? <p>{review.answers.join(' → ')}</p> : null}</>}
        {r.kind === 'task' && <>{box(human && !verified ? 'Evidence, or reason to reassign' : 'Reason to reassign')}
          <div className="reviewActions"><button className="btn" disabled={!noted} onClick={() => send({ op: 'assign', id, responsibility: human ? 'Agent' : 'Human', reason: note })}>Assign to {human ? 'agent' : 'human'}</button></div></>}
        {r.kind === 'design' && r.variants?.length ? <div className="segmented" role="group" aria-label="Variant">{r.variants.map(variant =>
          <button key={variant} aria-pressed={review?.variant === variant} onClick={() => send({ op: 'choose', id, variant })}>{variant}</button>)}</div> : null}
        {human && !verified && <><label>Checked revision<input value={revision} onChange={e => setRevision(e.target.value)} /></label>
          <div className="reviewActions"><button className="btn" disabled={!noted || !revision.trim()} onClick={() => send({ op: 'confirm', id, evidence: note, revision, explicit: true })}>Confirm check with evidence</button></div></>}
        <div className="reviewApprove">
          {!whole && <button className="btn primary" disabled={(approved && r.kind !== 'design') || blockers.length > 0} onClick={() => send({ op: 'approve', selection: [id], explicit: true })}>Approve item{r.kind === 'design' && ' and contents'}</button>}
          <button className={whole ? 'btn primary' : 'btn'} onClick={() => send({ op: 'approve', selection: 'all', explicit: true })}>Approve whole map including Plan</button>
        </div>
      </>}
    </fieldset>
    <small>Changes save through a local server. From another machine, use a private tunnel. Keep the server running to save changes.</small>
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
  // Set while a selection made for the drawer is on its way to the address, so a narrow screen keeps the drawer open for it.
  const keep = useRef(false);
  const [panel, setPanel] = useState<'details' | 'comments' | 'approval'>('details');
  // The record the page on screen was fetched for, which trails the address while the next page loads.
  const [shown, setShown] = useState<string>();
  const [before, setBefore] = useState(false);
  const [version, update] = useState(0);
  const refresh = () => update(n => n + 1);
  const [tab, key, cursor] = path.split('/');
  const offset = Number(cursor) || 0;
  // A Design page's card on the Map is no record, so the Map loads without a selection.
  const card = tab === 'map' && isPage(key);
  const queryKey = tab === 'plan' || card ? '' : key;
  const planView = Math.max(0, planViews.findIndex(label => label.toLowerCase() === key));
  useEffect(() => {
    function navigate() {
      const next = route();
      // Moving within Design keeps the page on screen until the next one arrives, because every Design page draws from the same records.
      const drawn = (page?.atlas && next.startsWith('map')) || (page?.figure.length && (next.startsWith('design') || page.figure.some(f => next.split('/').slice(0, 2).join('/') === link(f.record.id).slice(1))));
      if (!drawn && (tab !== 'plan' || next.split('/')[0] !== 'plan' || (Number(next.split('/')[2]) || 0) !== offset)) setPage(undefined);
      setPath(next); setMenu('');
      // On a narrow screen the drawer covers the page, so it stays open only while it describes a selection.
      if (narrow()) { setLeft(false); if (!keep.current && (!drawn || !/^(item|map)\//.test(next) || next.endsWith('/full'))) setRight(false); }
      keep.current = false;
    }
    function shortcut(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('dialog')) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      const next = e.key === 'ArrowRight' || e.key === 'ArrowDown';
      if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        // Ctrl+Alt with left and right moves through the right drawer's tabs and stops at either end. A closed drawer opens on its current tab.
        e.preventDefault();
        const tabs = [...document.querySelectorAll<HTMLButtonElement>('.mapRight .mapTabs button')];
        if (document.querySelector<HTMLElement>('.mapRight')?.dataset.open === 'true') tabs[tabs.findIndex(b => b.ariaPressed === 'true') + (next ? 1 : -1)]?.click();
        setRight(true);
        if (narrow()) setLeft(false);
        return;
      }
      if (!e.ctrlKey) return;
      e.preventDefault();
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
      // The shared canvas reads the diagram from the pack, where it numbers components. The Map numbers no card, so it leaves none there.
      const components = only(data, 'architecture');
      if (components.length || data.atlas) replacePack({ ...pack, graph: systemGraph(data.name, components) });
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
  // `#item/<id>/full` gives the record the page, for details too long to read in the drawer.
  const full = Boolean(Facts) && cursor === 'full';
  // A full page starts at its top, and leaving it returns to the top of the page it came from.
  useEffect(() => { document.querySelector('.mapWorkspace main > article')?.scrollTo(0, 0); }, [full, full && key]);
  // The Map shows any record's stored fields, so a selected card always has details.
  const served = tab === 'map' ? page?.atlas : undefined, objective = page?.objective.id;
  const atlas = useMemo(() => served && objective ? withPages(served, objective, designs) : undefined, [served, objective]);
  // The drawer keeps its tabs and the last record while the next one loads, so moving between records swaps the content in place.
  const sheet = Boolean(atlas && key);
  const loaded = sheet && (card || Boolean(shown));
  const described = Boolean((Facts && !full) || sheet);
  // Details has a tab only when there are some; without it the drawer shows the comments.
  const open = panel === 'details' && !described ? 'comments' : panel;
  const panels = <div className="mapTabs" aria-keyshortcuts="Control+Alt+ArrowLeft Control+Alt+ArrowRight">{(['details', 'comments', 'approval'] as const).filter(id => id !== 'details' || described).map(id =>
    <button key={id} aria-pressed={open === id} onClick={() => setPanel(id)}>{id[0].toUpperCase() + id.slice(1)}</button>)}</div>;
  // Selecting another record keeps the panel the reader was on, unless the control names one.
  const select: Select = (id, next) => {
    const to = tab === 'map' ? `map/${id}` : link(id).slice(1);
    keep.current = to !== route();
    location.hash = to;
    if (next) setPanel(next); setRight(true); if (narrow()) setLeft(false);
  };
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
  const crumbs = tab === 'map' ? [['Map', '#map'], ...(sheet ? [[card ? atlas!.nodes.find(n => n.id === key)?.title ?? '' : r!.title, '']] : [])] : [
    [tabs[home as keyof typeof tabs], `#${home}`],
    ...(design ? [[design.title, `#design/${section}`]] : tab === 'plan' ? [[planViews[planView], '']] : tab === 'needs' ? [[needs[(key ?? '') as keyof typeof needs] ?? needs[''], '']] : []),
    ...(tab === 'item' && r ? [[r.title, '']] : []),
  ];
  const sides = design?.sides && page?.figure.some(f => f.record.change || f.record.before);
  const commands: Command[] = Object.entries(tabs).flatMap(([id, title]) => [
    { id, title, group: 'Navigate' },
    ...menus[id as keyof typeof menus].filter(([key]) => key).map(([key, label]) => ({ id: `${id}/${key}`, title: label, group: title })),
  ]);
  commands.push({ id: 'map', title: 'Map', group: 'Navigate', keywords: 'all records graph links objective' }, { id: 'toggle-left', title: 'Toggle navigation', group: 'Action' }, { id: 'toggle-right', title: 'Toggle details, comments, and approval', group: 'Action' });
  if (tab === 'map') commands.push({ id: 'toggle-full', title: 'Toggle full screen', group: 'Action', keywords: 'expand collapse maximize fullscreen' });
  // Only the pages that draw a figure with an expand button offer it.
  if (design?.sides) commands.push({ id: 'toggle-full', title: 'Toggle full screen', group: 'Action', keywords: 'expand collapse maximize fullscreen' });
  const selected = active === 'design' ? section : active !== tab ? undefined : tab === 'plan' ? planViews[planView].toLowerCase() : key ?? '';
  return <HashLinkContext.Provider value={RecordLink}><div className="shell mapWorkspace"><AppTooltipLayer />
    <header className="workspaceHeader">
      <span className="crumbs">{page?.name}</span>
      <CommandPalette commands={commands} loadItems={loadItems} placeholder="Search map or run a command" onSelect={({ id }) => {
        if (id === 'toggle-left') { setLeft(!left); if (narrow()) setRight(false); }
        else if (id === 'toggle-right') { setRight(!right); if (narrow()) setLeft(false); }
        else if (id === 'toggle-full') document.querySelector<HTMLElement>('.designFigure[data-full] .corner [aria-expanded], .designFigure .corner [aria-expanded]')?.click();
        else {
          // On the Map a record found by search is selected there, where its links show.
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
      <a className="mapAll" href="#map" aria-current={tab === 'map' ? 'page' : undefined} onClick={() => { if (narrow()) setLeft(false); }}>View full map</a>
      </nav>
    </div>
    <main>{page && r && <div className="pageBar">
      <nav className="trail" aria-label="Breadcrumb">{crumbs.map(([title, href], i) =>
        i < crumbs.length - 1 ? <a key={i} href={href}>{title}</a> : <span key={i} aria-current="page">{title}</span>)}</nav>
      {sides && !full ? <div className="segmented sides" role="group" aria-label="Design state">{['Before', 'After'].map(side =>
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
        {full && Facts && // A link to another record keeps the full page.
          <div onClick={e => { const to = (e.target as Element).closest('a')?.getAttribute('href'); if (to?.startsWith('#item/') && !to.endsWith('/full')) { e.preventDefault(); location.hash = `${to}/full`; } }}>
            <Details page={page} selected={key} Facts={Facts} Title="h1" /></div>}
        {design && !full && <><h1>{design === overview ? page.objective.title : design.title}</h1>
          {design.lead(page) && <p>{design.lead(page)}</p>}
          <design.Figure page={{ ...page, before: sides && before }} selected={picked?.id} select={select} />
          <nav className="guide" aria-label="Other pages"><h2>Other pages</h2>
            {guide.map(other => <a key={other.href} href={other.href}><b>{other.title}</b>{other.question}</a>)}</nav></>}
        {atlas && <><h1>Map</h1>
          <p>The {page.atlas?.nodes.length} records of this map, each traced up to the objective: arrows show what the work needs, waits for, and builds, and what each Design page and part contains. Select a record to see its fields and its other links. On the canvas, the arrow keys move between cards.</p>
          <MapCanvas page={page} atlas={atlas} selected={key} select={select} /></>}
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
      <button aria-label="Details, comments, and approval" title="Toggle details, comments, and approval (Ctrl+Shift+Right)" aria-keyshortcuts="Control+Shift+ArrowRight" aria-expanded={right} onClick={() => { setRight(!right); if (narrow()) setLeft(false); }}><PanelRight size={17} aria-hidden="true" /></button>
      {page && <div inert={!right} className="mapReview">{open === 'details'
        ? <aside aria-label="Details">{panels}{Facts ? <Details page={page} selected={key} Facts={Facts} fullHref={`#item/${key}/full`} />
          : loaded && <RecordSheet page={page} atlas={atlas!} selected={key} />}</aside>
        : <Review key={page.selected.record.id} page={page} refresh={refresh} whole={tab !== 'item' && (!loaded || card)} tabs={panels} mode={open} go={select} />}</div>}
    </div>
  </div></HashLinkContext.Provider>;
}
