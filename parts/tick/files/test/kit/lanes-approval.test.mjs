// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Who and what approves a wave set in the cloud, and its merge.

import assert from "node:assert/strict";
import { test } from "node:test";
import { START, brief, documentOf, openedWorld, refusesToMerge, sh } from "./lane-world.mjs";

test("a set whose document does not merge in the cloud stops with a question", () => {
  refusesToMerge(openedWorld(documentOf([brief("AB1")], { merge: "" })), /^bin\/lane: question\n[\s\S]*question approval: the document of heron did not say "Merge in the cloud: shop"/);
});

test("words that came after the approval do not merge a set, and a new approval does", () => {
  const world = openedWorld(documentOf([brief("AB1")], { merge: "" }));
  sh(world.factory, "pull", "-q", "--ff-only", "origin", "main");
  world.push(world.factory, "The document changes", { "WAVE_SET_HERON.md": documentOf([brief("AB1")]) });
  refusesToMerge(world, /question approval: .* when it was approved/);
  world.command(START);
  assert.match(world.lane("merge", "heron", "shop").text, /^merged pull request 7/);
});
