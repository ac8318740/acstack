// The files backend stores one node per <project folder>/maps/<name>/NNN-slug.md.
// Both backends use the same frontier, critical path, and tree queries.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import { replaceFileAtomically } from '../lib/atomic-file.js';
import { MAPS_DIR } from '../lib/constants.js';
import { ensureDir } from '../lib/utils.js';

export const NODE_STATUSES = ['fog', 'open', 'claimed', 'resolved', 'out-of-scope'] as const;
export const NODE_MODES = ['hitl', 'afk'] as const;
// See ADR 0012, amended by ADR 0022 (`element`) and ADR 0028 (`goal`).
export const NODE_KINDS = ['destination', 'goal', 'notes', 'decision', 'research', 'work', 'element'] as const;

export type NodeStatus = (typeof NODE_STATUSES)[number];
export type NodeMode = (typeof NODE_MODES)[number];
export type NodeKind = (typeof NODE_KINDS)[number];

export const LABEL_MAX_WORDS = 4;
export const LABEL_MAX_CHARS = 30;
// The one sentence that states the caps in prose. Every help string and every
// "label is required" message reads it, so the numbers and the wording both
// have a single home.
export const LABEL_CAP_SENTENCE = `at most ${LABEL_MAX_WORDS} words and ${LABEL_MAX_CHARS} characters`;
/**
 * The one sentence that names a closed set of allowed values.
 *
 * Every help string and every refusal that lists a closed set reads it, so no
 * two of them can word the same list differently.
 */
export function oneOf(values: readonly string[]): string {
  return `one of: ${values.join(', ')}`;
}

// The sentence that names the kinds. Both backends read it, so the
// wording and the separator before it cannot drift apart.
export const ALLOWED_KINDS_SENTENCE = oneOf(NODE_KINDS);

export function isSettled(status: NodeStatus): boolean {
  return status === 'resolved' || status === 'out-of-scope';
}

export function rootCountError(roots: number): string {
  return `map has ${roots} roots – expected exactly one`;
}

/** Both backends return prose, but graph queries can also run on nodes without it. */
export interface GraphNode {
  id: string;
  title: string;
  status: NodeStatus;
  mode: NodeMode;
  kind: NodeKind;
  label: string;
  summary?: string; // one plain sentence for a business reader; the body stays technical
  estimate?: number; // effort in hours; the critical path weighs a node without one as 1
  answers?: string; // provenance parent id; absent only on the root
  blockedBy: string[];
  pinned: boolean;
  body?: string;
  design?: unknown;
  file?: string;
  url?: string; // the issue's address, on the GitHub backend
}

export interface MapNode extends GraphNode {
  body: string; // markdown after the optional title heading
  titleFromLabel?: boolean;
  file: string; // filename within the map directory
}

export interface CreateNodeInput {
  title: string;
  status?: NodeStatus;
  mode?: NodeMode;
  kind: NodeKind;
  label: string;
  summary?: string;
  estimate?: number;
  answers?: string;
  blockedBy?: string[];
  pinned?: boolean;
  body?: string;
}

export interface UpdateNodeInput {
  title?: string;
  status?: NodeStatus;
  mode?: NodeMode;
  kind?: NodeKind; // no clear path – every node has a kind
  label?: string;
  summary?: string; // an empty string clears it
  estimate?: number | null; // null clears it
  answers?: string;
  blockedBy?: string[];
  pinned?: boolean;
  body?: string;
  appendBody?: string;
}

// YAML reads an unquoted `answers: 001` as the number 1, so ids are coerced
// back to zero-padded strings on the way in.
const idValue = z
  .union([z.string(), z.number()])
  .transform(v => normalizeId(String(v)))
  .pipe(z.string().regex(/^\d{3,}$/, 'node id must be a number'));

