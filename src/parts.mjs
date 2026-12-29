// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the parts require of each other.

import { readPart } from "./sets.mjs";

// The parts with every part that they require, each one after those that it requires.
export function withRequired(names) {
  const all = new Set();
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    readPart(name).requires.forEach(visit);
    all.add(name);
  };
  names.forEach(visit);
  return [...all];
}

// The parts of `names` that require `name`, also through another part.
export const neededBy = (name, names) =>
  names.filter((other) => other !== name && withRequired([other]).includes(name));
