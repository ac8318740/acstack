import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity, Archive, ArrowUpRight, AudioLines, Bell, BookOpen, Bot, Box, Boxes, Bug, Cable, Calendar,
  ChartBar, CheckCheck, ChevronRight, CircleCheck, Clock, Cloud, Code, Container, Cpu, CreditCard,
  Database, Download, File, FileCode, Files, FileText, Folder, Gauge, GitBranch, GitFork, Globe,
  HardDrive, Image, Key, Layers, Link, List, ListChecks, Lock, Mail, MapPin, MemoryStick, MessageSquare,
  Mic, Monitor, Network, Package, PanelsTopLeft, Puzzle, RefreshCw, Route, Router, Search, Send, Server,
  Settings, ShieldCheck, ShoppingCart, Smartphone, Table, Terminal, TestTube, Upload, UserRound, Users,
  Video, Webhook, Workflow, Wrench, Zap, type LucideIcon,
} from 'lucide-react';
import type { AlignmentPack, DESIGN_ICONS, MapQuestion } from '../packs.js';
import { channelLabel } from '../review-protocol.js';
import { Switcher } from './controls.js';
import { architectureRef, codePath, hasDiagram, present, references, stepElements, summary, title, trail, type Page } from './doc-model.js';
import { CodeLinks, SectionDetail, Handoff, RelatedSteps, Stack, StepDetail, StepNavigation, TableView, links, technology } from './doc-views.js';
import { ModuleDiagram, moduleConnections } from './module-diagram.js';
import { WorkflowDiagram } from './workflow.js';
import { PlanDocument, type PlanControls } from './plan.js';
import { ProgressList } from './element-metadata.js';
import { SidebarMarkdown } from './sidebar-markdown.js';

type Props = {
  pages: Map<string, Page>;
  active: Page;
  phase: number;
  setPhase: (n: number) => void;
  only: boolean;
  setOnly: (v: boolean) => void;
  showCanvas?: () => void;
  planControls?: PlanControls;
  showDependencies?: () => void;
  traceFlow?: () => void;
  openSteps?: Set<string>;
  setOpenSteps?: (steps: Set<string>) => void;
  openReview: (view: 'questions' | 'comments' | 'details' | 'mocks') => void;
  onQuestion?: (id: string) => void;
  openQuestions?: MapQuestion[];
  answerText?: (id: string) => string | undefined;
  go: (id: string) => void;
  children?: ReactNode;
};

const icons: Record<typeof DESIGN_ICONS[number], LucideIcon> = {
  'user-round': UserRound, globe: Globe, bot: Bot, terminal: Terminal, settings: Settings, puzzle: Puzzle,
  smartphone: Smartphone, monitor: Monitor, mail: Mail, 'message-square': MessageSquare, mic: Mic,
  'git-fork': GitFork, 'shield-check': ShieldCheck, cloud: Cloud, 'hard-drive': HardDrive, folder: Folder,
  file: File, files: Files, archive: Archive, table: Table, search: Search, key: Key, lock: Lock, users: Users,
  network: Network, cable: Cable, router: Router, cpu: Cpu, 'memory-stick': MemoryStick, container: Container,
  package: Package, webhook: Webhook, activity: Activity, bell: Bell, clock: Clock, calendar: Calendar, list: List,
  'list-checks': ListChecks, workflow: Workflow, code: Code, 'file-code': FileCode, 'book-open': BookOpen,
  wrench: Wrench, gauge: Gauge, bug: Bug, 'test-tube': TestTube, 'chart-bar': ChartBar, 'credit-card': CreditCard,
  'shopping-cart': ShoppingCart, image: Image, video: Video, 'audio-lines': AudioLines, 'map-pin': MapPin,
  link: Link, send: Send, download: Download, upload: Upload, zap: Zap, 'refresh-cw': RefreshCw, 'circle-check': CircleCheck,
  box: Box, boxes: Boxes, layers: Layers, server: Server, 'panels-top-left': PanelsTopLeft, database: Database,
  'git-branch': GitBranch, 'file-text': FileText, route: Route, 'check-check': CheckCheck,
};
const defaults: Record<string, LucideIcon> = { actor: UserRound, store: Database, 'external-system': Globe,
  web: PanelsTopLeft, cli: Terminal, agent: Bot, mobile: Smartphone, desktop: Monitor, email: Mail, sms: MessageSquare, voice: Mic };
