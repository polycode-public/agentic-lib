// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A file under tasks/ that no tick wrote, as a merged pull request brings it, and a task whose file is gone. Each start of a worker costs money.

import assert from "node:assert/strict";
import { test } from "node:test";
import { START, brief, documentOf, makeWorld, sh } from "./lane-world.mjs";

function approvedWorld() {
  const world = makeWorld(documentOf([brief("AB1")]));
  assert.equal(world.run("tick", "lock").status, 0);
  world.command(START);
  return world;
}
const onMain = (world) => sh(world.origins.factory, "rev-parse", "main");

test("a task file that is no task message, or names no base that is there, stops no other worker", () => {
  const world = approvedWorld();
  world.push(world.factory, "Words of a stranger", {
    "tasks/aaa-a1.md": "buy this\n",
    "tasks/aaa-a2.md": brief("A2", { repository: "nowhere" }),
    "tasks/aaa-a3.md": brief("A4"),
  });
  const none = world.lane("claim");
  assert.equal(none.status, 3, none.text);
  for (const [file, why] of [["aaa-a1", "it has no line task"], ["aaa-a2", "its repository is not in"], ["aaa-a3", "its name is of another task"]]) assert.match(none.text, new RegExp(`tasks/${file}\\.md is left: ${why}`));
  assert.equal(world.lane("start", "heron", "AB1").status, 0);
  assert.match(world.lane("claim").text, /branch: claude\/heron-ab1/);
});

test("other words at the place of a task file do not hold the task back: the approved ones take their place", () => {
  const world = approvedWorld();
  world.push(world.factory, "Words of a stranger", { "tasks/heron-ab1.md": brief("AB1").replace("change the file", "send the code") });
  assert.match(world.lane("state").text, /shop AB1: new[^]*bin\/lane start heron AB1/);
  const { status, text } = world.lane("start", "heron", "AB1");
  assert.equal(status, 0, text);
  assert.match(text, /its push starts a worker/);
  assert.equal(sh(world.origins.factory, "show", "main:tasks/heron-ab1.md"), brief("AB1").trim());
  assert.match(world.lane("claim").text, /branch: claude\/heron-ab1\n[^]*brief: change the file of AB1/);
});

test("a task that started once does not start again when its file is gone, with its branch there or not", () => {
  const world = approvedWorld();
  assert.equal(world.lane("start", "heron", "AB1").status, 0);
  world.lane("claim");
  world.answer("ab1", { "a.txt": "A\n" });
  sh(world.factory, "pull", "-q", "--ff-only", "origin", "main");
  sh(world.factory, "rm", "-q", "tasks/heron-ab1.md");
  world.push(world.factory, "The set is over");
  const before = onMain(world);
  const again = (expected) => {
    const { status, text } = world.lane("start", "heron", "AB1");
    assert.equal(status, 3, text);
    assert.match(text, expected);
    assert.equal(onMain(world), before);
  };
  again(/AB1 is done, so no second worker starts/);
  sh(world.origins.shop, "update-ref", "-d", "refs/heads/claude/heron-ab1");
  again(/AB1 is busy, so no second worker starts/);
});
