import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designDocToPack } from './design-doc.js';
import { exampleDesign } from '../example-design.js';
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