function Icon({ page }: { page: Page }) {
  const { node, entry } = page;
  const Symbol = node?.icon ? icons[node.icon] : entry ? { Package, Directory: Folder, Module: FileCode }[entry.kind]
    : page.section ? BookOpen : page.task || page.step || page.flowStep ? ListChecks : page.workflow || page.flow ? GitBranch : defaults[node?.elementKind ?? ''] ?? defaults[node?.channels?.[0] ?? ''] ?? Box;
  return <Symbol size={17} aria-hidden />;
}

const number = (index: number) => String(index + 1).padStart(2, '0');

function useBranches({ pages, active }: Props, defaultOpen: boolean) {
  const [fold, setFold] = useState(() => new Map(trail(pages, active).map(page => [page.id, true])));
  useEffect(() => {
    setFold(old => {
      const next = new Map(old);
      for (const page of trail(pages, active)) next.set(page.id, true);
      return next;
    });
  }, [pages, active]);
  return (page: Page, name: string) => {
    const expanded = fold.get(page.id) ?? defaultOpen;
    const toggle = <button type="button" aria-label={`${expanded ? 'Collapse' : 'Expand'} ${name}`} aria-expanded={expanded}
      onClick={() => setFold(new Map(fold).set(page.id, !expanded))}><ChevronRight size={14} /></button>;
    return { expanded, toggle };
  };
}

export function DesignTree(props: Props) {
  const branch = useBranches(props, false);
  function list(items: Page[]): ReactNode {
    return <ul>{items.map((page, index) => {
      const name = title(page, props.phase);
      const { expanded, toggle } = branch(page, name);
      return <li key={page.id}><div className="treeLine">
        <a href={`#${page.id}`} aria-current={page === props.active ? 'page' : undefined}>
          {page.order ? <span>{page.order.number}</span> : page.parent ? <Icon page={page} /> : <span className="folio" aria-hidden data-number={number(index)} />}{name}
        </a>
        {page.children.length > 0 && toggle}
      </div>{page.children.length > 0 && expanded && list(page.children)}</li>;
    })}</ul>;
  }
  return <>{list([...props.pages.values()].filter(page => !page.parent))}</>;
}

function Compare({ phase, setPhase, pages }: Props) {
  const pack = pages.get('brief')!.pack!;
  if (![...pages.values()].some(page => page.change || page.step?.beforeVia) && !pack.graph.edges.some(edge => edge.change)) return null;
  return <Switcher label="Design state" labels={['Before', 'After', 'Both']} selection={phase} onChange={setPhase} />;
}

function Rows({ items, phase, sequence, architecture }: { items: Page[]; phase: number; sequence?: Page[]; architecture?: AlignmentPack }) {
  return <div className="rows">{items.map(page => {
    const count = architecture && page.children.filter(child => present(child, phase)).length;
    const step = page.order?.number ?? (sequence && sequence.indexOf(page) + 1);
    return <a key={page.id} href={`#${page.id}`}>
      {architecture ? <span className="architectureRef">{architectureRef(architecture, page.id)}</span> : step ? <span>{step}</span> : <Icon page={page} />}
      <div><b>{title(page, phase)}</b>
        {!!count && <small> · {count} {count === 1 ? 'component' : 'components'}</small>}
        {page.order && page.order.after.length > 0 && items.some(item => item.step?.after) &&
          <small> · After {page.order.after.map(id => items.find(item => item.id === id)?.order?.number).join(' + ')}</small>}
        {page.task && <small> · {page.task.status === 'done' ? 'Resolved' : 'Pending'}</small>}
        {page.change && phase === 2 && <small> · {page.change}</small>}
        {page.summary && <p>{summary(page, phase)}</p>}
      </div>
      <ChevronRight size={16} />
    </a>;
  })}</div>;
}

