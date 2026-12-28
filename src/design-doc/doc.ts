import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { z } from 'zod';
import { AlignmentPackSchema, DesignChangeSchema, DesignKindSchema, designMetadata, DesignSectionSchema, DesignSummariesSchema, DesignTableSchema, flowSteps, slug, StructureSchema, WorkflowSchema, type AlignmentPack, type DesignFlow, type DesignSection, type DesignTable, type DiagramOrientation, type FlowStep, type MockSummary, type MapQuestion, type PlanItem } from './packs.js';
import { DIAGRAM_END, DIAGRAM_START } from '../maps/diagram.js';
import { channelLabel, DESIGN_ROOT_GROUP } from './review-protocol.js';
import { flattenWorkflow, workflowOrder } from './workflow-order.js';
import { MockEntrySchema, type MockEntry } from './mocks.js';
import { bareId, compareIds, criticalPath, isSettled, normalizeId, type GraphNode } from '../maps/nodes.js';

const text = z.string().trim().min(1).max(16000);
const identity = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/);
// YAML reads an unquoted `to: 004` as the number 4; references are resolved against node ids later.
const reference = z.union([z.string(), z.number()]).transform(value => bareId(String(value)));
export { DesignKindSchema };
export const DesignChannelSchema = z.enum(['web', 'mobile', 'desktop', 'cli', 'agent', 'email', 'sms', 'voice']);
const interfaces = z.array(z.union([text, z.object({ id: slug, name: text }).strict()])).max(100).superRefine((list, ctx) => {
  const ids = new Set<string>();
  for (const entry of list) {
    const id = typeof entry === 'string' ? entry : entry.id;
    if (ids.has(id) && list.some(value => typeof value !== 'string' && value.id === id)) ctx.addIssue({ code: 'custom', message: `Duplicate interface ID ${id}` });
    ids.add(id);
  }
}).optional();
const ElementConfigSchema = z.object({
  kind: DesignKindSchema, parent: reference.optional(), channels: z.array(DesignChannelSchema).max(8).default([]),
  ...designMetadata, alias: slug.optional(), interfaces,
  before: designMetadata.before.unwrap().extend({ interfaces }).optional(),
  connections: z.array(z.object({ to: reference, direction: z.enum(['one-way', 'bidirectional']), label: text, change: DesignChangeSchema.optional() }).strict()).max(200).default([]),
  // Files in the element folder, `<project folder>/maps/<map>/elements/<id>/`; see design-mocks.ts.
  mocks: z.array(MockEntrySchema).max(50).default([]),
  // Technology and place, e.g. "PostgreSQL on Supabase"; `--check` requires it on stores and external systems.
  location: text.optional(),
  // How this design changes the current system; the viewer offers before and after views when any element has one.
  change: DesignChangeSchema.optional(),
  // Platforms, packages, and libraries, e.g. "React 19" or "zod".
  tech: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  // A store's database tables; names are unique across the design so `references: table.column` is unambiguous.
  tables: z.array(DesignTableSchema).max(100).optional(),
}).strict();
type ElementConfig = z.infer<typeof ElementConfigSchema>;
const interfaceName = (entry: string | { name: string }) => typeof entry === 'string' ? entry : entry.name;
function defaultIcon({ kind, channels }: ElementConfig): ElementConfig['icon'] {
  if (kind === 'actor') return 'user-round';
  if (kind === 'store') return 'database';
  if (kind === 'external-system') return 'globe';
  if (channels.length) return ({ web: 'panels-top-left', cli: 'terminal', agent: 'bot', mobile: 'smartphone', desktop: 'monitor', email: 'mail', sms: 'message-square', voice: 'mic' } as const)[channels[0]];
  return kind === 'service' ? 'server' : kind === 'application' ? 'panels-top-left' : 'box';
}

// Resolve against the two endpoint contracts before projecting their display names into the pack.
function resolveInterfaces(workflows: AlignmentPack['workflows'], configs: Map<string, ElementConfig>) {
  for (const workflow of workflows ?? []) for (const step of workflow.steps) {
    const { from, to, via } = step;
    if (!from || !to || !via) continue;
    const path = `workflows.${workflow.id}.steps.${step.id}.via`;
    function lookup(phase: 'before' | 'after') {
      const choices: string[] = [];
      const matches = [];
      const names = new Map<string, Set<string>>();
      for (const id of [from!, to!]) {
        const config = configs.get(id);
        if (!config) throw new Error(`${path}: unknown element ${id}`);
        const endpoint = config.alias ? `${config.alias} (${id})` : id;
        const list = (phase === 'before' ? config.before?.interfaces : undefined) ?? config.interfaces ?? [];
        const keys = list.map(entry => typeof entry === 'string' ? entry : entry.id);
        list.forEach((entry, index) => {
          const name = interfaceName(entry);
          if (!names.has(name)) names.set(name, new Set());
          names.get(name)!.add(keys[index]);
        });
        choices.push(`${endpoint}: ${keys.join(', ') || 'none'}`);
        const entry = list[keys.indexOf(via!)];
        if (entry) matches.push({ id, name: interfaceName(entry), stable: typeof entry !== 'string' });
      }
      if (!matches.length || (matches.length > 1 && matches.some(match => match.stable))) {
        throw new Error(`${path}: ${matches.length ? 'ambiguous' : 'unknown'} interface ${via} (${phase}); choices: ${choices.join('; ')}`);
      }
      const { name } = matches[0];
      if (names.get(name)!.size > 1) throw new Error(`${path}: ambiguous interface name "${name}" (${phase}); give ${[...names.get(name)!].join(' and ')} distinct names`);
      return matches[0];
    }
    const previous = workflow.change === 'added' ? undefined : lookup('before');
    const current = workflow.change === 'removed' ? undefined : lookup('after');
    if (previous && current && (current.stable || previous.stable)) {
      if (previous.id !== current.id || previous.stable !== current.stable) throw new Error(`${path}: interface ${via} changes identity between ${from} and ${to}`);
      if (previous.name !== current.name) step.beforeVia = previous.name;
    }
    step.via = (current ?? previous)!.name;
  }
  return workflows;
}

