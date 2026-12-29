// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The tests of this part are in files/test/kit/, and `add` lays them beside those of the kit. They import the kit and the part
// at the paths of a repository. So they run in this package as they run there: in a temporary repository that the command
// lays, with the npm packages of this one. This file is the same in the parts aws and relay.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";

const PART = dirname(import.meta.dirname);
const PACKAGE = join(PART, "../..");
const name = basename(PART);
const command = join(PACKAGE, "bin/agentic-lib.js");
const target = mkdtempSync(join(tmpdir(), `part-${name}-`));
after(() => rmSync(target, { recursive: true, force: true }));

// Without NODE_TEST_CONTEXT the inner run reports as a run of its own.
const { NODE_TEST_CONTEXT, ...env } = process.env;
function run(program, ...args) {
  const { status, stdout, stderr } = spawnSync(program, args, { cwd: target, encoding: "utf8", env });
  assert.equal(status, 0, `${program} ${args.join(" ")}\n${stdout}${stderr}`);
}

test(`the part ${name} is laid on the kit, check passes, and the tests of the part pass there`, () => {
  run("git", "init", "-q", "-b", "main");
  run(process.execPath, command, "init");
  run(process.execPath, command, "add", name);
  run(process.execPath, command, "check");
  run("git", "add", "-A");
  run("git", "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "The kit and the part");
  symlinkSync(join(PACKAGE, "node_modules"), join(target, "node_modules"));
  const tests = readdirSync(join(PART, "files/test/kit")).filter((file) => file.endsWith(".test.mjs"));
  run(process.execPath, "--test", ...tests.map((file) => join("test/kit", file)));
});
