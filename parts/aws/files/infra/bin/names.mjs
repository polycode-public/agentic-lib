#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Prints the facts of the stacks for a shell script or a workflow, one value a line, in the order of the arguments:
//   node infra/bin/names.mjs project repository account region profile session

import { readRepositories } from "../../lib/repositories.mjs";
import { namesOf } from "../lib/names.mjs";

try {
  const names = namesOf(readRepositories().supervisor);
  const lines = process.argv.slice(2).map((name) => {
    if (!(name in names)) throw new Error(`no fact ${name}`);
    return `${names[name]}\n`;
  });
  process.stdout.write(lines.join(""));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