function Structure(props: Props & { select?: Props['go'] }) {
  const { pages, active, phase, only, setOnly } = props;
  const branch = useBranches(props, true);
  const hasChanges = [...pages.values()].some(page => page.entry && page.change);
  const keep = new Set<Page>();
  for (const page of pages.values()) {
    if (!page.entry || !present(page, phase) || (hasChanges && only && !page.change && page !== active)) continue;
    for (const ancestor of trail(pages, page)) keep.add(ancestor);
  }
  function rows(parent: Page, depth: number): ReactNode {
    return parent.children.filter(page => keep.has(page)).map(page => {
      const name = title(page, phase);
      const { expanded, toggle } = branch(page, name);
      const nested = page.children.some(child => keep.has(child));
      return <li key={page.id}>
        <div className="codeRow" data-change={page.change} data-selected={page === active}>
          <div className="pathCell" style={{ paddingInlineStart: `${depth * 0.9}rem` }}>
            {nested ? toggle : <span />}
            <a href={`#${page.id}`} aria-current={page === active ? 'page' : undefined} onClick={event => {
              if (!props.select || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              props.select(page.id);
            }}>
              {phase === 2 && page.entry?.before?.name && <del>{page.entry.before.name}</del>}{name}
            </a>
          </div>
          <span className="entryKind">{page.kind}</span><span className="entryRole">{summary(page, phase)}</span>
          <span className="entryChange">{page.change ?? 'Existing'}</span>
        </div>
        {nested && expanded && <ul>{rows(page, depth + 1)}</ul>}
      </li>;
    });
  }
  return <div className="structure">
    {hasChanges && <div className="codeTools"><Compare {...props} /><label><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} />Changes only</label></div>}
    <div className="codeRow codeHead"><span>Path</span><span>Type</span><span>Responsibility</span><span>Status</span></div>
    <ul aria-label="Planned code structure">{rows(pages.get('code')!, 0)}</ul>
    <small>{keep.size ? 'Select a path to inspect its responsibilities and links.' : 'No paths match these filters.'}</small>
  </div>;
}

export function CodeCanvas(props: Props) {
  return <div className="codeCanvas"><Structure {...props} select={props.go} /></div>;
}

function Versions({ phase, pages, rows }: { phase: number; pages: Props['pages']; rows: Record<string, (index: number) => string | string[] | undefined> }) {
  const columns = phase === 2 ? [0, 1] : [phase];
  return <table className="versions" aria-label="Design comparison">
    <thead><tr><th scope="col">Attribute</th>{columns.map(i => <th scope="col" key={i}>{i ? 'After' : 'Before'}</th>)}</tr></thead>
    <tbody>{Object.entries(rows).map(([label, value]) => {
      const cells = columns.map(value);
      const changed = phase === 2 && JSON.stringify(cells[0] || '') !== JSON.stringify(cells[1] || '');
      return cells.some(cell => cell?.length) && <tr key={label} data-changed={changed || undefined}><th scope="row">{label}</th>
        {cells.map((cell, i) => <td key={columns[i]}>{(Array.isArray(cell) ? links(pages, cell, columns[i]) : cell) || 'None'}</td>)}
      </tr>;
    })}</tbody>
  </table>;
}

function ModuleMap(props: Props) {
  const { pages, active, phase, showDependencies } = props;
  const edges = moduleConnections(pages, active, phase);
  if (!edges.length) return null;
  return <section className="moduleMap">
    <div className="heading"><h2>{active.entry ? 'Where it fits' : 'How the modules work together'}</h2>
      {showDependencies && <button onClick={showDependencies}>Expand diagram <ArrowUpRight size={15} /></button>}
    </div>
    <ModuleDiagram {...props} />
    {active.entry && <div className="crossLinks">{edges.map(({ from, to, label }) => {
      const caller = to === active.id;
      const id = caller ? from : to;
      return <a key={from + ':' + to} href={`#${id}`}>{caller ? 'Used by' : 'Uses'} {codePath(pages, pages.get(id)!, phase)}: {label}<ArrowUpRight size={14} /></a>;
    })}</div>}
  </section>;
}

