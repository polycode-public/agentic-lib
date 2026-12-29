// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The landing of the lanes of a set in the cloud: a conflict, a lane on a lane, and words that stop runs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { START, brief, documentOf, makeWorld, sh } from "./lane-world.mjs";

test("a lane that does not join cleanly lands nothing", () => {
  const world = makeWorld(documentOf([brief("AB1"), brief("AB2")]));
  world.run("tick", "lock");
  world.command(START);
  for (const [task, text] of [["AB1", "one\n"], ["AB2", "two\n"]]) {
    world.lane("start", "heron", task);
    world.lane("claim");
    world.answer(task.toLowerCase(), { "a.txt": text });
  }
  const { status, text } = world.lane("land", "heron", "shop", "--why", "AB1: x", "--why", "AB2: y");
  assert.equal(status, 1);
  assert.match(text, /claude\/heron-ab2 does not join claude\/heron-set/);
  assert.equal(sh(world.origins.shop, "branch", "--list", "claude/heron-set"), "");
});

test("a lane on another lane starts when that one is done, and lands after it", () => {
  const world = makeWorld(documentOf([brief("AB1"), brief("AB2", { base: "claude/heron-ab1" })]));
  world.run("tick", "lock");
  world.command(START);
  assert.match(world.lane("start", "heron", "AB2").text, /built on AB1, and that is new/);
  world.lane("start", "heron", "AB1");
  world.lane("claim");
  world.answer("ab1", { "a.txt": "one\n" });
  assert.match(world.lane("state").text, /next:\n {2}bin\/lane start heron AB2\n?$/);
  world.lane("start", "heron", "AB2");
  world.lane("claim");
  world.answer("ab2", { "b.txt": "two\n" });
  assert.equal(world.lane("land", "heron", "shop", "--why", "AB1: x", "--why", "AB2: y").status, 0);
  assert.equal(sh(world.origins.shop, "diff", "--name-only", "claude/heron-set~1", "claude/heron-set"), "b.txt");
});

test("words that would stop the runs of the pull request are refused", () => {
  const world = makeWorld(documentOf([brief("AB1")]));
  world.run("tick", "lock");
  world.command(START);
  world.lane("start", "heron", "AB1");
  world.lane("claim");
  world.answer("ab1", { "a.txt": "A\n" });
  assert.match(world.lane("land", "heron", "shop", "--why", "AB1: quick [skip ci]").text, /would stop the runs/);
});
