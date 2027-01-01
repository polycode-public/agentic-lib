// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The times of a film, in milliseconds. A test runs at the speed of a program, and a film at the speed of a reader.

const CHARACTERS_PER_SECOND = 15;

// The headline of a step is up this long before the pointer moves.
export const BEFORE_STEP = 800;
// The result of a step is in view this long at least.
export const AFTER_STEP = 900;
export const BETWEEN_ACTIONS = 350;
// The last picture stays for this long.
export const END = 2000;

/** How long a caption must be up for a person to read it. */
export const readingTime = (text) => Math.max(1500, Math.ceil((text.length / CHARACTERS_PER_SECOND) * 1000));

const KEY = 55;
const TYPING = 2500;

/** The pieces of a text, and the time between them. A long text comes in larger pieces, so that no film waits for it. */
export function typing(text) {
  const letters = [...text];
  const size = Math.max(1, Math.ceil((letters.length * KEY) / TYPING));
  const pieces = [];
  for (let at = 0; at < letters.length; at += size) pieces.push(letters.slice(at, at + size).join(""));
  return { pieces: pieces.length ? pieces : [""], pause: KEY };
}

export const wait = (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms)));
