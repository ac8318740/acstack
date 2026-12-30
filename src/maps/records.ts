import { createHash } from 'node:crypto';
import { z } from 'zod';

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/).refine(value => !(value in Object.prototype));
export const text = z.string().min(1).refine(value => !!value.trim());
const links = z.array(id).refine(ids => new Set(ids).size === ids.length, 'Duplicate link').optional();
const responsibility = z.enum(['Agent', 'Human']).optional();
const base = z.object({
  id, title: text, label: text.optional(), body: text.optional(), summary: text.optional(),
  rules: z.record(id, text).optional(), references: links, source: text.optional(),
}).strict();
const work = base.extend({ requiredFor: links, start: links, finish: links });
const change = z.enum(['added', 'changed', 'removed']).optional();
// Every page's fields are optional so a draft saves; designGaps lists what approval still needs.
const page = base.extend({ kind: z.literal('design'), ui: z.boolean().optional(), home: id.optional(), variants: z.array(text).min(2).optional(), change, before: text.optional() });
const design = z.discriminatedUnion('view', [
  page.extend({ view: z.literal('overview') }),
  page.extend({ view: z.literal('mock'), path: text.optional() }),
  page.extend({ view: z.literal('flow'), example: text.optional() }),
  page.extend({ view: z.literal('step'), from: id.optional(), to: id.optional(), carries: text.optional(), outcome: text.optional(),
    exceptions: text.optional(), after: links }),
  page.extend({ view: z.literal('architecture'), role: z.enum(['person', 'application', 'component', 'store', 'external-system']).optional(),
    platform: text.optional(), technology: text.optional(), place: text.optional(),
    tables: z.array(z.object({ name: text, summary: text.optional(), columns: z.array(z.object({ name: text, type: text,
      key: z.literal('primary').optional(), nullable: z.boolean().optional(), references: text.optional(), notes: text.optional() }).strict()).min(1) }).strict()).optional(),
    objects: z.array(z.object({ path: text, format: text, holds: text }).strict()).optional(),
    // Declared once, on the component that acts: this component, label, target.
    connections: z.array(z.object({ to: id, label: text, both: z.literal(true).optional(), change }).strict()).optional() }),
  page.extend({ view: z.literal('code'), path: text.optional(), failures: text.optional(),
    interfaces: z.array(z.object({ signature: text, existing: z.literal(true).optional(),
      results: z.array(z.object({ result: text, when: text }).strict()).optional() }).strict()).optional(),
    uses: z.array(z.object({ to: id, label: text }).strict()).optional() }),
]);
const other = z.discriminatedUnion('kind', [
  work.extend({ kind: z.literal('outcome'), objective: z.literal(true).optional(), check: text.optional() }),
  work.extend({ kind: z.literal('task'), check: text, responsibility, reason: text.optional(), implements: links,
    estimate: z.number().positive().finite().optional(), coveredBy: id.optional() }),
  base.extend({ kind: z.literal('question'), affects: links, responsibility, investigation: text.optional() }),
]);
export type Item = z.infer<typeof other> | z.infer<typeof design>;
// Choose the schema by kind, then page, so an error names the one wrong field.
export const item: z.ZodType<Item, z.ZodTypeDef, unknown> = z.unknown().transform((value, context) => {
  const result = (value && typeof value === 'object' && 'kind' in value && value.kind === 'design' ? design : other).safeParse(value);
  if (result.success) return result.data;
  for (const issue of result.error.issues) context.addIssue(issue);
  return z.NEVER;
});
export type Graph = ReturnType<typeof graph>;
/** What a design record still lacks before a reviewer can judge it; each entry starts with the record's ID. Empty for other kinds. */
export function designGaps(map: Pick<Graph, 'items' | 'backlinks'>, r: Item): string[] {
  if (r.kind !== 'design') return [];
  const gaps: string[] = [];
  const need = (ok: unknown, message: string) => { if (!ok) gaps.push(`${r.id}: ${message}`); };
  const design = (key?: string) => { const found = key ? map.items.get(key) : undefined; return found?.kind === 'design' ? found : undefined; };
  const users = (map.backlinks.get(r.id) ?? []).flatMap(key => design(key) ?? []);
  const parts = users.filter(u => u.home === r.id && u.view !== 'mock');
  const inside = (child: string, ancestor: string) => { for (let at = design(child)?.home; at; at = design(at)?.home) if (at === ancestor) return true; return false; };
  // A change the design promises needs work that makes it: a task that names this record, not one that names its whole or a part.
  const built = (map.backlinks.get(r.id) ?? []).some(key => { const task = map.items.get(key); return task?.kind === 'task' && task.implements?.includes(r.id); });
  need(!r.change || built, `it is marked ${r.change}, but no task in the Plan makes this change, so name it in the task that does (implements on that task)`);
  if (r.change === 'removed') return gaps;
  need(r.change !== 'changed' || r.before, 'it is marked changed, so say what it does today (before)');
  if (r.view === 'flow') {
    need(parts.length > 1, 'add at least two steps');
    need(parts.some(s => s.view === 'step' && s.exceptions), 'say what happens when a step fails (exceptions on that step)');
  } else if (r.view === 'step') {
    const from = design(r.from), to = design(r.to);
    need(from && to, 'name the components it goes from and to');
    need(r.outcome, 'state the outcome');
    const joins = (a: typeof from, b: typeof to) => a?.view === 'architecture' && b && a.connections?.some(c => c.to === b.id);
    if (from && to && from !== to) need(joins(from, to) || joins(to, from), `add a connection between ${from.id} and ${to.id}, or name the components that do connect`);
  } else if (r.view === 'architecture') {
    need(r.role, 'choose a role');
    need(parts.length || r.connections?.length || users.some(u => u.view === 'architecture' && u.connections?.some(c => c.to === r.id)), 'connect it to another component');
    for (const c of r.connections ?? []) need(!inside(r.id, c.to) && !inside(c.to, r.id), `remove the connection to ${c.to}; nesting already shows it`);
    if (r.role === 'store') {
      need(r.platform && r.technology && r.place, 'name its platform, technology, and place (e.g., Supabase, Postgres, schema public)');
      need(r.tables?.length || r.objects?.length, 'lay out its tables or objects');
    } else if (r.role === 'application') need(r.platform && r.technology, 'name the platform and technology it runs on');
    else if (r.role === 'external-system') need(r.platform, 'name who provides it (platform)');
  } else if (r.view === 'code') {
    need(r.path, 'give its path');
    need(parts.length || r.references?.some(key => ['architecture', 'step'].includes(design(key)?.view ?? '')), 'link it to a component or step (references)');
  }
  return gaps;
}
export function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function acyclic(edges: Map<string, string[]>) {
  const done = new Set<string>();
  const path = new Set<string>();
  for (const root of edges.keys()) {
    const stack = [root];
    while (stack.length) {
      const current = stack.at(-1)!;
      if (path.has(current)) {
        path.delete(current);
        done.add(current);
        stack.pop();
      } else if (done.has(current)) stack.pop();
      else {
        path.add(current);
        for (const next of edges.get(current) ?? []) {
          if (path.has(next)) throw Error(`Cycle: ${[...path].slice([...path].indexOf(next)).concat(next).join(' -> ')}`);
          stack.push(next);
        }
      }
    }
  }
}

