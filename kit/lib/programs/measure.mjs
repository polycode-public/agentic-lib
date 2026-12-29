// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/measure, which describes its use.

import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFINITIONS, SET_DEFINITIONS, dailyRows, setRow } from "../measure/measure.mjs";
import { DAY, addDays, dayOf, startOf } from "../measure/numbers.mjs";
import { rowsOf, setField, writeRow } from "../measure/rows.mjs";
import { makeSources } from "../measure/sources.mjs";
import { transcriptFiles, typedIn } from "../measure/transcripts.mjs";
import { HERE, isAlone, readRepositories } from "../repositories.mjs";
import { makeRun } from "../state/run.mjs";

const USAGE = "usage: bin/measure daily [--date <day>] | backfill --from <day> | set <NAME> | typed [--date <day> | --file <path>] [--list] | field --date <day> <name> <JSON>  [--replace] [--dir <folder>]";
const help = () =>
  [USAGE, "", "Measures of a day:", ...DEFINITIONS.map(([name, text]) => `  ${name}: ${text}`), "", "Measures of a wave set:", ...SET_DEFINITIONS.map(([name, text]) => `  ${name}: ${text}`)].join("\n");
const fail = (message) => {
  console.error(`bin/measure: ${message}`);
  process.exit(2);
};

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { date: { type: "string" }, from: { type: "string" }, replace: { type: "boolean" }, file: { type: "string" }, list: { type: "boolean" }, dir: { type: "string" }, help: { type: "boolean" } } });
} catch (error) {
  fail(error.message);
}
const { values, positionals } = options;
if (values.help) {
  console.log(help());
  process.exit(0);
}
const [command, name, ...rest] = positionals;
const now = new Date();
const yesterday = addDays(dayOf(now), -1);
const validDay = (day) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "") || Number.isNaN(Date.parse(day))) fail(`not a day: ${day}`);
  return day;
};
const aDay = (day) => {
  validDay(day);
  if (day > yesterday) fail(`${day} has not ended (UTC)`);
  return day;
};
const operands = { daily: 0, backfill: 0, set: 1, typed: 0, field: 2 };
if (positionals.length - 1 !== operands[command]) fail(USAGE);

const folder = values.dir ?? join(HERE, "measures");

// Neither of these reads GitHub.
if (command === "typed") {
  const day = values.file ? null : validDay(values.date ?? yesterday);
  const window = day ? { from: startOf(day), to: startOf(day) + DAY } : {};
  const messages = await typedIn(values.file ? [values.file] : transcriptFiles(HERE, { alone: isAlone(readRepositories()) }).sessions, window);
  if (values.list) for (const { at, text } of messages) console.log(`${new Date(at).toISOString()} ${text.replace(/\s+/g, " ").slice(0, 300)}`);
  console.log(`${messages.length} typed`);
  process.exit(0);
}
if (command === "field") {
  const file = join(folder, "daily.jsonl");
  const [field, text] = [name, ...rest];
  try {
    setField(file, validDay(values.date), field, JSON.parse(text));
  } catch (error) {
    fail(error.message);
  }
  console.log(`${file}: ${values.date} ${field} set`);
  process.exit(0);
}
const run = makeRun();
const sources = makeSources(run);
const reads = { sources, run, here: HERE, repositories: readRepositories(), now };

if (command === "set") {
  const file = join(folder, "wave-sets.jsonl");
  const set = name.toLowerCase();
  if (!values.replace && rowsOf(file).some((row) => row.set === set)) console.log(`${file}: the row of ${set} is there`);
  else console.log(`${file}: ${set} ${writeRow(file, await setRow(reads, set), { key: "set", replace: values.replace })}`);
} else {
  const file = join(folder, "daily.jsonl");
  let days = [aDay(values.date ?? yesterday)];
  if (command === "backfill") {
    days = [aDay(values.from)];
    while (days.at(-1) < yesterday) days.push(addDays(days.at(-1), 1));
  }
  const have = new Set(rowsOf(file).map((row) => row.date));
  const wanted = values.replace ? days : days.filter((day) => !have.has(day));
  if (wanted.length === 0) console.log(`${file}: each row asked for is there`);
  else for (const row of await dailyRows(reads, wanted)) console.log(`${file}: ${row.date} ${writeRow(file, row, { key: "date", replace: values.replace })}`);
}
const seconds = ((Date.now() - now) / 1000).toFixed(1);
console.error(`read in ${seconds} s: ${run.counts.git ?? 0} git, ${run.counts.gh ?? 0} gh (${sources.restCalls()} REST)`);
