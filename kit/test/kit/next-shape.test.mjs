// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// NEXT.md carries five required headings in order, each occurring exactly once: In flight,
// Machine-only, Machine-ask, Human-driven, Blocked. Every open row sits under one of those five. The
// Discipline heading, which ends the board rows, comes after Blocked. With no NEXT.md there is nothing to check.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const NEXT = join(HERE, "NEXT.md");
const REQUIRED = ["## In flight", "## Machine-only", "## Machine-ask", "## Human-driven", "## Blocked"];
const END = "## Discipline";

export function shapeProblems(text) {
  const lines = text.split(/\r?\n/);
  const problems = [];
  for (const heading of [...REQUIRED, END]) {
    const count = lines.filter((line) => line === heading).length;
    if (count !== 1) problems.push(`${heading} appears ${count} times, and not once`);
  }
  const positions = [...REQUIRED, END].map((heading) => lines.indexOf(heading));
  for (let i = 1; i < positions.length; i++) {
    if (positions[i - 1] >= positions[i]) problems.push(`${[...REQUIRED, END][i - 1]} is not before ${[...REQUIRED, END][i]}`);
  }
  for (const [index, line] of lines.entries()) {
    if (/^- \[ \] \*\*/.test(line) && (index <= positions[0] || index >= positions.at(-1))) {
      problems.push(`line ${index + 1}: the open row "${line.slice(0, 50)}" is outside the five headings`);
    }
  }
  return problems;
}

test("NEXT.md has its five headings in order, with every open row under one of them", () => {
  if (existsSync(NEXT)) assert.deepEqual(shapeProblems(readFileSync(NEXT, "utf8")), []);
});

const board = [...REQUIRED.flatMap((heading, i) => [heading, `- [ ] **ROW${i}. A task.** Text.`]), END, "- A rule."];

test("the check passes a board in the right shape", () => {
  assert.deepEqual(shapeProblems(board.join("\n")), []);
});

test("the check finds a missing heading, a second one, a wrong order and a row outside the board", () => {
  const without = (heading) => board.filter((line) => line !== heading);
  for (const wrong of [
    without("## Machine-ask"),
    without(END),
    ["## Blocked", ...board],
    ["## Blocked", ...without("## Blocked")],
    ["- [ ] **EARLY1. A task.** Text.", ...board],
    [...board, "- [ ] **LATE1. A task.** Text."],
  ]) {
    assert.notDeepEqual(shapeProblems(wrong.join("\n")), [], wrong.join("\n"));
  }
});
