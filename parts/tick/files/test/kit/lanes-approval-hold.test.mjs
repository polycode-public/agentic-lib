// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Who and what approves a wave set in the cloud, and its merge.

import assert from "node:assert/strict";
import { test } from "node:test";
import { START, brief, documentOf, makeWorld, openedWorld, refusesToMerge } from "./lane-world.mjs";

test("a hold after the approval stops the set, also when a tick has not read it", () => {
  const world = openedWorld();
  const hold = world.command({ command: "hold-set", set: "heron" }, { take: false });
  refusesToMerge(world, new RegExp(`question approval: the command ${hold} holds it`));
  assert.match(world.lane("start", "heron", "AB1").text, /not approved/);
});

test("an approval that a named person did not push approves nothing", () => {
  const world = makeWorld(documentOf([brief("AB1")]));
  assert.equal(world.run("tick", "lock").status, 0);
  world.command(START);
  world.command(START, { by: "mallory", take: false });
  assert.match(world.lane("start", "heron", "AB1").text, /not approved/);
  world.setHub({ author: "mallory" });
  assert.match(world.lane("state").text, /not approved/);
});