const frontmatterSchema = z.object({
  status: z.enum(NODE_STATUSES),
  mode: z.enum(NODE_MODES),
  kind: z.enum(NODE_KINDS),
  // A stored label is held to the same caps as one arriving through create or
  // update – the file is the only place a hand-edit can slip a long one in. It
  // trims before it checks and yields the trimmed value, so what passed the
  // caps is also what the node carries.
  label: z
    .string()
    .transform(value => value.trim())
    .superRefine((trimmed, ctx) => {
      const problem = labelCapProblem(trimmed);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    }),
  summary: z
    .string()
    .transform(value => value.trim())
    .superRefine((trimmed, ctx) => {
      const problem = summaryProblem(trimmed);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    })
    .optional(),
  estimate: z.number().positive().finite().optional(),
  answers: idValue.optional(),
  'blocked-by': z.array(idValue).default([]),
  pinned: z.boolean().default(false),
  design: z.record(z.unknown()).optional(),
});

export function normalizeId(id: string): string {
  const trimmed = id.trim();
  if (!/^\d+$/.test(trimmed)) return trimmed;
  return trimmed.padStart(3, '0');
}

/**
 * An id as a reader may have copied it out of a diagram or an issue title –
 * `#12` – as the bare id. Padding is `normalizeId`'s job, not this one's.
 */
export function bareId(reference: string): string {
  return reference.trim().replace(/^#/, '');
}

export function mapDir(root: string, map: string): string {
  return join(root, MAPS_DIR, map);
}

export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'node'
  );
}

// Titles become the `# ` heading line, so they must be one non-empty line.
function validateTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) {
    throw new Error('title must not be empty');
  }
  if (/[\r\n]/.test(title)) {
    throw new Error('title must be a single line');
  }
  return trimmed;
}

// kind and label reach here from callers that can dodge the compile-time types
// – CLI flags, a hand-written file, a cast – so both are checked at runtime, and
// the error names the offending value beside what was allowed.
function validateKind(kind: unknown): NodeKind {
  if (typeof kind !== 'string' || !(NODE_KINDS as readonly string[]).includes(kind)) {
    const shown = kind === undefined ? 'is missing' : `${JSON.stringify(kind)} is not allowed`;
    throw new Error(`kind ${shown} – ${ALLOWED_KINDS_SENTENCE}`);
  }
  return kind as NodeKind;
}

// The cap is on what a reader sees, so it counts graphemes rather than UTF-16
// code units: a family emoji is one drawn character and so is an accented
// letter typed as a letter plus a combining mark. Intl.Segmenter is the only
// thing in the platform that knows where a grapheme ends; code points are the
// closest a runtime without it can get.
const graphemes =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined;

function countCharacters(text: string): number {
  if (!graphemes) return [...text].length;
  return [...graphemes.segment(text)].length;
}

// The one place every label rule is applied. The frontmatter schema,
// validateLabel below and the github adapter all run a trimmed label through
// this, so none restates a number, none holds a rule the others miss, and a
// stored file fails the same way a rejected flag or a bad issue header does.
export function labelCapProblem(trimmed: string): string | undefined {
  if (!trimmed) return 'must not be empty';
  if (/[\r\n]/.test(trimmed)) return 'must be a single line';
  const words = trimmed.split(/\s+/);
  if (words.length > LABEL_MAX_WORDS) {
    return `is ${words.length} words – the cap is ${LABEL_MAX_WORDS}`;
  }
  const characters = countCharacters(trimmed);
  if (characters > LABEL_MAX_CHARS) {
    return `is ${characters} characters – the cap is ${LABEL_MAX_CHARS}`;
  }
  return undefined;
}

