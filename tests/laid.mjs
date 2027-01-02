// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The tests of the kit and of the parts, where they are laid. A part has them in files/test/kit/, and they import the kit
// and the part at the paths of a repository. So this lays a repository in a temporary folder and runs its test:kit there.
//
//   node --test tests/laid.mjs              every part together, in one run
//   LAID=each node --test tests/laid.mjs    each part alone with what it requires, one after the other. It takes minutes

import "../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { partNames } from "../src/sets.mjs";

const PACKAGE = join(import.meta.dirname, "..");
const command = join(PACKAGE, "bin/agentic-lib.js");
// Without NODE_TEST_CONTEXT the inner run reports as a run of its own.
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

function layAndTest(parts) {
  const target = mkdtempSync(join(tmpdir(), "laid-"));
  const run = (program, ...args) => {
    const { status, stdout, stderr } = spawnSync(program, args, {
      cwd: target,
      encoding: "utf8",
      env,
      maxBuffer: 2 ** 28,
    });
    assert.equal(status, 0, `${program} ${args.join(" ")}\n${stdout}${stderr}`);
  };
  try {
    run("git", "init", "-q", "-b", "main");
    run(process.execPath, command, "init");
    run(process.execPath, command, "add", ...parts);
    run(process.execPath, command, "check");
    symlinkSync(join(PACKAGE, "node_modules"), join(target, "node_modules"));
    run("git", "add", "-A");
    run(
      "git",
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-q",
      "-m",
      "The kit",
    );
    run("npm", "run", "test:kit");
    // What the workflows of the parts run on the first pull request of a new repository.
    if (existsSync(join(target, "bin/secrets"))) run("bin/secrets", "check");
    if (existsSync(join(target, "bin/security-checks"))) run("bin/security-checks", "workflows");
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
}

const parts = partNames();
if (process.env.LAID === "each")
  for (const part of parts) test(`the kit and the part ${part}`, () => layAndTest([part]));
else test(`the kit and the parts ${parts.join(", ")}`, () => layAndTest(parts));
