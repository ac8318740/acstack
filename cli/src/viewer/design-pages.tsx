import { Fragment, useEffect, useState, type ReactNode } from 'react';
import {
  Activity, Archive, ArrowUpRight, AudioLines, Bell, BookOpen, Bot, Box, Boxes, Bug, Cable, Calendar,
  ChartBar, CheckCheck, ChevronRight, CircleCheck, Clock, Cloud, Code, Container, Cpu, CreditCard,
  Database, Download, File, FileCode, Files, FileText, Folder, Gauge, GitBranch, GitFork, Globe,
  HardDrive, Image, Key, Layers, Link, List, ListChecks, Lock, Mail, MapPin, MemoryStick, MessageSquare,
  Mic, Monitor, Network, Package, PanelsTopLeft, Puzzle, RefreshCw, Route, Router, Search, Send, Server,
  Settings, ShieldCheck, ShoppingCart, Smartphone, Table, Terminal, TestTube, Upload, UserRound, Users,
  Video, Webhook, Workflow, Wrench, Zap, type LucideIcon,
} from 'lucide-react';
import type { AlignmentEdge, AlignmentNode, AlignmentPack, DESIGN_ICONS, DesignFlow, DesignGoal, FlowStep, MapQuestion, PlanItem } from '../lib/alignment-packs.js';
import { Switcher } from './controls.js';
import { flowSteps } from './doc-model.js';
import { Glance, GoalDetail, Stack, StepDetail, TableView, goalStatus, technology } from './doc-views.js';
import { PlanDocument } from './plan.js';
import { ProgressList } from './element-metadata.js';
import { SidebarMarkdown } from './sidebar-markdown.js';

type Journey = NonNullable<AlignmentPack['workflows']>[number];
type Entry = NonNullable<AlignmentPack['structure']>[number];
export type Page = {
  id: string;
  title: string;
  summary: string;
  parent?: string;
  kind?: string;
  change?: AlignmentNode['change'];
  pack?: AlignmentPack;
  document?: AlignmentPack['designDocument'];
  goal?: DesignGoal;
  task?: PlanItem;
  flow?: DesignFlow;
  flowStep?: FlowStep;
  node?: AlignmentNode;
  connections?: AlignmentEdge[];
  workflow?: Journey;
  steps?: Journey['steps'];
  step?: Journey['steps'][number];
  entry?: Entry;
  children: Page[];
};

type Props = {
  pages: Map<string, Page>;
  active: Page;
  phase: number;
  setPhase: (n: number) => void;
  only: boolean;
  setOnly: (v: boolean) => void;
  showCanvas?: () => void;
  openReview: (view: 'questions' | 'comments' | 'details' | 'mocks') => void;
  onQuestion?: (id: string) => void;
  openQuestions?: MapQuestion[];
  go: (id: string) => void;
  children?: ReactNode;
};

const kinds = { actor: 'Actor', store: 'Store', component: 'Component', service: 'Service', application: 'Application', 'external-system': 'External system' };