// One step of a flow as authored; its id and edges are derived.
type StepConfig = { title: string; detail?: string; data?: string; elements: string[]; steps?: StepConfig[] };
const StepConfigSchema: z.ZodType<StepConfig, z.ZodTypeDef, unknown> = z.lazy(() => z.object({
  title: z.string().trim().min(1).max(500), detail: text.optional(), data: z.string().trim().min(1).max(2000).optional(),
  elements: z.array(reference).max(20).default([]), steps: z.array(StepConfigSchema).min(1).max(50).optional(),
}).strict());
const SectionConfigSchema = DesignSectionSchema.pick({ childrenHeading: true });
const RootConfigSchema = SectionConfigSchema.extend({
  // Worked examples, step by step through the elements.
  flows: z.array(z.object({
    id: identity, name: text, example: z.string().trim().min(1).max(4000), steps: z.array(StepConfigSchema).min(1).max(50),
  }).strict()).max(20).default([]),
  concerns: z.array(z.object({
    id: identity, name: text, elements: z.array(reference).min(2).max(200), requirement: text, response: text,
  }).strict()).max(100).default([]),
}).strict();
function rootConfigSchema(resolve: (id: string) => string) {
  const endpoint = reference.transform(resolve);
  const elements = z.array(endpoint).max(200).optional();
  const step = WorkflowSchema.shape.steps.element.omit({ beforeVia: true }).extend({ from: endpoint.optional(), to: endpoint.optional() });
  const before = StructureSchema.shape.before.unwrap().extend({ elements });
  return RootConfigSchema.extend({
    summaries: DesignSummariesSchema.optional(),
    workflows: z.array(z.object({ id: WorkflowSchema.shape.id, steps: z.array(z.unknown()) }).passthrough()
      .transform(flattenWorkflow).pipe(WorkflowSchema.extend({ steps: z.array(step).min(1).max(200) }))).max(100).optional(),
    structure: z.array(StructureSchema.extend({ elements, before: before.optional() })).max(1000).optional(),
  });
}
const QuestionConfigSchema = z.object({
  choices: z.array(z.string().trim().min(1).max(500)).min(2).max(12).optional(),
  multiple: z.boolean().optional(),
  highlights: z.array(text).min(1).max(20).optional(),
}).strict().superRefine((question, context) => {
  if (question.multiple && !question.choices) context.addIssue({ code: 'custom', message: 'Multiple selection requires choices' });
  if (question.choices && (new Set(question.choices).size !== question.choices.length || question.choices.some(choice => choice.toLowerCase() === 'other'))) {
    context.addIssue({ code: 'custom', message: 'Choices must be unique; Other is provided automatically' });
  }
});

export const ELEMENT_SUMMARY = 'Design element';
export const ROOT_SUMMARY = 'Design doc';
const SECTION_SUMMARY = 'Design section';
export const QUESTION_SUMMARY = 'Design question';

