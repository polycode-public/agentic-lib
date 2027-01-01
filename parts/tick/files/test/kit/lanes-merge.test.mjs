// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What stops the landing and the merge of a wave set in the cloud.

import assert from "node:assert/strict";
import { test } from "node:test";
import { answerOf, mergeableGate, readGates, requiredGate, reviewGate, runGate, threadGate } from "../../lib/state/merge.mjs";
import { PASSED, brief, documentOf, openedWorld, refusesToMerge, sh } from "./lane-world.mjs";

test("a red run, a review comment, a moved lane and a strange commit each stop the merge", () => {
  const world = openedWorld();
  world.setHub({ runs: [{ ...PASSED, conclusion: "failure" }] });
  refusesToMerge(world, /^bin\/lane: stop\n[\s\S]*stop +runs: test ended with failure/);
  world.setHub({ runs: [PASSED], comments: [{ id: 1 }] });
  refusesToMerge(world, /^bin\/lane: question\n[\s\S]*question threads: a review comment is in no thread/);
  world.setHub({ threads: [{ resolved: false, outdated: true, path: "a.txt", line: 1, comment_ids: [1] }] });
  refusesToMerge(world, /stop +threads: 1 review threads are not resolved: a.txt/);
  world.setHub({ comments: [] });
  world.answer("ab1", { "a.txt": "AA\n" });
  refusesToMerge(world, /stop +landed: AB1 is moved/);
  assert.match(world.lane("state").text, /question: heron AB1 is moved/);
  sh(world.shop, "fetch", "-q", "origin");
  sh(world.shop, "switch", "-q", "-C", "claude/heron-set", "origin/claude/heron-set");
  world.push(world.shop, "By hand", { "b.txt": "x\n" });
  refusesToMerge(world, /AB1 is moved/);
  assert.match(world.lane("land", "heron", "shop", "--why", "AB1: x").text, /1 commits that no landing made/);
});

test("a second landing has a branch and a pull request of its own, and leaves the first as it was", () => {
  const text = documentOf([brief("AB1")]);
  const world = openedWorld(text);
  const first = sh(world.origins.shop, "rev-parse", "claude/heron-set");
  sh(world.factory, "pull", "-q", "--ff-only", "origin", "main");
  world.push(world.factory, "Land once more", { "WAVE_SET_HERON.md": text.replace("## Waves", "Landing number: 2\n\n## Waves") });
  assert.match(world.lane("state").text, /AB1: done[\s\S]*next:\n {2}bin\/lane land heron shop/);
  assert.match(world.lane("land", "heron", "shop", "--why", "AB1: a capital").text, /claude\/heron-set-2 is at [0-9a-f]{40}, with 1 new/);
  assert.match(world.lane("open", "heron", "shop").text, /pull request 7 is open now/);
  assert.equal(world.hub().pull.ref, "claude/heron-set-2");
  assert.match(world.lane("merge", "heron", "shop").text, /^merged pull request 7/);
  assert.equal(sh(world.origins.shop, "rev-parse", "claude/heron-set"), first);
  assert.equal(sh(world.origins.shop, "show", "main:a.txt"), "A");
});

test("a merge is proved also when GitHub deletes the branch of a merged pull request", () => {
  const world = openedWorld();
  world.setHub({ deletesBranch: true });
  const { status, text } = world.lane("merge", "heron", "shop");
  assert.equal(status, 0, text);
  assert.match(text, /^merged pull request 7/);
  assert.equal(sh(world.origins.shop, "branch", "--list", "claude/heron-set"), "");
  assert.match(world.lane("state").text, /no lane to move/);
});

test("each gate says pass for the one state that proves it", () => {
  const states = (gate, cases) => assert.deepEqual(cases.map(([value]) => gate(value).state), cases.map(([, state]) => state));
  const review = (state, login = "a") => ({ state, user: { login } });
  states(reviewGate, [[[], "pass"], [[review("CHANGES_REQUESTED")], "stop"], [[review("CHANGES_REQUESTED"), review("COMMENTED")], "stop"], [[review("CHANGES_REQUESTED"), review("APPROVED")], "pass"], [[review("CHANGES_REQUESTED"), review("APPROVED", "b")], "stop"]]);
  const thread = (resolved, ...ids) => ({ resolved, path: "a", comment_ids: ids });
  states(([comments, threads]) => threadGate(comments.map((id) => ({ id })), threads), [[[[], []], "pass"], [[[1], []], "question"], [[[1], [thread(false, 1)]], "stop"], [[[1, 2], [thread(true, 1, 2)]], "pass"], [[[1, 2], [thread(true, 1)]], "question"], [[[1, 2], [thread(true, 1), thread(false, 2)]], "stop"]]);
  const pull = { draft: false, mergeable: true, mergeable_state: "clean" };
  states(mergeableGate, [[pull, "pass"], [{ ...pull, draft: true }, "stop"], [{ ...pull, mergeable: false }, "stop"], [{ ...pull, mergeable: null }, "wait"], [{ ...pull, mergeable_state: "blocked" }, "wait"], [{ ...pull, mergeable_state: "unstable" }, "wait"]]);
  const again = { ...PASSED, id: 2 };
  states(runGate, [[[], "wait"], [[PASSED], "pass"], [[{ ...PASSED, event: "workflow_dispatch" }], "wait"], [[PASSED, { ...again, status: "in_progress", conclusion: null }], "wait"], [[{ ...PASSED, conclusion: "cancelled" }, again], "pass"], [[again, { ...PASSED, conclusion: "failure" }], "pass"], [[PASSED, { ...again, conclusion: "cancelled" }], "stop"], [[{ ...PASSED, conclusion: "skipped" }], "stop"]]);
  const rules = [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }];
  const check = (conclusion, id = 1) => ({ id, name: "test", status: "completed", conclusion });
  states((checks) => requiredGate(rules, checks), [[[], "wait"], [[check("success")], "pass"], [[check("skipped")], "pass"], [[check("failure")], "stop"], [[check("failure"), check("success", 2)], "pass"], [[check("success"), check("failure", 2)], "stop"]]);
  assert.equal(requiredGate([], []).state, "pass");
  assert.deepEqual([["pass", "wait", "question", "stop"], ["pass", "wait", "question"], ["pass", "wait"], ["pass"]].map((list) => answerOf(list.map((state) => ({ state })))), ["stop", "question", "wait", "pass"]);
});

test("a gate that GitHub did not answer is a question, and so are a repository with a merge gate of its own and a set in two products", async () => {
  const input = { number: 7, head: "a", lanes: [{ task: "AB1", state: "landed" }], strange: 0, approval: { id: "x", fromForm: true, merges: ["garden"], changed: [] } };
  const down = async () => {
    throw new Error("HTTP 502");
  };
  const gates = await readGates(down, { ...input, repository: { name: "garden", github: "org/garden", own_merge_gate: "yes" }, cloudSet: { set: "heron", briefs: [{ repository: "garden" }, { repository: "shop" }] } });
  const state = Object.fromEntries(gates.map((gate) => [gate.gate, gate.state]));
  assert.deepEqual(state, { "approval": "pass", "one product": "question", "own merge gate": "question", "landed": "pass", "head and merge": "question", "reviews": "question", "threads": "question", "runs": "question", "required checks": "question", "main is quiet": "question" });
});
