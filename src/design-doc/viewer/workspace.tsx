import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, Minimize2, PanelLeft, PanelRight } from 'lucide-react';
import type { AlignmentPack, MapQuestion } from '../packs.js';
import type { DrawerView } from './drawer.js';
import { ArchitectureCanvas, type Preview } from './architecture-preview.js';
import { buildPages, hasDiagram, pageRoute, present, stepElements, title, traceStops, trail as trailFor, type Page } from './doc-model.js';
import { PlanCanvas } from './plan.js';
import { ModuleDiagram, moduleConnections } from './module-diagram.js';
import { CodeCanvas, DesignDocument, DesignTree } from './design-pages.js';
import { WorkflowDiagram } from './workflow.js';
import { revealDestination } from './controls.js';
import { Dropdown } from './dropdown.js';

// Hash links work in a standalone file too. Mark visits so Back never leaves the design.
function useVisits() {
  const [visit, setVisit] = useState(() => ({ index: 0, id: location.hash.slice(1) }));
  const positions = useRef<number[]>([]);
  const visited = useRef<string[]>([visit.id]);
  useEffect(() => {
    let index = 0;
    history.replaceState({ ...history.state, reviewVisit: index }, '');
    function navigate() {
      if (history.state?.reviewVisit == null) {
        index++;
        positions.current.length = index;
        history.replaceState({ ...history.state, reviewVisit: index }, '');
      } else index = history.state.reviewVisit;
      visited.current[index] = location.hash.slice(1);
      setVisit({ index, id: visited.current[index] });
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const restorePosition = useCallback((article: HTMLElement | null) => {
    if (!article) return;
    article.scrollTop = positions.current[visit.index] ?? 0;
    return () => { positions.current[visit.index] = article.scrollTop; };
  }, [visit.index]);
  return { ...visit, restorePosition, previous: visited.current[visit.index - 1] };
}

export function useWorkspace(pack: AlignmentPack) {
  const pages = useMemo(() => buildPages(pack), [pack]);
  const visit = useVisits();
  const { active, reviewRoute } = useMemo(() => pageRoute(visit.id, pages, pack), [visit.id, pages, pack]);
  const previous = visit.previous == null ? undefined : pageRoute(visit.previous, pages, pack).active;
  const trail = trailFor(pages, active);
  const [phase, setPhase] = useState(2);
  const [only, setOnly] = useState(() => Boolean(pack.structure?.some(entry => entry.change || entry.before)));
  const [fullScreen, setFullScreen] = useState(false);
  const [tracing, setTracing] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const flow = trail.find(page => page.workflow);
  const stops = useMemo(() => traceStops(flow, pages, pack, phase), [flow, pages, pack, phase]);
  const index = stops.findIndex(stop => trailFor(pages, stop.page).includes(active));
  const trace = tracing && fullScreen && index >= 0 ? stops[index] : undefined;
  useEffect(() => { if (!fullScreen || !flow) setTracing(false); }, [fullScreen, flow]);
  const [navigation, setNavigation] = useState(() => innerWidth >= 1000);
  useEffect(() => {
    if (!hasDiagram(active)) setFullScreen(false);
    if (innerWidth < 1000) setNavigation(false);
    setPhase(value => present(active, value) ? value : 2);
  }, [active]);
  const go = (id: string) => {
    if (pages.has(id) && location.hash !== `#${id}`) location.hash = id;
  };
  const order = useMemo(() => {
    if (fullScreen) return flow?.sequence ?? [];
    // Follow the sidebar hierarchy even when a child precedes its parent in the source.
    const result: Page[] = [];
    function visit(page: Page) {
      if (present(page, phase) || page === active) result.push(page);
      page.children.forEach(visit);
    }
    for (const page of pages.values()) if (!page.parent) visit(page);
    return result;
  }, [pages, phase, active, fullScreen, flow]);
  const position = trace ? index : order.indexOf(active);
  function move(offset: number) {
    const next = trace ? stops[position + offset]?.page : order[position + offset];
    return next && (() => go(next.id));
  }
  return { pack, pages, active, trail, flow, stops, index, trace, setTracing, preview, setPreview, previewStop: preview && stops.find(stop => stop.page.id === preview.step), reviewRoute, restorePosition: visit.restorePosition,
    phase, setPhase, only, setOnly, fullScreen, setFullScreen, navigation, setNavigation, go, previous,
    stepBack: move(-1), stepNext: move(1) };
}

type WorkspaceProps = {
  state: ReturnType<typeof useWorkspace>;
  controls: ReactNode; canvas: ReactNode; drawer: ReactNode; notices: ReactNode;
  reviewOpen: boolean; setReviewOpen: (open: boolean) => void;
  openReview: (view: DrawerView) => void; onQuestion: (id: string) => void;
  openQuestions: MapQuestion[]; commentCount: number;
  answerText?: (id: string) => string | undefined;
};

export function Workspace({ state, controls, canvas, drawer, notices, reviewOpen, setReviewOpen, openReview, onQuestion, openQuestions, commentCount, answerText }: WorkspaceProps) {
  const { trail, fullScreen, setFullScreen, navigation, setNavigation, phase } = state;
  const active = state.active;
  const [jump, setJump] = useState<{ page: string; owner: string; entry?: string }>();
  useEffect(() => {
    if (!jump || active.id !== jump.page || fullScreen) return;
    const paper = document.querySelector('.paper');
    const step = active.sequence?.find(s => stepElements(s).includes(jump.owner));
    const targetId = step?.id ?? jump.entry ?? jump.owner;
    const target = active.id === jump.owner ? paper?.querySelector<HTMLElement>('[data-view-mocks]')
      : paper?.querySelector<HTMLAnchorElement>(`a[href="#${CSS.escape(targetId)}"]`);
    // Wait for the dialog and hash navigation to finish restoring focus.
    const frame = requestAnimationFrame(() => {
      if (target?.isConnected) revealDestination(target);
      setJump(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, active, fullScreen]);
  const [openSteps, setOpenSteps] = useState(new Set<string>());
  const [dependencies, setDependencies] = useState(false);
  const showCanvas = () => {
    setDependencies(false);
    if (active.step && active.children.length) setOpenSteps(previous => new Set(previous).add(active.id));
    setReviewOpen(false);
    setFullScreen(true);
  };
  const previous = useRef(false);
  useLayoutEffect(() => {
    if (previous.current !== fullScreen) {
      const target = document.querySelector<HTMLElement>(fullScreen ? '.exitDiagram' : '.paper h1');
      if (target) {
        if (!fullScreen) target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
      previous.current = fullScreen;
    }
  }, [fullScreen]);
  const { flow, stops, index, trace, stepBack, stepNext } = state;
  const openTrace = (id: string) => {
    showCanvas();
    state.setTracing(true);
    state.go(id);
  };
  const traceFlow = index < 0 ? undefined : () => openTrace(stops[index].page.id);
  const showDependencies = () => { showCanvas(); setDependencies(true); };
  const [view, setView] = useState(0);
  const [scale, setScale] = useState('Auto');
  const pageProps = { ...state, active, planControls: { view, setView, scale, setScale }, showCanvas, showDependencies, traceFlow, answerText, openReview, openQuestions, onQuestion, openSteps, setOpenSteps };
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
        else if (fullScreen) setFullScreen(false);
        if (innerWidth < 1000) setNavigation(false);
      }
      if (!event.ctrlKey || event.altKey || event.metaKey || event.isComposing || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      if (!event.shiftKey && (reviewOpen || (fullScreen && !flow))) return;
      event.preventDefault();
      if (event.repeat) return;
      const right = event.key === 'ArrowRight';
      if (event.shiftKey && right) toggleReview();
      else if (event.shiftKey && !fullScreen) toggleNav();
      else if (!event.shiftKey) (right ? stepNext : stepBack)?.();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  useLayoutEffect(() => {
    const crumbs = document.querySelector('.crumbs');
    if (crumbs) crumbs.scrollLeft = crumbs.scrollWidth;
    if (!fullScreen) document.querySelector('#navigation [aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, fullScreen]);
  const name = (page: Page) => title(page, phase);
  const back = !active.step && !active.flowStep && state.previous && <button type="button" className="designBack" onClick={() => history.back()}><ArrowLeft size={15} /><span>Back to {name(state.previous)}</span></button>;
  function canvasView() {
    if (trace) return canvas;
    if (active.workflow || active.step) return <WorkflowDiagram {...pageProps} expanded />;
    if (trail[0].id === 'plan') return <PlanCanvas pack={state.pack} active={active} />;
    if (trail[0].id === 'code') {
      const go = (id: string) => { setFullScreen(false); state.go(id); };
      return dependencies && moduleConnections(state.pages, active, phase).length
        ? <ModuleDiagram {...pageProps} go={go} /> : <CodeCanvas {...pageProps} go={go} />;
    }
    return canvas;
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
        <div className="navTitle" title="Previous page: Ctrl + Left. Next page: Ctrl + Right.">Design review</div>
        <DesignTree {...pageProps} />
      </nav>
    </>}
    <ArchitectureCanvas.Provider value={{ canvas, preview: state.preview, focus: state.setPreview, openTrace: state.previewStop && openTrace }}>
    <main className="canvas" aria-keyshortcuts="Control+ArrowLeft Control+ArrowRight">
      {notices}
      {fullScreen ? <aside aria-label="Design canvas">
        <div className="diagramHeader"><strong aria-live="polite">{name(flow ?? active)}</strong>
          {traceFlow && <button className="traceToggle" onClick={trace ? () => state.setTracing(false) : traceFlow}>{trace ? 'Show flowchart' : 'Trace on architecture'}</button>}
          <button type="button" className="exitDiagram" aria-keyshortcuts="Escape" onClick={() => setFullScreen(false)}><Minimize2 size={16} /> Exit full screen</button>
        </div>
        {trace && <div className="traceBar">
          <div className="traceNav">
            <button disabled={!stepBack} onClick={stepBack} title="Back (Ctrl + Left)">Back</button>
            <Dropdown label="Jump to flow step" value={trace.page.id} onChange={state.go}
              options={stops.map(stop => ({ value: stop.page.id, label: stop.label }))} />
            <span style={{ minWidth: `${2 * String(stops.length).length + 3}ch` }}>{index + 1} of {stops.length}</span>
            <button disabled={!stepNext} onClick={stepNext} title="Next (Ctrl + Right)">Next</button>
          </div>
          {/* Stack the explanations so the tallest step sets the height for the whole flow. */}
          <div className="traceExplanation" aria-live="polite" aria-atomic="true">
            {stops.map(stop => <div key={stop.page.id} aria-hidden={stop !== trace}>
              <b>{stop.endpoints.map(id => state.pages.get(id)?.title).join(' → ')}</b> {stop.page.summary}
              {stop.parallel.length > 0 && <small> In parallel with {stop.parallel.map(page => page.order!.number).join(', ')}.</small>}
            </div>)}
          </div>
        </div>}
        {canvasView()}
      </aside> : <article key={`document:${active.id}`} ref={state.restorePosition}>
        <div className="paper">
          {back && <div className="backRow">{back}</div>}
          <DesignDocument {...pageProps}>{canvas}</DesignDocument>
        </div>
      </article>}
    </main>
    </ArchitectureCanvas.Provider>
    <div id="review-panel" hidden={!reviewOpen} onClickCapture={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('[data-mock-owner] a');
      const owner = link?.closest<HTMLElement>('[data-mock-owner]')?.dataset.mockOwner;
      if (!link || !owner) return;
      const page = link.hash.slice(1);
      if (page === active.id) event.preventDefault();
      const entry = page === 'code' ? link.closest('section')?.querySelector<HTMLAnchorElement>('.crossLinks a')?.hash.slice(1) : undefined;
      if (page === 'code') state.setOnly(false);
      setFullScreen(false);
      state.setPhase(2);
      setJump({ page, owner, entry });
    }}>{drawer}</div>
  </>;
}
