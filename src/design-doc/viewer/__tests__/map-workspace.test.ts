import { expect, it, vi } from 'vitest';
import { gapText, panelWidths } from '../map-workspace.js';

it('keeps reading space when both drawers are open and restores widths when space returns', () => {
  const preferred = { left: 420, right: 700 };
  const { left, right } = panelWidths(850, true, true, preferred);
  expect(left.width + right.width).toBeLessThanOrEqual(490);
  expect(panelWidths(1200, false, true, preferred).right.width).toBe(700);
  expect(panelWidths(1600, true, true, preferred).left.width).toBe(420);
  expect(panelWidths(375, false, true, preferred).right.width).toBe(343);
});

// The workspace reads the page's embedded data when it loads; this test draws nothing.
vi.mock('../pack.js', () => ({ pack: {} }));

it('shows a gap as a sentence without the ID of the record the drawer already names', () => {
  expect(gapText('D: lay out its tables or objects', 'D')).toBe('Lay out its tables or objects');
  expect(gapText('D: it is marked changed, so say what it does today (before)', 'D')).toBe('It is marked changed, so say what it does today (before)');
  expect(gapText('Answer Q', 'D')).toBe('Answer Q');
});
