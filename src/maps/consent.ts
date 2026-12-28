import { z } from 'zod';
import { designGaps, hash, id, text, type Item } from './records.js';
import { transaction, type Review, type Snapshot } from './store.js';
import { evidenceBasis, brief, lookup, verified } from './work.js';

const target = z.object({ id }).strict();
export const reviewAction = z.discriminatedUnion('op', [
  target.extend({ op: z.literal('comment'), text }),
  target.extend({ op: z.literal('resolve'), index: z.number().int().nonnegative(), disposition: text }),
  target.extend({ op: z.literal('answer'), answer: text }),
  target.extend({ op: z.literal('choose'), variant: text }),
  target.extend({ op: z.literal('assign'), responsibility: z.enum(['Agent', 'Human']), reason: text }),
  target.extend({ op: z.literal('confirm'), evidence: text, revision: text, explicit: z.literal(true) }),
  z.object({ op: z.literal('approve'), selection: z.union([z.literal('all'), z.array(id).nonempty()]), explicit: z.literal(true),
    answers: z.record(id, text).optional() }).strict(),
]);

export function reviewState(map: Snapshot, r: Item) {
  const review = map.state.reviews[r.id];
  const blockers: string[] = [];
  const related = [...map.questions.get(r.id) ?? []];
  if (r.kind === 'question') related.push(r.id);
  for (const key of related) {
    const question = map.state.reviews[key];
    if (!verified(map, key)) blockers.push(`Answer ${key}`);
    if (key !== r.id && question?.comments.some(c => !c.disposition)) blockers.push(`Resolve feedback on ${key}`);
  }
  if (r.kind === 'design' && r.variants && !r.variants.includes(review?.variant ?? '')) blockers.push(`Choose a variant for ${r.id}`);
  if (review?.comments.some(c => !c.disposition)) blockers.push(`Resolve feedback on ${r.id}`);
  const version = hash([r, review?.variant, review?.comments ?? [], related.map(key => [map.items.get(key), map.state.reviews[key]?.answers])]);
  // Gaps stop approval only; an imported design with gaps can still be worked and closed.
  const gaps = designGaps(map, r);
  return { version, blockers, gaps, approved: !blockers.length && !gaps.length && review?.approval === version };
}
export function covered(map: Snapshot, r: Item) {
  return r.kind === 'task' && map.state.versions[r.id] === hash(r) && r.coveredBy && r.reason && map.state.reviews[r.id]?.approval === undefined &&
    reviewState(map, lookup(map, r.coveredBy)).approved && !reviewState(map, r).blockers.length;
}
export function submitReview(project: string, name: string, input: unknown) {
  const change = z.object({ actor: text, expected: text, requestId: id, action: reviewAction }).strict().parse(input);
  return transaction(project, name, change, map => review(map, change.actor, change.action));
}

function review(map: Snapshot, actor: string, action: z.infer<typeof reviewAction>) {
  const entry = (key: string): Review => map.state.reviews[key] ??= { answers: [], comments: [] };
  if (action.op === 'approve') {
    const selection = new Set(action.selection === 'all' ? map.items.keys() : action.selection);
    for (const key of selection) {
      lookup(map, key);
      for (const ref of map.backlinks.get(key) ?? []) {
        const child = lookup(map, ref);
        if (child.kind === 'design' && child.home === key) selection.add(ref);
      }
    }
    for (const [key, value] of Object.entries(action.answers ?? {})) {
      const q = lookup(map, key);
      if (q.kind !== 'question' || (!selection.has(key) && !q.affects?.some(k => selection.has(k))) || verified(map, key)) throw new Error(`Not a missing answer for this selection: ${key}`);
      entry(key).answers.push(value);
      entry(key).answerVersion = hash(q);
    }
    const versions = [...selection].map(key => ({ key, ...reviewState(map, lookup(map, key)) }));
    const blocked = versions.flatMap(v => [...v.blockers, ...v.gaps]);
    if (blocked.length) throw new Error([...new Set(blocked)].join('; '));
    for (const { key, version } of versions) Object.assign(entry(key), { approval: version, actor });
    return { approved: [...selection] };
  }
  const r = lookup(map, action.id);
  const data = entry(r.id);
  switch (action.op) {
    case 'comment': data.comments.push({ text: action.text }); break;
    case 'resolve': {
      const comment = data.comments[action.index];
      if (!comment || comment.disposition) throw new Error('Missing or resolved comment');
      comment.disposition = action.disposition;
      break;
    }
    case 'choose':
      if (r.kind !== 'design' || !r.variants?.includes(action.variant)) throw new Error('Invalid variant');
      data.variant = action.variant;
      break;
    case 'answer':
      if (r.kind !== 'question') throw new Error('Expected question');
      data.answers.push(action.answer);
      data.answerVersion = hash(r);
      break;
    case 'assign':
      if (r.kind !== 'task' || map.state.claims[r.id]) throw new Error('Expected unclaimed task');
      r.responsibility = action.responsibility;
      r.reason = action.reason;
      break;
    case 'confirm': {
      if (r.kind !== 'task' || r.responsibility !== 'Human' || map.state.claims[r.id]) throw new Error('Human check unavailable or blocked');
      const context = brief(map, r.id);
      if (context.conflicts.length || context.finishBlockers.length) throw Error('Human check blocked');
      map.state.results[r.id] = { evidence: action.evidence, revision: action.revision, basis: evidenceBasis(map, r) };
      break;
    }
  }
  return { changed: [r.id] };
}
