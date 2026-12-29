// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The merge of a text file by lines, for .gitignore. A fragment claims each line that is not blank. The consumer has
// every other line. The kit's lines come first in a file that has none of them, so that a later line of the consumer
// can still take a pattern back with "!".

export const show = ({ line }) => `the line ${JSON.stringify(line)}`;

const linesOf = (text) => text.split(/\r?\n/);
const find = (lines, { line }) => lines.findIndex((other) => other.trim() === line);
const has = (list, claim) => list.some(({ line }) => line === claim.line);

export const claims = (text) =>
  linesOf(text)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => ({ line }));

export const clash = () => undefined;

export function merge(text, { want, base = [], found = [] }) {
  const lines = linesOf(text ?? "");
  const result = { own: [], changed: [], found: found.filter((claim) => has(want, claim)), count: 0 };
  for (const claim of base) {
    const index = find(lines, claim);
    if (index < 0 || has(want, claim) || has(found, claim)) continue;
    lines.splice(index, 1);
    result.count++;
  }
  let next = 0;
  for (const claim of want) {
    const index = find(lines, claim);
    if (index >= 0) {
      next = index + 1;
      if (!has(base, claim) && !has(result.found, claim)) result.found.push(claim);
      continue;
    }
    lines.splice(next++, 0, claim.line);
    result.count++;
  }
  const end = text?.includes("\r\n") ? "\r\n" : "\n";
  result.text = result.count === 0 && text !== undefined ? text : lines.join(end);
  result.empty = lines.every((line) => line.trim() === "");
  return result;
}

export const missing = (text, wanted) =>
  wanted.filter((claim) => find(linesOf(text), claim) < 0).map((claim) => `the kit's value is gone: ${show(claim)}`);
