import { expect, it, vi } from 'vitest';
import { highlightOffsets, revealHighlights } from '../markdown-highlights.js';

it('opens every enclosing disclosure and scrolls only the first highlighted passage', () => {
  const container = { tagName: 'DIALOG', open: true, parentElement: null, querySelectorAll: vi.fn() };
  const outer = { tagName: 'DETAILS', open: false, parentElement: container };
  const section = { tagName: 'DIV', parentElement: outer };
  const inner = { tagName: 'DETAILS', open: false, parentElement: section };
  const first = { parentElement: inner, scrollIntoView: vi.fn() };
  const second = { parentElement: outer, scrollIntoView: vi.fn() };
  container.querySelectorAll.mockReturnValue([first, second]);
  expect(revealHighlights(container as unknown as HTMLElement)).toBe(true);
  expect(outer.open).toBe(true);
  expect(inner.open).toBe(true);
  expect(section).not.toHaveProperty('open');
  expect(first.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'center' });
  expect(second.scrollIntoView).not.toHaveBeenCalled();
});

it('reports ranges with no rendered text instead of inventing a nearby highlight', () => {
  const container = { querySelectorAll: () => [] };
  expect(revealHighlights(container as unknown as HTMLElement)).toBe(false);
});

it('maps one-based exclusive ranges through CRLF, tabs, and Unicode without normalizing the source', () => {
  expect(highlightOffsets('A\r\n😀\tB\r\n', { start: { line: 2, column: 1 }, end: { line: 2, column: 3 } })).toEqual([3, 5]);
  expect(highlightOffsets('first\nsecond', { start: { line: 1, column: 3 }, end: { line: 2, column: 4 } })).toEqual([2, 9]);
});

it('rejects out-of-bounds, reversed, empty, noninteger, and split-surrogate positions', () => {
  const source = 'A\n😀 B';
  for (const range of [
    { start: { line: 0, column: 1 }, end: { line: 1, column: 2 } },
    { start: { line: 1, column: 0 }, end: { line: 1, column: 2 } },
    { start: { line: 1, column: 1 }, end: { line: 3, column: 1 } },
    { start: { line: 1, column: 1 }, end: { line: 1, column: 3 } },
    { start: { line: 2, column: 2 }, end: { line: 2, column: 3 } },
    { start: { line: 2, column: 1 }, end: { line: 2, column: 2 } },
    { start: { line: 1.5, column: 1 }, end: { line: 2, column: 3 } },
    { start: { line: 2, column: 3 }, end: { line: 1, column: 1 } },
    { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
  ]) expect(() => highlightOffsets(source, range)).toThrow(/Highlight/);
});
