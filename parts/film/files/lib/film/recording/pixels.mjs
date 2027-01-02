// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Draws on one picture in the form yuv420p: a plane of light, and two planes of colour at half its width and height.

/** @typedef {{width: number, height: number, data: Buffer}} Picture with an even width and height */

export const sizeOf = (width, height) => (width * height * 3) / 2;

// The planes of a picture that is `width` wide: the offset of each, its width, and how much smaller it is.
const planes = (width, height) => [
  { at: 0, width, by: 1 },
  { at: width * height, width: width / 2, by: 2 },
  { at: (width * height * 5) / 4, width: width / 2, by: 2 },
];

// A region on the pixels that a plane of colour can give, and never smaller than it was.
function grown([x, y, width, height], picture) {
  const [left, top] = [x - (x % 2), y - (y % 2)];
  const right = Math.min(picture.width, x + width + ((x + width) % 2));
  const bottom = Math.min(picture.height, y + height + ((y + height) % 2));
  return { left, top, right, bottom };
}

/** Puts one colour over the region. Nothing of what was there stays. */
export function box(picture, region, colour = [16, 128, 128]) {
  const { left, top, right, bottom } = grown(region, picture);
  for (const [index, { at, width, by }] of planes(picture.width, picture.height).entries())
    for (let row = top / by; row < bottom / by; row += 1) picture.data.fill(colour[index], at + row * width + left / by, at + row * width + right / by);
}

// The height of a band of a blur, and the width of its steps, in pixels of the recording.
const STEP = 32;
const EDGE = 4;

/**
 * Smears the colours at the left and at the right of the region over it. It reads no pixel of the region, so nothing of what was
 * there can be read back. Where the region is as wide as the picture, it is grey.
 */
export function blur(picture, region) {
  const { left, top, right, bottom } = grown(region, picture);
  for (const { at, width, by } of planes(picture.width, picture.height)) {
    const [x0, x1, step, edge] = [left / by, right / by, STEP / by, EDGE / by];
    for (let y = top / by; y < bottom / by; y += step) {
      const end = Math.min(y + step, bottom / by);
      const mean = (from, to) => {
        let sum = 0;
        for (let row = y; row < end; row += 1) for (let x = from; x < to; x += 1) sum += picture.data[at + row * width + x];
        return to > from ? sum / ((to - from) * (end - y)) : undefined;
      };
      const before = mean(Math.max(0, x0 - edge), x0);
      const after = mean(x1, Math.min(width, x1 + edge));
      const [first, last] = [before ?? after ?? 128, after ?? before ?? 128];
      for (let x = x0; x < x1; x += step) {
        const stop = Math.min(x + step, x1);
        const part = ((x + stop) / 2 - x0) / (x1 - x0);
        const colour = Math.round(first + (last - first) * part);
        for (let row = y; row < end; row += 1) picture.data.fill(colour, at + row * width + x, at + row * width + stop);
      }
    }
  }
}

/** Copies `part` of one picture to a place in another. The place and the part have even numbers. */
export function put(picture, source, { x, y, width, height }, [left, top]) {
  const from = planes(source.width, source.height);
  for (const [index, { at, width: wide, by }] of planes(picture.width, picture.height).entries()) {
    for (let row = 0; row < height / by; row += 1) {
      const start = from[index].at + (y / by + row) * from[index].width + x / by;
      source.data.copy(picture.data, at + (top / by + row) * wide + left / by, start, start + width / by);
    }
  }
}
