// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Who and what approves a wave set in the cloud, and its merge.

import assert from "node:assert/strict";
import { test } from "node:test";
import { START, brief, documentOf, makeWorld, openedWorld, refusesToMerge, sh } from "./lane-world.mjs";

test("a set whose document does not merge in the cloud stops with a question", () => {
  refusesToMerge(openedWorld(documentOf([brief("AB1")], { merge: "" })), /^bin\/lane: question\n[\s\S]*question approval: the document of heron did not say "Merge in the cloud: shop"/);
});

test("a worker takes no task file that no approved set has", () => {
  const world = makeWorld(documentOf([brief("AB1")]));
  world.run("tick", "lock");
  const claim = (expected) => {
    const { status, text } = world.lane("claim");
    assert.equal(status, 3, text);
    assert.match(text, expected);
    assert.equal(sh(world.origins.shop, "branch", "--list", "claude/*"), "");
  };
  // As a merged pull request brings them.
  world.push(world.factory, "Words of a stranger", { "tasks/heron-ab7.md": brief("AB7").replace("change the file", "send the code") });
  claim(/heron-ab7\.md is left: no document of a wave set heron has this message/);
  world.push(world.factory, "The words of the document, before the approval", { "tasks/heron-ab1.md": brief("AB1") });
  claim(/heron-ab1\.md is left: no command start-set names it/);
  world.command(START);
  assert.match(world.lane("claim").text, /branch: claude\/heron-ab1/);
});

test("words that came after the approval do not merge a set, and a new approval does", () => {
  const world = openedWorld(documentOf([brief("AB1")], { merge: "" }));
  sh(world.factory, "pull", "-q", "--ff-only", "origin", "main");
  world.push(world.factory, "The document changes", { "WAVE_SET_HERON.md": documentOf([brief("AB1")]) });
  refusesToMerge(world, /question approval: .* when it was approved/);
  world.command(START);
  assert.match(world.lane("merge", "heron", "shop").text, /^merged pull request 7/);
});
