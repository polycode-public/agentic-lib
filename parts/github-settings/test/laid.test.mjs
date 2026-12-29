// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The command lays the part on the kit, and the program runs where it is laid.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { newFolder, newGitHub, run, withGh } from "./world.mjs";

const command = join(import.meta.dirname, "../../../bin/agentic-lib.js");

test("init, add and check pass, and the laid program plans with the laid file", () => {
  const target = newFolder();
  const call = (program, ...args) => {
    const { status, stdout, stderr } = spawnSync(program, args, { cwd: target, encoding: "utf8" });
    assert.equal(status, 0, `${program} ${args.join(" ")}\n${stdout}${stderr}`);
  };
  call("git", "init", "-q", "-b", "main");
  call(process.execPath, command, "init");
  call(process.execPath, command, "add", "github-settings");
  call(process.execPath, command, "check");
  const gh = withGh(newGitHub());
  const { code, out } = run(target, gh, "plan");
  assert.equal(code, 1, out);
  assert.match(out, /someone\/app, settings from/);
  assert.deepEqual(gh.state().writes, []);
});
