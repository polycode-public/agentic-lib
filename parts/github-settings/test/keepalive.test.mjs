// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Runs the script of the workflow keepalive against the fake `gh`.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FILES, newGitHub, withGh } from "./world.mjs";

const workflow = readFileSync(join(FILES, ".github/workflows/keepalive.yml"), "utf8");
const script = workflow
  .split("run: |\n")[1]
  .split("\n")
  .map((text) => text.slice(10))
  .join("\n");

function sweep(lines) {
  const gh = withGh({ ...newGitHub(), lines });
  // The fake records the writes of the PUT calls. The two lists are reads.
  const { status, stderr } = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: { ...gh.env, REPO: "someone/app" },
  });
  return { status, stderr, writes: gh.state().writes };
}

test("keepalive turns on each workflow that is on, and leaves one that a person turned off", () => {
  const { status, writes, stderr } = sweep("1\tactive\ta.yml\n2\tdisabled_manually\tb.yml\n3\tactive\tc.yml\n");
  assert.equal(status, 0, stderr);
  assert.deepEqual(writes, [
    "PUT actions/workflows/1/enable",
    "PUT actions/workflows/3/enable",
  ]);
});

test("keepalive fails when a workflow is still off for inactivity", () => {
  const { status, writes } = sweep("4\tdisabled_inactivity\td.yml\n");
  assert.equal(status, 1);
  assert.deepEqual(writes, ["PUT actions/workflows/4/enable"]);
});

test("the workflow asks for one right, and has a time limit, a group, no action and no commit", () => {
  assert.match(workflow, /^permissions:\n {2}actions: write\n\n/m);
  assert.match(workflow, /timeout-minutes: /);
  assert.match(workflow, /^concurrency:/m);
  assert.doesNotMatch(workflow, /uses:|git push|git commit/);
});