// Labels are trimmed on the way in, so surrounding whitespace never reaches the
// file and never counts toward the word cap.
function validateLabel(label: unknown): string {
  // Absent and supplied-but-wrong read differently, the way validateKind above
  // separates them. A blank label was supplied, so it is refused below by the
  // same sentence a stored blank gets, not reported as missing.
  if (typeof label !== 'string') {
    const shown = label === undefined ? 'is required' : `${JSON.stringify(label)} is not allowed`;
    throw new Error(`label ${shown} – ${LABEL_CAP_SENTENCE}`);
  }
  const trimmed = label.trim();
  const problem = labelCapProblem(trimmed);
  // The flag paths quote the offending label, which the schema path cannot.
  if (problem) throw new Error(`label "${trimmed}" ${problem}`);
  return trimmed;
}

// A summary is optional, so it has no caps – only a blank or a multi-line one
// is refused, since neither is the one sentence the field is for.
function summaryProblem(trimmed: string): string | undefined {
  if (!trimmed) return 'must not be empty';
  if (/[\r\n]/.test(trimmed)) return 'must be a single line';
  return undefined;
}

function validateSummary(summary: string): string {
  const trimmed = summary.trim();
  const problem = summaryProblem(trimmed);
  if (problem) throw new Error(`summary ${problem}`);
  return trimmed;
}

/** An estimate is effort in hours: a positive, finite number. */
export function validateEstimate(estimate: unknown): number {
  if (typeof estimate !== 'number' || !Number.isFinite(estimate) || estimate <= 0) {
    const shown = typeof estimate === 'number' ? String(estimate) : JSON.stringify(estimate);
    throw new Error(`estimate ${shown} is not allowed – give a positive number of hours`);
  }
  return estimate;
}

/**
 * Ids compared as a reader writes them.
 *
 * Two all-digit ids compare numerically, so `2`, `002` and `0002` are one id
 * and zero-padding stops mattering past 999. That is what lets `--from` take an
 * id copied out of either backend. Anything else falls back to text order,
 * which is the only order a non-numeric id has.
 */
export function compareIds(a: string, b: string): number {
  const left = a.trim();
  const right = b.trim();
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
    return parseInt(left, 10) - parseInt(right, 10);
  }
  return left.localeCompare(right);
}

// kind and label were added after the first maps were written, so a file
// missing one is not corrupt – it is older than the field. Map nodes are
// transient working state a map throws away at archive, so there is nothing to
// migrate and nothing to repair: the map itself is what to discard.
const FIELDS_ADDED_AFTER_THE_FIRST_MAPS: readonly string[] = ['kind', 'label'];

function frontmatterProblem(issue: z.ZodIssue): string {
  const field = String(issue.path[0] ?? '');
  if (
    issue.code === z.ZodIssueCode.invalid_type &&
    issue.received === 'undefined' &&
    FIELDS_ADDED_AFTER_THE_FIRST_MAPS.includes(field)
  ) {
    return (
      `${field} is missing – this file predates the ${field} field. Map nodes are ` +
      'transient working state, so discard this map and chart a new one rather than repairing it.'
    );
  }
  return `${issue.path.join('.')} ${issue.message}`;
}

function checkDesignKind(file: string, node: Pick<GraphNode, 'design' | 'kind' | 'answers'>): void {
  if (node.design !== undefined && node.kind !== 'element' && !(node.kind === 'destination' && !node.answers)) {
    throw new Error(`${file}: design requires an element or the root destination`);
  }
}

