// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Proves that the installed package runs. bin/npm-release starts it in a clean folder that has the package alone, before the
// publication from the packed file and after it from npm. The file is yours: put the first thing that a user does here.
//
// As laid, it runs each program of the package with --help, and imports the package when it has an entry.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [name] = process.argv.slice(2);
const folder = resolve("node_modules", name);
const { bin = {}, exports, main } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
const programs = typeof bin === "string" ? [name.split("/").at(-1)] : Object.keys(bin);

for (const program of programs) {
  const { status, error } = spawnSync(resolve("node_modules/.bin", program), ["--help"], { stdio: "inherit" });
  assert.equal(status, 0, `${program} --help ends with ${status ?? error}`);
}
const hasEntry = Boolean(exports ?? main) || existsSync(join(folder, "index.js"));
// A child resolves the name from this folder. An import here would resolve it from the folder of this file.
if (hasEntry) assert.equal(spawnSync(process.execPath, ["--input-type=module", "--eval", `await import(${JSON.stringify(name)})`], { stdio: "inherit" }).status, 0, `import "${name}" fails`);
assert.ok(programs.length > 0 || hasEntry, `${name} has no program and no entry, so nothing here runs it`);
