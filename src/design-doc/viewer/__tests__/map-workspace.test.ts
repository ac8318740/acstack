import { expect, it, vi } from 'vitest';
import { gapText } from '../map-workspace.js';

// The workspace reads the page's embedded data when it loads; this test draws nothing.
vi.mock('../pack.js', () => ({ pack: {} }));

it('shows a gap as a sentence without the ID of the record the drawer already names', () => {
  expect(gapText('D: lay out its tables or objects', 'D')).toBe('Lay out its tables or objects');
  expect(gapText('D: it is marked changed, so say what it does today (before)', 'D')).toBe('It is marked changed, so say what it does today (before)');
  expect(gapText('Answer Q', 'D')).toBe('Answer Q');
});
