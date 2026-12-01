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

// A hitl map node that targets a design element, as the built page shows it. Authored in the map, never here.
export const MapQuestionSchema = z.object({
  id: z.string().min(1),
  target: z.object({ type: z.enum(['node', 'edge']), id: z.string().min(1).max(80) }).strict(),
  question: z.string().trim().min(1).max(16000), detail: z.string().optional(),
  // Set once the reviewer answered: the latest answer, as Markdown.
  answer: z.string().max(16000).optional(),
  choices: z.array(z.string().trim().min(1).max(500)).min(2).max(12).optional(),
  multiple: z.boolean().optional(),
  highlights: z.array(DesignHighlightSchema).min(1).max(20).optional(),
}).strict();
export type MapQuestion = z.infer<typeof MapQuestionSchema>;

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

const AlignmentNodeSchema = z
  .object({
    id: z.string().min(1),
    groupId: z.string().min(1),
    label: z.string().min(1),
    technicalLabel: z.string().min(1).optional(),
    elementKind: z.enum(['actor', 'component', 'store', 'external-system']).optional(),
    channels: z.array(z.enum(['web', 'mobile', 'desktop', 'cli', 'agent', 'email', 'sms', 'voice'])).optional(),
    // A design element's map node is resolved: the user locked it, so it is a requirement.
    locked: z.boolean().optional(),
    // How the design changes this element in the current system.
    change: z.enum(['added', 'changed', 'removed']).optional(),
    mocks: z.array(MockSummarySchema).max(50).optional(),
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
    target: z.object({ type: z.enum(['node', 'group', 'edge', 'aggregateEdge']), id: z.string().min(1) }).strict(),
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

export const AlignmentPackSchema = z
  .object({
    designDocument: z.object({
      id: z.string().min(1), name: z.string().min(1), summary: z.string().min(1), detail: z.string().optional(),
      questions: z.array(MapQuestionSchema).max(100).optional(),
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
