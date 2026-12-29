// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The tracking documents of this repository: the board, the plans and the wave sets.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const SECTIONS = ["In flight", "Machine-only", "Machine-ask", "Human-driven", "Blocked"];
const LABEL = "[A-Z]{1,6}[0-9]+[a-z]?";
const TASK = new RegExp(`^- \\[( |x)\\] \\*\\*(${LABEL})\\.(?: ([^*]*[^*.])\\.?)?\\*\\*,? ?(.*)$`);

// The first sentence of a text. A full stop inside a bracket or a piece of code does not end it.
export function firstSentence(text) {
  let depth = 0;
  let code = false;
  for (let index = 0; index < text.length; index++) {
    const letter = text[index];
    if (letter === "`") code = !code;
    if (code) continue;
    if (letter === "(") depth++;
    if (letter === ")") depth = Math.max(0, depth - 1);
    if (letter === "." && depth === 0 && (index === text.length - 1 || /^\s+[A-Z`*"(]/.test(text.slice(index + 1)))) return text.slice(0, index);
  }
  return text.trim();
}

const fieldOf = (text, name) => text.match(new RegExp(`\\*\\*${name}\\*\\*: (.*?)\\.?(?=\\s+\\*\\*[A-Z][a-z]+(?: [a-z]+)?\\*\\*:|\\s*$)`))?.[1] ?? null;

const markedBy = (text, marks) => {
  const match = text.match(marks);
  return match ? firstSentence(text.slice(match.index + match[0].length)) : null;
};

export function parseTask(line) {
  const match = line.match(TASK);
  if (!match) return null;
  const [, mark, label, title, text] = match;
  return {
    label,
    title: title ?? firstSentence(text),
    done: mark === "x",
    owner: fieldOf(text, "Owner"),
    model: fieldOf(text, "Model"),
    size: fieldOf(text, "Size"),
    repository: fieldOf(text, "Repository"),
    follows: fieldOf(text, "Follows"),
    source: fieldOf(text, "Source"),
    waveSet: fieldOf(text, "Wave set"),
    inFlight: markedBy(text, /\*\*In flight\*\*: /),
    waiting: markedBy(text, /\*\*Waiting\*\*: |(?:^|\. )Waiting: /),
    blocked: markedBy(text, /\*\*Blocked(?: on\*\*:| on:\*\*|\*\* on:?) /),
  };
}

// NEXT.md: { coolDown, rows }, each row with its section and its line.
export function parseBoard(text) {
  const rows = [];
  let section = null;
  for (const [index, line] of text.split("\n").entries()) {
    const heading = line.match(/^## (.*)$/)?.[1];
    if (heading) section = SECTIONS.includes(heading) ? heading : null;
    if (!section || !line.startsWith("- [ ] ")) continue;
    const task = parseTask(line);
    if (!task) throw new Error(`NEXT.md:${index + 1} is a row with no label: ${line.slice(0, 60)}`);
    const { done: _done, follows: _follows, ...row } = task;
    rows.push({ section, line: index + 1, ...row });
  }
  return { coolDown: text.match(/^\*\*(COOL-DOWN is on since [^*]*)/m)?.[1] ?? null, rows };
}

const paragraphAfter = (lines, heading) => {
  const start = lines.findIndex((line) => line.trim() === heading);
  return start === -1 ? null : (lines.slice(start + 1).find((line) => line.trim()) ?? null);
};

// One plan. The tasks of a plan that has only a table have `done: null`, because a table does not say which are
// done, except where its first cell does.
export function parsePlan(file, text, rows) {
  const lines = text.split("\n");
  const said = lines.filter((line) => !line.startsWith(">"));
  const listed = said.map(parseTask).filter(Boolean);
  const tabled = said.flatMap((line) => {
    const [, label, done, title] = line.match(new RegExp(`^\\| *(${LABEL}) *(\\(done\\))? *\\| *([^|]+?) *\\|`)) ?? [];
    return label ? [{ label, title: firstSentence(title), done: done ? true : null }] : [];
  });
  const sources = rows.map(({ source }) => source ?? "");
  const onBoard = (label) => rows.some((row) => row.label === label) || sources.some((source) => new RegExp(`\\b${label}\\b`).test(source));
  const tasks = listed.length ? listed.map(({ label, title, done, owner, model, size, follows }) => ({ label, title, done, owner, model, size, follows })) : tabled;
  return {
    file,
    title: lines.find((line) => line.startsWith("# "))?.replace(/^# (PLAN: )?/, "") ?? null,
    status: paragraphAfter(lines, "## Status") ?? said.find((line) => line.startsWith("Status")) ?? null,
    held: said.some((line) => /held off the board/i.test(line)),
    tasks: tasks.filter(({ done }) => done !== true).map((task) => ({ ...task, onBoard: onBoard(task.label) })),
    done: tasks.filter(({ done }) => done === true).length,
  };
}

const labelsIn = (text) => [...new Set(text.match(new RegExp(`\\b${LABEL}\\b`, "g")))];

// One wave set: its status, each label that its text holds, and the state line and the tasks of each wave of each
// repository. The tasks are the labels in the second column of the wave's table of lanes.
export function parseWaveSet(file, text) {
  const lines = text.split("\n");
  const waves = [];
  let repository = null;
  let wave = null;
  let inside = false;
  let lanes = false;
  for (const line of lines) {
    if (/^## /.test(line)) inside = line.trim() === "## Waves";
    if (!inside) continue;
    if (/^### /.test(line)) [repository, wave] = [line.slice(4).trim(), null];
    const named = line.match(/^\*\*(W\d+)\b[^*]*\*\*/)?.[1];
    if (named) waves.push((wave = { repository, wave: named, state: null, tasks: [] }));
    lanes = line.startsWith("|") && (lanes || /^\| *Lane *\|/.test(line));
    if (lanes && wave) wave.tasks = [...new Set([...wave.tasks, ...labelsIn(line.split("|")[2] ?? "")])];
    const state = line.match(/(?:^|\s)State: (.*)$/)?.[1];
    if (state && wave) wave.state = state;
  }
  return { file, name: text.match(/^# WAVE SET: (.*)$/m)?.[1].trim() ?? null, status: paragraphAfter(lines, "## Status"), labels: labelsIn(text), waves };
}

const documents = (here, pattern) =>
  readdirSync(here)
    .filter((name) => pattern.test(name))
    .sort();
const textOf = (here, file) => readFileSync(join(here, file), "utf8");

export const readBoard = (here) => parseBoard(textOf(here, "NEXT.md"));
export const readPlans = (here, rows) => documents(here, /^PLAN_.*\.md$/).map((file) => parsePlan(file, textOf(here, file), rows));
export const readWaveSets = (here) => documents(here, /^WAVE_SET_.*\.md$/).map((file) => parseWaveSet(file, textOf(here, file)));

// What waits for the operator: the rows whose next step is a person's, and the questions in the workers' reports.
export function questionsOf(rows, workers) {
  const forOperator = ({ section, blocked, owner }) => section === "Machine-ask" || section === "Human-driven" || (section === "Blocked" && (/\boperator\b/i.test(blocked ?? "") || /^(the )?operator\b/i.test(owner ?? "")));
  return [
    ...rows.filter(forOperator).map(({ label, title, section, waiting, blocked }) => ({ from: "board", label, title, section, waiting, blocked })),
    ...Object.entries(workers).flatMap(([worker, { value }]) => (value?.tasks ?? []).flatMap(({ task, branch, tip, status, pushedAt, questions }) => questions.map((text) => ({ from: "worker", worker, task, branch, tip, status, pushedAt, text })))),
  ];
}
