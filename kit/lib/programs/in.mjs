// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/in, which describes its use.

import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { readRepositories } from "../repositories.mjs";

const [name, command, ...args] = process.argv.slice(2);
const repositories = readRepositories();
const fail = (message) => {
  console.error(`bin/in: ${message}`);
  process.exit(2);
};
if (!name || !command) fail("usage: bin/in <repository> <command> [arguments]");
if (!repositories[name]) fail(`no repository "${name}" in repositories.toml (${Object.keys(repositories).join(", ")})`);
if (["git", "gh"].includes(basename(command))) {
  fail(`run ${command} with its own option: git -C ../${basename(repositories[name].path)} ..., gh ... -R ${repositories[name].github}`);
}
const result = spawnSync(command, args, { cwd: repositories[name].path, stdio: "inherit" });
if (result.error) fail(result.error.message);
process.exit(result.status ?? 1);
