import { z } from 'zod';

// What the page lists; the content loads from the review server when the modal opens.
export const MockSummarySchema = z.object({
  kind: z.enum(['html', 'od-build', 'markdown', 'fixture']), path: z.string().min(1), title: z.string().min(1),
  illustrative: z.boolean().optional(), variants: z.array(z.string().min(1)).optional(),
  // A digest of the mock's sources; the viewer refetches content when it changes.
  revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
export type MockSummary = z.infer<typeof MockSummarySchema>;

const sourcePoint = z.object({ line: z.number().int().min(1).max(262145), column: z.number().int().min(1).max(262145) }).strict();
export const DesignHighlightSchema = z.object({
  element: z.string().min(1).max(80), start: sourcePoint, end: sourcePoint,
}).strict().refine(({ start, end }) => end.line > start.line || (end.line === start.line && end.column > start.column), 'Highlight end must follow start');
export type DesignHighlight = z.infer<typeof DesignHighlightSchema>;

// A hitl question targeting an element or Overview section (the existing task annotation identity). Authored in the map, never here.
export const MapQuestionSchema = z.object({
  id: z.string().min(1),
  target: z.object({ type: z.enum(['node', 'edge', 'task']), id: z.string().min(1).max(80) }).strict(),
  question: z.string().trim().min(1).max(16000), detail: z.string().optional(),
  // Set once the reviewer answered: the latest answer, as Markdown.
  answer: z.string().max(16000).optional(),
  choices: z.array(z.string().trim().min(1).max(500)).min(2).max(12).optional(),
  multiple: z.boolean().optional(),
  highlights: z.array(DesignHighlightSchema).min(1).max(20).optional(),
}).strict();
export type MapQuestion = z.infer<typeof MapQuestionSchema>;

// A store's database table, authored as `tables:` on a store element and checked by `--check`.
export const DesignTableSchema = z.object({
  name: z.string().min(1).max(200), summary: z.string().max(2000).optional(),
  columns: z.array(z.object({
    name: z.string().min(1).max(200), type: z.string().min(1).max(200), notes: z.string().max(2000).optional(),
    key: z.literal('primary').optional(), nullable: z.boolean().optional(),
    // `table.column` of a table on any store in the design.
    references: z.string().min(1).max(400).optional(),
  }).strict()).min(1).max(200),
}).strict();
export type DesignTable = z.infer<typeof DesignTableSchema>;

// One step of a worked example. `id` is positional (`<flow>.<n>[.<m>...]`), so prose links to `#<id>`.
export type FlowStep = { id: string; title: string; detail?: string; data?: string; elements: string[]; edges: string[]; steps?: FlowStep[] };
const FlowStepSchema: z.ZodType<FlowStep> = z.lazy(() => z.object({
  id: z.string().min(1).max(120), title: z.string().min(1).max(500), detail: z.string().max(16000).optional(), data: z.string().max(2000).optional(),
  // Elements that act in the step, and the declared connections between them that the canvas lights.
  elements: z.array(z.string().min(1)).max(20), edges: z.array(z.string().min(1)).max(40),
  steps: z.array(FlowStepSchema).max(50).optional(),
}).strict());
export const DesignFlowSchema = z.object({
  id: z.string().min(1).max(80), name: z.string().min(1).max(200), example: z.string().min(1).max(4000), steps: z.array(FlowStepSchema).min(1).max(50),
}).strict();
export type DesignFlow = z.infer<typeof DesignFlowSchema>;
/** Every step, parents before their children. */
export const flowSteps = (steps: readonly FlowStep[]): FlowStep[] => steps.flatMap(step => [step, ...flowSteps(step.steps ?? [])]);

export const DesignSectionSchema = z.object({
  id: z.string().min(1), label: z.string().min(1), summary: z.string().min(1), parent: z.string().min(1).optional(),
  detail: z.string().optional(), childrenHeading: z.string().trim().min(1).max(200).optional(),
}).strict();
export type DesignSection = z.infer<typeof DesignSectionSchema>;

// One row of the task map, in dependency order: work, or a question still blocking it. `unclear` is a fog node.
export const PlanItemSchema = z.object({
  id: z.string().min(1), kind: z.enum(['work', 'decision', 'research']), title: z.string().min(1), summary: z.string().optional(),
  status: z.enum(['todo', 'in-progress', 'done', 'blocked', 'unclear']),
  // The element, Overview section, or root node the item answers.
  answers: z.string().min(1).optional(), blockedBy: z.array(z.string().min(1)).max(200),
  estimate: z.number().positive().optional(), critical: z.boolean(), detail: z.string().optional(), doneWhen: z.string().optional(),
}).strict();
export type PlanItem = z.infer<typeof PlanItemSchema> & { finishAfter?: string[]; progressNote?: string; owner?: string };

const SourceReferenceSchema = z
  .object({
    id: z.string().min(1),
    kind: z.string().min(1),
    title: z.string().min(1),
    uri: z.string().min(1),
  })
  .strict();

const AlignmentGroupSchema = z
  .object({
    id: z.string().min(1),
    parentGroupId: z.string().min(1).optional(),
    ownerNodeId: z.string().min(1).optional(),
    label: z.string().min(1),
    summary: z.string().min(1),
    sourceRefs: z.array(z.string().min(1)).default([]),
  })
  .strict();

export const DESIGN_ICONS = [
  'user-round', 'globe', 'bot', 'terminal', 'settings', 'puzzle', 'smartphone', 'monitor', 'mail', 'message-square',
  'mic', 'git-fork', 'shield-check', 'cloud', 'hard-drive', 'folder', 'file', 'files', 'archive', 'table', 'search',
  'key', 'lock', 'users', 'network', 'cable', 'router', 'cpu', 'memory-stick', 'container', 'package', 'webhook',
  'activity', 'bell', 'clock', 'calendar', 'list', 'list-checks', 'workflow', 'code', 'file-code', 'book-open',
  'wrench', 'gauge', 'bug', 'test-tube', 'chart-bar', 'credit-card', 'shopping-cart', 'image', 'video', 'audio-lines',
  'map-pin', 'link', 'send', 'download', 'upload', 'zap', 'refresh-cw', 'circle-check', 'box', 'boxes', 'layers',
  'server', 'panels-top-left', 'database', 'git-branch', 'file-text', 'route', 'check-check',
] as const;
export const DesignKindSchema = z.enum(['actor', 'component', 'store', 'external-system', 'service', 'application']);
export const DesignChangeSchema = z.enum(['added', 'changed', 'removed']);
const text = z.string().trim().min(1).max(16000);
export const slug = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(80);
export const DesignSummariesSchema = z.object({ architecture: text.optional(), workflows: text.optional(), code: text.optional() }).strict();
const labels = z.array(text).max(100);
export const designMetadata = {
  technology: labels.optional(), interfaces: labels.optional(), icon: z.enum(DESIGN_ICONS).optional(),
  before: z.object({ summary: text.optional(), technology: labels.optional(), interfaces: labels.optional() }).strict().optional(),
};
const step = z.object({
  id: slug, title: text, summary: text, from: text.optional(), to: text.optional(), via: text.optional(), beforeVia: text.optional(),
  mechanism: text.optional(), outcome: text.optional(), exceptions: text.optional(), alternatives: text.optional(), technicalDetails: text.optional(),
  parent: slug.optional(), after: z.array(slug).max(199).optional(),
}).strict();
export const WorkflowSchema = z.object({
  id: slug, title: text, summary: text, example: text.optional(), change: DesignChangeSchema.optional(), steps: z.array(step).min(1).max(200),
}).strict();
const segment = z.string().trim().max(256).regex(/^(?!\.{1,2}\/?$)[^/\\:\p{Cc}]+\/?$/u);
const links = { elements: z.array(text).max(200).optional(), steps: z.array(slug).max(500).optional() };
export const StructureSchema = z.object({
  id: slug, parent: slug, name: segment, kind: z.enum(['Package', 'Directory', 'Module']), summary: text,
  change: DesignChangeSchema.optional(), constraint: text.optional(), ...links,
  implementation: labels.optional(), rationale: text.optional(), failures: text.optional(),
  dependencies: z.array(z.object({ target: slug, label: text }).strict()).max(999).optional(),
  interfaces: z.array(z.object({
    signature: text, status: z.enum(['existing', 'proposed']),
    results: z.array(z.object({ result: text, when: text }).strict()).max(100).optional(),
  }).strict()).max(100).optional(),
  before: z.object({ name: segment.optional(), summary: text.optional(), ...links }).strict().optional(),
}).strict();

const AlignmentNodeSchema = z
  .object({
    id: z.string().min(1),
    groupId: z.string().min(1),
    label: z.string().min(1),
    technicalLabel: z.string().min(1).optional(),
    elementKind: DesignKindSchema.optional(),
    ...designMetadata,
    channels: z.array(z.enum(['web', 'mobile', 'desktop', 'cli', 'agent', 'email', 'sms', 'voice'])).optional(),
    // A design element's map node is resolved: the user locked it, so it is a requirement.
    locked: z.boolean().optional(),
    // How the design changes this element in the current system.
    change: DesignChangeSchema.optional(),
    mocks: z.array(MockSummarySchema).max(50).optional(),
    // Platform from the element's `location`, then platforms, packages, and libraries from `tech`.
    location: z.string().min(1).optional(),
    tech: z.array(z.string().min(1).max(200)).max(50).optional(),
    tables: z.array(DesignTableSchema).max(100).optional(),
    // Work nodes targeting a design element, for the viewer's progress badge and list.
    progress: z.array(z.object({ id: z.string().min(1), title: z.string().min(1), status: z.enum(['todo', 'in-progress', 'done', 'blocked']) }).strict()).max(200).optional(),
    summary: z.string().min(1),
    // The full technical definition, as markdown; `summary` is the plain-language one.
    technicalSummary: z.string().min(1).optional(),
    sourceRefs: z.array(z.string().min(1)).default([]),
  })
  .strict();

const AlignmentEdgeSchema = z
  .object({
    id: z.string().min(1),
    direction: z.enum(['one-way', 'bidirectional']).optional(),
    change: DesignChangeSchema.optional(),
    fromNodeId: z.string().min(1),
    toNodeId: z.string().min(1),
    relationship: z.string().min(1),
    label: z.string().min(1),
    aggregateLabel: z.string().min(1).optional(),
    summary: z.string().min(1),
    sourceRefs: z.array(z.string().min(1)).default([]),
  })
  .strict();

const AggregateEdgeSchema = z
  .object({
    id: z.string().min(1).optional(),
    fromGroupId: z.string().min(1),
    toGroupId: z.string().min(1),
    label: z.string().min(1).optional(),
    summary: z.string().min(1).optional(),
    childEdgeIds: z.array(z.string().min(1)).default([]),
    sourceRefs: z.array(z.string().min(1)).default([]),
  })
  .strict();

const AlignmentGraphSchema = z
  .object({
    groups: z.array(AlignmentGroupSchema),
    nodes: z.array(AlignmentNodeSchema),
    edges: z.array(AlignmentEdgeSchema),
    aggregateEdges: z.array(AggregateEdgeSchema).default([]),
  })
  .strict();

export const DiagramOrientationSchema = z.enum(['top-to-bottom', 'left-to-right']);
export type DiagramOrientation = z.infer<typeof DiagramOrientationSchema>;

const ViewStateSchema = z
  .object({
    orientation: DiagramOrientationSchema.optional(),
    globalDepth: z.number().int().nonnegative(),
    expandedGroups: z.array(z.string().min(1)).default([]),
    semanticZoom: z.string().min(1),
  })
  .strict();

// One reviewer comment.
export const ReviewAnnotationSchema = z
  .object({
    packVersion: z.string().min(1),
    // `step` is a flow step id; `task` is an Overview section or plan item id.
    target: z.object({ type: z.enum(['node', 'group', 'edge', 'aggregateEdge', 'step', 'task']), id: z.string().min(1) }).strict(),
    selectedText: z.string().min(1).optional(),
    sourceRef: z.string().min(1).optional(),
    // A comment on an element's mock anchors here. No selections means the whole mock.
    mock: z.object({
      path: z.string().min(1),
      variant: z.string().min(1).max(1024).optional(),
      selections: z.array(z.object({
        selector: z.string().min(1).max(1024), text: z.string().max(200).optional(),
        rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict(),
        component: z.object({ name: z.string().min(1).max(200), source: z.string().max(1024).optional(), props: z.record(z.unknown()).optional(), fixture: z.string().max(1024).optional() }).strict().optional(),
      }).strict()).max(20).optional(),
      tweaks: z.record(z.string().max(1024)).optional(),
    }).strict().optional(),
    comment: z.string().min(1),
    author: z.string().min(1).optional(),
    time: z.string().min(1).optional(),
  })
  .strict();
export type ReviewAnnotation = z.infer<typeof ReviewAnnotationSchema>;

function validatePages({ graph, workflows = [], structure = [], designDocument }: AlignmentPack, ctx: z.RefinementCtx) {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  const ids = new Set(['brief', 'architecture', 'workflows', 'code', 'plan']);
  // Legacy flows have prefixed pages but keep their original prose links.
  for (const flow of designDocument?.flows ?? []) ids.add(flow.id);
  for (const task of designDocument?.plan ?? []) ids.add(task.id);
  const reserve = (id: string) => {
    if (ids.has(id)) fail(`Duplicate or reserved design page id: ${id}`);
    ids.add(id);
  };
  const sections = new Map(designDocument?.sections?.map(section => [section.id, section]));
  for (const section of designDocument?.sections ?? []) {
    reserve(section.id);
    const seen = new Set([section.id]);
    for (let id = section.parent; id; id = sections.get(id)?.parent) {
      if (!sections.has(id) || seen.has(id)) { fail(`Section ${section.id}: missing or circular parent ${id}`); break; }
      seen.add(id);
    }
  }
  for (const node of graph.nodes) reserve(node.id);
  for (const workflow of workflows) {
    reserve(workflow.id);
    const parents = new Set(workflow.steps.map(step => step.parent));
    const earlier = new Map<string, string | undefined>();
    for (const step of workflow.steps) {
      reserve(step.id);
      if (step.parent && !earlier.has(step.parent)) fail(`Step ${step.id}: parent ${step.parent} must be an earlier step in ${workflow.id}`);
      if (step.after && new Set(step.after).size !== step.after.length) fail(`Step ${step.id}: duplicate dependency in after`);
      for (const id of step.after ?? []) {
        if (!earlier.has(id) || earlier.get(id) !== step.parent) fail(`Step ${step.id}: after must reference an earlier sibling, got ${id}`);
      }
      if (step.beforeVia && (!step.via || workflow.change === 'added' || workflow.change === 'removed')) fail(`Step ${step.id}: beforeVia requires via in both versions`);
      if (!step.from || !step.to) {
        if (step.from || step.to || !parents.has(step.id)) fail(`Step ${step.id}: from and to are required together unless the step has children and omits both`);
        if (step.via) fail(`Step ${step.id}: via requires from and to`);
      }
      earlier.set(step.id, step.parent);
    }
  }
  const entries = new Map(structure.map(entry => [entry.id, entry]));
  for (const entry of structure) {
    reserve(entry.id);
    const seen = new Set([entry.id]);
    for (let parent = entry.parent; parent !== 'code';) {
      const container = entries.get(parent);
      if (!container || container.kind === 'Module') { fail(`Structure ${entry.id}: invalid parent ${parent}`); break; }
      if (seen.has(parent)) { fail(`Structure ${entry.id}: parent cycle at ${parent}`); break; }
      seen.add(parent);
      parent = container.parent;
    }
    if (entry.before && (entry.change === 'added' || entry.change === 'removed')) fail(`Structure ${entry.id}: ${entry.change} entries have only one version`);
  }
  const groups = new Map(graph.groups.map(group => [group.id, group]));
  for (const phase of ['before', 'after'] as const) {
    const absent = phase === 'before' ? 'added' : 'removed';
    const hidden = new Set(graph.nodes.filter(node => node.change === absent).map(node => node.id));
    const nodes = new Map<string, AlignmentNode>();
    for (const node of graph.nodes) {
      if (hidden.has(node.id)) continue;
      // A collapsed parent also hides its descendants when it is absent in this version.
      const seen = new Set<string>();
      let group = groups.get(node.groupId);
      while (group && !seen.has(group.id)) {
        if (group.ownerNodeId && hidden.has(group.ownerNodeId)) break;
        seen.add(group.id);
        group = group.parentGroupId ? groups.get(group.parentGroupId) : undefined;
      }
      if (!group) nodes.set(node.id, node);
    }
    const connections = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.change === absent) continue;
      connections.add(`${edge.fromNodeId}\0${edge.toNodeId}`);
      if (edge.direction === 'bidirectional') connections.add(`${edge.toNodeId}\0${edge.fromNodeId}`);
    }
    const steps = new Set<string>();
    for (const workflow of workflows) {
      if (workflow.change === absent) continue;
      for (const { id, from, to, via: current, beforeVia } of workflow.steps) {
        const via = phase === 'before' ? beforeVia ?? current : current;
        steps.add(id);
        if (!from || !to) continue;
        if (!nodes.has(from) || !nodes.has(to) || !connections.has(`${from}\0${to}`)) fail(`Step ${id}: missing connection from ${from} to ${to} (${phase})`);
        if (via) {
          const choices = [nodes.get(from), nodes.get(to)].flatMap(node => (phase === 'before' ? node?.before?.interfaces ?? node?.interfaces : node?.interfaces) ?? []);
          if (!choices.includes(via)) fail(`workflows.${workflow.id}.steps.${id}.via: unknown interface ${via} (${phase}) on ${from} or ${to}; choices: ${choices.join(', ') || 'none'}`);
        }
      }
    }
    const paths = new Set<string>();
    for (const entry of structure) {
      if (entry.change === absent) continue;
      if (entries.get(entry.parent)?.change === absent) fail(`Structure ${entry.id}: invalid parent ${entry.parent} (${phase})`);
      const previous = phase === 'before' ? entry.before : undefined;
      const name = previous?.name ?? entry.name;
      if (name.endsWith('/') === (entry.kind === 'Module')) fail(`Structure ${entry.id}: only packages and directories end in /`);
      const key = `${entry.parent}:${name.replace(/\/$/, '')}`;
      if (paths.has(key)) fail(`Structure ${entry.id}: duplicate ${phase} path under ${entry.parent}: ${name}`);
      paths.add(key);
      for (const id of previous?.elements ?? entry.elements ?? []) if (!nodes.has(id)) fail(`Structure ${entry.id}: unknown element ${id} (${phase})`);
      for (const id of previous?.steps ?? entry.steps ?? []) if (!steps.has(id)) fail(`Structure ${entry.id}: unknown step ${id} (${phase})`);
      // Design details describe the proposal, except on entries that only exist before removal.
      if (!entry.dependencies || (phase === 'before' && entry.change !== 'removed')) continue;
      if (entry.dependencies.length && entry.kind !== 'Module') fail(`Structure ${entry.id}: only modules can declare dependencies`);
      const targets = new Set<string>();
      for (const { target } of entry.dependencies) {
        const dependency = entries.get(target);
        if (target === entry.id || dependency?.kind !== 'Module' || dependency.change === absent) fail(`Structure ${entry.id}: dependency ${target} must be another module (${phase})`);
        if (targets.has(target)) fail(`Structure ${entry.id}: duplicate dependency ${target}`);
        targets.add(target);
      }
    }
  }
}