export function graph(input: unknown) {
  const items = new Map<string, Item>();
  for (const record of z.array(item).parse(input)) {
    if (items.has(record.id)) throw Error(`Duplicate ID ${record.id}`);
    items.set(record.id, record);
  }
  const roots = [...items.values()].filter(r => r.kind === 'outcome' && r.objective);
  if (roots.length !== 1) throw Error('Expected one objective');
  const root = roots[0].id;
  const children = new Map<string, string[]>();
  const backlinks = new Map<string, string[]>();
  const waits = new Map<string, string[]>();
  const homes = new Map<string, string[]>();
  const questions = new Map<string, string[]>();
  const order = new Map<string, string[]>();
  function add(index: Map<string, string[]>, key: string, value: string) {
    const list = index.get(key);
    if (list) list.push(value);
    else index.set(key, [value]);
  }
  const columns = new Set([...items.values()].flatMap(r => r.kind === 'design' && r.view === 'architecture' ? r.tables ?? [] : [])
    .flatMap(table => table.columns.map(column => `${table.name}.${column.name}`)));
  for (const r of items.values()) {
    const seen = new Set<string>();
    function link(field: string, target: string, allowed: Item['kind'][] = []) {
      const other = items.get(target);
      if (!other || (allowed.length && !allowed.includes(other.kind))) throw Error(`${r.id}.${field}: invalid target ${target}`);
      if (!seen.has(target)) add(backlinks, target, r.id);
      seen.add(target);
      return other;
    }
    for (const ref of r.references ?? []) link('references', ref, ['design']);
    if (r.kind === 'design') {
      if (r.home) {
        const parent = link('home', r.home, ['design']);
        if (r.view === 'step' && !(parent.kind === 'design' && parent.view === 'flow')) throw Error(`${r.id}: expected flow`);
        add(homes, r.id, r.home);
      } else if (r.view === 'step') throw Error(`${r.id}: missing flow`);
      const part = (field: string, target: string, view: string) => {
        const found = link(field, target, ['design']);
        if (target === r.id || found.kind !== 'design' || found.view !== view) throw Error(`${r.id}.${field}: ${target} is not another ${view} record`);
        return found;
      };
      if (r.view === 'step') {
        for (const field of ['from', 'to'] as const) if (r[field]) part(field, r[field], 'architecture');
        for (const target of r.after ?? []) {
          if (part('after', target, 'step').home !== r.home) throw Error(`${r.id}.after: ${target} is in another flow`);
          add(order, r.id, target);
        }
      } else if (r.view === 'architecture') {
        for (const c of r.connections ?? []) part('connections', c.to, 'architecture');
        for (const table of r.tables ?? []) for (const c of table.columns) {
          if (c.references && !columns.has(c.references)) throw Error(`${r.id}.tables: ${table.name}.${c.name} references missing column ${c.references}`);
        }
      } else if (r.view === 'code') for (const use of r.uses ?? []) part('uses', use.to, 'code');
    } else if (r.kind === 'question') {
      for (const target of r.affects ?? []) {
        link('affects', target, ['design', 'task', 'outcome']);
        add(questions, target, r.id);
      }
    } else {
      if (r.kind === 'task') {
        if (r.responsibility === 'Human' && !r.reason) throw Error(`${r.id}: explain why a human is needed`);
        for (const target of r.implements ?? []) link('implements', target, ['design']);
        if (r.coveredBy) link('coveredBy', r.coveredBy, ['design', 'outcome']);
      }
      if (r.id === root && r.requiredFor?.length) throw Error('Objective cannot have a parent');
      for (const parent of r.requiredFor?.length ? r.requiredFor : r.id === root ? [] : [root]) {
        link('requiredFor', parent, ['outcome']);
        add(children, parent, r.id);
        add(waits, parent, r.id);
      }
      for (const field of ['start', 'finish'] as const) for (const target of r[field] ?? []) {
        link(field, target, ['outcome', 'task', 'question']);
        add(waits, r.id, target);
      }
    }
  }
  acyclic(waits);
  acyclic(homes);
  acyclic(order);
  return { items, root, children, backlinks, waits, questions };
}