export function buildPages(pack: AlignmentPack): Map<string, Page> {
  const pages = new Map<string, Page>();
  function add(page: Omit<Page, 'children'>) {
    pages.set(page.id, { ...page, children: [] });
  }
  const { designDocument: document, graph, workflows, structure, summaries } = pack;
  add({ id: 'brief', title: 'Design brief', summary: document?.summary ?? '', document, pack });
  const goals = new Set(document?.goals?.map(goal => goal.id));
  for (const goal of document?.goals ?? []) {
    add({ id: goal.id, title: goal.label, summary: goal.summary, parent: goal.parent && goals.has(goal.parent) ? goal.parent : 'brief', goal });
  }
  add({ id: 'architecture', title: 'Architecture', summary: summaries?.architecture ?? '' });
  const groups = new Map(graph.groups.map(group => [group.id, group]));
  for (const node of graph.nodes) {
    const group = groups.get(node.groupId);
    const owner = group?.ownerNodeId === node.id ? groups.get(group.parentGroupId ?? '') : group;
    add({ id: node.id, title: node.label, summary: node.summary, parent: owner?.ownerNodeId ?? 'architecture', node,
      kind: node.elementKind && kinds[node.elementKind], change: node.change ?? (node.before && 'changed'), connections: [] });
  }
  for (const edge of graph.edges) {
    pages.get(edge.fromNodeId)?.connections?.push(edge);
    if (edge.toNodeId !== edge.fromNodeId) pages.get(edge.toNodeId)?.connections?.push(edge);
  }
  if (workflows?.length || document?.flows?.length) {
    add({ id: 'workflows', title: 'Workflows', summary: summaries?.workflows ?? '' });
    for (const workflow of workflows ?? []) {
      add({ ...workflow, parent: 'workflows', workflow });
      for (const step of workflow.steps) add({ ...step, parent: step.parent ?? workflow.id, step, change: workflow.change });
    }
    // A released flow can have the same ID as a section, e.g. "plan".
    function addSteps(steps: FlowStep[], parent: string) {
      for (const flowStep of steps) {
        const id = `flow:${flowStep.id}`;
        add({ id, title: flowStep.title, summary: '', parent, flowStep });
        if (flowStep.steps) addSteps(flowStep.steps, id);
      }
    }
    for (const flow of document?.flows ?? []) {
      const id = `flow:${flow.id}`;
      add({ id, title: flow.name, summary: '', parent: 'workflows', flow });
      addSteps(flow.steps, id);
    }
  }
  if (structure?.length) {
    add({ id: 'code', title: 'Code structure', summary: summaries?.code ?? '' });
    for (const entry of structure) add({ id: entry.id, title: entry.name, parent: entry.parent, summary: entry.summary,
      kind: entry.kind, change: entry.change ?? (entry.before && 'changed'), entry });
  }
  if (document?.plan?.length) {
    add({ id: 'plan', title: 'Plan', summary: '' });
    for (const task of document.plan) add({ id: task.id, title: task.title, summary: task.summary ?? '', parent: 'plan', task });
  }
  // Parent order in the map is independent of containment.
  for (const page of pages.values()) if (page.parent) pages.get(page.parent)?.children.push(page);
  // Descendants disappear with their container, even if their own metadata changed.
  for (const page of pages.values()) if (page.node) {
    const container = trail(pages, page).find(part => part.change === 'added' || part.change === 'removed');
    if (container) page.change = container.change;
  }
  return pages;
}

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
    : page.goal ? CircleCheck : page.task || page.step || page.flowStep ? ListChecks : page.workflow || page.flow ? GitBranch : defaults[node?.elementKind ?? ''] ?? defaults[node?.channels?.[0] ?? ''] ?? Box;
  return <Symbol size={17} aria-hidden />;
}

export function trail(pages: Props['pages'], active: Page) {
  const path = [active];
  while (path[0].parent) {
    const parent = pages.get(path[0].parent);
    if (!parent || path.includes(parent)) break;
    path.unshift(parent);
  }
  return path;
}
const present = (page: Pick<Page, 'change'>, phase: number) => !(phase === 0 && page.change === 'added' || phase === 1 && page.change === 'removed');
const title = (page: Page, phase: number) => phase === 0 ? page.entry?.before?.name ?? page.title : page.title;
const summary = (page: Page, phase: number) => phase === 0 ? page.entry?.before?.summary ?? page.node?.before?.summary ?? page.summary : page.summary;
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
          {page.parent ? <Icon page={page} /> : <span className="folio" aria-hidden data-number={number(index)} />}{name}
        </a>
        {page.children.length > 0 && toggle}
      </div>{page.children.length > 0 && expanded && list(page.children)}</li>;
    })}</ul>;
  }
  return <>{list([...props.pages.values()].filter(page => !page.parent))}</>;
}

function Compare({ phase, setPhase }: Props) {
  return <Switcher label="Design state" labels={['Before', 'After', 'Both']} selection={phase} onChange={setPhase} />;
}

function Rows({ items, phase, numbered }: { items: Page[]; phase: number; numbered?: boolean }) {
  return <div className="rows">{items.map((page, i) => <a key={page.id} href={`#${page.id}`}>
    {numbered ? <span>{number(i)}</span> : <Icon page={page} />}
    <div><b>{title(page, phase)}</b>{page.goal && <small> · {goalStatus[page.goal.status]}</small>}{page.change && phase === 2 && <small> · {page.change}</small>}{page.summary && <p>{summary(page, phase)}</p>}</div>
    <ChevronRight size={16} />
  </a>)}</div>;
}

export function journeySteps(page: Page) {
  return page.flow ? flowSteps(page.flow.steps).map(step => ({ id: `flow:${step.id}`, title: step.title })) : page.steps ?? [];
}

