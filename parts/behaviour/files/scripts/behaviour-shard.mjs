#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Splits the behaviour test files into parts of about equal time, by the times in behaviour/times.json.
//   node scripts/behaviour-shard.mjs 2/3                                     prints the files of part 2 of 3
//   node scripts/behaviour-shard.mjs --times target/behaviour/results.json   writes the times from a run

import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";

const TIMES = "behaviour/times.json";

// Each file goes whole to the part with the least time, longest first. A new file counts as an average one.
export function partsByTime(files, times, total) {
  const known = files.flatMap((file) => (file in times ? [times[file]] : []));
  const average = known.length ? known.reduce((sum, time) => sum + time, 0) / known.length : 1;
  const timeOf = (file) => times[file] ?? average;
  const parts = Array.from({ length: total }, () => ({ time: 0, files: [] }));
  for (const file of [...files].sort((a, b) => timeOf(b) - timeOf(a) || a.localeCompare(b))) {
    const least = parts.reduce((a, b) => (b.time < a.time ? b : a));
    least.time += timeOf(file);
    least.files.push(file);
  }
  return parts.map((part) => part.files.sort());
}

// The seconds of each file, from the report of Playwright's "json" reporter.
export function timesOf(results) {
  const times = {};
  const read = (suite, file) => {
    for (const spec of suite.specs ?? []) {
      const taken = spec.tests.flatMap((test) => test.results).reduce((sum, result) => sum + result.duration, 0);
      times[file] = Number(((times[file] ?? 0) + taken / 1000).toFixed(3));
    }
    for (const inner of suite.suites ?? []) read(inner, file);
  };
  for (const suite of results.suites) read(suite, `behaviour/${suite.file}`);
  return times;
}

function main([first, second]) {
  if (first === "--times" && second) {
    writeFileSync(TIMES, `${JSON.stringify(timesOf(JSON.parse(readFileSync(second, "utf8"))), null, 2)}\n`);
    return console.log(`Wrote ${TIMES}`);
  }
  const [, part, total] = /^(\d+)\/(\d+)$/.exec(first ?? "")?.map(Number) ?? [];
  if (!part || part > total) throw new Error("Usage: behaviour-shard.mjs <part>/<total> | --times <results.json>");
  const files = readdirSync("behaviour", { recursive: true })
    .filter((name) => name.endsWith(".behaviour.js"))
    .map((name) => `behaviour/${name.replaceAll("\\", "/")}`);
  const times = JSON.parse(readFileSync(TIMES, "utf8"));
  const chosen = partsByTime(files, times, total)[part - 1];
  // With no file name, Playwright runs each file. So an empty part is an error.
  if (chosen.length === 0) throw new Error(`Part ${part} of ${total} has no file. Use fewer parts.`);
  console.log(chosen.join("\n"));
}

// Node gives the module its real path, and keeps a symbolic link in argv.
if (existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
