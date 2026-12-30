import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { z } from 'zod';
import { findProjectRoot } from '../lib/project.js';
import { fail, readStdin } from '../lib/utils.js';
import { renderAlignmentPackHtml } from '../design-doc/pack-renderer.js';
import { createReviewServer, listenForReview, ReviewHttpError } from '../design-doc/review-server.js';
import { id, item, text } from '../maps/records.js';
import { approvalScope, covered, submitReview, reviewAction, reviewState } from '../maps/consent.js';
import { importMap, migrate, preview, translation } from '../maps/migration.js';
import { preserve, ruleValues, transaction, type Snapshot } from '../maps/store.js';
import { blockers, evidenceBasis, brief, constraints, lookup, ready, verified, work, workAction } from '../maps/work.js';

const query = z.object({ op: z.enum(['ready', 'read', 'brief', 'status', 'check']), id: text.optional() }).strict();
const batch = z.object({ op: z.enum(['create', 'edit']), items: z.array(item).nonempty() }).strict();
const compare = z.object({ op: z.literal('compare'), peer: id }).strict();
const coordinate = z.object({ op: z.enum(['link', 'unlink']), peer: id, rule: id, confirmed: z.literal(true), values: z.array(text) }).strict();
function overlap(map: Snapshot, peer: string) {
  const own = ruleValues(map);
  return Object.entries(map.peers[peer]).filter(([key]) => own[key]).map(([rule, values]) => ({ rule, local: own[rule], values }));
}
const completion = z.discriminatedUnion('status', [
  z.object({ op: z.literal('close'), status: z.literal('achieved'), confirmed: z.literal(true), summary: text, revision: text, artifacts: z.array(text).nonempty() }).strict(),
  z.object({ op: z.literal('close'), status: z.literal('abandoned'), confirmed: z.literal(true), summary: text }).strict(),
]);
const prove = z.object({ op: z.literal('prove'), id, revision: text, evidence: text }).strict();
function finish(project: string, map: Snapshot, action: z.infer<typeof completion> | z.infer<typeof prove>) {
  if (action.op === 'prove') {
    const r = lookup(map, action.id);
    if (r.kind !== 'outcome' || constraints(map, r).conflicts.length) throw Error('Expected an outcome without conflicts');
    map.state.results[r.id] = { revision: action.revision, evidence: action.evidence, basis: evidenceBasis(map, r) };
    if (!verified(map, r.id, action.revision)) throw Error(`Unverified children of ${r.id} at ${action.revision}`);
    return { verified: r.id };
  }
  if (Object.keys(map.state.claims).length) throw Error('Resolve active claims first');
  if (action.status === 'achieved') {
    if (!verified(map, map.root, action.revision)) throw Error(`Unverified objective at ${action.revision}`);
    for (const r of map.items.values()) {
      const blockers = reviewState(map, r).blockers;
      if (blockers.length) throw Error(blockers.join('; '));
    }
  }
  return preserve(project, map, action.status, action);
}
const request = z.object({ requestId: id, expected: text, actor: text,
  action: z.union([reviewAction, workAction, batch, migrate, coordinate, completion, prove, z.literal('accept-edits')]) }).strict();

