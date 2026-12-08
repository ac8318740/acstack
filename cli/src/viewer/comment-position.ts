type Rect = { left: number; right: number; top: number; bottom: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

// All coordinates are viewport-relative, including the visible bounds the comment must stay inside.
export function commentPosition(anchor: Rect, bounds: Rect, size: { width: number; height: number }, viewport: { width: number; height: number }) {
  const gap = 8;
  const margin = 8;
  const leftBound = Math.max(bounds.left, 0) + margin;
  const rightBound = Math.max(leftBound, Math.min(bounds.right - margin, viewport.width - margin));
  const topBound = Math.max(bounds.top, 0) + margin;
  const bottomBound = Math.max(topBound, Math.min(bounds.bottom - margin, viewport.height - margin));
  const maxWidth = rightBound - leftBound;
  const maxHeight = Math.min(480, bottomBound - topBound);
  const width = Math.min(size.width, maxWidth);
  const height = Math.min(size.height, maxHeight);
  let left = anchor.left - gap - width;
  let top = (anchor.top + anchor.bottom - height) / 2;
  if (left < leftBound) {
    if (anchor.right + gap + width <= rightBound) left = anchor.right + gap;
    else {
      left = anchor.left;
      top = anchor.bottom + gap + height <= bottomBound ? anchor.bottom + gap : anchor.top - gap - height;
    }
  }
  return { left: clamp(left, leftBound, rightBound - width), top: clamp(top, topBound, bottomBound - height), maxWidth, maxHeight };
}
