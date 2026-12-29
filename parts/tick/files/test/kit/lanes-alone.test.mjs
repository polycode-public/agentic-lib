// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A wave set in the cloud of a repository that stands alone: the board, the task files and the lanes are in one place.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { START, brief, documentOf, makeWorld, sh } from "./lane-world.mjs";

test("a lane is built in a worktree, the checkout keeps the board on main, and the set goes to the merge", () => {
  const text = documentOf([brief("AB1", { repository: "supervisor" })], { merge: "Merge in the cloud: supervisor\n" }).replace("### shop", "### supervisor");
  const world = makeWorld(text, { alone: true });
  const { factory, origins } = world;
  assert.equal(world.run("tick", "lock").status, 0);
  world.command(START);
  assert.match(world.lane("state").text, /supervisor AB1: new[\s\S]*next:\n {2}bin\/lane start heron AB1/);
  const started = world.lane("start", "heron", "AB1");
  assert.equal(started.status, 0, started.text);
  assert.match(sh(origins.factory, "log", "-1", "--format=%B", "main"), /^\[skip ci\]$/m);

  const claimed = world.lane("claim");
  const tree = join(world.home, "worktrees-factory/heron-ab1");
  assert.equal(claimed.status, 0, claimed.text);
  assert.match(claimed.text, /^folder: .*\/worktrees-factory\/heron-ab1\nbranch: claude\/heron-ab1\n/);
  assert.equal(sh(factory, "branch", "--show-current"), "main");
  assert.equal(sh(tree, "branch", "--show-current"), "claude/heron-ab1");
  world.push(tree, "AB1 is built\n\n[skip ci]\n\nCollab-Status: done", { "a.txt": "A\n" });

  const land = world.lane("land", "heron", "supervisor", "--why", "AB1: a capital");
  assert.equal(land.status, 0, land.text);
  assert.equal(world.lane("open", "heron", "supervisor").status, 0);
  // The board moves on main while the pull request is open, and the merge keeps it.
  sh(factory, "pull", "-q", "--ff-only", "origin", "main");
  world.push(factory, "A row", { "NEXT.md": "## In flight\n\nthe set is open\n" });
  const merged = world.lane("merge", "heron", "supervisor");
  assert.match(merged.text, /^merged pull request 7/);
  assert.equal(sh(origins.factory, "show", "main:a.txt"), "A");
  assert.match(sh(origins.factory, "show", "main:NEXT.md"), /the set is open/);
});