function ModuleDetails({ entry }: { entry: NonNullable<Page['entry']> }) {
  return <>
    {!!entry.interfaces?.length && <section><h2>Public interface</h2>
      {entry.interfaces.map(({ signature, status, results }, index) => <div key={index} className="moduleInterface">
        <p>{status === 'existing' ? 'Existing' : 'Proposed'}: <code>{signature}</code></p>
        {!!results?.length && <div className="markdown markdown-table" role="region" aria-label={signature} tabIndex={0}><table>
          <thead><tr><th>Result</th><th>When</th></tr></thead>
          <tbody>{results.map(({ result, when }, i) => <tr key={i}><td>{result}</td><td>{when}</td></tr>)}</tbody>
        </table></div>}
      </div>)}
    </section>}
    {entry.failures && <section><h2>What happens if it fails</h2><p>{entry.failures}</p></section>}
    {entry.rationale && <section><h2>Why this design</h2><p>{entry.rationale}</p></section>}
    {entry.constraint && <section><h2>What must stay true</h2><p>{entry.constraint}</p></section>}
  </>;
}

function EntryDetail(props: Props) {
  const { pages, active, phase } = props;
  const entry = active.entry!;
  const version = active.change === 'removed' || phase === 0 ? 0 : 1;
  const path = codePath(pages, active, version);
  const compare = phase === 2 && (entry.before || (!active.change && codePath(pages, active, 0) !== path));
  const components = links(pages, references(entry, version, 'elements'), version);
  const details = version === 1 || active.change === 'removed';
  return <>
    {compare ? <Versions phase={phase} pages={pages} rows={{
      Path: i => codePath(pages, active, i),
      Responsibility: i => summary(active, i),
      Architecture: i => references(entry, i, 'elements'),
      'Flow steps': i => references(entry, i, 'steps'),
    }} /> : <>
      {path !== title(active, phase) && <code>{path}</code>}
      <p className="lead">{summary(active, phase)}</p>
    </>}
    {details && !!entry.implementation?.length && <section><h2>How it works</h2><ol className="moduleSteps">
      {entry.implementation.map((step, i) => <li key={i}>{step}</li>)}
    </ol></section>}
    <ModuleMap {...props} />
    {details && <ModuleDetails entry={entry} />}
    {!compare && components && <section><h2>Architecture</h2>{components}</section>}
    {!compare && <RelatedSteps pages={pages} ids={references(entry, version, 'steps')} phase={phase} />}
  </>;
}

function ElementDetail({ active, phase, openQuestions = [], onQuestion, openReview, pages }: Props) {
  const node = active.node!;
  const highlights = openQuestions.flatMap(q => (q.highlights ?? []).filter(h => h.element === node.id).map(h => ({ ...h, questionId: q.id })));
  const interfaces = (i: number) => ((i === 0 ? node.before?.interfaces : undefined) ?? node.interfaces)?.join(', ');
  const tech = (i: number) => technology(node, i);
  // Legacy packs already include the location in the Markdown used for quote anchors.
  const location = !node.technicalSummary?.startsWith('Location: ') && node.location;
  return <>
    {node.before && <div data-annotate-type="node" data-annotate-id={node.id}><Versions phase={phase} pages={pages} rows={{
      Responsibility: i => summary(active, i), Interfaces: interfaces, Technology: tech,
    }} /></div>}
    {(node.channels?.length || location || (!node.before && (interfaces(phase) || tech(phase)))) && <dl className="facts">
      {!node.before && interfaces(phase) && <><dt>Interfaces</dt><dd>{interfaces(phase)}</dd></>}
      {!node.before && tech(phase) && <><dt>Technology</dt><dd>{tech(phase)}</dd></>}
      {!!node.channels?.length && <><dt>Channels</dt><dd>{node.channels.map(channelLabel).join(', ')}</dd></>}
      {location && <><dt>Location</dt><dd>{location}</dd></>}
    </dl>}
    {(node.technicalLabel || node.technicalSummary) && <section>
      <h2>{node.technicalLabel ?? 'Design detail and concerns'}</h2>
      {node.technicalSummary && <div className="markdown" data-annotate-type="node" data-annotate-id={node.id}>
        <SidebarMarkdown hideImages foldHeadings highlights={highlights} navigation={highlights.length ? {
          questions: openQuestions, onQuestion: onQuestion ?? (() => openReview('questions')),
        } : null}>{node.technicalSummary}</SidebarMarkdown>
      </div>}
    </section>}
    {node.tables?.map(table => <TableView key={table.name} table={table} nodes={pages.get('brief')!.pack!.graph.nodes} />)}
    <ProgressList progress={node.progress} />
    {!!node.mocks?.length && <div className="decision"><button data-view-mocks onClick={() => openReview('mocks')}>View mocks ({node.mocks.length}) <ArrowUpRight size={14} /></button></div>}
  </>;
}