function parseNodeFile(dir: string, file: string): MapNode {
  const raw = readFileSync(join(dir, file), 'utf-8').replace(/\r\n/g, '\n');
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    throw new Error(`${file}: missing frontmatter`);
  }
  let frontmatter: unknown;
  try {
    frontmatter = parseYaml(match[1]);
  } catch (err) {
    // A YAML error names a line and a column but not the file, and label is the
    // first free-text quoted value a hand-edit can leave unbalanced.
    throw new Error(`${file}: ${(err as Error).message}`);
  }
  // A design is reviewed, never claimed from the frontier. Keep tracking fields required for work.
  if (frontmatter && typeof frontmatter === 'object' && 'design' in frontmatter) {
    frontmatter = { status: 'open', mode: 'hitl', ...frontmatter };
  }
  const parsed = frontmatterSchema.safeParse(frontmatter);
  if (!parsed.success) {
    throw new Error(`${file}: ${frontmatterProblem(parsed.error.issues[0])}`);
  }
  checkDesignKind(file, parsed.data);
  // Never scan past prose for a heading: it belongs to the body.
  const rest = match[2].replace(/^\n+/, '');
  const newline = rest.indexOf('\n');
  const firstLine = newline === -1 ? rest : rest.slice(0, newline);
  const titleMatch = firstLine.match(/^# (.+)$/);
  if (!titleMatch && !parsed.data.design) {
    throw new Error(`${file}: the first line after the frontmatter must be the "# title" heading`);
  }
  const body = titleMatch ? rest.slice(firstLine.length) : rest;
  const idMatch = file.match(/^(\d+)/);
  if (!idMatch) {
    throw new Error(`${file}: filename must start with the node number`);
  }
  return {
    id: normalizeId(idMatch[1]),
    title: titleMatch ? validateTitle(titleMatch[1]) : parsed.data.label,
    ...(!titleMatch && { titleFromLabel: true }),
    design: parsed.data.design,
    status: parsed.data.status,
    mode: parsed.data.mode,
    kind: parsed.data.kind,
    label: parsed.data.label,
    summary: parsed.data.summary,
    estimate: parsed.data.estimate,
    answers: parsed.data.answers,
    blockedBy: parsed.data['blocked-by'],
    pinned: parsed.data.pinned,
    body: body.replace(/^\n+/, '').replace(/\n+$/, ''),
    file,
  };
}

export function loadNodes(root: string, map: string): MapNode[] {
  const dir = mapDir(root, map);
  if (!existsSync(dir)) return [];
  const nodes = readdirSync(dir)
    .filter(f => /^\d+.*\.md$/.test(f))
    .map(f => parseNodeFile(dir, f))
    .sort((a, b) => compareIds(a.id, b.id));
  const seen = new Map<string, string>();
  for (const node of nodes) {
    const other = seen.get(node.id);
    if (other) {
      throw new Error(`duplicate node id ${node.id}: ${other} and ${node.file}`);
    }
    seen.set(node.id, node.file);
  }
  // Containment (design.parent) is independent of tracker provenance.
  const implicit = nodes.filter(n => !n.answers && n.kind === 'element' && n.design !== undefined);
  if (implicit.length) {
    const roots = nodes.filter(n => !n.answers && n.kind !== 'element');
    if (roots.length !== 1) throw new Error(`${implicit[0].file}: cannot infer answers: ${rootCountError(roots.length)}`);
    for (const node of implicit) node.answers = roots[0].id;
  }
  return nodes;
}

export function getNode(root: string, map: string, id: string): MapNode {
  const normalized = normalizeId(id);
  const node = loadNodes(root, map).find(n => n.id === normalized);
  if (!node) {
    throw new Error(`node ${normalized} not found in map '${map}'`);
  }
  return node;
}

function serializeNode(node: MapNode): string {
  const lines = [
    '---',
    `status: ${node.status}`,
    `mode: ${node.mode}`,
    // The kinds are plain YAML identifiers and need no quoting. A label
    // is free text, and JSON quoting keeps a colon or a quote inside one from
    // corrupting the YAML.
    `kind: ${node.kind}`,
    `label: ${JSON.stringify(node.label)}`,
  ];
  if (node.summary) lines.push(`summary: ${JSON.stringify(node.summary)}`);
  if (node.estimate !== undefined) lines.push(`estimate: ${node.estimate}`);
  if (node.answers) lines.push(`answers: "${node.answers}"`);
  lines.push(
    node.blockedBy.length > 0
      ? `blocked-by: [${node.blockedBy.map(b => `"${b}"`).join(', ')}]`
      : 'blocked-by: []'
  );
  if (node.pinned) lines.push('pinned: true');
  if (node.design !== undefined) {
    checkDesignKind(node.file, node);
    lines.push(stringifyYaml({ design: node.design }, { lineWidth: 0, blockQuote: false }).trimEnd());
  }
  lines.push('---');
  if (!node.titleFromLabel) lines.push('', `# ${node.title}`);
  // Strip only newlines – trimming spaces would de-indent a body that
  // opens with indented markdown.
  const body = node.body.replace(/^\n+/, '').replace(/\n+$/, '');
  if (body) lines.push('', body);
  return lines.join('\n') + '\n';
}

