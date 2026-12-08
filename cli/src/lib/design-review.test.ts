import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designDocToPack, designFromNodes } from './design-doc.js';
import { loadNodes } from './nodes.js';
import { EXAMPLE_MAP, EXAMPLE_ROOT, exampleDesign } from '../test-project.js';
import { openDesignReview, readDesignReviewHistories, readDesignReviewHistory } from './design-review.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('identifies the exact malformed canonical history without changing its evidence', () => {
  const root = mkdtempSync(join(tmpdir(), 'design-review-'));
  roots.push(root);
  const pack = designDocToPack(exampleDesign());
  const { reviewPath } = openDesignReview(root, pack);
  const malformed = Buffer.from('{"packVersion":');
  writeFileSync(reviewPath, malformed);

  let failure: unknown;
  try { readDesignReviewHistory(root, pack.designDocument!.id, reviewPath); }
  catch (error) { failure = error; }

  expect(readFileSync(reviewPath)).toEqual(malformed);
  expect(failure).toBeInstanceOf(Error);
  if (!(failure instanceof Error)) throw new Error('Expected malformed history to fail');
  expect(failure.message).toContain(reviewPath);
  expect(failure instanceof SyntaxError ? failure : failure.cause).toBeInstanceOf(SyntaxError);
});

it('reads the other revisions while a writer has made a revision directory and not yet its file', () => {
  const root = mkdtempSync(join(tmpdir(), 'design-review-'));
  roots.push(root);
  const pack = designDocToPack(exampleDesign());
  const { reviewPath } = openDesignReview(root, pack);
  mkdirSync(join(reviewPath, '..', '..', '0123456789abcdef'));

  expect([...readDesignReviewHistories(root, pack.designDocument!.id).keys()]).toEqual([reviewPath]);
});

it('still reports a writer lock that nobody frees', () => {
  const root = mkdtempSync(join(tmpdir(), 'design-review-'));
  roots.push(root);
  const pack = designDocToPack(exampleDesign());
  const lock = join(openDesignReview(root, pack).reviewPath, '..', '.writer-lock');
  mkdirSync(lock);

  expect(() => openDesignReview(root, pack)).toThrow(`Another writer holds ${lock}`);
});

it('accepts comments on flow steps, goals, and plan items, and rejects unknown ones', () => {
  const root = mkdtempSync(join(tmpdir(), 'design-review-'));
  roots.push(root);
  const pack = designDocToPack(exampleDesign());
  const review = openDesignReview(root, pack);
  const comment = (type: 'step' | 'task', id: string) => ({ packVersion: pack.packVersion, target: { type, id }, comment: 'Clarify' });
  const saved = review.post({ packVersion: pack.packVersion, revision: 0, annotations: [comment('step', 'review.3.1'), comment('task', '011'), comment('task', '019')] });
  expect(saved.annotations.map(annotation => annotation.target.id)).toEqual(['review.3.1', '011', '019']);
  expect(() => review.post({ packVersion: pack.packVersion, revision: 1, annotations: [comment('step', 'review.9')] })).toThrow('Unknown annotation target: review.9');
  expect(() => review.post({ packVersion: pack.packVersion, revision: 1, annotations: [comment('task', 'review.1')] })).toThrow('Invalid task target: review.1');
});

it('keeps the pack version as work comes and goes, so task comments on settled or new work still save and read', () => {
  const root = mkdtempSync(join(tmpdir(), 'design-review-'));
  roots.push(root);
  const pack = designDocToPack(exampleDesign());
  const review = openDesignReview(root, pack);
  review.post({ packVersion: pack.packVersion, revision: 0, annotations: [{ packVersion: pack.packVersion, target: { type: 'task', id: '019' }, comment: 'Decide soon' }] });
  const nodes = loadNodes(EXAMPLE_ROOT, EXAMPLE_MAP);
  const settled = designDocToPack(designFromNodes(EXAMPLE_MAP, nodes.map(node => node.id === '019' ? { ...node, status: 'resolved' as const } : node)).doc);
  expect(settled.designDocument?.plan?.some(item => item.id === '019')).toBe(false);
  expect(settled.packVersion).toBe(pack.packVersion);
  const reopened = openDesignReview(root, settled);
  expect(reopened.get().annotations.map(annotation => annotation.target.id)).toEqual(['019']);
  // Work added after the page opened can be commented on before the pack knows it.
  const saved = reopened.post({ packVersion: pack.packVersion, revision: 1, annotations: [...reopened.get().annotations, { packVersion: pack.packVersion, target: { type: 'task', id: '099' }, comment: 'Split this' }] });
  expect(saved.annotations.map(annotation => annotation.target.id)).toEqual(['019', '099']);
});
