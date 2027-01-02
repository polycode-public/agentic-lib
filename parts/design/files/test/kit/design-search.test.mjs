// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The search that the skill design names runs here, and each of its commands finds something.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const skip = spawnSync("python3", ["--version"]).status === 0 ? false : "python3 is not on this machine";

test("each search of the skill design finds an answer", { skip }, () => {
  const skill = readFileSync(join(HERE, ".claude/skills/design/SKILL.md"), "utf8");
  const commands = [...skill.matchAll(/^ *python3 (\S+) "([^"]+)" (--\S+) (\S+)$/gm)].map(([, ...words]) => words);
  assert.equal(commands.length, 3);
  for (const words of commands) {
    const { status, stdout, stderr } = spawnSync("python3", ["-B", ...words, "--json"], { cwd: HERE, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    assert.ok(JSON.parse(stdout).count > 0, words.join(" "));
  }
});