export const AlignmentPackSchema = z
  .object({
    summaries: DesignSummariesSchema.optional(),
    workflows: z.array(WorkflowSchema).max(100).optional(),
    structure: z.array(StructureSchema).max(1000).optional(),
    designDocument: z.object({
      id: z.string().min(1), rootId: z.string().min(1).optional(), name: z.string().min(1), summary: z.string().min(1), detail: z.string().optional(),
      questions: z.array(MapQuestionSchema).max(100).optional(),
      childrenHeading: DesignSectionSchema.shape.childrenHeading,
      sections: z.array(DesignSectionSchema).max(200).optional(),
      flows: z.array(DesignFlowSchema).max(20).optional(),
      plan: z.array(PlanItemSchema).max(500).optional(),
    }).strict().optional(),
    packVersion: z.string().min(1),
    source: z
      .object({
        map: z
          .object({
            id: z.string().min(1),
            version: z.string().min(1),
          })
          .strict(),
        references: z.array(SourceReferenceSchema).default([]),
      })
      .strict(),
    graph: AlignmentGraphSchema,
    viewState: ViewStateSchema,
  })
  .strict()
  .superRefine((pack, ctx) => {
    if (pack.workflows || pack.structure) validatePages(pack, ctx);
    const owners = new Set<string>();
    for (const [index, group] of pack.graph.groups.entries()) {
      if (!group.ownerNodeId) continue;
      const owner = pack.graph.nodes.find(node => node.id === group.ownerNodeId);
      const message = !owner ? 'group owner must name an existing node'
        : owners.has(owner.id) ? 'node ownership must be unique'
        : owner.groupId !== group.id ? 'owner membership must be its owned group' : undefined;
      if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['graph', 'groups', index, 'ownerNodeId'], message });
      owners.add(group.ownerNodeId);
    }
  });

export type SourceReference = z.infer<typeof SourceReferenceSchema>;
export type AlignmentGroup = z.infer<typeof AlignmentGroupSchema>;
export type AlignmentNode = z.infer<typeof AlignmentNodeSchema>;
export type AlignmentEdge = z.infer<typeof AlignmentEdgeSchema>;
export type AggregateEdge = z.infer<typeof AggregateEdgeSchema>;
export type AlignmentGraph = z.infer<typeof AlignmentGraphSchema>;
export type AlignmentPack = z.infer<typeof AlignmentPackSchema>;
export type ViewState = z.infer<typeof ViewStateSchema>;