export function WorkflowList(props: Props) {
  const workflows = props.active.children.filter(page => present(page, props.phase));
  return <div className="board"><Compare {...props} />
    {!workflows.length && <p>No workflows in this version.</p>}
    {workflows.map(page => <section key={page.id} className="sequence">
      <h2><a href={`#${page.id}`}>{page.title} <ArrowUpRight size={15} /></a></h2>
      {journeySteps(page).map((step, i) => <button key={step.id} onClick={() => props.go(step.id)}><span>{i + 1}</span>{step.title}</button>)}
    </section>)}
  </div>;
}

function Structure(props: Props & { select?: Props['go'] }) {
  const { pages, active, phase, only, setOnly } = props;
  const branch = useBranches(props, true);
  const keep = new Set<Page>();
  for (const page of pages.values()) {
    if (!page.entry || !present(page, phase) || (only && !page.change && page !== active)) continue;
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
    <div className="codeTools"><Compare {...props} /><label><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} />Changes only</label></div>
    <div className="codeRow codeHead"><span>Path</span><span>Type</span><span>Responsibility</span><span>Status</span></div>
    <ul aria-label="Planned code structure">{rows(pages.get('code')!, 0)}</ul>
    <small>{keep.size ? 'Select a path to inspect its responsibilities and links.' : 'No paths match these filters.'}</small>
  </div>;
}

export function CodeCanvas(props: Props) {
  return <div className="codeCanvas"><h2>Code structure</h2><Structure {...props} select={props.go} /></div>;
}

function Versions({ phase, rows }: { phase: number; rows: Record<string, (index: number) => ReactNode> }) {
  const columns = phase === 2 ? [0, 1] : [phase];
  return <table className="versions" aria-label="Design comparison">
    <thead><tr><th scope="col">Attribute</th>{columns.map(i => <th scope="col" key={i}>{i ? 'After' : 'Before'}</th>)}</tr></thead>
    <tbody>{Object.entries(rows).map(([label, value]) => {
      const cells = columns.map(value);
      return cells.some(Boolean) && <tr key={label}><th scope="row">{label}</th>{cells.map((cell, i) => <td key={columns[i]}>{cell || 'None'}</td>)}</tr>;
    })}</tbody>
  </table>;
}

function codePath(pages: Props['pages'], page: Page, phase: number) {
  return trail(pages, page).slice(1).map(part => title(part, phase)).join('');
}
function references(entry: Entry, version: number, field: 'elements' | 'steps') {
  return (version === 0 ? entry.before?.[field] : undefined) ?? entry[field] ?? [];
}
function links(pages: Props['pages'], ids: string[], phase: number) {
  return ids.length ? <div className="crossLinks">{ids.map(id => {
    const page = pages.get(id)!;
    return <a key={id} href={`#${id}`}>{page.entry ? codePath(pages, page, phase) : page.title}<ArrowUpRight size={14} /></a>;
  })}</div> : null;
}
export function CodeLinks({ pages, active, phase }: Pick<Props, 'pages' | 'active' | 'phase'>) {
  const ids = [...pages.values()].filter(page => page.entry && present(page, phase) && [0, 1].some(version =>
    (phase === 2 || phase === version) && present(page, version) && references(page.entry!, version, active.step ? 'steps' : 'elements').includes(active.id)
  )).map(page => page.id);
  return ids.length ? <section className="codeLinks"><h2><a href="#code">Code structure</a></h2>{links(pages, ids, phase)}</section> : null;
}

function EntryDetail({ pages, active, phase }: Props) {
  const entry = active.entry!;
  const changed = entry.before || (!entry.change && codePath(pages, active, 0) !== codePath(pages, active, 1));
  return <div className="entryDetail">
    <Versions phase={phase === 2 && !changed ? (entry.change === 'removed' ? 0 : 1) : phase} rows={{
      Path: i => <strong>{codePath(pages, active, i)}</strong>,
      Responsibility: i => summary(active, i),
      Architecture: i => links(pages, references(entry, i, 'elements'), i),
      'Workflow steps': i => links(pages, references(entry, i, 'steps'), i),
    }} />
    {entry.constraint && phase !== 0 && <section><h2>Design constraint</h2><p>{entry.constraint}</p></section>}
  </div>;
}

