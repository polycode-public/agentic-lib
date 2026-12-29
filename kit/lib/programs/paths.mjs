// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/paths, which describes its use.

import { readFileSync, writeFileSync } from "node:fs";
import { placePaths } from "../paths.mjs";
import { HERE, readRepositories } from "../repositories.mjs";

const args = process.argv.slice(2);
const check = args[0] === "check";
const files = check ? args.slice(1) : args;
if (files.length === 0) {
  console.error("usage: bin/paths [check] <file>...");
  process.exit(2);
}

let problems = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const placed = placePaths(text, { here: HERE, repositories: readRepositories() });
  const before = text.split("\n");
  const changed = placed.text.split("\n").flatMap((line, index) => (line === before[index] ? [] : [index + 1]));
  for (const { line, path } of placed.missing) console.log(`${file}:${line} not found: ${path}`);
  if (check) for (const line of changed) console.log(`${file}:${line} has a path with no repository`);
  else if (changed.length) writeFileSync(file, placed.text);
  console.log(`${file}: ${changed.length} lines ${check ? "to change" : "changed"}, ${placed.missing.length} paths not found`);
  problems += placed.missing.length + (check ? changed.length : 0);
}
process.exit(problems ? 1 : 0);