function Connections({ active, pages, phase }: Props) {
  const rows = active.connections?.flatMap(edge => {
    const outgoing = edge.fromNodeId === active.id;
    const other = pages.get(outgoing ? edge.toNodeId : edge.fromNodeId);
    if (!other || !present(edge, phase) || !present(other, phase)) return [];
    return <a key={edge.id} href={`#${other.id}`}>
      <Icon page={other} />
      <div><span data-annotate-type="edge" data-annotate-id={edge.id}>{edge.label}</span> {edge.direction === 'bidirectional' ? '↔' : outgoing ? '→' : '←'} <b>{other.title}</b>{phase === 2 && edge.change && <small> · {edge.change}</small>}
        <p>{summary(other, phase)}</p></div><ChevronRight size={16} />
    </a>;
  });
  return rows?.length ? <section><h2>Connections</h2><div className="rows">{rows}</div></section> : null;
}

function NextSection({ pages, phase }: Pick<Props, 'pages' | 'phase'>) {
  const flows = pages.get('workflows')?.children.filter(page => present(page, phase)) ?? [];
  const next = flows.length === 1 ? flows[0] : pages.get(flows.length ? 'workflows' : 'architecture');
  return next && <a className="return" href={`#${next.id}`}>{flows.length === 1 ? `Follow the flow: ${next.title}` : flows.length ? 'Explore the flows' : 'Explore the architecture'} <ChevronRight size={16} /></a>;
}

