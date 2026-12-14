import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, PanelLeft, PanelRight } from 'lucide-react';
import type { AlignmentPack, MapQuestion } from '../lib/alignment-packs.js';
import type { DrawerView } from './drawer.js';
import { decodeId, parseRoute, splitForDrag, splitForKey } from './doc-model.js';
import { PlanCanvas } from './plan.js';
import { buildPages, journeySteps, CodeCanvas, CodeLinks, DesignDocument, DesignTree, WorkflowList, trail as trailFor, type Page } from './design-pages.js';
import { revealDestination, Switcher } from './controls.js';

// Hash links work in a standalone file too. Mark visits so Back never leaves the design.
function useVisits() {
  const [visit, setVisit] = useState(() => ({ index: 0, id: location.hash.slice(1) }));
  const positions = useRef<number[]>([]);
  const scrollPane = () => document.querySelector(innerWidth <= 760 ? '.layout1 main' : 'main > article') ?? document.querySelector('main > article');
  useEffect(() => {
    let index = 0;
    history.replaceState({ ...history.state, reviewVisit: index }, '');
    function navigate() {
      positions.current[index] = scrollPane()?.scrollTop ?? 0;
      if (history.state?.reviewVisit == null) {
        index++;
        positions.current.length = index;
        history.replaceState({ ...history.state, reviewVisit: index }, '');
      } else index = history.state.reviewVisit;
      setVisit({ index, id: location.hash.slice(1) });
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useLayoutEffect(() => {
    const article = scrollPane();
    if (article) article.scrollTop = positions.current[visit.index] ?? 0;
  }, [visit]);
  return visit;
}

export function useWorkspace(pack: AlignmentPack) {
  const pages = useMemo(() => buildPages(pack), [pack]);
  const visit = useVisits();
  const raw = decodeId(visit.id);
  const route = useMemo(() => parseRoute(visit.id, pack), [visit, pack]);
  const id = route.tab === 'workflow' ? (route.id ? `flow:${route.id}` : 'workflows') : route.id ?? route.tab;
  const active = pages.get(raw) ?? pages.get(id) ?? pages.get('brief')!;
  const reviewRoute = route.tab === 'review' && !pages.has(raw) ? route : undefined;
  const trail = trailFor(pages, active);
  const journey = trail.find(page => page.workflow || page.flow);
  const workflow = journey?.workflow;
  const [phase, setPhase] = useState(2);
  const [only, setOnly] = useState(() => Boolean(pack.structure?.some(entry => entry.change || entry.before)));
  const [layout, setLayout] = useState(0);
  const [navigation, setNavigation] = useState(() => innerWidth >= 1000);
  useEffect(() => {
    if (innerWidth < 1000) setNavigation(false);
    setPhase(value => {
      if ((value === 0 && active.change === 'added') || (value === 1 && active.change === 'removed')) return 2;
      return value;
    });
  }, [active]);
  const go = (id: string) => {
    if (pages.has(id) && location.hash !== `#${id}`) location.hash = id;
  };
  return { pack, pages, active, trail, journey, workflow, reviewRoute, phase, setPhase, only, setOnly, layout, setLayout, navigation, setNavigation, go, canGoBack: visit.index > 0 };
}

type WorkspaceProps = {
  state: ReturnType<typeof useWorkspace>;
  controls: ReactNode; canvas: ReactNode; drawer: ReactNode; notices: ReactNode;
  reviewOpen: boolean; setReviewOpen: (open: boolean) => void;
  openReview: (view: DrawerView) => void; onQuestion: (id: string) => void;
  openQuestions: MapQuestion[]; commentCount: number;
};

const splitKey = 'acstack-design-doc:split';
function Splitter() {
  const [share, setShare] = useState(() => {
    try { const saved = Number(localStorage.getItem(splitKey)); if (saved >= .15 && saved <= .85) return saved; } catch { /* Storage is optional. */ }
    return .46;
  });
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.parentElement?.style.setProperty('--share', `${share * 100}%`);
    try { localStorage.setItem(splitKey, String(share)); } catch { /* Keep the current split in memory. */ }
  }, [share]);
  const resize = (value: number) => setShare(Math.min(.85, Math.max(.15, value)));
  return <div ref={ref} className="splitter" role="separator" tabIndex={0} aria-label="Document width" aria-orientation="vertical"
    aria-valuemin={15} aria-valuemax={85} aria-valuenow={Math.round(share * 100)}
    onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
    onPointerMove={event => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const { left, width } = event.currentTarget.parentElement!.getBoundingClientRect();
      resize(splitForDrag(event.clientX, left, width));
    }} onKeyDown={event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const value = splitForKey(event.key, share);
      if (value !== undefined) { event.preventDefault(); resize(value); }
    }} />;
}