export function execute(project: string, name: string, input: unknown) {
  if (input && typeof input === 'object' && 'op' in input && input.op === 'preview') return translation(project, preview.parse(input));
  const check = compare.safeParse(input);
  if (check.success) return transaction(project, name, null, map => ({ revision: map.revision, overlap: overlap(map, check.data.peer) }), undefined, check.data.peer);
  const q = query.safeParse(input);
  if (q.success) return transaction(project, name, null, map => {
    const { op, id: key } = q.data;
    if (op === 'check') return { revision: map.revision, gaps: [...map.items.values()].flatMap(r => reviewState(map, r).gaps) };
    const record = lookup(map, key ?? map.root);
    const data = op === 'ready' ? ready(map, key) : op === 'brief' ? brief(map, record.id) : {
      item: record, covered: Boolean(covered(map, record)), ...reviewState(map, record), backlinks: map.backlinks.get(record.id), claim: map.state.claims[record.id], review: map.state.reviews[record.id],
      verified: verified(map, record.id), result: map.state.results[record.id], closed: map.state.closed,
    };
    return { revision: map.revision, external: map.external, ...data };
  });
  const change = request.parse(input);
  const action = change.action;
  if (action !== 'accept-edits' && action.op === 'import') return importMap(project, name, change, action);
  if (reviewAction.safeParse(action).success) return submitReview(project, name, change);
  return transaction(project, name, change, map => {
    if (action === 'accept-edits') return { accepted: map.external };
    if (action.op === 'prove' || action.op === 'close') return finish(project, map, action);
    if ('peer' in action) {
      const { peer, rule, values } = action;
      const index = map.agreements.findIndex(a => a.rule === rule && [a.left, a.right].includes(name) && [a.left, a.right].includes(peer));
      if (action.op === 'link') {
        if (index >= 0 || !values.length || JSON.stringify(overlap(map, peer).find(v => v.rule === rule)?.values) !== JSON.stringify(values)) throw new Error('Compare the current shared rule first');
        map.agreements.push({ left: name, right: peer, rule });
      } else {
        if (index < 0) throw new Error('Missing agreement');
        map.agreements.splice(index, 1);
      }
      return { peer, rule, linked: action.op === 'link' };
    }
    if ('items' in action) {
      const keys = action.items.map(r => r.id);
      if (new Set(keys).size !== keys.length) throw new Error('Duplicate item');
      for (const r of action.items) {
        const old = map.items.get(r.id);
        if (old && old.kind !== r.kind) throw new Error(`Cannot change kind of ${r.id}`);
        if (old?.kind === 'task' && r.kind === 'task' && (old.responsibility ?? 'Agent') !== (r.responsibility ?? 'Agent')) throw Error('Use assign to change responsibility');
        map.items.set(r.id, r);
      }
      return { changed: keys };
    }
    return work(map, change.actor, workAction.parse(action));
  }, action !== 'accept-edits' && action.op === 'create' ? action.items : undefined, action !== 'accept-edits' && 'peer' in action ? action.peer : undefined);
}

// Every field that points at another record, with the words that read down the Map from the record drawn above. A connection or a use carries its own label.
const linkFields = { start: 'Starts after', finish: 'Finishes after', references: 'Refers to', implements: 'Implements',
  affects: 'Affects', after: 'Comes before', coveredBy: 'Covered by', home: 'Contains', from: 'Goes from', to: 'Goes to', connections: '', uses: '' };
// These fields name the record drawn above: a part names its whole, and a step names the step before it.
const namesAbove = new Set(['home', 'after']);
// The links that place a record on the Map: what the work needs, waits for, and builds, and the whole each part belongs to.
// The other links describe the design itself, which its own pages draw.
const placing = new Set(['requiredFor', 'start', 'finish', 'affects', 'implements', 'home']);

