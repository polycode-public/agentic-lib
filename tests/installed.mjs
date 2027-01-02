// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Proves that the installed package works: it lays the kit and a part in an empty repository, and checks them there.
// release.yml runs it in a clean folder, before the publication from the packed file and after it from npm.

import "../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const [name] = process.argv.slice(2);
const { version } = JSON.parse(readFileSync(resolve("node_modules", name, "package.json"), "utf8"));
const target = resolve("app");
mkdirSync(target);

function run(program, ...args) {
  const { status, stdout, stderr } = spawnSync(program, args, { cwd: target, encoding: "utf8" });
  assert.equal(status, 0, `${program} ${args.join(" ")}\n${stdout}${stderr}`);
  return stdout;
}

const command = resolve("node_modules/.bin/agentic-lib");
run("git", "init", "-q", "-b", "main");
assert.ok(run(command, "version").includes(version));
for (const args of [["init"], ["add", "engine"], ["update"], ["check"]]) run(command, ...args);
console.log(`${name}@${version} lays the kit and the part engine, and check passes`);