type Relationship = { id: string; from: string; to: string; direction: 'one-way' | 'bidirectional'; label: string; change?: z.infer<typeof DesignChangeSchema> };
type Element = Pick<AlignmentPack['graph']['nodes'][number], keyof typeof designMetadata> & {
  id: string; title: string; name: string; summary: string; kind: z.infer<typeof DesignKindSchema>; parent?: string;
  channels: z.infer<typeof DesignChannelSchema>[]; relationships: Relationship[]; detailText?: string; source?: string; resolved: boolean; locked: boolean; configDigest: string;
  // `mockSummaries` is filled once the files are checked, by loadMapDesign.
  mocks: MockEntry[]; mockSummaries?: MockSummary[]; location?: string; change?: 'added' | 'changed' | 'removed'; tech?: string[]; tables?: DesignTable[];
  // Set by changedElements when the element no longer matches its approval.
  changes?: import('./map.js').ElementChange[];
  // Work nodes targeting the element; progress is map state, so it stays out of the content digest.
  progress?: WorkProgress[];
};
type Concern = { id: string; name: string; elements: string[]; requirement: string; response: string };
export type DesignDoc = Pick<AlignmentPack, 'workflows' | 'structure' | 'summaries'> & {
  id: string; rootId: string; name: string; summary: string; detailText?: string; concerns: Concern[]; items: Element[];
  questions: MapQuestion[]; flows: DesignFlow[]; sections: DesignSection[]; childrenHeading?: string; plan: PlanItem[]; sourceRevision: string;
};
export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// One collapsed YAML block per flag; the rest of the body is the reader's prose.
function configBlock(node: GraphNode, summary: string): { config?: unknown; rest: string } {
  const body = node.body ?? '';
  const pattern = new RegExp(`<details>\\s*<summary>${summary}</summary>\\s*\`\`\`ya?ml\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\`\\s*</details>`, 'g');
  const blocks = [...body.matchAll(pattern)];
  const flags = body.split(`<summary>${summary}</summary>`).length - 1;
  if (flags !== blocks.length) throw new Error(`Node ${node.id}: malformed ${summary} block; use <details>, <summary>${summary}</summary>, and one fenced yaml block`);
  if (blocks.length > 1) throw new Error(`Node ${node.id}: more than one ${summary} block`);
  const rest = body.replace(pattern, '').replace(new RegExp(`${DIAGRAM_START}[\\s\\S]*?${DIAGRAM_END}`, 'g'), '').trim();
  if (!blocks.length) return { config: node.design, rest };
  try { return { config: parse(blocks[0][1]) as unknown, rest }; }
  catch (error) { throw new Error(`Node ${node.id}: invalid ${summary} YAML: ${error instanceof Error ? error.message : String(error)}`); }
}
function parsed<T>(node: GraphNode, summary: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, config: unknown): T {
  try { return schema.parse(config ?? {}); }
  catch (error) { throw new Error(`Node ${node.id}: invalid ${summary}: ${error instanceof Error ? error.message : String(error)}`); }
}
// 1-based UTF-16 line and column of an offset, the coordinates the viewer's highlighter reads.
function point(source: string, offset: number) {
  const before = source.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

const isSection = (node: GraphNode) => node.kind === 'notes' && node.body?.includes(`<summary>${SECTION_SUMMARY}</summary>`);

/** Open questions on elements and authored Overview sections hold approval. */
export function targetingNodes(nodes: readonly GraphNode[], state: 'unsettled' | 'resolved' = 'unsettled'): GraphNode[] {
  const targets = new Set(nodes.filter(node => (node.kind === 'element' || isSection(node)) && node.status !== 'out-of-scope').map(node => node.id));
  // Only questions (decision, research) hold approval. Work is the plan, shown as progress.
  return nodes.filter(node => (node.kind === 'decision' || node.kind === 'research') && node.answers && targets.has(node.answers)
    && (state === 'resolved' ? node.status === 'resolved' : !isSettled(node.status)));
}

export type WorkProgress = { id: string; title: string; status: 'todo' | 'in-progress' | 'done' | 'blocked' };
// A missing or unsettled blocker blocks.
function progressOf(node: GraphNode, byId: ReadonlyMap<string, GraphNode>): WorkProgress['status'] {
  return node.status === 'resolved' ? 'done' : node.status === 'claimed' ? 'in-progress'
    : node.blockedBy.some(id => { const blocker = byId.get(id); return !blocker || !isSettled(blocker.status); }) ? 'blocked' : 'todo';
}
/** Each node's work nodes (kind work, answering it), with the status the viewer shows. */
function workProgress(nodes: readonly GraphNode[]): Map<string, WorkProgress[]> {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const out = new Map<string, WorkProgress[]>();
  for (const node of nodes) {
    if (node.kind !== 'work' || !node.answers || node.status === 'out-of-scope') continue;
    out.set(node.answers, [...out.get(node.answers) ?? [], { id: node.id, title: node.title, status: progressOf(node, byId) }]);
  }
  return out;
}

// The text under a `## <heading>` section of a node body, up to the next level-two heading.
function section(body: string, heading: string): string | undefined {
  return new RegExp(`^## ${heading}[ \\t]*\\r?\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(body)?.[1].trim() || undefined;
}

function overviewSections(nodes: readonly GraphNode[], rootId: string) {
  const authored = nodes.some(isSection);
  const pages = nodes.filter(node => node.status !== 'out-of-scope' && (authored ? isSection(node) : node.kind === 'goal'));
  const ids = new Set(pages.map(node => node.id));
  const identity = (node: GraphNode) => ({ id: node.id, label: node.label, summary: node.summary ?? node.title,
    parent: node.answers && ids.has(node.answers) ? node.answers : undefined });
  if (!authored) {
    // Preserve old approval digests and never publish private tracker prose outside the two legacy headings.
    const goals = pages.map(node => ({ ...identity(node), hypothesis: section(node.body ?? '', 'Hypothesis'), doneWhen: section(node.body ?? '', 'Done when') }));
    const sections: DesignSection[] = goals.map(({ hypothesis, doneWhen, ...page }) => ({ ...page,
      detail: [hypothesis && `## Hypothesis\n\n${hypothesis}`, doneWhen && `## Done when\n\n${doneWhen}`].filter(Boolean).join('\n\n') || undefined }));
    return { sections, reviewed: { goals }, authored };
  }
  const sections = pages.map(node => {
    const page = identity(node);
    if (!page.parent && node.answers !== rootId) throw new Error(`Node ${node.id}: a Design section must answer the root or another section`);
    if (!node.summary) throw new Error(`Node ${node.id}: a Design section needs a summary`);
    const { config, rest } = configBlock(node, SECTION_SUMMARY);
    return { ...page, detail: rest || undefined, ...parsed(node, SECTION_SUMMARY, SectionConfigSchema, config) };
  });
  return { sections, reviewed: { sections }, authored };
}

/**
 * Every in-scope work node, plus the unsettled decisions and research a work node waits on (directly or
 * through other unsettled nodes), ordered so blockers come first, ties by id.
 */
function designPlan(nodes: readonly GraphNode[]): PlanItem[] {
  // criticalPath throws on a missing blocker or a wait cycle among unsettled nodes, so the walk and order below need no fallback.
  const critical = new Set(criticalPath(nodes));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const unsettled = (id: string) => { const node = byId.get(id); return Boolean(node && !isSettled(node.status)); };
  const work = nodes.filter(node => node.kind === 'work' && node.status !== 'out-of-scope');
  const items = new Map(work.map(node => [node.id, node]));
  for (const queue = work.filter(node => unsettled(node.id)); queue.length;) {
    for (const id of (queue.pop() as GraphNode).blockedBy) {
      const blocker = byId.get(id) as GraphNode;
      if (items.has(id) || !unsettled(id)) continue;
      if (blocker.kind === 'decision' || blocker.kind === 'research') items.set(id, blocker);
      queue.push(blocker);
    }
  }
  // Order by edges between unsettled items only: those are acyclic, while settled nodes may hold stale edges.
  const waiting = new Map([...items.values()].map(node => [node.id, unsettled(node.id) ? node.blockedBy.filter(id => items.has(id) && unsettled(id)) : []]));
  const ordered: GraphNode[] = [];
  while (waiting.size) {
    const next = [...waiting].filter(([, blockers]) => blockers.every(id => !waiting.has(id))).map(([id]) => id).sort(compareIds)[0];
    ordered.push(items.get(next) as GraphNode);
    waiting.delete(next);
  }
  return ordered.map(node => ({
    id: node.id, kind: node.kind as PlanItem['kind'], title: node.title, ...(node.summary && { summary: node.summary }),
    detail: node.kind === 'work' ? section(node.body ?? '', 'Details') : undefined,
    doneWhen: section(node.body ?? '', 'Done when'),
    status: node.status === 'fog' ? 'unclear' : progressOf(node, byId), ...(node.answers && { answers: node.answers }),
    // Plan items plus every other unsettled blocker (an unapproved element, say), so a blocked item always names what it waits on.
    blockedBy: node.blockedBy.filter(id => items.has(id) || unsettled(id)), ...(node.estimate !== undefined && { estimate: node.estimate }), critical: critical.has(node.id),
  }));
}

// Prose links `](#id)` must name a map node or a design page. Settling a node can take it off every view, so a link
// to one the viewer cannot show only warns: ordinary map work must never break the build.
type LinkTargets = { shown: Set<string>; onMap: Set<string>; warnings: string[] };
function checkLinks(owner: string, prose: string | undefined, { shown, onMap, warnings }: LinkTargets, where = ''): void {
  for (const [, id] of (prose ?? '').matchAll(/\]\(#([^)\s]+)\)/g)) {
    if (shown.has(id)) continue;
    if (onMap.has(id)) { warnings.push(`Node ${owner}: link #${id}${where} names a node no tab shows, so it reads as plain text`); continue; }
    throw new Error(`Node ${owner}: dead link #${id}${where}; link to the root, an element, a section, a plan item, a question, a flow, a workflow, a step, or a code entry`);
  }
}

/**
 * Build the design doc from a map's nodes. Throws on a contradiction; returns
 * warnings for oddities. The map is the only design source.
 */
export function designFromNodes(map: string, nodes: readonly GraphNode[]): { doc: DesignDoc; warnings: string[] } {
  const warnings: string[] = [];
  const roots = nodes.filter(node => !node.answers);
  if (roots.length !== 1) throw new Error(`Map ${map} needs exactly one root node`);
  const root = roots[0];
  for (const node of nodes) {
    if (node.design !== undefined) {
      if (node.kind !== 'element' && node.kind !== 'destination') throw new Error(`Node ${node.id}: design needs an element or destination`);
      if (!node.design || typeof node.design !== 'object' || Array.isArray(node.design)) throw new Error(`Node ${node.id}: design must be a mapping`);
      if ([ROOT_SUMMARY, ELEMENT_SUMMARY, QUESTION_SUMMARY].some(title => node.body?.includes(`<summary>${title}</summary>`))) throw new Error(`Node ${node.id}: use either design frontmatter or a collapsed design block, not both`);
    }
    if (node.kind !== 'notes' && node.body?.includes(`<summary>${SECTION_SUMMARY}</summary>`)) throw new Error(`Node ${node.id}: a Design section block needs kind notes`);
    if (node.kind !== 'element' && (node.body ?? '').includes(`<summary>${ELEMENT_SUMMARY}</summary>`)) throw new Error(`Node ${node.id}: a ${ELEMENT_SUMMARY} block needs kind element`);
  }
  const included = nodes.filter(node => node.kind === 'element' && node.status !== 'out-of-scope');
  if (!included.length) throw new Error(`Map ${map} has no design elements`);
  if (included.length > 200) throw new Error(`Map ${map} has more than 200 design elements`);
  const excluded = new Set(nodes.filter(node => node.kind === 'element' && node.status === 'out-of-scope').map(node => node.id));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const aliases = new Map<string, string>();
  const configs = included.map(node => {
    const { config, rest } = configBlock(node, ELEMENT_SUMMARY);
    if (config === undefined) throw new Error(`Node ${node.id}: kind element needs a ${ELEMENT_SUMMARY} block`);
    const value = parsed(node, ELEMENT_SUMMARY, ElementConfigSchema, config);
    if (value.alias) {
      if (aliases.has(value.alias) || byId.has(value.alias)) throw new Error(`Node ${node.id}: duplicate alias ${value.alias}`);
      aliases.set(value.alias, node.id);
    }
    return { node, config, rest, value };
  });
  const resolve = (value: string) => aliases.get(value) ?? (byId.has(value) ? value : normalizeId(value));
  const ids = new Set(included.map(node => node.id));
  const element = (owner: GraphNode, value: string, role: string): string => {
    const id = resolve(value);
    if (excluded.has(id)) throw new Error(`Node ${owner.id}: ${role} ${id} is out of scope`);
    if (!ids.has(id)) throw new Error(`Node ${owner.id}: ${role} ${id} is not a design element on this map`);
    return id;
  };
  const items: Element[] = configs.map(({ node, config, rest, value }) => {
    // Keep the original YAML field order and defaults for existing locks. Icons only affect presentation.
    const approvedConfig = value.icon ? { ...config as object, icon: undefined } : config;
    const parent = value.parent === undefined ? undefined : element(node, value.parent, 'parent');
    const bindings = [value.parent, ...value.connections.map(edge => edge.to)]
      .filter((id): id is string => !!id && aliases.has(id)).map(resolve);
    if (value.tables && value.kind !== 'store') throw new Error(`Node ${node.id}: tables belong on a store, not a ${value.kind}`);
    if (parent === node.id) throw new Error(`Node ${node.id}: cannot contain itself`);
    if (node.status === 'fog') warnings.push(`Element ${node.id} is fog; it shows as loose`);
    return {
      id: node.id, title: node.title, name: node.label, summary: node.summary ?? node.title, kind: value.kind, parent, channels: value.channels,
      relationships: value.connections.map(edge => {
        const to = element(node, edge.to, 'connection');
        if (to === node.id) throw new Error(`Node ${node.id}: connects to itself`);
        return { id: `${node.id}-${to}`, from: node.id, to, direction: edge.direction, label: edge.label, change: edge.change };
      }),
      detailText: rest || undefined, source: node.url ?? (node.file && `maps/${map}/${node.file}`), resolved: node.status === 'resolved', locked: node.status === 'resolved', // Approval covers the requirement prose too; `rest` already leaves out regenerated diagrams.
      configDigest: digest({ config: approvedConfig, bindings: bindings.length ? bindings : undefined, title: node.title, name: node.label, summary: node.summary ?? node.title, detail: rest }), mocks: value.mocks,
      ...(value.location && { location: value.location }), ...(value.change && { change: value.change }),
      technology: value.technology, interfaces: value.interfaces?.map(interfaceName), icon: value.icon ?? defaultIcon(value),
      before: value.before && { ...value.before, interfaces: value.before.interfaces?.map(interfaceName) },
      ...(value.tech && { tech: value.tech }), ...(value.tables && { tables: value.tables }),
    };
  });
  const byElement = new Map(items.map(item => [item.id, item]));
  for (const [id, progress] of workProgress(nodes)) {
    const item = byElement.get(id);
    if (item) item.progress = progress;
  }
  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    for (let parent = byElement.get(id)?.parent; parent; parent = byElement.get(parent)?.parent) {
      if (parent === id || out.includes(parent)) throw new Error(`Node ${id}: containment cycle at ${parent}`);
      out.push(parent);
    }
    return out;
  };
  const edges = new Set<string>();
  for (const item of items) {
    ancestors(item.id);
    for (const edge of item.relationships) {
      if (edges.has(edge.id)) throw new Error(`Node ${item.id}: connection to ${edge.to} declared twice`);
      edges.add(edge.id);
      if (ancestors(edge.from).includes(edge.to) || ancestors(edge.to).includes(edge.from)) throw new Error(`Node ${item.id}: connection to ${edge.to} joins an ancestor and its descendant; nesting already shows containment`);
    }
    const parent = item.parent && byElement.get(item.parent);
    if (item.locked && parent && !parent.locked) warnings.push(`Locked element ${item.id} sits inside loose element ${parent.id}`);
  }
  if (items.length > 1) {
    const linked = new Set(items.flatMap(item => [...(item.parent ? [item.id, item.parent] : []), ...item.relationships.flatMap(edge => [edge.from, edge.to])]));
    for (const item of items) if (!linked.has(item.id)) throw new Error(`Element ${item.id} has no connection or parent; connect it, nest it, or remove it`);
  }
  const columns = new Map<string, Set<string>>();
  for (const item of items) for (const table of item.tables ?? []) {
    if (columns.has(table.name)) throw new Error(`Node ${item.id}: table ${table.name} is declared twice in the design`);
    const names = new Set<string>();
    for (const column of table.columns) {
      if (names.has(column.name)) throw new Error(`Node ${item.id}: table ${table.name} repeats column ${column.name}`);
      names.add(column.name);
    }
    columns.set(table.name, names);
  }
  for (const item of items) for (const table of item.tables ?? []) for (const column of table.columns) {
    const at = column.references?.lastIndexOf('.') ?? -1;
    if (column.references && !columns.get(column.references.slice(0, at))?.has(column.references.slice(at + 1))) {
      throw new Error(`Node ${item.id}: ${table.name}.${column.name} references ${column.references}, which is not a declared table.column`);
    }
  }
  const rootBlock = configBlock(root, ROOT_SUMMARY);
  const rootConfig = parsed(root, ROOT_SUMMARY, rootConfigSchema(resolve), rootBlock.config);
  const { summaries, structure } = rootConfig;
  const workflows = resolveInterfaces(rootConfig.workflows, new Map(configs.map(({ node, value }) => [node.id, value])));
  const relationships = items.flatMap(item => item.relationships);
  const flowIds = new Set<string>();
  const flows: DesignFlow[] = rootConfig.flows.map(flow => {
    if (flowIds.has(flow.id)) throw new Error(`Node ${root.id}: duplicate flow ${flow.id}`);
    flowIds.add(flow.id);
    const steps = (list: StepConfig[], prefix: string, depth: number): FlowStep[] => list.map((step, index) => {
      const id = `${prefix}.${index + 1}`;
      if (depth > 3) throw new Error(`Node ${root.id}: flow step ${id} nests deeper than three levels`);
      const acting = step.elements.map(value => element(root, value, `flow step ${id} element`));
      return {
        id, title: step.title, ...(step.detail && { detail: step.detail }), ...(step.data && { data: step.data }), elements: acting,
        edges: relationships.filter(edge => acting.includes(edge.from) && acting.includes(edge.to)).map(edge => edge.id),
        ...(step.steps && { steps: steps(step.steps, id, depth + 1) }),
      };
    });
    return { id: flow.id, name: flow.name, example: flow.example, steps: steps(flow.steps, flow.id, 1) };
  });
  const { sections, reviewed, authored } = overviewSections(nodes, root.id);
  const sectionIds = new Set(sections.map(item => item.id));
  const plan = designPlan(nodes);
  // Answered questions stay on the page beside open ones, with their latest answer.
  const asked = nodes.filter(node => node.kind !== 'element' && node.mode === 'hitl' && node.answers && (byElement.has(node.answers)
    || (authored && sectionIds.has(node.answers) && (node.kind === 'decision' || node.kind === 'research')))
    && (node.status === 'open' || node.status === 'claimed' || node.status === 'resolved'));
  const allSteps = flowSteps(flows.flatMap(flow => flow.steps));
  const targets = new Set([root.id, ...items.map(item => item.id), ...sectionIds, ...plan.map(item => item.id), ...asked.map(node => node.id), ...flowIds, ...allSteps.map(step => step.id)]);
  for (const workflow of workflows ?? []) {
    targets.add(workflow.id);
    for (const step of workflow.steps) targets.add(step.id);
  }
  for (const entry of structure ?? []) targets.add(entry.id);
  const linkable = { shown: targets, onMap: new Set(nodes.map(node => node.id)), warnings };
  checkLinks(root.id, rootBlock.rest, linkable);
  for (const workflow of workflows ?? []) checkLinks(root.id, workflow.example, linkable, ` in workflow ${workflow.id} example`);
  for (const flow of flows) checkLinks(root.id, flow.example, linkable, ` in flow ${flow.id} example`);
  for (const step of allSteps) checkLinks(root.id, step.detail, linkable, ` in flow step ${step.id}`);
  for (const item of items) checkLinks(item.id, item.detailText, linkable);
  for (const page of sections) checkLinks(page.id, page.detail, linkable);
  for (const item of plan) {
    checkLinks(item.id, item.detail, linkable);
    checkLinks(item.id, item.doneWhen, linkable);
  }
  const concerns = rootConfig.concerns.map(concern => ({ ...concern, elements: concern.elements.map(id => element(root, id, `concern ${concern.id} element`)) }));
  const concernIds = new Set<string>();
  for (const concern of concerns) {
    if (concernIds.has(concern.id)) throw new Error(`Node ${root.id}: duplicate concern ${concern.id}`);
    concernIds.add(concern.id);
    if (new Set(concern.elements).size !== concern.elements.length) throw new Error(`Node ${root.id}: concern ${concern.id} repeats an element`);
  }
  const questions: MapQuestion[] = [];
  for (const node of targetingNodes(nodes)) {
    const target = byElement.get(node.answers as string);
    if (target?.locked) warnings.push(`Node ${node.id} is open on locked element ${target.id}`);
  }
  for (const node of asked) {
    const id = node.answers as string;
    const target = byElement.get(id);
    const { config, rest: prose } = configBlock(node, QUESTION_SUMMARY);
    const { rest, answer } = splitAnswers(prose);
    const value = parsed(node, QUESTION_SUMMARY, QuestionConfigSchema, config);
    checkLinks(node.id, rest, linkable);
    const highlights = value.highlights?.map(passage => {
      if (!target) throw new Error(`Node ${node.id}: highlights require an element`);
      const source = target.detailText ?? '';
      const start = source.indexOf(passage);
      if (start === -1) throw new Error(`Node ${node.id}: highlight not found in element ${target.id}: ${passage}`);
      if (source.indexOf(passage, start + 1) !== -1) throw new Error(`Node ${node.id}: highlight appears more than once in element ${target.id}; quote a longer passage`);
      return { element: target.id, start: point(source, start), end: point(source, start + passage.length) };
    });
    questions.push({
      id: node.id, target: { type: target ? 'node' : 'task', id }, question: node.title, ...(rest && { detail: rest }),
      ...(node.status === 'resolved' && { answer: answer ?? '' }),
      ...(value.choices && { choices: value.choices }), ...(value.multiple !== undefined && { multiple: value.multiple }), ...(highlights && { highlights }),
    });
  }
  // Lock state and questions live in the map inputs digest, so locking or answering never makes the open page stale.
  // Section prose and headings are reviewed. The Plan and tracker status are not.
  const content = { id: map, name: root.title, summary: root.summary ?? root.title, detailText: rootBlock.rest || undefined, concerns, flows, childrenHeading: rootConfig.childrenHeading, ...reviewed, items: items.map(item => ({ ...item, icon: undefined, source: undefined, resolved: undefined, locked: undefined, progress: undefined })) };
  // Approval follows the responsibility and its links across file renames.
  const responsibilities = structure?.map(entry => {
    const before = entry.before && { summary: entry.before.summary, elements: entry.before.elements, steps: entry.before.steps };
    return { ...entry, name: undefined, before: before && Object.values(before).some(value => value !== undefined) ? before : undefined };
  });
  const sourceRevision = digest({ ...content, summaries, workflows, structure: responsibilities });
  const doc = { id: map, name: root.title, summary: content.summary, detailText: content.detailText, childrenHeading: content.childrenHeading,
    rootId: root.id, concerns, flows, sections, items, questions, plan, summaries, workflows, structure, sourceRevision };
  // Markdown and status must reject the same broken links as the viewer.
  if (workflows || structure || sections.length) designDocToPack(doc);
  return { doc, warnings };
}

const USER_FACING = new Set(['web', 'mobile', 'desktop', 'cli']);
/**
 * Clarity rules `--check` applies on top of a valid build. A loose element's problems block;
 * a locked element's only warn, since fixing them would reopen its approval.
 */
export function designCheck(doc: DesignDoc): { blocking: string[]; warnings: string[] } {
  const blocking: string[] = [];
  const warnings: string[] = [];
  for (const item of doc.items) {
    if (item.change === 'removed') continue;
    const problems: string[] = [];
    if ((item.kind === 'store' || item.kind === 'external-system') && !item.location) problems.push(`${item.kind === 'store' ? 'Store' : 'External system'} ${item.id} has no location; name its technology and where it lives`);
    // An external system's interface is someone else's product, so only the elements this design builds need mocks.
    const facing = item.channels.filter(channel => USER_FACING.has(channel));
    if (item.kind !== 'external-system' && facing.length && !item.mocks.length) problems.push(`Element ${item.id} has a user-facing channel (${facing.join(', ')}) but no mock`);
    (item.locked ? warnings : blocking).push(...problems);
    if (item.kind === 'store' && !item.mocks.length && !item.tables?.length) warnings.push(`Store ${item.id} has neither tables nor a mock of its schema or structure`);
  }
  const top = doc.items.filter(item => !item.parent).length;
  if (top > 7) warnings.push(`The top level has ${top} elements; nest related ones under a parent to keep it to seven or fewer`);
  if (!doc.flows.length && !doc.workflows?.length) warnings.push('The design has no flows; add a worked example under flows: in the root Design doc block');
  if (!doc.plan.some(item => item.kind === 'work')) warnings.push('The map has no work nodes; the Plan view is empty');
  // Readers see labels, never node ids, so a label that looks like an id tells them nothing.
  const shown: [string, string][] = [[doc.id, doc.name], ...doc.items.map((item): [string, string] => [item.id, item.name]), ...doc.sections.map((page): [string, string] => [page.id, page.label]),
    ...doc.plan.map((item): [string, string] => [item.id, item.title]), ...doc.questions.map((question): [string, string] => [question.id, question.question])];
  for (const [id, label] of shown) if (/^\d+$/.test(label) || label === id) warnings.push(`Node ${id} has the label "${label}", which reads as an id; give it a name a reader understands`);
  checkExplanations(doc, warnings);
  return { blocking, warnings };
}

function checkExplanations(doc: DesignDoc, warnings: string[]) {
  const normalized = (value: string) => value.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!?。]+$/, '');
  const terms = new Map<string, string>();
  const explained = new Set<string>();
  function prose(owner: string, value: string) {
    // Check reader-facing language, not paths, interface declarations, or code examples.
    const plain = value.replace(/`[^`]*`|\]\([^)]*\)/g, ' ');
    for (const match of plain.matchAll(/\b(?:[A-Z]{3,8}|[Ww]ebhook|[Ii]dempotency|[Ss]harding)\b/g)) {
      const term = match[0];
      const index = match.index;
      const after = plain.slice(index + term.length);
      if ((plain[index - 1] === '(' && after.startsWith(')')) || /^\s*(?:\(|: |, (?:a|an|the) | (?:means|stands for) )/.test(after)) explained.add(term);
      if (!terms.has(term)) terms.set(term, owner);
    }
  }
  function summary(owner: string, title: string, text: string, parent?: { id: string; summary: string }) {
    prose(owner, title);
    prose(owner, text);
    if (normalized(text) === normalized(title)) warnings.push(`${owner}: the summary repeats the title; explain the outcome or responsibility`);
    else if (parent && normalized(text) === normalized(parent.summary)) warnings.push(`${owner}: the summary repeats parent ${parent.id}; explain what this part adds`);
  }
  summary(`Node ${doc.rootId}`, doc.name, doc.summary);
  prose(`Node ${doc.rootId}`, doc.detailText ?? '');
  for (const [section, text] of Object.entries(doc.summaries ?? {})) if (text) prose(section, text);
  const items = new Map(doc.items.filter(item => item.change !== 'removed').map(item => [item.id, item]));
  const used = new Set(flowSteps(doc.flows.flatMap(flow => flow.steps)).flatMap(step => step.elements));
  for (const item of items.values()) {
    if (item.parent) used.add(item.parent);
    summary(`Element ${item.id}`, item.name, item.summary, item.parent ? items.get(item.parent) : undefined);
    prose(`Element ${item.id}`, item.detailText ?? '');
  }
  for (const workflow of doc.workflows ?? []) {
    if (workflow.change === 'removed') continue;
    const owner = `Workflow ${workflow.id}`;
    summary(owner, workflow.title, workflow.summary);
    prose(owner, workflow.example ?? '');
    const steps = new Map(workflow.steps.map(step => [step.id, step]));
    const first = workflow.steps.find(step => step.from);
    const actorStarts = first?.from && items.get(first.from)?.kind === 'actor';
    let returnsResult = Boolean(workflow.steps.at(-1)?.outcome);
    for (const step of workflow.steps) {
      if (step.from) used.add(step.from);
      if (step.to) {
        used.add(step.to);
        const target = items.get(step.to);
        if (target?.kind === 'actor' || (step !== first && target?.channels.some(channel => USER_FACING.has(channel)))) returnsResult = true;
      }
      // A short step can use its title alone.
      if (step.title === step.summary) prose(`Step ${step.id}`, step.title);
      else summary(`Step ${step.id}`, step.title, step.summary, step.parent ? steps.get(step.parent) : undefined);
    }
    const repeatsTrigger = workflow.steps.length > 1 && normalized(workflow.summary) === normalized(workflow.steps[0].summary);
    if (normalized(workflow.summary) !== normalized(workflow.title) && (repeatsTrigger || (actorStarts && !returnsResult))) {
      warnings.push(`${owner}: check the outcome; show what the person sees or what changes after the trigger`);
    }
  }
  const entries = new Map((doc.structure ?? []).filter(entry => entry.change !== 'removed').map(entry => [entry.id, entry]));
  for (const entry of entries.values()) {
    summary(`Code ${entry.id}`, entry.name, entry.summary, entries.get(entry.parent));
    for (const id of entry.elements ?? []) used.add(id);
  }
  if (doc.flows.length || doc.workflows?.some(workflow => workflow.change !== 'removed')) {
    for (const item of items.values()) if (!used.has(item.id) && item.kind !== 'actor') warnings.push(`Element ${item.id}: no flow, workflow, or code entry references it; link its role or check whether it belongs`);
  }
  for (const [term, owner] of terms) if (!explained.has(term)) warnings.push(`${owner}: explain "${term}" at first use or replace it with everyday words`);
}

const ANSWER_HEADING = /^## Answer(?: \(changed \d{4}-\d{2}-\d{2}\))?[ \t]*$/m;
/**
 * A question body without its `## Answer` sections, and the latest answer.
 * A changed answer appends a dated section rather than rewriting history.
 */
export function splitAnswers(body: string): { rest: string; answer?: string } {
  const at = body.search(ANSWER_HEADING);
  if (at === -1) return { rest: body };
  const sections = body.slice(at).split(new RegExp(ANSWER_HEADING.source, 'm')).slice(1);
  // Each answer runs to the next level-two heading.
  const latest = sections.at(-1)?.split(/^## /m)[0].trim().replace(/^\\## /gm, '## ');
  return { rest: body.slice(0, at).trim(), answer: latest };
}

// Schema prose is plain text; only node bodies contain authored Markdown.
function markdownText(value: string): string {
  return value.replace(/[&<>]/g, char => `&#${char.charCodeAt(0)};`)
    .replace(/[\\`*{}[\]()#+!_|>~]/g, '\\$&').replace(/[\r\n]/g, ' ');
}
function itemDetail(doc: DesignDoc, item: Element, heading = '##'): string {
  return [item.detailText, ...doc.concerns.filter(c => c.elements.includes(item.id)).map(c => `${heading} ${markdownText(c.name)}\n\n- Requirement: ${markdownText(c.requirement)}\n- Design response: ${markdownText(c.response)}\n- Applies to: ${c.elements.map(id => markdownText(doc.items.find(other => other.id === id)?.name ?? id)).join(', ')}`)].filter(Boolean).join('\n\n');
}
export function designDocToPack(doc: DesignDoc, orientation: DiagramOrientation = 'top-to-bottom'): AlignmentPack {
  const containers = new Set(doc.items.flatMap(item => item.parent ? [item.parent] : []));
  const edges = doc.items.flatMap(item => item.relationships);
  const version = doc.sourceRevision.slice(0, 16);
  return AlignmentPackSchema.parse({
    packVersion: `${doc.id}@${version}`, summaries: doc.summaries, workflows: doc.workflows, structure: doc.structure,
    designDocument: { id: doc.id, rootId: doc.rootId, name: doc.name, summary: doc.summary, detail: doc.detailText, questions: doc.questions, childrenHeading: doc.childrenHeading, sections: doc.sections, flows: doc.flows, plan: doc.plan },
    source: { map: { id: doc.name, version }, references: doc.items.map(item => ({ id: item.id, kind: 'design-element', title: item.name, uri: item.source ?? `Map node ${item.id}` })) },
    graph: {
      groups: [{ id: DESIGN_ROOT_GROUP, label: doc.name, summary: doc.summary, sourceRefs: [] }, ...doc.items.filter(item => containers.has(item.id)).map(item => ({ id: `design:container:${item.id}`, parentGroupId: item.parent ? `design:container:${item.parent}` : DESIGN_ROOT_GROUP, label: item.name, ownerNodeId: item.id, summary: item.summary, sourceRefs: [item.id] }))],
      nodes: doc.items.map(item => ({
        id: item.id, groupId: containers.has(item.id) ? `design:container:${item.id}` : item.parent ? `design:container:${item.parent}` : DESIGN_ROOT_GROUP, label: item.name, summary: item.summary,
        elementKind: item.kind, channels: item.channels, locked: item.locked, ...(item.change && { change: item.change }), technicalSummary: itemDetail(doc, item) || undefined, sourceRefs: [item.id],
        ...(item.mockSummaries?.length && { mocks: item.mockSummaries }), ...(item.progress && { progress: item.progress }),
        technology: item.technology, interfaces: item.interfaces, icon: item.icon, before: item.before,
        ...(item.location && { location: item.location }), ...(item.tech && { tech: item.tech }), ...(item.tables && { tables: item.tables }),
      })),
      edges: edges.map(edge => ({ id: edge.id, fromNodeId: edge.from, toNodeId: edge.to, direction: edge.direction, change: edge.change, relationship: 'design', label: edge.label, summary: edge.label, sourceRefs: [edge.from, edge.to] })), aggregateEdges: [],
    },
    viewState: { orientation, globalDepth: 1, expandedGroups: [], semanticZoom: 'business' },
  });
}
function linkedSections(doc: DesignDoc, flows: string[], architecture: string[], anchor: (id: string) => string): string[] {
  const sections: string[] = [];
  const change = (value?: string) => value ? ` (${value})` : '';
  if (flows.length || doc.workflows?.length || doc.summaries?.workflows) {
    sections.push('## Flows');
    if (doc.summaries?.workflows) sections.push(markdownText(doc.summaries.workflows));
    sections.push(...flows);
    for (const workflow of doc.workflows ?? []) {
      sections.push(`### ${markdownText(workflow.title)}${change(workflow.change)}${anchor(workflow.id)}`, markdownText(workflow.summary));
      if (workflow.example) sections.push(markdownText(workflow.example));
      const order = workflowOrder(workflow.steps);
      sections.push(workflow.steps.map(step => {
        const { number, after } = order.get(step.id)!;
        const details = [`\`${step.id}\`${step.parent ? ` under \`${step.parent}\`` : ''}`];
        if (step.from && step.to) details.push(`${step.from} to ${step.to}${step.via ? ` via ${markdownText(step.via)}` : ''}`);
        if (step.beforeVia) details.push(`previously via ${markdownText(step.beforeVia)}`);
        if (after.length) details.push(`after ${after.map(id => `[${order.get(id)!.number}](#${id})`).join(', ')}`);
        else if (step.after) details.push('independent');
        const explanation = step.summary === step.title ? '' : `: ${markdownText(step.summary)}`;
        const lines = [`- **${number}.** ${anchor(step.id)}**${markdownText(step.title)}** (${details.join(', ')})${explanation}`];
        for (const [label, value] of [
          ['How it works', step.mechanism], ['What happens next', step.outcome], ['Exceptions', step.exceptions],
          ['Alternatives', step.alternatives], ['Technical details', step.technicalDetails],
        ]) {
          if (value) lines.push(`    - ${label}: ${markdownText(value)}`);
        }
        return lines.join('\n');
      }).join('\n'));
    }
  }
  sections.push(...architecture);
  if (doc.structure?.length || doc.summaries?.code) {
    sections.push('## Code structure');
    if (doc.summaries?.code) sections.push(markdownText(doc.summaries.code));
    const entries = new Map(doc.structure?.map(entry => [entry.id, entry]));
    for (const entry of entries.values()) {
      let path = entry.name;
      for (let parent = entries.get(entry.parent); parent; parent = entries.get(parent.parent)) path = parent.name + path;
      const details = [`${entry.kind}: ${markdownText(entry.summary)}`];
      for (const [prefix, version] of [['', entry], ['Previous ', entry.before]] as const) {
        if (version?.elements) details.push(`${prefix}Elements: ${version.elements.join(', ') || 'none'}`);
        if (version?.steps) details.push(`${prefix}Steps: ${version.steps.join(', ') || 'none'}`);
      }
      if (entry.before?.name) details.push(`Previous name: ${markdownText(entry.before.name)}`);
      if (entry.before?.summary) details.push(`Previous responsibility: ${markdownText(entry.before.summary)}`);
      if (entry.constraint) details.push(`Constraint: ${markdownText(entry.constraint)}`);
      for (const action of entry.implementation ?? []) details.push(`Implementation: ${markdownText(action)}`);
      for (const { target, label } of entry.dependencies ?? []) details.push(`Depends on [${target}](#${target}): ${markdownText(label)}`);
      for (const { signature, status, results } of entry.interfaces ?? []) {
        const outcomes = (results ?? []).map(({ result, when }) => `    - ${markdownText(result)} when ${markdownText(when)}`);
        details.push([`Interface (${status}): ${markdownText(signature)}`, ...outcomes].join('\n'));
      }
      if (entry.rationale) details.push(`Rationale: ${markdownText(entry.rationale)}`);
      if (entry.failures) details.push(`Failures: ${markdownText(entry.failures)}`);
      sections.push(`### ${markdownText(path)}${change(entry.change)}${anchor(entry.id)}`, details.map(line => `- ${line}`).join('\n'));
    }
  }
  return sections;
}
function elementMetadata(item: Element): string {
  const lines: string[] = [];
  for (const [prefix, version] of [['', item], ['Previous ', item.before]] as const) {
    if (version?.technology) lines.push(`${prefix}Technology: ${version.technology.map(markdownText).join(', ') || 'none'}`);
    if (version?.interfaces) lines.push(`${prefix}Interfaces: ${version.interfaces.map(markdownText).join(', ') || 'none'}`);
  }
  if (item.before?.summary) lines.push(`Previous summary: ${markdownText(item.before.summary)}`);
  return lines.map(line => `\n- ${line}`).join('');
}
// Both the GitHub companion and HTML derive from the same map nodes.
export function renderDesignDocMarkdown(doc: DesignDoc, orientation: DiagramOrientation = 'top-to-bottom'): string {
  const label = (value: string) => value.replace(/[&<>"\n\r]/g, char => `&#${char.charCodeAt(0)};`);
  // A blocking decision can appear in both the plan and the questions.
  const anchored = new Set<string>();
  const anchor = (id: string) => {
    if (anchored.has(id) || !/^[\w.-]+$/.test(id)) return '';
    anchored.add(id);
    return `<a name="${id}"></a>`;
  };
  const lines = [`flowchart ${orientation === 'left-to-right' ? 'LR' : 'TD'}`];
  const walk = (parent?: string, indent = '    ') => {
    for (const item of doc.items.filter(item => item.parent === parent)) {
      const children = doc.items.some(child => child.parent === item.id);
      if (children) lines.push(`${indent}subgraph element_${item.id}["${label(item.name)}"]`);
      else lines.push(`${indent}element_${item.id}["${label(item.name)}<br/>${item.kind}${item.channels.length ? ` · ${item.channels.map(channelLabel).join(', ')}` : ''}"]`);
      walk(item.id, `${indent}    `);
      if (children) lines.push(`${indent}end`);
    }
  };
  walk();
  for (const edge of doc.items.flatMap(item => item.relationships)) lines.push(`    element_${edge.from} ${edge.direction === 'bidirectional' ? '<-->' : '-->'}|"${label(edge.label)}${edge.change ? ` (${edge.change})` : ''}"| element_${edge.to}`);
  const name = (id: string) => markdownText(doc.items.find(item => item.id === id)?.name ?? doc.sections.find(page => page.id === id)?.label ?? id);
  const prose = (body = '', depth = 2) => body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$|^(#{1,6}) /gm,
    (match: string, fence: string, marks: string) => fence ? match : `${'#'.repeat(Math.min(6, depth + marks.length - 1))} `);
  function children(parent?: DesignSection, depth = 3): string[] {
    const pages = doc.sections.filter(page => page.parent === parent?.id);
    if (!pages.length) return [];
    const heading = (title: string, level: number) => level <= 6 ? `${'#'.repeat(level)} ${markdownText(title)}` : `**${markdownText(title)}**`;
    return [heading((parent ?? doc).childrenHeading ?? 'In this section', depth), ...pages.flatMap(page => [
      heading(page.label, depth + 1) + anchor(page.id), markdownText(page.summary), prose(page.detail, depth + 1), ...children(page, depth + 2),
    ])];
  }
  const table = (value: DesignTable) => [`#### Table ${markdownText(value.name)}`, ...(value.summary ? [markdownText(value.summary)] : []),
    ['| Column | Type | Key | Nullable | References | Notes |', '| --- | --- | --- | --- | --- | --- |',
      ...value.columns.map(column => `| ${[column.name, column.type, column.key ?? '', column.nullable ? 'yes' : '', column.references ?? '', column.notes ?? ''].map(markdownText).join(' | ')} |`)].join('\n')].join('\n\n');
  const element = (item: Element) => [`### ${markdownText(item.name)}${anchor(item.id)}`, `*${markdownText(item.summary)}*`,
    `- Kind: ${item.kind}${item.change ? `\n- Change: ${item.change}` : ''}\n- State: ${item.locked ? 'approved' : 'awaiting approval'}\n- Channels: ${item.channels.map(channelLabel).join(', ') || 'none'}${item.location ? `\n- Location: ${markdownText(item.location)}` : ''}${item.tech ? `\n- Tech: ${item.tech.map(markdownText).join(', ')}` : ''}${elementMetadata(item)}`,
    itemDetail(doc, item, '####'), ...(item.tables ?? []).map(table)].filter(Boolean).join('\n\n');
  const steps = (list: FlowStep[], depth: number): string[] => list.flatMap((step, index) => {
    const pad = '    '.repeat(depth);
    const facts = [step.elements.length ? `Elements: ${step.elements.map(name).join(', ')}` : '', step.data ? `Data: ${markdownText(step.data)}` : ''].filter(Boolean);
    return [`${pad}${index + 1}. ${anchor(step.id)}**${markdownText(step.title)}**${facts.length ? ` (${facts.join('; ')})` : ''}`,
      ...(step.detail ? ['', ...step.detail.split('\n').map(line => line && `${pad}    ${line}`), ''] : []), ...steps(step.steps ?? [], depth + 1)];
  });
  const flow = (value: DesignFlow) => `### ${markdownText(value.name)}${anchor(value.id)}\n\n${markdownText(value.example)}\n\n${steps(value.steps, 0).join('\n')}`;
  const task = (id: string) => {
    const item = doc.plan.find(item => item.id === id);
    return item ? markdownText(item.title) : name(id);
  };
  const planDetail = (value?: string) => value ? `\n\n${value.replace(/^(.+)/gm, '    $1')}` : '';
  const plan = doc.plan.map((item, index) => `${index + 1}. ${anchor(item.id)}**${markdownText(item.title)}** (${item.id}): ${[item.status, ...(item.estimate !== undefined ? [`${item.estimate} h estimate`] : []), ...(item.critical ? ['critical path'] : []), ...(item.blockedBy.length ? [`waits on ${item.blockedBy.map(task).join(', ')}`] : [])].join(', ')}${planDetail(item.detail)}${planDetail(item.doneWhen && `**Done when**\n\n${item.doneWhen}`)}`);
  const question = (q: MapQuestion) => `### ${markdownText(q.question)}${anchor(q.id)}\n\n- About: ${name(q.target.id)}${q.answer !== undefined ? `\n- Answer: ${markdownText(q.answer) || 'given'}` : ''}${q.choices ? `\n- Answer format: ${q.multiple ? 'Select all that apply' : 'Choose one'}\n${q.choices.map(choice => `    - ${markdownText(choice)}`).join('\n')}\n    - Other (write in)` : '\n- Answer format: Free text'}`;
  return [
    `# ${markdownText(doc.name)}${anchor(doc.rootId)}`, markdownText(doc.summary), "<!-- Generated from the map's nodes; regenerate with design-doc --markdown -->",
    '## Overview', prose(doc.detailText), ...children(),
    ...linkedSections(doc, doc.flows.map(flow), [
      '## Architecture', markdownText(doc.summaries?.architecture ?? ''), `\`\`\`mermaid\n${lines.join('\n')}\n\`\`\``, ...doc.items.map(element),
    ], anchor),
    ...(plan.length ? ['## Plan', plan.map((item, index) => item.includes('\n') && index < plan.length - 1 ? `${item}\n` : item).join('\n')] : []),
    ...(doc.questions.length ? ['## Questions', ...doc.questions.map(question)] : []),
  ].filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