function writeNode(root: string, map: string, node: MapNode): void {
  const dir = mapDir(root, map);
  ensureDir(dir);
  // Every command loads the whole map and throws on the first file it cannot
  // parse, so one interrupted write would take the map down, not one node.
  replaceFileAtomically(join(dir, node.file), serializeNode(node));
}

function requireExisting(nodes: MapNode[], id: string, role: string): void {
  if (!nodes.some(n => n.id === id)) {
    throw new Error(`${role} node ${id} does not exist`);
  }
}

/**
 * The nodes keyed by id, which is what every walk over a chain of them reads.
 *
 * The index holds the loaded objects themselves, never copies. A caller that
 * changes a node it already has changes what the index hands back.
 */
function indexById<T extends GraphNode>(nodes: readonly T[]): Map<string, T> {
  return new Map(nodes.map(n => [n.id, n]));
}

/** Follow only the proposed chain so a reparent can repair a hand-edited cycle. */
function ancestors(byId: Map<string, MapNode>, node: MapNode): Map<string, MapNode> {
  const chain = new Map<string, MapNode>();
  let id = node.answers;
  while (id) {
    if (id === node.id) throw new Error(`answers: ${node.answers} would make the provenance tree a cycle`);
    if (chain.has(id)) throw new Error(`node ${id}: provenance cycle in answers chain`);
    const parent = byId.get(id);
    if (!parent) break;
    chain.set(id, parent);
    id = parent.answers;
  }
  return chain;
}

/**
 * Refuse the blockers `node` now holds when they close a cycle.
 *
 * blocked-by must stay a DAG – a cycle would deadlock every node on it,
 * silently, since the frontier only ever sees unresolved blockers.
 */
function assertNoBlockerCycle(byId: Map<string, MapNode>, node: MapNode): void {
  const walk = (id: string, trail: Set<string>): void => {
    if (trail.has(id)) {
      throw new Error(`blocked-by cycle through node ${id} – these nodes would block each other forever`);
    }
    trail.add(id);
    for (const b of byId.get(id)?.blockedBy ?? []) walk(b, trail);
    trail.delete(id);
  };
  walk(node.id, new Set());
}

/**
 * Refuse a blocker that is the root or a goal `node` serves. That goal waits on
 * `node` (ADR 0028), so neither could ever settle.
 */
function assertNotBlockedByOwnGoal(chain: Map<string, MapNode>, node: MapNode): void {
  for (const up of chain.values()) {
    if ((!up.answers || up.kind === 'goal') && node.blockedBy.includes(up.id)) {
      throw new Error(`blocked-by: ${up.id} waits on node ${node.id}, since ${node.id} serves it – neither could settle`);
    }
  }
}

