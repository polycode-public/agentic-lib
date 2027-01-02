// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Where a label of the film goes on the page: a box is { left, top, width, height }, in CSS pixels.

const INSET = 24;
const AIR = 8;

const overlap = (a, b) => {
  const width = Math.min(a.left + a.width, b.left + b.width + AIR) - Math.max(a.left, b.left - AIR);
  const height = Math.min(a.top + a.height, b.top + b.height + AIR) - Math.max(a.top, b.top - AIR);
  return width > 0 && height > 0 ? width * height : 0;
};

const at = (size, view, [x, y]) => ({
  left: Math.round(INSET + (view.width - size.width - 2 * INSET) * x),
  top: Math.round(INSET + (view.height - size.height - 2 * INSET) * y),
  ...size,
});

// In the order of preference, as shares of the width and the height.
export const HEADLINE = [[0.5, 1], [1, 0.5], [0, 0.5], [0.5, 0], [1, 1], [0, 1], [1, 0], [0, 0]];
export const CHAPTER = [[0, 0], [1, 0], [0, 1], [1, 1]];
export const STAMP = [[1, 1], [0, 1], [1, 0], [0, 0]];

/** The first place that covers nothing of the page, or else the one that covers least. */
export function place(size, view, places, obstacles) {
  const boxes = places.map((share) => {
    const box = at(size, view, share);
    return { box, covered: obstacles.reduce((sum, obstacle) => sum + overlap(box, obstacle), 0) };
  });
  return boxes.reduce((best, next) => (next.covered < best.covered ? next : best)).box;
}
