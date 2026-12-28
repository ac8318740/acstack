import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { designFromNodes } from '../design-doc/doc.js';
import { readDesignReviewHistories } from '../design-doc/review.js';
import { nodesFromIssues } from './github-issues.js';
import { loadNodes, type GraphNode } from './nodes.js';
import { graph, hash, id, item, type Item } from './records.js';
import { transaction } from './store.js';

const source = z.object({ map: id, repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional() }).strict();
export const preview = z.object({ op: z.literal('preview'), source, items: z.array(item).optional() }).strict();
export const migrate = preview.extend({ op: z.literal('import'), digest: z.string(), confirmed: z.literal(true) });
const query = `query($owner:String!, $repo:String!, $label:String!, $endCursor:String) {
 repository(owner:$owner,name:$repo){issues(first:100,after:$endCursor,labels:[$label]){
 totalCount pageInfo{hasNextPage endCursor} nodes{number title body state stateReason url labels(first:100){totalCount nodes{name}}}}}}`;
const page = z.object({ data: z.object({ repository: z.object({ issues: z.object({ totalCount: z.number().int(),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(z.object({ number: z.number().int().positive(), title: z.string(), body: z.string(), state: z.enum(['OPEN', 'CLOSED']),
    stateReason: z.string().nullable(), url: z.string(), labels: z.object({ totalCount: z.number(), nodes: z.array(z.object({ name: z.string() })) }) }))
}) }) }), errors: z.never().optional() });
export function issuePages(raw: string, map: string, repository: string) {
  const pages = z.array(page).nonempty().parse(JSON.parse(raw)).map(p => p.data.repository.issues);
  const rows = pages.flatMap(p => p.nodes);
  if (pages.some((p, i) => p.totalCount !== rows.length || p.pageInfo.hasNextPage !== (i < pages.length - 1))) throw new Error('Incomplete issue list');
  const issues = rows.map(r => {
    if (r.labels.totalCount !== r.labels.nodes.length || !r.labels.nodes.some(l => l.name === `map:${map}`) ||
      r.url.toLowerCase() !== `https://github.com/${repository}/issues/${r.number}`.toLowerCase()) throw new Error(`Incomplete labels or mismatched identity: ${r.number}`);
    return { ...r, labels: r.labels.nodes };
  });
  const nodes = nodesFromIssues(JSON.stringify(issues), map);
  if (nodes.length !== rows.length) throw new Error('Map header and label disagree');
  return nodes;
}
function issues(repository: string, map: string) {
  const [owner, repo] = repository.split('/');
  const raw = execFileSync('gh', ['api', 'graphql', '--hostname', 'github.com', '--paginate', '--slurp', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `repo=${repo}`, '-f', `label=map:${map}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return issuePages(raw, map, repository);
}
function translate(n: GraphNode, parent?: GraphNode): Item {
  const base = { id: n.id, title: n.title, label: n.label, summary: n.summary, body: n.body?.trim() || undefined, source: n.url ?? n.file };
  const requiredFor = parent && ['goal', 'destination'].includes(parent.kind) ? [parent.id] : undefined;
  if (!parent || n.kind === 'goal') return { ...base, kind: 'outcome', objective: !parent ? true : undefined, requiredFor, start: n.blockedBy };
  if (n.kind === 'decision' || n.status === 'fog') return { ...base, kind: 'question', affects: [parent.id] };
  const home = ['notes', 'element'].includes(parent.kind) ? parent.id : undefined;
  if (n.kind === 'notes') return { ...base, kind: 'design', view: 'overview', home };
  if (n.kind === 'element') return { ...base, kind: 'design', view: 'architecture', home };
  return { ...base, kind: 'task', requiredFor, implements: home ? [home] : undefined, start: n.blockedBy, estimate: n.estimate, check: n.body?.split(/^## Done when\s*$/m)[1]?.trim() || n.title,
    responsibility: n.mode === 'hitl' ? 'Human' : 'Agent', reason: n.mode === 'hitl' ? 'Legacy human check. Confirm the assignment.' : undefined };
}
/** The old design config as typed records: components keep their node IDs, flows, steps, and code entries keep their config IDs. */
function design(map: string, nodes: GraphNode[], items: Item[], warnings: string[]) {
  const { doc } = designFromNodes(map, nodes);
  const byId = new Map(items.map(r => [r.id, r]));
  const skipped = (owner: string, value: Record<string, unknown>, keys: string[]) => {
    const lost = keys.filter(key => { const v = value[key]; return Array.isArray(v) ? v.length : v; });
    if (lost.length) warnings.push(`Not carried over from ${owner}: ${lost.join(', ')}`);
  };
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join('\n\n') || undefined;
  for (const e of doc.items) {
    const r = byId.get(e.id);
    if (r?.kind !== 'design' || r.view !== 'architecture') continue;
    skipped(e.id, e, ['interfaces', 'icon', 'channels', 'mocks']);
    Object.assign(r, { role: e.kind === 'actor' ? 'person' : e.kind === 'service' ? 'application' : e.kind, home: e.parent, change: e.change,
      // The old single location line cannot be split reliably, so the author divides it into platform, technology, and place.
      place: e.location, technology: (e.technology ?? e.tech)?.join(', '), tables: e.tables?.length ? e.tables : undefined, before: e.before?.summary,
      connections: e.relationships.filter(c => c.from === e.id).map(c => ({ to: c.to, label: c.label, both: c.direction === 'bidirectional' || undefined, change: c.change })) });
    if (!r.connections?.length) delete r.connections;
  }
  const page = { kind: 'design' as const, source: 'design config' };
  for (const w of doc.workflows ?? []) {
    items.push({ ...page, id: w.id, title: w.title, summary: w.summary, view: 'flow', example: w.example, change: w.change });
    for (const s of w.steps) {
      skipped(`step ${s.id}`, s, ['parent', 'beforeVia', 'alternatives']);
      items.push({ ...page, id: s.id, title: s.title, summary: s.summary, view: 'step', home: w.id, from: s.from, to: s.to, carries: s.via,
        outcome: s.outcome, exceptions: s.exceptions, after: s.after, body: join(s.mechanism, s.technicalDetails) });
    }
  }
  const entries = new Map(doc.structure?.map(e => [e.id, e]));
  const path = (key: string): string => { const e = entries.get(key); return e ? path(e.parent) + e.name : ''; };
  for (const e of doc.structure ?? []) {
    skipped(`code ${e.id} before`, e.before ?? {}, ['name', 'elements', 'steps']);
    items.push({ ...page, id: e.id, title: e.name, summary: e.summary, view: 'code', home: entries.has(e.parent) ? e.parent : undefined,
      path: path(e.id), change: e.change, before: e.before?.summary, failures: e.failures, references: [...new Set([...e.elements ?? [], ...e.steps ?? []])],
      uses: e.dependencies?.map(d => ({ to: d.target, label: d.label })),
      interfaces: e.interfaces?.map(i => ({ signature: i.signature, existing: i.status === 'existing' || undefined, results: i.results })),
      body: join(e.constraint, e.rationale, e.implementation?.map(line => `- ${line}`).join('\n')) });
  }
}
export function translation(project: string, input: z.infer<typeof preview> | z.infer<typeof migrate>) {
  const { map, repository } = input.source;
  const nodes: GraphNode[] = repository ? issues(repository, map) : loadNodes(project, map);
  const byId = new Map(nodes.map(n => [n.id, n]));
  if (nodes.filter(n => !n.answers).length !== 1 || nodes.some(n => n.answers && !byId.has(n.answers))) throw new Error('Incomplete source hierarchy');
  const warnings = ['Originals and review evidence stay at source. No approval, completion or ownership transfers.',
    'Check every parent, dependency, assignment and acceptance check. Pinned order and legacy rendering stay at source.'];
  let records: unknown = input.items;
  if (!records) {
    const translated = nodes.map(n => translate(n, byId.get(n.answers ?? '')));
    const list = (found: GraphNode[]) => found.map(n => n.id).join(', ');
    const dropped = nodes.filter(n => n.status === 'out-of-scope');
    if (dropped.length) warnings.push(`Out of scope at source, imported as open: ${list(dropped)}. Every source ID must stay, so settle or rewrite each one before work starts.`);
    const unblocked = nodes.filter((n, i) => n.blockedBy.length && !('start' in translated[i]));
    if (unblocked.length) warnings.push(`Dependencies not carried over, because questions and design records cannot wait on other records: ${list(unblocked)}`);
    // An old design that fails its own checks still imports, as untyped pages the author completes.
    try { design(map, nodes, translated, warnings); } catch (error) { warnings.push(`Design fields not carried over: ${error instanceof Error ? error.message : String(error)}`); }
    records = JSON.parse(JSON.stringify(translated));
  }
  const items = z.array(item).parse(records);
  // Flows, steps, and code entries had no node of their own, so only design records may be new.
  const ids = new Set(items.map(r => r.id));
  if (ids.size !== items.length || nodes.some(n => !ids.has(n.id)) || items.some(r => !byId.has(r.id) && r.kind !== 'design')) throw new Error('Preserve all source IDs');
  const reviews = (existsSync(join(project, 'design-reviews', map)) ? [...readDesignReviewHistories(project, map)] : []).map(([file, data]) => ({ file, digest: hash(data) }));
  const claims = nodes.filter(n => n.status === 'claimed').map(n => n.id);
  let invalid;
  try { graph(items); } catch (error) { invalid = String(error); }
  return { digest: hash([input.source, nodes, items, reviews]), count: items.length, nodes, items, reviews, claims, warnings, invalid };
}
export function importMap(project: string, name: string, change: { requestId: string; expected: string; actor: string }, action: z.infer<typeof migrate>) {
  const plan = translation(project, action);
  if (plan.digest !== action.digest) throw new Error('Source or translation changed. Preview again');
  if (plan.claims.length) throw new Error(`Resolve original claims first: ${plan.claims.join(', ')}`);
  if (plan.invalid) throw new Error(plan.invalid);
  return transaction(project, name, { ...change, action }, map => ({ imported: map.items.size, source: action.source, digest: plan.digest }), plan.items);
}
