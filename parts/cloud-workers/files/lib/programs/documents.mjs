// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/documents, which describes its use.

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { documentsCommand } from "../documents/command.mjs";
import { HERE, readRepositories } from "../repositories.mjs";
import { makeRun } from "../state/run.mjs";

// The products stand beside the main checkout, and a worktree of this repository does not stand there.
const main = dirname(execFileSync("git", ["-C", HERE, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
const repositories = readRepositories();
for (const repository of Object.values(repositories)) repository.path = join(dirname(main), repository.folder);

try {
  const text = await documentsCommand(process.argv.slice(2), { run: makeRun(), here: HERE, repositories });
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
} catch (error) {
  console.error(`bin/documents: ${error.message}`);
  process.exit(2);
}