export function DesignDocument(props: Props) {
  const { pages, active: p, phase, showCanvas, openReview, onQuestion } = props;
  const pack = pages.get('brief')!.pack!;
  if (p.id === 'plan' || p.task) return <>
    <PlanDocument pack={pack} active={p} {...props.planControls} />
    {p.task?.answers && <CodeLinks {...props} />}
    {showCanvas && <button className="return" onClick={showCanvas}>Expand dependencies <ArrowUpRight size={15} /></button>}
  </>;
  const visible = (page: Pick<Page, 'change'>) => present(page, phase);
  const kids = p.children.filter(visible);
  const brief = p.id === 'brief';
  const components = (p.node || p.id === 'architecture') && kids.length > 0 && <section>
    <h2>{p.node ? `Inside ${p.title}` : 'System components'}</h2>
    <Rows items={kids} phase={phase} architecture={pack} />
  </section>;
  const questions = props.openQuestions ?? pack.designDocument?.questions?.filter(q => q.answer === undefined) ?? [];
  const applies = (q: MapQuestion) => (q.target.type === 'task' ? q.target.id === p.section?.id : q.target.type === 'node' ? q.target.id === p.node?.id
    : p.connections?.some(edge => edge.fromNodeId === p.id && edge.id === q.target.id)) || q.highlights?.some(h => h.element === p.node?.id);
  const relevant = brief ? questions : questions.filter(applies);
  const answered = p.node || p.section ? pack.designDocument?.questions?.filter(q => applies(q) && !relevant.some(open => open.id === q.id)) ?? [] : [];
  const questionIds = new Set([...relevant, ...answered].map(q => q.id));
  const parent = p.node && p.parent && pages.get(p.parent);
  const journey = p.workflow || p.flow;
  const step = p.step || p.flowStep;
  const route = journey ? p : step && trail(pages, p).find(page => page.workflow || page.flow);
  const sequence = route?.sequence;
  const elements = stepElements(p);
  const participants = [...new Set(elements)].flatMap(id => pages.get(id) ?? []).filter(visible);
  const targets = p.entry ? [0, 1].flatMap(i => (phase === 2 || phase === i) && present(p, i) ? references(p.entry!, i, 'elements') : [])
    : p.section || p.node ? [p.id] : elements;
  const tasks = pages.get('plan')?.children.filter(page => page.task?.answers && targets.includes(page.task.answers) && !questionIds.has(page.id)) ?? [];
  const decisions = p.node ? tasks.filter(page => page.task?.kind === 'decision') : [];
  const work = tasks.filter(page => !decisions.includes(page));
  const stepLabel = p.order ? `Step ${p.order.number}${route && p.parent === route.id ? ` of ${route.children.length}` : ''}` : step && sequence && `Step ${sequence.indexOf(p) + 1} of ${sequence.length}`;
  const metadata = [stepLabel, p.node && architectureRef(pack, p.id), p.kind, p.change && p.change[0].toUpperCase() + p.change.slice(1), p.node?.locked && 'Approved'].filter(Boolean);
  const compareFlow = (p.workflow || p.step) && (p.change || p.step?.beforeVia || p.workflow?.steps.some(step => step.beforeVia));
  const header = <>
    {metadata.length > 0 && <div className="eyebrow">{metadata.join(' · ')}</div>}
    <h1 data-annotate-type={p.flowStep && 'step'} data-annotate-id={p.flowStep?.id}>{p.document?.name ?? title(p, phase)}</h1>
    {showCanvas && (p.entry || p.node || p.id === 'workflows' || compareFlow) && <div className="codeTools"><Compare {...props} />
    </div>}
  </>;
  if (!visible(p)) return <>{header}<p className="lead">{p.change === 'added' ? 'New in the proposal.' : 'Removed in the proposal.'} Select Both to compare.</p></>;
  return <>
    {header}
    {!p.entry && !p.node?.before && p.summary && <p className="lead" data-annotate-type={p.node ? 'node' : p.section ? 'task' : 'group'} data-annotate-id={p.node?.id ?? p.section?.id ?? 'design:root'}>{p.summary}</p>}
    {brief && p.document?.detail && <div className="markdown" data-annotate-type="group" data-annotate-id="design:root">
      <SidebarMarkdown hideImages>{p.document.detail}</SidebarMarkdown>
    </div>}
    {p.section && <SectionDetail section={p.section} />}
    {relevant.length > 0 && <section className="decision"><h2>Open questions ({relevant.length})</h2>
      {relevant.slice(0, 3).map(q => <button key={q.id} onClick={() => onQuestion ? onQuestion(q.id) : openReview('questions')}>{q.question} <ArrowUpRight size={14} /></button>)}
      {relevant.length > 3 && <button onClick={() => openReview('questions')}>Review all questions <ArrowUpRight size={14} /></button>}
    </section>}
    {p.id === 'workflows' && !kids.length && <p>No flows in this version.</p>}
    {p.node && components}
    {p.node && <ElementDetail {...props} openQuestions={questions} />}
    {(answered.length > 0 || decisions.length > 0) && <section className="decision"><h2>Decisions</h2>
      {answered.map(q => {
        const answer = props.answerText?.(q.id) ?? q.answer;
        return <div key={q.id}>
          <button onClick={() => onQuestion ? onQuestion(q.id) : openReview('questions')}>{q.question} <ArrowUpRight size={14} /></button>
          {answer && <div className="markdown"><SidebarMarkdown hideImages>{answer}</SidebarMarkdown></div>}
        </div>;
      })}
      {decisions.length > 0 && <Rows items={decisions} phase={phase} />}
    </section>}
    {journey?.example && <div className="markdown"><SidebarMarkdown hideImages>{journey.example}</SidebarMarkdown></div>}
    {p.flowStep && <StepDetail step={p.flowStep} />}
    {p.entry && <EntryDetail {...props} />}
    {p.id === 'code' && showCanvas && <>
      <ModuleMap {...props} />
      <section><div className="heading"><h2>File tree</h2><button onClick={showCanvas}>Expand tree <ArrowUpRight size={15} /></button></div>
        <Structure {...props} />
      </section>
    </>}
    {p.step && <>
      {p.step.from && p.step.mechanism && <section><h2>How it works</h2><p>{p.step.mechanism}</p></section>}
      <section className="stepContext">
        <div className="heading"><h2>{p.step.from ? 'This step in the architecture' : 'How it works'}</h2>
          {p.step.from && props.traceFlow ? <button onClick={props.traceFlow}>Expand trace <ArrowUpRight size={15} /></button>
            : showCanvas && <button onClick={showCanvas}>Open flowchart <ArrowUpRight size={15} /></button>}
        </div>
        {!p.step.from && p.step.mechanism && <p>{p.step.mechanism}</p>}
        <Handoff pages={pages} step={p.step} phase={p.change === 'removed' ? 0 : phase} detail />
        {p.step.from && props.traceFlow && props.children}
        {kids.length > 0 && <Rows items={kids} phase={phase} />}
      </section>
      {p.step.outcome && <section><h2>What happens next</h2><p>{p.step.outcome}</p></section>}
      {p.step.exceptions && <section><h2>Exceptions</h2><p>{p.step.exceptions}</p></section>}
      {p.step.alternatives && <section><h2>Alternatives</h2><p>{p.step.alternatives}</p></section>}
      {p.step.technicalDetails && <details className="stepTechnical"><summary>Technical details</summary><p>{p.step.technicalDetails}</p></details>}
    </>}
    {showCanvas && hasDiagram(p) && !p.entry && !p.step && p.id !== 'code' && <section className="figure"><div className="heading">
      <h2>{p.workflow ? 'Flowchart' : p.node || p.flowStep ? 'System context' : 'System overview'}</h2>
      {props.traceFlow && <button onClick={props.traceFlow}>Trace on architecture</button>}
      <button onClick={showCanvas}>Expand diagram <ArrowUpRight size={15} /></button></div>
      {p.workflow ? <WorkflowDiagram {...props} /> : props.children}</section>}
    {p.id === 'architecture' && components}
    {p.id === 'architecture' && <Stack nodes={pack.graph.nodes.filter(node => visible(pages.get(node.id)!))} phase={phase} />}
    {kids.length > 0 && !components && !p.step && !(showCanvas && (p.id === 'code' || p.workflow)) && <section><div className="heading">
      <h2>{journey || step ? 'Steps' : brief || p.section ? (p.document ?? p.section)?.childrenHeading ?? 'In this section' : p.id === 'workflows' ? 'Choose a flow' : p.entry || p.id === 'code' ? 'Contents' : 'Inside this system'}</h2>
    </div><Rows items={journey && sequence ? sequence : kids} phase={phase} sequence={sequence} /></section>}
    {!p.step && participants.length > 0 && <section><h2>Participants</h2><Rows items={participants} phase={phase} /></section>}
    {p.node && <Connections {...props} />}
    {p.node && <RelatedSteps pages={pages} element={p.id} phase={phase} />}
    {(p.node || p.step) && <CodeLinks {...props} />}
    {work.length > 0 && <section><h2>{p.section ? 'Related tasks in the plan' : 'Related work in the plan'}</h2>{links(pages, work.map(page => page.id), phase)}</section>}
    {parent && <a className="return" href={`#${parent.id}`}>Back to {parent.title}</a>}
    {brief && <NextSection pages={pages} phase={phase} />}
    {p.entry && showCanvas && <button className="return" onClick={showCanvas}>Show tree <ArrowUpRight size={15} /></button>}
    {route && <StepNavigation pages={pages} active={p} journey={route} />}
  </>;
}