export function createNode(root: string, map: string, input: CreateNodeInput): MapNode {
  const title = validateTitle(input.title);
  const kind = validateKind(input.kind);
  const label = validateLabel(input.label);
  const summary = input.summary === undefined ? undefined : validateSummary(input.summary);
  const estimate = input.estimate === undefined ? undefined : validateEstimate(input.estimate);
  const nodes = loadNodes(root, map);
  const answers = input.answers ? normalizeId(input.answers) : undefined;
  const blockedBy = (input.blockedBy ?? []).map(normalizeId);

  if (nodes.length === 0 && answers) {
    throw new Error(`map '${map}' is empty – the first node is the root and takes no --answers`);
  }
  if (nodes.length > 0 && !answers) {
    throw new Error(`map '${map}' already has a root – every other node needs --answers <id>`);
  }
  if (answers) requireExisting(nodes, answers, 'parent');
  for (const b of blockedBy) requireExisting(nodes, b, 'blocking');

  const maxId = nodes.reduce((max, n) => Math.max(max, parseInt(n.id, 10)), 0);
  const id = String(maxId + 1).padStart(3, '0');
  const node: MapNode = {
    id,
    title,
    status: input.status ?? 'open',
    mode: input.mode ?? 'hitl',
    kind,
    label,
    summary,
    estimate,
    answers,
    blockedBy,
    pinned: input.pinned ?? false,
    body: input.body ?? '',
    file: `${id}-${slugify(title)}.md`,
  };
  assertNotBlockedByOwnGoal(ancestors(indexById(nodes), node), node);
  writeNode(root, map, node);
  return node;
}

