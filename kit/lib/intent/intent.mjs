// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// INTENT.md and the plans that serve it. The forms are in .claude/skills/build-intent/forms.md.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { mainCheckout } from "../repositories.mjs";
import { boardElsewhere } from "../state/board.mjs";

const UNWRITTEN = "Nothing is written here yet.";
const LABEL = "[A-Z]{1,6}[0-9]+[a-z]?";
const BOX = /^\s*[-*] \[( |x|X)\] +(.*)$/;
const ITEM = /^\s*(?:[-*]|\d+\.) +(.*)$/;

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
// Two texts are the same when only spaces, a full stop at the end or the escape of a table differ.
const same = (text) => oneLine(text.replaceAll("\\|", "|")).replace(/\.$/, "");

// Takes the comments out and keeps the number of lines.
const withoutComments = (text) => text.replace(/<!--[\s\S]*?(-->|$)/g, (comment) => comment.replace(/[^\n]/g, ""));

// INTENT.md: { criteria: [{ label, text, done, line }], words: [text], results: { C1: text } }. The words are what the
// person wrote outside the criteria and the result: each paragraph, and each item of a list.
export function parseIntent(text) {
  const criteria = [];
  const words = [];
  const results = {};
  let open = null;
  let inResult = false;
  const end = () => {
    if (open?.box) criteria.push({ ...open.box, text: oneLine(open.text) });
    else if (open && !oneLine(open.text).startsWith(UNWRITTEN)) words.push(oneLine(open.text));
    open = null;
  };
  for (const [index, line] of withoutComments(text).split(/\r?\n/).entries()) {
    const heading = line.match(/^#+ +(.*)$/)?.[1];
    if (heading !== undefined || line.trim() === "") {
      end();
      if (heading !== undefined) inResult = /^(the )?results?$/i.test(heading.trim());
      continue;
    }
    if (inResult) {
      const [, label, said] = line.match(/^\s*[-*] +(C\d+)[:.] +(.*)$/) ?? [];
      if (label) results[label] = oneLine(said);
      continue;
    }
    const [, mark, boxed] = line.match(BOX) ?? [];
    const [, label, rest] = boxed?.match(/^\**(C\d+)[.:]?\**[.:]? +(.*)$/) ?? [];
    if (mark) {
      end();
      open = { box: { label: label ?? null, done: mark !== " ", line: index + 1 }, text: rest ?? boxed };
    } else if (ITEM.test(line)) {
      end();
      open = { text: line.match(ITEM)[1] };
    } else if (open) open.text += ` ${line}`;
    else open = { text: line };
  }
  end();
  return { criteria, words, results };
}

// A plan with the section "The criteria", or null for a plan with none: its rows, its tasks and what it quotes.
export function parseMap(file, text) {
  const lines = withoutComments(text).split(/\r?\n/);
  const start = lines.findIndex((line) => /^## +The criteria\s*$/.test(line));
  if (start === -1) return null;
  const after = lines.slice(start + 1);
  const size = after.findIndex((line) => line.startsWith("## "));
  const rows = after.slice(0, size === -1 ? after.length : size).flatMap((line) => {
    if (!/^\| *C\d+ *\|/.test(line)) return [];
    const [label, words = "", proof = "", checkedBy = ""] = line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim());
    return [{ label, words, proof, checkedBy }];
  });
  const tasks = lines.flatMap((line) => {
    const [, mark, label] = line.match(new RegExp(`^- \\[( |x)\\] \\*\\*(${LABEL})\\.`)) ?? [];
    if (!label) return [];
    const serves = line.match(/\*\*Serves\*\*: ([^*]*)/)?.[1].match(/\bC\d+\b/g) ?? [];
    return [{ label, done: mark === "x", serves, proof: /\*\*Proof\*\*: \S/.test(line) }];
  });
  const quotes = lines.filter((line) => line.startsWith(">")).map((line) => line.replace(/^>\s?/, "")).join(" ");
  return { file, rows, tasks, quotes: oneLine(quotes) };
}

// What is wrong inside one plan: a criterion with no task or no proof, and a task that serves nothing.
export function problemsOf({ file, rows, tasks }) {
  const labels = rows.map(({ label }) => label);
  return [
    ...labels.filter((label, index) => labels.indexOf(label) !== index).map((label) => `${label} has two rows`),
    ...rows.flatMap(({ label, proof, checkedBy }) => [
      !tasks.some(({ serves }) => serves.includes(label)) && `${label} has no task: give a task the field **Serves**: ${label}`,
      !proof && `${label} has no proof`,
      !/^(a test|a person: \S.*)$/.test(checkedBy) && `${label} does not say who checks it: write "a test" or "a person: <who>"`,
      checkedBy === "a test" && proof && !proof.includes("`") && `${label} is checked by a test, and its proof has no command in backticks`,
    ]),
    ...tasks.flatMap(({ label, serves, proof }) => [
      /^C\d+$/.test(label) && `the task ${label} has the label of a criterion`,
      serves.length === 0 && `the task ${label} serves no criterion`,
      ...serves.filter((criterion) => !labels.includes(criterion)).map((criterion) => `the task ${label} serves ${criterion}, which has no row`),
      !proof && `the task ${label} has no proof`,
    ]),
  ]
    .filter(Boolean)
    .map((problem) => `${file}: ${problem}`);
}

// What INTENT.md says and the plans do not, and the reverse. `closed` are the plans in the archive.
export function differencesOf({ criteria, words, results }, open, closed) {
  const plans = [...open, ...closed];
  const rowsOf = (label) => plans.flatMap(({ rows }) => rows).filter((row) => row.label === label);
  const labels = criteria.map(({ label }) => label).filter(Boolean);
  const quoted = plans.map(({ quotes }) => same(quotes)).join(" ");
  return [
    ...criteria.flatMap(({ label, text, done, line }) => {
      if (!label) return [`line ${line} is a criterion with no label: ${text}`];
      const rows = rowsOf(label);
      return [
        rows.length === 0 && `${label} is in no plan: ${text}`,
        rows.length > 0 && !rows.some((row) => same(row.words) === same(text)) && `${label} has other words than its plan: ${text}`,
        done && !results[label] && `${label} is ticked, and "The result" has no line for it`,
        !done && results[label] && `${label} has a result and no tick`,
      ];
    }),
    ...labels.filter((label, index) => labels.indexOf(label) !== index).map((label) => `${label} is the label of two criteria`),
    ...words.filter((said) => !quoted.includes(same(said))).map((said) => `no plan quotes these words: ${said}`),
    ...open.flatMap(({ file, rows }) => rows.filter(({ label }) => !labels.includes(label)).map(({ label }) => `${label} is in ${file} and no longer in INTENT.md`)),
  ].filter(Boolean);
}

const ARCHIVE = "plans/archive";
const plansIn = (here, folder) => {
  const path = join(here, folder);
  if (!existsSync(path)) return [];
  return readdirSync(path)
    .filter((name) => /^PLAN_.*\.md$/.test(name))
    .sort()
    .map((name) => join(folder, name));
};
const textOf = (here, file) => (existsSync(join(here, file)) ? readFileSync(join(here, file), "utf8") : "");

// The intent and the plans of a product can be in two repositories: the intent stays with the product, and its supervisor has the
// plans. Then INTENT.md of the supervisor has the line "**The intent is in**: `../app/INTENT.md`.", and NEXT.md of the product says
// where the board is. { text } is the intent that the plans here serve, and { elsewhere } the file to go to.
function intentFor(here) {
  const text = textOf(here, "INTENT.md");
  const board = boardElsewhere(textOf(here, "NEXT.md"));
  if (board) return { elsewhere: board.file };
  const file = text.match(/^\*\*The intent is in\*\*: `([^`]+)`\./m)?.[1];
  if (!file) return { text };
  const path = resolve(mainCheckout(here), file);
  return existsSync(path) ? { text: readFileSync(path, "utf8") } : { elsewhere: file };
}

// Where the repository is on the way from its intent to its proof. `state` is one of:
//   template   nobody wrote the intent            unplanned  no plan has a map of the criteria
//   changed    INTENT.md and the plans differ     broken     a map has a hole
//   building   a criterion waits for its proof    done       each criterion has its result
//   elsewhere  the plans, or the intent, are in another repository: `elsewhere` names the file
export function readIntent(here) {
  const { text, elsewhere } = intentFor(here);
  if (elsewhere) return { state: "elsewhere", elsewhere, criteria: [], differences: [], problems: [] };
  const intent = parseIntent(text);
  const maps = (folder) => plansIn(here, folder).map((file) => parseMap(file, textOf(here, file))).filter(Boolean);
  const [open, closed] = [maps("."), maps(ARCHIVE)];
  const problems = open.flatMap(problemsOf);
  const differences = open.length + closed.length ? differencesOf(intent, open, closed) : [];
  const state = () => {
    if (intent.criteria.length === 0 && intent.words.length === 0) return "template";
    if (open.length + closed.length === 0) return "unplanned";
    if (differences.length) return "changed";
    if (problems.length) return "broken";
    return intent.criteria.length > 0 && intent.criteria.every(({ done }) => done) ? "done" : "building";
  };
  const criteria = intent.criteria.map((criterion) => {
    const plan = [...open, ...closed].find(({ rows }) => rows.some(({ label }) => label === criterion.label));
    const row = plan?.rows.find(({ label }) => label === criterion.label);
    const tasks = plan?.tasks.filter(({ serves }) => serves.includes(criterion.label)) ?? [];
    return { ...criterion, tasks, proof: row?.proof ?? null, checkedBy: row?.checkedBy ?? null, result: intent.results[criterion.label] ?? null };
  });
  return { state: state(), criteria, differences, problems };
}

// "template", or "unplanned" when the intent is written and the repository has no plan of any form and no row on its
// board. In every other case null. A session that starts asks this, so it reads as little as it can.
export function newFactory(here) {
  if (!existsSync(join(here, "INTENT.md"))) return null;
  const { text, elsewhere } = intentFor(here);
  if (elsewhere) return null;
  const { criteria, words } = parseIntent(text);
  if (criteria.length === 0 && words.length === 0) return "template";
  if (criteria.length > 0 && criteria.every(({ done }) => done)) return null;
  if (plansIn(here, ".").length || plansIn(here, ARCHIVE).length) return null;
  return /^- \[ \] \*\*/m.test(textOf(here, "NEXT.md")) ? null : "unplanned";
}
