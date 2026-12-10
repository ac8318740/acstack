import { expect, it } from 'vitest';
import { commentPosition } from '../comment-position.js';

const body = { left: 0, right: 1000, top: 48, bottom: 900 };
const viewport = { width: 1000, height: 900 };
const size = { width: 320, height: 250 };
const anchor = { left: 600, right: 700, top: 200, bottom: 220 };

it.each([
  { left: 500, right: 580, top: 300, bottom: 320 },
  { left: 20, right: 80, top: 300, bottom: 320 },
  { left: 300, right: 800, top: 300, bottom: 320 },
])('avoids the selection when there is room: %j', selection => {
  const position = commentPosition(selection, body, size, viewport);
  expect(position.left >= selection.right + 8 || position.left + size.width <= selection.left - 8 || position.top >= selection.bottom + 8 || position.top + size.height <= selection.top - 8).toBe(true);
  expect(position.left).toBeGreaterThanOrEqual(8);
  expect(position.left + size.width).toBeLessThanOrEqual(992);
});

it('constrains oversized content to the bounds', () => {
  const position = commentPosition(anchor, { left: 0, right: 300, top: 120, bottom: 450 }, { width: 320, height: 600 }, { width: 300, height: 800 });
  expect(position.maxWidth).toBe(284);
  expect(position.left).toBe(8);
  expect(position.top).toBe(128);
  expect(position.maxHeight).toBe(314);
});

it('caps long popovers while allowing short ones to use their natural height', () => {
  const long = commentPosition(anchor, body, { width: 320, height: 1200 }, viewport);
  expect(long.maxHeight).toBe(480);
  expect(long.top).toBeGreaterThanOrEqual(body.top + 8);
  const short = commentPosition(anchor, body, size, viewport);
  expect(short.top + size.height / 2).toBe((anchor.top + anchor.bottom) / 2);
});

it('clamps actual popover height at the bottom of the visible viewport', () => {
  const position = commentPosition({ ...anchor, top: 890, bottom: 920 }, body, { width: 320, height: 400 }, { width: 1000, height: 700 });
  expect(position.top + 400).toBe(692);
});