export function updateNode(
  root: string,
  map: string,
  id: string,
  input: UpdateNodeInput
): MapNode {
  const nodes = loadNodes(root, map);
  const byId = indexById(nodes);
  const normalized = normalizeId(id);
  const node = byId.get(normalized);
  if (!node) {
    throw new Error(`node ${normalized} not found in map '${map}'`);
  }

  if (input.answers !== undefined) {
    const parent = normalizeId(input.answers);
    if (!node.answers) {
      throw new Error(`node ${node.id} is the root – it cannot gain a parent`);
    }
    if (parent === node.id) {
      throw new Error(`node ${node.id} cannot answer itself`);
    }
    requireExisting(nodes, parent, 'parent');
    node.answers = parent;
  }
  const chain = input.answers !== undefined || input.blockedBy !== undefined ? ancestors(byId, node) : undefined;

  if (input.blockedBy !== undefined) {
    const blockedBy = input.blockedBy.map(normalizeId);
    for (const b of blockedBy) {
      if (b === node.id) throw new Error(`node ${node.id} cannot block itself`);
      requireExisting(nodes, b, 'blocking');
    }
    // The assignment has to land first. `byId` holds this same node object, so
    // the walk below reads the new blockers only because they are already on
    // it. Nothing reaches disk on a throw, so a refused update leaves the file
    // exactly as it was.
    node.blockedBy = blockedBy;
    assertNoBlockerCycle(byId, node);
  }
  if (chain) assertNotBlockedByOwnGoal(chain, node);

  if (input.title !== undefined) {
    node.title = validateTitle(input.title);
    delete node.titleFromLabel;
  }
  if (input.status !== undefined) node.status = input.status;
  if (input.mode !== undefined) node.mode = input.mode;
  if (input.kind !== undefined) node.kind = validateKind(input.kind);
  if (input.label !== undefined) node.label = validateLabel(input.label);
  if (input.summary !== undefined) {
    node.summary = input.summary.trim() ? validateSummary(input.summary) : undefined;
  }
  if (input.estimate !== undefined) {
    node.estimate = input.estimate === null ? undefined : validateEstimate(input.estimate);
  }
  if (input.pinned !== undefined) node.pinned = input.pinned;
  if (input.body !== undefined) node.body = input.body;
  if (input.appendBody !== undefined) {
    node.body = node.body.trim() ? node.body.trimEnd() + '\n\n' + input.appendBody : input.appendBody;
  }
  if (node.titleFromLabel) {
    node.title = node.label;
    // A new first-line H1 would otherwise become the title on reload.
    if (/^\n*# ./.test(node.body)) delete node.titleFromLabel;
  }
  // A new kind, parent, blocker, or reopened status can close a wait cycle
  // through a goal; criticalPath throws on one, so nothing reaches disk.
  const reshaped = [input.answers, input.blockedBy, input.kind, input.status].some(v => v !== undefined);
  if (reshaped && nodes.filter(n => !n.answers).length === 1) criticalPath(nodes);

  writeNode(root, map, node);
  return node;
}

// Depth is derived from the answers chain, never declared. Root is 0.
// Hand-edited maps can hold a missing parent or a cycle, so both throw
// with the node named rather than looping or guessing.
export function deriveDepths(nodes: readonly GraphNode[]): Map<string, number> {
  const byId = indexById(nodes);
  const depths = new Map<string, number>();

  function depthOf(id: string, trail: Set<string>): number {
    const known = depths.get(id);
    if (known !== undefined) return known;
    if (trail.has(id)) {
      throw new Error(`node ${id}: provenance cycle in answers chain`);
    }
    trail.add(id);
    const node = byId.get(id);
    if (!node) {
      throw new Error(`node ${id} is referenced but does not exist`);
    }
    let depth = 0;
    if (node.answers) {
      if (!byId.has(node.answers)) {
        throw new Error(`node ${id}: parent ${node.answers} does not exist`);
      }
      depth = depthOf(node.answers, trail) + 1;
    }
    depths.set(id, depth);
    return depth;
  }

  for (const node of nodes) depthOf(node.id, new Set());
  return depths;
}

// The root has no status of its own (ADR 0016), so it stays live until archive.
const isLive = (node: GraphNode): boolean => !node.answers || !isSettled(node.status);

/**
 * What each live node waits on before it can settle: its live blockers, and,
 * for a goal or the root, every live node whose nearest live goal-or-root
 * ancestor it is. A goal holds once what serves it holds (ADR 0028).
 * Settled nodes wait on nothing and appear in no list.
 */
function waitsOn<T extends GraphNode>(nodes: readonly T[]): Map<string, T[]> {
  // Both callers validate the parent chains with deriveDepths before climbing them.
  const byId = indexById(nodes);
  const waits = new Map<string, T[]>(nodes.map(n => [n.id, []]));
  const isOutcome = (node: T): boolean => (!node.answers || node.kind === 'goal') && isLive(node);
  for (const node of nodes) {
    if (!isLive(node)) continue;
    for (const id of node.blockedBy) {
      const blocker = byId.get(id);
      if (!blocker) throw new Error(`blocking node ${id} is referenced but does not exist`);
      if (isLive(blocker)) waits.get(node.id)?.push(blocker);
    }
    let owner = node.answers ? byId.get(node.answers) : undefined;
    while (owner && !isOutcome(owner)) owner = owner.answers ? byId.get(owner.answers) : undefined;
    if (owner) waits.get(owner.id)?.push(node);
  }
  return waits;
}

/**
 * The critical path: the chain of live nodes, linked by what each waits on,
 * whose summed estimates are greatest on the way to the root. A node without
 * an estimate weighs 1, so an unestimated map counts nodes. Ties go to the
 * shallower node, then the lower id. Ids run from the node to unblock first to
 * the one nearest the root, which is left out.
 *
 * Throws on a map without exactly one root, and on a wait cycle, such as a
 * node blocked by the goal it serves: neither could ever settle.
 */
export function criticalPath(nodes: readonly GraphNode[]): string[] {
  const depths = deriveDepths(nodes);
  const roots = nodes.filter(n => !n.answers);
  if (roots.length !== 1) throw new Error(rootCountError(roots.length));
  return selectPath(roots[0], depths, waitsOn(nodes));
}

function selectPath(root: GraphNode, depths: Map<string, number>, waits: Map<string, GraphNode[]>): string[] {
  const length = new Map<string, number>();
  const next = new Map<string, GraphNode | undefined>();
  const before = (a: GraphNode, b: GraphNode): boolean =>
    (depths.get(a.id) ?? 0) - (depths.get(b.id) ?? 0) < 0 ||
    ((depths.get(a.id) ?? 0) === (depths.get(b.id) ?? 0) && compareIds(a.id, b.id) < 0);
  const visit = (node: GraphNode, trail: Set<string>): number => {
    const known = length.get(node.id);
    if (known !== undefined) return known;
    if (trail.has(node.id)) {
      const loop = [...trail].slice([...trail].indexOf(node.id));
      throw new Error(
        `wait cycle ${[...loop, node.id].join(' waits on ')} – through blockers and the goals they serve, none of them can settle`
      );
    }
    trail.add(node.id);
    let best: GraphNode | undefined;
    let bestLength = 0;
    for (const waited of waits.get(node.id) ?? []) {
      const candidate = visit(waited, trail);
      if (!best || candidate > bestLength || (candidate === bestLength && before(waited, best))) {
        best = waited;
        bestLength = candidate;
      }
    }
    trail.delete(node.id);
    const total = (node.answers ? (node.estimate ?? 1) : 0) + bestLength;
    length.set(node.id, total);
    next.set(node.id, best);
    return total;
  };
  visit(root, new Set());
  const path: string[] = [];
  for (let node = next.get(root.id); node; node = next.get(node.id)) path.push(node.id);
  return path.reverse();
}

// The frontier: open nodes with no unresolved blockers. The critical path's
// node comes first, then shallowest provenance depth, then node number.
// A blocker blocks unless it is resolved or out-of-scope – fog and
// claimed both still block, since neither is settled.
// The root is never on it. The root carries no status of its own – its state
// is derived from its subtree – so nobody works it, whatever its file stores.
// Nor is an element: a design element is locked by the user, never worked.
// A goal joins only once nothing serving it is live: then it is either
// decomposed further or checked against its done-when signal and resolved.
export function frontier<T extends GraphNode>(nodes: T[]): T[] {
  return frontierWithDepths(nodes).ready;
}

export function frontierWithDepths<T extends GraphNode>(nodes: T[]) {
  const depths = deriveDepths(nodes);
  const waits = waitsOn(nodes);
  const roots = nodes.filter(n => !n.answers);
  const onPath = new Set(roots.length === 1 ? selectPath(roots[0], depths, waits) : []);
  const ready = nodes
    // Only a goal waits on more than its blockers, so one test covers both rules.
    .filter(n => Boolean(n.answers) && n.kind !== 'element' && n.status === 'open' && waits.get(n.id)?.length === 0)
    .sort((a, b) => {
      const byPath = Number(onPath.has(b.id)) - Number(onPath.has(a.id));
      if (byPath !== 0) return byPath;
      const byDepth = (depths.get(a.id) ?? 0) - (depths.get(b.id) ?? 0);
      return byDepth !== 0 ? byDepth : compareIds(a.id, b.id);
    });
  return { ready, depths };
}

// The packaging walk: preorder over the provenance tree, children in id
// order. The walk is the reading order and the handoff – it emits every
// node regardless of mode or depth, never filtering on leaf position.
export function walkTree<T extends GraphNode>(nodes: T[]): Array<{ node: T; depth: number }> {
  deriveDepths(nodes); // validates parents exist and the chain is acyclic
  const roots = nodes.filter(n => !n.answers);
  if (nodes.length === 0) return [];
  if (roots.length !== 1) {
    throw new Error(rootCountError(roots.length));
  }
  const children = new Map<string, T[]>();
  for (const node of nodes) {
    if (!node.answers) continue;
    const siblings = children.get(node.answers) ?? [];
    siblings.push(node);
    children.set(node.answers, siblings);
  }
  const out: Array<{ node: T; depth: number }> = [];
  const visit = (node: T, depth: number): void => {
    out.push({ node, depth });
    const kids = (children.get(node.id) ?? []).sort((a, b) => compareIds(a.id, b.id));
    for (const kid of kids) visit(kid, depth + 1);
  };
  visit(roots[0], 0);
  return out;
}
