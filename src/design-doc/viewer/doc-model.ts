import type { AlignmentEdge, AlignmentNode, AlignmentPack, DesignFlow, DesignGoal, FlowStep, PlanItem } from '../packs.js';
import { workflowOrder } from '../workflow-order.js';
import type { Diagram } from './alignment-graph.js';

// The design doc's reading model: hash routes, cross-link resolution, backlinks, and canvas highlights.
// Everything here is pure over the pack, so the views stay thin and the rules stay testable.

// Use the complete architecture order, even when groups are collapsed or a workflow uses only two nodes.
export function architectureRef(pack: AlignmentPack, id: string) {
  const index = pack.graph.nodes.findIndex(node => node.id === id);
  return index < 0 ? undefined : `A${index + 1}`;
}

export const TABS = ['overview', 'architecture', 'workflow', 'plan', 'review'] as const;
export type Tab = typeof TABS[number];
export type Route = { tab: Tab; id?: string };

/** `#plan/x` → plan tab on x; a bare `#x` resolves by id; anything unknown is the overview. */
export function parseRoute(hash: string, pack: AlignmentPack): Route {
  const raw = decodeId(hash.replace(/^#/, ''));
  const slash = raw.indexOf('/');
  const head = slash === -1 ? raw : raw.slice(0, slash);
  if ((TABS as readonly string[]).includes(head)) return { tab: head as Tab, ...(slash !== -1 && raw.slice(slash + 1) && { id: raw.slice(slash + 1) }) };
  return (raw && resolveLink(raw, pack)) || { tab: 'overview' };
}

/** A percent-encoded id from a hash; a malformed escape (`%E0`) stays as written instead of throwing. */
export const decodeId = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

// Same walk as lib's flowSteps; importing that value would bundle zod into the browser.
export const flowSteps = (steps: readonly FlowStep[]): FlowStep[] => steps.flatMap(step => [step, ...flowSteps(step.steps ?? [])]);

export const formatRoute = ({ tab, id }: Route) => `#${tab}${id ? `/${encodeURIComponent(id)}` : ''}`;

export function findStep(pack: AlignmentPack, id: string): { flow: NonNullable<NonNullable<AlignmentPack['designDocument']>['flows']>[number]; step: FlowStep } | undefined {
  for (const flow of pack.designDocument?.flows ?? []) {
    const step = flowSteps(flow.steps).find(step => step.id === id);
    if (step) return { flow, step };
  }
  return undefined;
}

/** Where a prose link `[text](#id)` goes: the root, element, step, plan item, goal, or question; undefined when nothing has the id. */
export function resolveLink(id: string, pack: AlignmentPack): Route | undefined {
  const doc = pack.designDocument;
  if (doc?.id === id) return { tab: 'overview' };
  if (pack.graph.nodes.some(node => node.id === id)) return { tab: 'architecture', id };
  if (findStep(pack, id)) return { tab: 'workflow', id };
  if (doc?.flows?.some(flow => flow.id === id)) return { tab: 'workflow', id };
  if (doc?.plan?.some(item => item.id === id)) return { tab: 'plan', id };
  if (doc?.goals?.some(goal => goal.id === id)) return { tab: 'overview', id };
  if (doc?.questions?.some(question => question.id === id)) return { tab: 'review', id };
  if (pack.graph.edges.some(edge => edge.id === id)) return { tab: 'architecture', id: pack.graph.edges.find(edge => edge.id === id)!.fromNodeId };
  return undefined;
}

/** Where a canvas or comment selection (`item:x`, `group:g`, `edge:e`, `step:s`, `task:t`) reads in the document. */
export function routeForSelection(selection: string, pack: AlignmentPack): Route {
  const kind = selection.slice(0, selection.indexOf(':'));
  const id = selection.slice(selection.indexOf(':') + 1);
  const element = kind === 'group' ? pack.graph.groups.find(group => group.id === id)?.ownerNodeId : id;
  return (element && resolveLink(element, pack)) || { tab: 'overview' };
}

/** A readable name for any linkable id. */
export function linkLabel(id: string, pack: AlignmentPack): string {
  const doc = pack.designDocument;
  return pack.graph.nodes.find(node => node.id === id)?.label
    ?? findStep(pack, id)?.step.title
    ?? doc?.flows?.find(flow => flow.id === id)?.name
    ?? doc?.plan?.find(item => item.id === id)?.title
    ?? doc?.goals?.find(goal => goal.id === id)?.label
    ?? doc?.questions?.find(question => question.id === id)?.question
    ?? pack.graph.groups.find(group => group.id === id)?.label
    ?? id;
}

export type Highlight = { nodes: string[]; edges: string[] };

/** The elements and connections an id stands for on the canvas. */
export function highlightFor(id: string | undefined, pack: AlignmentPack): Highlight {
  const none = { nodes: [], edges: [] };
  if (!id) return none;
  if (pack.graph.nodes.some(node => node.id === id)) return { nodes: [id], edges: [] };
  const edge = pack.graph.edges.find(edge => edge.id === id);
  if (edge) return { nodes: [edge.fromNodeId, edge.toNodeId], edges: [id] };
  const found = findStep(pack, id);
  if (found) {
    const steps = flowSteps([found.step]);
    return { nodes: [...new Set(steps.flatMap(step => step.elements))], edges: [...new Set(steps.flatMap(step => step.edges))] };
  }
  const item = pack.designDocument?.plan?.find(item => item.id === id);
  if (item) return item.answers ? highlightFor(item.answers, pack) : none;
  const question = pack.designDocument?.questions?.find(question => question.id === id);
  if (question) return highlightFor(question.target.id, pack);
  return none;
}

// A flow can visit the same connection several times, including in reverse.
export function traceConnection(pack: AlignmentPack, from: string, to: string, phase = 2) {
  const edge = pack.graph.edges.find(e => e.fromNodeId === from && e.toNodeId === to && present(e, phase))
    ?? pack.graph.edges.find(e => e.direction === 'bidirectional' && e.toNodeId === from && e.fromNodeId === to && present(e, phase));
  return edge && { id: edge.id, reverse: edge.fromNodeId !== from };
}

export type VisibleHighlight = { nodes: Set<string>; edges: Set<string> };

/** Project a highlight onto what the diagram draws: hidden elements light their visible container. Null when nothing lights. */
export function projectHighlight({ nodes, edges }: Highlight, diagram: Diagram): VisibleHighlight | null {
  if (!nodes.length && !edges.length) return null;
  const byId = new Map(diagram.nodes.map(node => [node.id, node]));
  const result: VisibleHighlight = { nodes: new Set(), edges: new Set() };
  const light = (id: string | undefined) => {
    for (let node = id ? byId.get(id) : undefined; node; node = node.parentId ? byId.get(node.parentId) : undefined) result.nodes.add(node.id);
  };
  for (const id of nodes) light(diagram.nodeToVisible[id] ?? `item:${id}`);
  for (const edge of diagram.edges) {
    if (!edge.childEdgeIds.some(id => edges.includes(id))) continue;
    result.edges.add(edge.id);
    light(edge.source);
    light(edge.target);
  }
  return result;
}

/** What links back to an element: steps naming it, plan items answering it, and questions on it or its outgoing connections. */
export function elementBacklinks(id: string, pack: AlignmentPack) {
  const doc = pack.designDocument;
  const outgoing = new Set(pack.graph.edges.filter(edge => edge.fromNodeId === id).map(edge => edge.id));
  return {
    steps: (doc?.flows ?? []).flatMap(flow => flowSteps(flow.steps)).filter(step => step.elements.includes(id)),
    plan: (doc?.plan ?? []).filter(item => item.answers === id),
    questions: (doc?.questions ?? []).filter(question => question.target.type === 'node' ? question.target.id === id : outgoing.has(question.target.id)),
  };
}

/** A step's elements and the plan items that answer them. */
export function stepBacklinks(step: FlowStep, pack: AlignmentPack) {
  return { elements: step.elements, plan: (pack.designDocument?.plan ?? []).filter(item => item.answers && step.elements.includes(item.answers)) };
}

/** A plan item's target and the ids blocking it: plan items in pack order, then anything else (an element, say). */
export function planBacklinks(item: PlanItem, pack: AlignmentPack) {
  const plan = (pack.designDocument?.plan ?? []).map(other => other.id);
  return { answers: item.answers, blockers: [...plan.filter(id => item.blockedBy.includes(id)), ...item.blockedBy.filter(id => !plan.includes(id))] };
}

export const stillToDecide = (item: PlanItem) => item.status !== 'done' && (item.status === 'unclear' || item.kind === 'decision');

/** Items that can start now: not started, and every blocker done. */
export function readyItems(plan: PlanItem[]): PlanItem[] {
  const done = new Set(plan.filter(item => item.status === 'done').map(item => item.id));
  return plan.filter(item => item.status === 'todo' && item.blockedBy.every(id => done.has(id)));
}

/** Estimated hours of unfinished work, plus how many unfinished items have no estimate, so missing estimates never read as zero. */
export function hoursLeft(plan: PlanItem[]): string {
  const open = plan.filter(item => item.status !== 'done');
  const hours = open.reduce((sum, item) => sum + (item.estimate ?? 0), 0);
  const unestimated = open.filter(item => item.estimate === undefined).length;
  const missing = `${unestimated} ${unestimated === 1 ? 'item' : 'items'} not estimated`;
  if (!unestimated) return `${hours} h left`;
  return hours ? `${hours} h left, ${missing}` : missing;
}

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
  sequence?: Page[];
  step?: Journey['steps'][number];
  order?: { number: string; after: string[] };
  entry?: Entry;
  children: Page[];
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
  if (workflows?.length || document?.flows?.length) add({ id: 'workflows', title: 'Flows', summary: summaries?.workflows ?? '' });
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
  if (pages.has('workflows')) {
    for (const workflow of workflows ?? []) {
      add({ ...workflow, parent: 'workflows', workflow });
      const order = workflowOrder(workflow.steps);
      for (const step of workflow.steps) add({
        id: step.id, title: step.title, summary: step.summary === step.title ? '' : step.summary,
        parent: step.parent ?? workflow.id, step, order: order.get(step.id), change: workflow.change,
      });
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
  // Playback follows source order, including nested steps. The tree shows containment instead.
  for (const page of pages.get('workflows')?.children ?? []) {
    page.sequence = page.flow ? flowSteps(page.flow.steps).map(step => pages.get(`flow:${step.id}`)!)
      : page.workflow!.steps.map(step => pages.get(step.id)!);
  }
  // Descendants disappear with their container, even if their own metadata changed.
  for (const page of pages.values()) if (page.node) {
    const container = trail(pages, page).find(part => part.change === 'added' || part.change === 'removed');
    if (container) page.change = container.change;
  }
  return pages;
}

export function trail(pages: Map<string, Page>, active: Page) {
  const path = [active];
  while (path[0].parent) {
    const parent = pages.get(path[0].parent);
    if (!parent || path.includes(parent)) break;
    path.unshift(parent);
  }
  return path;
}
export const present = (page: Pick<Page, 'change'>, phase: number) => !(phase === 0 && page.change === 'added' || phase === 1 && page.change === 'removed');
export const title = (page: Page, phase: number) => phase === 0 ? page.entry?.before?.name ?? page.title : page.title;
export const summary = (page: Page, phase: number) => phase === 0 ? page.entry?.before?.summary ?? page.node?.before?.summary ?? page.summary : page.summary;

export function stepElements(page: Page) {
  return page.step?.from && page.step.to ? [page.step.from, page.step.to] : page.flowStep?.elements ?? [];
}

export function traceStops(flow: Page | undefined, pages: Map<string, Page>, pack: AlignmentPack, phase: number) {
  if (!flow || !present(flow, phase)) return [];
  const version = flow.change === 'added' ? 1 : flow.change === 'removed' ? 0 : phase;
  return (flow.sequence ?? []).flatMap(page => {
    const endpoints = stepElements(page);
    if (!page.step || !endpoints.length) return [];
    const connection = traceConnection(pack, endpoints[0], endpoints[1], version);
    if (!connection) return [];
    const { number, after } = page.order!;
    const parallel = pages.get(page.parent!)!.children.filter(other => other !== page &&
      other.order?.after.length === after.length && other.order.after.every(id => after.includes(id)));
    return [{ page, connection, label: `${number}. ${page.title}`, endpoints, parallel }];
  });
}

export function pageRoute(hash: string, pages: Map<string, Page>, pack: AlignmentPack) {
  const direct = pages.get(decodeId(hash));
  if (direct) return { active: direct };
  const route = parseRoute(hash, pack);
  const id = route.tab === 'workflow' ? (route.id ? `flow:${route.id}` : 'workflows') : route.id ?? route.tab;
  return { active: pages.get(id) ?? pages.get('brief')!, reviewRoute: route.tab === 'review' ? route : undefined };
}

export function codePath(pages: Map<string, Page>, page: Page, phase: number) {
  return trail(pages, page).slice(1).map(part => title(part, phase)).join('');
}
export function references(entry: Entry, version: number, field: 'elements' | 'steps') {
  return (version === 0 ? entry.before?.[field] : undefined) ?? entry[field] ?? [];
}

export function hasDiagram(page: Page) {
  return Boolean(page.id === 'architecture' || page.node || page.workflow || page.step ||
    page.flowStep?.elements.length || page.flowStep?.edges.length || page.id === 'plan' || page.task || page.id === 'code' || page.entry);
}