export function workspace(project: string, name: string, params: URLSearchParams) {
  return transaction(project, name, null, map => {
    const memo = new Map<string, boolean>();
    const show = <R extends z.infer<typeof item>>(r: R) => ({ record: r, ...reviewState(map, r), review: map.state.reviews[r.id],
      covered: Boolean(covered(map, r)), owner: map.state.claims[r.id]?.holder, result: map.state.results[r.id],
      verified: verified(map, r.id, undefined, memo), conflicts: constraints(map, r).conflicts,
      // What the task cannot start before, by the rule that take and ready apply.
      waits: r.kind === 'task' ? blockers(map, r).map(b => b.id) : [] });
    const all = [...map.items.values()];
    const tasks = all.filter(r => r.kind === 'task');
    const pending = tasks.filter(r => !verified(map, r.id, undefined, memo));
    const hours = tasks.reduce((sum, r) => sum + (r.estimate ?? 0), 0);
    const effort = hours && tasks.every(r => r.estimate) ? Math.round(100 * pending.reduce((sum, r) => sum + (r.estimate ?? 0), 0) / hours) : null;
    const tab = params.get('tab');
    const views = [...new Set(all.flatMap(r => r.kind === 'design' && (!r.home || r.view === 'mock') ? [r.view] : []))];
    const design = views.length > 0;
    const selected = map.items.get(params.get('id') ?? map.root);
    if (!selected) throw Error('Unknown item');
    const outcomes = all.filter(r => r.kind === 'outcome');
    const humanTask = (r: z.infer<typeof item>) => r.kind === 'task' && r.responsibility === 'Human' && !memo.get(r.id);
    const view = params.get('view');
    const matches = all.filter(r => {
      if (tab === 'item' || tab === 'map') return false;
      if (tab === 'plan') return r.kind === 'task';
      if (tab === 'design') return r.kind === 'design' && (r.view === (view ?? 'overview') || (view === 'flow' && r.view === 'step'));
      if (tab === 'needs' && view === 'decisions') return r.kind === 'question';
      // The approval picker offers individual records. Needs you lists only actual blockers (issues below) and Plan tasks.
      if (tab === 'needs' && view === 'records') return !reviewState(map, r).approved && !covered(map, r);
      if (tab === 'needs') return (!view || view === 'checks') && humanTask(r);
      return true;
    });
    const offset = z.coerce.number().int().nonnegative().parse(params.get('offset') ?? 0);
    const items = matches.slice(offset, offset + 100).map(show);
    const related = tab === 'item' ? [...new Set([
      ...map.backlinks.get(selected.id) ?? [], ...selected.references ?? [],
      ...selected.kind === 'task' ? selected.implements ?? [] : [],
      ...selected.kind === 'design' && selected.home ? [selected.home] : [],
      ...selected.kind === 'question' ? selected.affects ?? [] : [],
      ...map.waits.get(selected.id) ?? [],
    ])] : [];
    const links = new Set(tab === 'item' ? related.slice(offset, offset + 100) : items.flatMap(({ record, waits }) =>
      record.kind === 'task' ? [...waits, ...record.start ?? [], ...record.finish ?? []] :
        record.kind === 'question' ? [...record.references ?? [], ...record.affects ?? []] : []));
    // A Design page draws all of its records, whichever one is selected, and names records from the other pages.
    const figure = tab === 'design' || (tab === 'item' && selected.kind === 'design') ? all.flatMap(r => r.kind === 'design' ? [show(r)] : []) : [];
    const decisions = all.filter(r => r.kind === 'question' && !verified(map, r.id, undefined, memo)).map(({ id, title }) => ({ id, title }));
    // Approval includes nested design records, even when their page is not on screen.
    const scope = approvalScope(map, [selected.id]);
    const issues = new Map<string, { id: string; title: string; op: 'answer' | 'choose' | 'resolve' | 'gap'; local: boolean }>();
    let approvedAll = true, approvedScope = true;
    for (const record of all) {
      const { actions, gaps, approved } = reviewState(map, record);
      if (!approved) { approvedAll = false; if (scope.has(record.id)) approvedScope = false; }
      for (const { id, op } of [...actions, ...(gaps.length ? [{ id: record.id, op: 'gap' as const }] : [])]) {
        const key = `${op}:${id}`;
        if (!issues.has(key) || scope.has(record.id)) issues.set(key, { id, op, title: lookup(map, id).title, local: scope.has(record.id) });
      }
    }
    // The Map page: every record and every link, each link from the record above to the record below.
    // A link is `drawn` when it places a record; the rest are listed with the record.
    // What an outcome needs includes the records that name no outcome and so belong to the objective.
    // shortcut: sends and draws all records at once, page it when maps pass a few hundred records.
    let atlas;
    if (tab === 'map') {
      const edges = [...[...map.children].flatMap(([from, needs]) => needs.map(to => ({ from, to, label: 'Needs', field: 'requiredFor' }))),
        ...all.flatMap(r => Object.entries(linkFields).flatMap(([field, label]) => [(r as Record<string, unknown>)[field] ?? []].flat()
          .map(named => typeof named === 'string' ? { to: named, label } : named as { to: string; label: string })
          .map(({ to, label }) => namesAbove.has(field) ? { from: to, to: r.id, label, field } : { from: r.id, to, label, field })))]
        .map(edge => ({ ...edge, drawn: placing.has(edge.field) }));
      // Work traces up to the objective through what each outcome needs, and the viewer hangs design records from their Design pages.
      // That leaves a question no task waits for, which the objective raises.
      const placed = new Set(edges.flatMap(edge => edge.drawn ? [edge.to] : []));
      for (const r of all) if (r.kind === 'question' && !placed.has(r.id)) edges.push({ from: map.root, to: r.id, label: 'Raises', field: 'objective', drawn: true });
      // Each record's state in a word, and the status the Map fills its card with.
      const state = (r: typeof all[number]): ['todo' | 'in-progress' | 'done' | 'blocked', string] =>
        r.kind === 'design' ? reviewState(map, r).approved ? ['done', 'Approved'] : ['todo', 'Awaiting review']
          : verified(map, r.id, undefined, memo) ? ['done', r.kind === 'question' ? 'Answered' : 'Done']
            : r.kind === 'question' ? ['blocked', 'Open']
              : r.kind === 'task' && map.state.claims[r.id] ? ['in-progress', 'In progress']
                : r.kind === 'task' && blockers(map, r).length ? ['blocked', 'Waiting'] : ['todo', 'To do'];
      atlas = { nodes: all.map(r => { const [status, label] = state(r); return { id: r.id, title: r.title, type: r.kind === 'design' ? r.view : r.kind, status, state: label }; }), edges };
    }
    // Every record with comments, so the drawer can list them across the map.
    const threads = all.flatMap(r => { const comments = map.state.reviews[r.id]?.comments; return comments?.length ? [{ id: r.id, title: r.title, comments }] : []; });
    const questions = (map.questions.get(selected.id) ?? []).map(id => show(lookup(map, id)));
    if (tab === 'map' && selected.kind === 'question') questions.unshift(show(selected));
    return { name, design, views, figure, decisions, questions, atlas, threads, issues: [...issues.values()], approvedAll, approvedScope,
      preview: tab === 'item' ? map.previews.get(selected.id) : undefined, revision: map.revision, external: map.external, closed: map.state.closed, selected: show(selected),
      outcomes: outcomes.length, proven: outcomes.filter(r => verified(map, r.id, undefined, memo)).length,
      objective: lookup(map, map.root), total: tasks.length, done: tasks.length - pending.length, effort, count: tab === 'item' ? related.length : matches.length, items,
      remainingHours: pending.every(r => r.estimate) ? pending.reduce((sum, r) => sum + r.estimate!, 0) : null,
      outcomeSummary: tab === 'plan' ? outcomes.slice(0, 10).map(r => ({ id: r.id, title: r.title, verified: memo.get(r.id) })) : [],
      links: [...links].map(key => {
        const target = lookup(map, key);
        return { id: key, title: target.title, mock: target.kind === 'design' && target.view === 'mock', done: verified(map, key, undefined, memo), approved: reviewState(map, target).approved };
      }) };
  });
}

