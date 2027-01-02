// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// NEXT.md carries five required headings in order, each occurring exactly once: In flight,
// Machine-only, Machine-ask, Human-driven, Blocked. Every open row sits under one of those five. The
// Discipline heading, which ends the board rows, comes after Blocked. Each row has a label of its own and names a
// repository. With no NEXT.md there is nothing to check. The skills run this file alone after a change of the board.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE, readRepositories } from "../../lib/repositories.mjs";
import { parseBoard } from "../../lib/state/board.mjs";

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

// Rows that a program cannot read, or that name no repository of the list.
export function rowProblems(text, names) {
  const { rows, elsewhere } = parseBoard(text);
  const labels = rows.map(({ label }) => label);
  return [
    ...(elsewhere && rows.length ? [`the board is in ${elsewhere.github}, and ${labels.join(", ")} came here. Move that there`] : []),
    ...labels.filter((label, index) => labels.indexOf(label) !== index).map((label) => `${label} is on the board twice`),
    ...rows.flatMap(({ label, repository }) => (repository ?? "").split(", ").filter((name) => !names.includes(name)).map((name) => `${label} names ${name ? `the repository ${name}, which is not in repositories.toml` : "no repository"}`)),
  ];
}

test("each row of NEXT.md has a label of its own and names a repository of repositories.toml", () => {
  if (existsSync(NEXT)) assert.deepEqual(rowProblems(readFileSync(NEXT, "utf8"), Object.keys(readRepositories())), []);
});

test("the check finds a row with no label, a label twice, and a repository that is not there or not named", () => {
  const row = (label, repository) => `- [ ] **${label}. A task.** Text.${repository ? ` **Repository**: ${repository}.` : ""}\n`;
  const problems = (...rows) => rowProblems(`## Machine-only\n${rows.join("")}`, ["supervisor", "app"]);
  assert.deepEqual(problems(row("AB1", "supervisor"), row("AB2", "app, supervisor")), []);
  assert.deepEqual(problems(row("AB1", "supervisor"), row("AB1", "shop"), row("AB2")), ["AB1 is on the board twice", "AB1 names the repository shop, which is not in repositories.toml", "AB2 names no repository"]);
  assert.throws(() => problems("- [ ] a task\n"), /a row with no label/);
});

test("the check finds a row in a repository whose board is in its supervisor", () => {
  const there = "**The board is in**: `../factory/NEXT.md` of `org/factory`.\n\n## Machine-only\n";
  assert.deepEqual(rowProblems(there, ["supervisor"]), []);
  assert.deepEqual(rowProblems(`${there}- [ ] **AB1. A task.** Text. **Repository**: supervisor.\n`, ["supervisor"]), ["the board is in org/factory, and AB1 came here. Move that there"]);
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
