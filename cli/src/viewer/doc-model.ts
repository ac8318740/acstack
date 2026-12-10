import type { AlignmentPack, FlowStep, PlanItem } from '../lib/alignment-packs.js';
import type { Diagram } from './alignment-graph.js';

// The design doc's reading model: hash routes, cross-link resolution, backlinks, canvas highlights, and the split.
// Everything here is pure over the pack, so the views stay thin and the rules stay testable.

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

type Doc = NonNullable<AlignmentPack['designDocument']>;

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

export function atAGlance(doc: Doc | undefined, pack: AlignmentPack, answered: (id: string) => boolean) {
  const plan = doc?.plan ?? [];
  const work = plan.filter(item => item.kind === 'work');
  return {
    parts: pack.graph.nodes.length,
    tasksDone: work.filter(item => item.status === 'done').length,
    tasks: work.length,
    hoursLeft: hoursLeft(plan),
    // A decision can be both an open question and a plan item; count it once.
    openDecisions: new Set([...(doc?.questions ?? []).filter(question => !answered(question.id)), ...plan.filter(stillToDecide)].map(entry => entry.id)).size,
  };
}

// Pane share of the body width, from all reading pane to all canvas.
export const SPLIT_PRESETS = [1, 0.75, 0.5, 0.25, 0] as const;

/** `ArrowRight` moves to the next preset with more pane, `ArrowLeft` to the next with more canvas; other keys return undefined. */
export function splitForKey(key: string, pane: number): number | undefined {
  if (key === 'ArrowRight') return [...SPLIT_PRESETS].reverse().find(preset => preset > pane + 0.01) ?? 1;
  if (key === 'ArrowLeft') return SPLIT_PRESETS.find(preset => preset < pane - 0.01) ?? 0;
  return undefined;
}

/** A dragged divider position as a pane share; near either edge it snaps shut. */
export const splitForDrag = (x: number, left: number, width: number) => {
  const share = width > 0 ? (x - left) / width : 0.5;
  return share < 0.08 ? 0 : share > 0.92 ? 1 : Math.round(share * 1000) / 1000;
};