export function mapServer(project: string, name: string, html = renderAlignmentPackHtml({ workspace: 'maps', source: { map: { id: name } } })) {
  return createReviewServer({ html,
    get: params => {
      // The server hides unexpected errors, and a reader needs the reason a map cannot be read (e.g., an outside edit to reconcile).
      try {
        return params.get('tab') === 'palette'
          ? transaction(project, name, null, map => [...map.items.values()].map(({ id, title, kind }) => ({ id, title, kind })))
          : workspace(project, name, params);
      } catch (error) { throw new ReviewHttpError(400, (error as Error).message); }
    },
    post: body => submitReview(project, name, body),
  });
}

export function register(program: Command) {
  program.command('maps <name>').description('Read ready work or apply one checked map request (JSON)')
    .option('--input <file>', 'JSON file or - for stdin; defaults to ready work')
    .option('--review', 'Serve a private review page on a free loopback port')
    .action(async (name: string, { input, review }: { input?: string; review?: boolean }) => {
      try {
        const project = findProjectRoot();
        if (!project) throw new Error('Run project setup first');
        if (review) {
          if (input) throw Error('Choose --review or --input');
          transaction(project, name, null, () => undefined);
          await listenForReview(mapServer(project, name), 0, name);
          return;
        }
        const payload: unknown = input ? JSON.parse(input === '-' ? readStdin('Pipe a JSON request into stdin') : readFileSync(input, 'utf8')) : { op: 'ready' };
        console.log(JSON.stringify(execute(project, name, payload)));
      } catch (error) { fail(JSON.stringify({ error: (error as Error).message })); }
    });
}