function Brief({ pages, active, phase }: Props) {
  return <div className="synthesis">
    {active.document?.detail && <div className="markdown" data-annotate-type="group" data-annotate-id="design:root">
      <SidebarMarkdown hideImages foldHeadings>{active.document.detail}</SidebarMarkdown>
    </div>}
    {[...pages.values()].filter(page => !page.parent && page !== active).map(page => <section key={page.id}>
      <h2><a href={`#${page.id}`}>{page.title} <ChevronRight size={16} /></a></h2>
      {page.summary ? <p>{page.summary}</p> : <p>{page.children.filter(child => present(child, phase)).map((child, i) =>
        <Fragment key={child.id}>{i > 0 && ', '}<a href={`#${child.id}`}>{title(child, phase)}</a></Fragment>)}</p>}
    </section>)}
  </div>;
}

function ElementDetail({ active, phase, openQuestions = [], onQuestion, openReview, pages }: Props) {
  const node = active.node!;
  const highlights = openQuestions.flatMap(q => (q.highlights ?? []).filter(h => h.element === node.id).map(h => ({ ...h, questionId: q.id })));
  const interfaces = (i: number) => ((i === 0 ? node.before?.interfaces : undefined) ?? node.interfaces)?.join(', ');
  const tech = (i: number) => technology(node, i);
  // Legacy packs already include the location in the Markdown used for quote anchors.
  const location = !node.technicalSummary?.startsWith('Location: ') && node.location;
  return <>
    {node.before && <div data-annotate-type="node" data-annotate-id={node.id}><Versions phase={phase} rows={{
      Responsibility: i => summary(active, i), Interfaces: interfaces, Technology: tech,
    }} /></div>}
    {(node.channels?.length || location || (!node.before && (interfaces(phase) || tech(phase)))) && <dl className="facts">
      {!node.before && interfaces(phase) && <><dt>Interfaces</dt><dd>{interfaces(phase)}</dd></>}
      {!node.before && tech(phase) && <><dt>Technology</dt><dd>{tech(phase)}</dd></>}
      {!!node.channels?.length && <><dt>Channels</dt><dd>{node.channels.join(', ')}</dd></>}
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

function StepNavigation({ pages, active }: Props) {
  const journey = trail(pages, active).find(page => page.workflow || page.flow);
  if (!journey) return null;
  const steps = journeySteps(journey);
  const index = steps.findIndex(step => step.id === active.id);
  const previous = steps[index - 1];
  const next = steps[index + 1];
  return <section><nav className="heading" aria-label="Walk the steps">
    {previous && <a href={`#${previous.id}`}>Previous step</a>}
    {index >= 0 && <small>Step {index + 1} of {steps.length}</small>}
    {next && <a href={`#${next.id}`}>Next step</a>}
  </nav></section>;
}

function Connections({ active, pages, phase }: Props) {
  const rows = active.connections?.flatMap(edge => {
    const outgoing = edge.fromNodeId === active.id;
    const other = pages.get(outgoing ? edge.toNodeId : edge.fromNodeId);
    if (!other || !present(edge, phase) || !present(other, phase)) return [];
    return <a key={edge.id} href={`#${other.id}`}>
      <Icon page={other} />
      <div><span data-annotate-type="edge" data-annotate-id={edge.id}>{edge.label}</span> {edge.direction === 'bidirectional' ? '↔' : outgoing ? '→' : '←'} <b>{other.title}</b>
        <p>{summary(other, phase)}</p></div><ChevronRight size={16} />
    </a>;
  });
  return rows?.length ? <section><h2>Connections</h2><div className="rows">{rows}</div></section> : null;
}

export function DesignDocument(props: Props) {
  const { pages, active: p, phase, showCanvas, openReview, onQuestion } = props;
  const pack = pages.get('brief')!.pack!;
  if (p.id === 'plan' || p.task) return <PlanDocument pack={pack} active={p} />;
  const parent = p.parent && pages.get(p.parent);
  const visible = (page: Pick<Page, 'change'>) => present(page, phase);
  const kids = p.children.filter(visible);
  const brief = p.id === 'brief';
  const questions = props.openQuestions ?? pack.designDocument?.questions?.filter(q => q.answer === undefined) ?? [];
  const relevant = questions.filter(q => brief || (q.target.type === 'node' ? q.target.id === p.node?.id
    : p.connections?.some(edge => edge.fromNodeId === p.id && edge.id === q.target.id)) || q.highlights?.some(h => h.element === p.node?.id));
  const journey = p.workflow || p.flow;
  const step = p.step || p.flowStep;
  const elements = p.step ? [p.step.from, p.step.to] : p.flowStep?.elements ?? [];
  const participants = [...new Set(elements)].flatMap(id => pages.get(id) ?? []).filter(visible);
  const related = p.node ? [...pages.values()].filter(page => visible(page) && (page.step?.from === p.id || page.step?.to === p.id || page.flowStep?.elements.includes(p.id))) : [];
  const targets = p.goal || p.node ? [p.id] : elements;
  const tasks = pages.get('plan')?.children.filter(page => page.task?.answers && targets.includes(page.task.answers)) ?? [];
  const header = <>
    <div className="eyebrow">{brief ? p.title : parent ? title(parent, phase) : 'System design'}{p.kind && ` / ${p.kind}`}{p.change && ` / ${p.change}`}{p.node?.locked && ' / Approved'}{p.goal && ` / ${goalStatus[p.goal.status]}`}</div>
    <h1 data-annotate-type={p.flowStep && 'step'} data-annotate-id={p.flowStep?.id}>{p.document?.name ?? title(p, phase)}</h1>
    {showCanvas && (p.entry || p.node || p.id === 'workflows' || ((p.workflow || p.step) && p.change)) && <div className="codeTools"><Compare {...props} />
      {p.entry && <button onClick={showCanvas}>Show tree <ArrowUpRight size={14} /></button>}
    </div>}
  </>;
  if (!visible(p)) return <>{header}<p className="lead">{p.change === 'added' ? 'New in the proposal.' : 'Removed in the proposal.'} Select Both to compare.</p></>;
  return <>
    {header}
    {!p.entry && !p.node?.before && p.summary && <p className="lead" data-annotate-type={p.node ? 'node' : p.goal ? 'task' : 'group'} data-annotate-id={p.node?.id ?? p.goal?.id ?? 'design:root'}>{p.summary}</p>}
    {brief && <Glance pack={pack} questions={questions} />}
    {relevant.length > 0 && <section className="decision"><h2>Open questions ({relevant.length})</h2>
      {relevant.slice(0, 3).map(q => <button key={q.id} onClick={() => onQuestion ? onQuestion(q.id) : openReview('questions')}>{q.question} <ArrowUpRight size={14} /></button>)}
      {relevant.length > 3 && <button onClick={() => openReview('questions')}>Review all questions <ArrowUpRight size={14} /></button>}
    </section>}
    {brief && <Brief {...props} />}
    {p.goal && <GoalDetail goal={p.goal} />}
    {p.node && <ElementDetail {...props} openQuestions={questions} />}
    {journey?.example && <div className="markdown"><SidebarMarkdown hideImages>{journey.example}</SidebarMarkdown></div>}
    {p.flowStep && <StepDetail step={p.flowStep} />}
    {p.entry && <EntryDetail {...props} />}
    {p.id === 'code' && showCanvas && <Structure {...props} />}
    {p.id === 'architecture' && showCanvas && <section><div className="heading"><h2>System overview</h2>
      <button onClick={showCanvas}>Open canvas <ArrowUpRight size={15} /></button></div>{props.children}</section>}
    {p.id === 'architecture' && <Stack nodes={pack.graph.nodes.filter(node => visible(pages.get(node.id)!))} phase={phase} />}
    {p.step?.via && <dl className="facts"><dt>Interface</dt><dd>{p.step.via}</dd></dl>}
    {kids.length > 0 && !(p.id === 'code' && showCanvas) && <section><div className="heading">
      <h2>{journey || step ? 'Steps' : brief || p.goal ? 'Goals' : p.id === 'workflows' ? 'Journeys' : p.entry || p.id === 'code' ? 'Contents' : 'Inside this system'}</h2>
      {journey && showCanvas && <button onClick={showCanvas}>Trace on canvas <ArrowUpRight size={15} /></button>}
    </div><Rows items={kids} phase={phase} numbered={!!journey || !!step} /></section>}
    {participants.length > 0 && <section><h2>Participants</h2><Rows items={participants} phase={phase} /></section>}
    {p.node && <Connections {...props} />}
    {tasks.length > 0 && <section><h2>Plan items</h2>{links(pages, tasks.map(page => page.id), phase)}</section>}
    {(p.node || p.step) && <CodeLinks {...props} />}
    {related.length > 0 && <section><h2>Workflow steps</h2><Rows items={related} phase={phase} /></section>}
    {(journey || step) && <StepNavigation {...props} />}
    {step && parent && <a className="return" href={`#${parent.id}`}>All steps in "{parent.title}"</a>}
  </>;
}