export function Workspace({ state, controls, canvas, drawer, notices, reviewOpen, setReviewOpen, openReview, onQuestion, openQuestions, commentCount }: WorkspaceProps) {
  const { trail, layout, setLayout, navigation, setNavigation, journey, go, phase } = state;
  const active = state.active;
  const [jump, setJump] = useState<{ page: string; owner: string; entry?: string }>();
  useEffect(() => {
    if (!jump || active.id !== jump.page || layout === 2) return;
    const paper = document.querySelector('.paper');
    const step = active.steps?.find(s => s.from === jump.owner || s.to === jump.owner);
    const targetId = step?.id ?? jump.entry ?? jump.owner;
    const target = active.id === jump.owner ? paper?.querySelector<HTMLElement>('[data-view-mocks]')
      : paper?.querySelector<HTMLAnchorElement>(`a[href="#${CSS.escape(targetId)}"]`);
    // Wait for the dialog and hash navigation to finish restoring focus.
    const frame = requestAnimationFrame(() => {
      if (target?.isConnected) revealDestination(target);
      setJump(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, active, layout]);
  const showCanvas = layout === 0 ? () => setLayout(innerWidth <= 760 ? 2 : 1) : undefined;
  const pageProps = { ...state, active, showCanvas, openReview, openQuestions, onQuestion };
  const count = openQuestions.length + commentCount;
  const toggleNav = () => {
    if (innerWidth < 1000) setReviewOpen(false);
    setNavigation(!navigation);
  };
  const toggleReview = () => {
    if (reviewOpen) setReviewOpen(false);
    else openReview('questions');
  };
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('dialog[open]') ||
        (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable], [role="textbox"]'))) return;
      if (event.key === 'Escape') {
        if (reviewOpen) setReviewOpen(false);
        if (innerWidth < 1000) setNavigation(false);
      }
      if (!event.ctrlKey || event.altKey || event.metaKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      if (event.repeat) return;
      const right = event.key === 'ArrowRight';
      if (!event.shiftKey) setLayout(current => Math.max(0, Math.min(2, current + (right ? 1 : -1))));
      else if (right) toggleReview();
      else toggleNav();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  useLayoutEffect(() => {
    const crumbs = document.querySelector('.crumbs');
    if (crumbs) crumbs.scrollLeft = crumbs.scrollWidth;
  }, [active]);
  const back = state.canGoBack && <button type="button" className="designBack" onClick={() => history.back()}><ArrowLeft size={15} /> Back</button>;
  const name = (page: Page) => (phase === 0 && page.entry?.before?.name) || page.title;
  const showCode = trail[0].id === 'code';
  function canvasView() {
    if (trail[0].id === 'plan') return <PlanCanvas pack={state.pack} active={active} />;
    if (showCode) return <CodeCanvas {...pageProps} go={id => { setLayout(1); go(id); }} />;
    if (active.id === 'workflows') return <WorkflowList {...pageProps} />;
    if (!journey) return canvas;
    return <div className="board paired">
      <section className="sequence">
        <h2><a href={`#${journey.id}`}>{journey.title}</a></h2>
        {journeySteps(journey).map((step, i) => <button type="button" key={step.id} aria-pressed={active.id === step.id} onClick={() => go(step.id)}>
          <span>{i + 1}</span>{step.title}
        </button>)}
        {layout === 2 && <><p>{active.summary}</p>{active.step && <CodeLinks {...pageProps} />}</>}
      </section>
      {canvas}
    </div>;
  }
  return <>
    <div className="drawerRail leftRail">
      <button type="button" aria-controls={navigation ? 'navigation' : undefined} aria-label="Page navigation" aria-keyshortcuts="Control+Shift+ArrowLeft" title="Toggle navigation (Ctrl + Shift + Left)" aria-expanded={navigation} onClick={toggleNav}><PanelLeft size={18} /></button>
    </div>
    <header className="workspaceHeader">
      <a className="brand" href="#brief">ACStack</a>
      <div className="crumbs" aria-label="Page path">
        {trail.map((item, i) => <Fragment key={item.id}>
          {i > 0 && <ChevronRight size={13} />}
          <a href={`#${item.id}`} aria-current={item === active ? 'page' : undefined}>{name(item)}</a>
        </Fragment>)}
      </div>
      <div title="Ctrl + Left / Right"><Switcher label="Layout" labels={['Document', 'Split', 'Canvas']} selection={layout} onChange={setLayout} /></div>
      {controls}
    </header>
    <div className="drawerRail rightRail">
      <button type="button" id="review-toggle" aria-label={`Review, ${count} open items`} aria-expanded={reviewOpen} aria-controls="review-panel" aria-keyshortcuts="Control+Shift+ArrowRight" title="Toggle review (Ctrl + Shift + Right)" onClick={toggleReview}>
        <PanelRight size={18} />{count > 0 && <b>{count}</b>}
      </button>
    </div>
    {navigation && <>
      <button type="button" className="scrim" aria-label="Close navigation" onClick={() => setNavigation(false)} />
      <nav id="navigation" aria-label="Design pages" onClick={event => { if (innerWidth < 1000 && (event.target as Element).closest('a')) setNavigation(false); }}>
        <div className="navTitle">Design review</div>
        <DesignTree {...pageProps} />
      </nav>
    </>}
    <main className="canvas">
      {notices}
      {layout === 2 ? back : <article key={`document:${active.id}`}>
        <div className="paper">
          {back && <div className="backRow">{back}</div>}
          <DesignDocument {...pageProps}>{active.id === 'architecture' && layout === 0 ? canvas : null}</DesignDocument>
        </div>
      </article>}
      {layout === 1 && <Splitter />}
      {layout !== 0 && <aside aria-label="Design canvas" key={`canvas:${journey?.id ?? trail[0].id}`}>{canvasView()}</aside>}
    </main>
    <div id="review-panel" hidden={!reviewOpen} onClickCapture={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('[data-mock-owner] a');
      const owner = link?.closest<HTMLElement>('[data-mock-owner]')?.dataset.mockOwner;
      if (!link || !owner) return;
      const page = link.hash.slice(1);
      if (page === active.id) event.preventDefault();
      const entry = page === 'code' ? link.closest('section')?.querySelector<HTMLAnchorElement>('.crossLinks a')?.hash.slice(1) : undefined;
      if (page === 'code') state.setOnly(false);
      if (layout === 2 || (layout === 1 && page === 'code')) setLayout(0);
      state.setPhase(2);
      setJump({ page, owner, entry });
    }}>{drawer}</div>
  </>;
}
