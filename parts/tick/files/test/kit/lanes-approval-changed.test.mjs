// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Who and what approves a wave set in the cloud, and its merge.

import assert from "node:assert/strict";
import { test } from "node:test";
import { brief, documentOf, openedWorld, refusesToMerge, sh } from "./lane-world.mjs";

test("a task message that changed after the approval is a question", () => {
  const world = openedWorld();
  sh(world.factory, "pull", "-q", "--ff-only", "origin", "main");
  world.push(world.factory, "Another brief", { "WAVE_SET_HERON.md": documentOf([brief("AB1").replace("change the file", "change every file")]) });
  refusesToMerge(world, /question approval: the task message of AB1 is not the one/);
});

test("a command that GitHub's form did not make starts the lanes and merges nothing", () => {
  const world = openedWorld();
  for (const committer of ["claude", "olive", null]) {
    world.setHub({ committer });
    refusesToMerge(world, /question approval: GitHub's own form did not make the command/);
  }
  world.setHub({ committer: "web-flow" });
  assert.equal(world.lane("merge", "heron", "shop").status, 0);
});
