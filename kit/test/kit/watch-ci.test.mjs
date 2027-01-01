// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The lines of bin/watch-ci, which the skill watch reads, against a gh that refuses GraphQL.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { HEAD, RUN, makeGhWorld } from "./gh-world.mjs";

const skip = spawnSync("jq", ["--version"]).status !== 0 && "there is no jq";
const onBranch = (...runs) => ({ "actions/runs?branch=claude/a": { workflow_runs: runs } });

// Runs the watch, and calls each step of `steps` when its line comes.
function watch(world, steps = []) {
  const child = spawn(join(world.home, "bin/watch-ci"), [join(world.home, "watch")], { cwd: world.home, env: { ...world.env, WATCH_CI_SLEEP: "0.2" } });
  const left = [...steps];
  let text = "";
  child.stdout.on("data", (data) => {
    text += data;
    while (left.length && left[0][0].test(text)) left.shift()[1]();
  });
  return new Promise((done) => child.on("close", (status) => done({ status, lines: text.trim().split("\n") })));
}

test("a green pull request is mergeable one time, and the watch ends with its tally", { skip }, async () => {
  const world = makeGhWorld();
  world.set({});
  assert.deepEqual(await watch(world), { status: 0, lines: [`MERGEABLE #7 claude/a (${HEAD})`, "SEEDED: 1 latest runs in scope, 0 in flight, 0 red already, 0 cancelled already", "TALLY: all terminal, 1 latest runs, 0 red, 0 cancelled"] });
});

test("a run that goes red and one that is cancelled have the name of their workflow", { skip }, async () => {
  const world = makeGhWorld();
  const other = { ...RUN, id: 2, workflow_id: 12 };
  world.set(onBranch({ ...RUN, status: "in_progress", conclusion: null }, { ...other, status: "queued", conclusion: null }));
  const end = () => world.set({ ...onBranch({ ...RUN, conclusion: "failure" }, { ...other, conclusion: "cancelled" }), "actions/workflows": { workflows: [{ id: 11, name: "test" }, { id: 12, name: "deploy" }] } });
  const { status, lines } = await watch(world, [[/SEEDED/, end]]);
  assert.equal(status, 0);
  assert.deepEqual(lines, ["SEEDED: 2 latest runs in scope, 2 in flight, 0 red already, 0 cancelled already", "RED claude/a test run 1 (failure)", "CANCELLED claude/a deploy run 2", "TALLY: all terminal, 2 latest runs, 1 red, 1 cancelled"]);
});

test("a pull request with no run is not mergeable", { skip }, async () => {
  const world = makeGhWorld();
  world.set({ ...onBranch(), "actions/runs?branch=main": { workflow_runs: [{ ...RUN, event: "push" }] } });
  const { lines } = await watch(world);
  assert.ok(!lines.some((line) => line.startsWith("MERGEABLE")), lines.join("\n"));
});

test("a list that was not read never ends the watch with a tally", { skip }, async () => {
  const world = makeGhWorld();
  const main = { "actions/runs?branch=main": { workflow_runs: [{ ...RUN, event: "push" }] } };
  world.set({ ...main, "pulls": { http: 502 } });
  const { lines } = await watch(world, [[/(FAILED[\s\S]*){4}/, () => world.set(main)]]);
  assert.match(lines[0], /^PR LIST FAILED: /);
  assert.ok(lines.indexOf("TALLY: all terminal, 2 latest runs, 0 red, 0 cancelled") > 4, lines.join("\n"));
});
