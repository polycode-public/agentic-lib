// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The lines of bin/watch-ci, which the skill watch reads, against a gh that refuses GraphQL.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, test } from "node:test";
import { HEAD, RUN, makeGhWorld } from "./gh-world.mjs";

const skip = spawnSync("jq", ["--version"]).status !== 0 && "there is no jq";
const onBranch = (...runs) => ({ "actions/runs?branch=claude/a": { workflow_runs: runs } });

// Runs the watch, and calls each step of `steps` when its line comes.
function watch(world, steps = []) {
  const child = spawn(join(world.home, "bin/watch-ci"), [join(world.home, "watch")], { cwd: world.home, env: { ...world.env, WATCH_CI_SLEEP: "0.02" } });
  const left = [...steps];
  let text = "";
  child.stdout.on("data", (data) => {
    text += data;
    while (left.length && left[0][0].test(text)) left.shift()[1]();
  });
  // A watch that does not end by itself is a fault, and has the status null.
  const limit = setTimeout(() => child.kill("SIGKILL"), 20000);
  return new Promise((done) => child.on("close", (status) => { clearTimeout(limit); done({ status, lines: text.trim().split("\n") }); }));
}

// Calls `step` when the watch has read GitHub in `count` more whole cycles. Each cycle starts with the list of pull requests.
function afterCycles(world, count, step) {
  const cycles = () => world.reads().filter((path) => path.startsWith("pulls?state=open") && path.endsWith("&page=1")).length;
  const end = cycles() + count + 1;
  const timer = setInterval(() => {
    if (cycles() < end) return;
    clearInterval(timer);
    step();
  }, 10);
  // The watch can end before that, when it has a fault.
  timer.unref();
}

// Each case has a world of its own, and waits for programs, so the cases run side by side.
describe("the watch", { concurrency: true }, () => {
  test("a green pull request is mergeable one time, and the watch ends with its tally", { skip }, async () => {
    const world = makeGhWorld();
    world.set({});
    assert.deepEqual(await watch(world), { status: 0, lines: [`MERGEABLE #7 claude/a (${HEAD})`, "SEEDED: 1 latest runs in scope, 0 in flight, 0 red already, 0 cancelled already", "TALLY: all terminal, 1 latest runs, 0 red, 0 cancelled"] });
  });

  test("a run that goes red and one that is cancelled have the name of their workflow", { skip }, async () => {
    const world = makeGhWorld();
    const other = { ...RUN, id: 2, workflow_id: 12 };
    // The names are there from the start: the answers can change in a cycle, after it has read the names.
    const names = { "actions/workflows": { workflows: [{ id: 11, name: "test" }, { id: 12, name: "deploy" }] } };
    world.set({ ...onBranch({ ...RUN, status: "in_progress", conclusion: null }, { ...other, status: "queued", conclusion: null }), ...names });
    const end = () => world.set({ ...onBranch({ ...RUN, conclusion: "failure" }, { ...other, conclusion: "cancelled" }), ...names });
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

  test("a pull request on the second page is watched too", { skip }, async () => {
    const world = makeGhWorld();
    const draft = (number) => ({ number, draft: true, head: { ref: "claude/a", sha: HEAD } });
    const last = { number: 101, draft: false, head: { ref: "claude/z", sha: HEAD } };
    world.set({ "pulls?state=open&per_page=100&page=1": Array.from({ length: 100 }, (_, index) => draft(index + 1)), "pulls?state=open&per_page=100&page=2": [last], "actions/runs?branch=claude/z": { workflow_runs: [{ ...RUN, conclusion: "success", head_branch: "claude/z" }] } });
    // One cycle over two pages shows it. The next cycles have one pull request, and end the watch.
    const { status, lines } = await watch(world, [[/MERGEABLE #101/, () => world.set({})]]);
    assert.equal(status, 0);
    assert.ok(lines.includes(`MERGEABLE #101 claude/z (${HEAD})`), lines.join("\n"));
  });

  test("a red push of main behind a page of schedules is reported", { skip }, async () => {
    const world = makeGhWorld();
    const schedules = Array.from({ length: 100 }, (_, index) => ({ ...RUN, id: 1000 + index, event: "schedule", head_branch: "main" }));
    const main = (run) => ({ "actions/runs?branch=main": { workflow_runs: schedules }, "actions/runs?branch=main&event=push&per_page=100": { workflow_runs: [{ ...RUN, id: 50, event: "push", head_branch: "main", ...run }] }, "actions/runs?branch=main&event=pull_request&per_page=100": { workflow_runs: [] } });
    world.set(main({ status: "in_progress", conclusion: null }));
    const { lines } = await watch(world, [[/SEEDED/, () => world.set(main({ conclusion: "failure" }))]]);
    assert.ok(lines.includes("RED main test run 50 (failure)"), lines.join("\n"));
  });

  test("two workflows with one name each have their latest run", { skip }, async () => {
    const world = makeGhWorld();
    const workflows = { "actions/workflows": { workflows: [{ id: 11, name: "test" }, { id: 12, name: "test" }] } };
    const second = { ...RUN, id: 2, workflow_id: 12 };
    world.set({ ...workflows, ...onBranch({ ...RUN, status: "in_progress", conclusion: null }, second) });
    const { lines } = await watch(world, [[/SEEDED/, () => world.set({ ...workflows, ...onBranch({ ...RUN, conclusion: "failure" }, second) })]]);
    assert.ok(lines.includes("RED claude/a test run 1 (failure)"), lines.join("\n"));
    assert.ok(!lines.some((line) => line.startsWith("MERGEABLE")));
  });

  test("a run that was started again and is red again is reported again", { skip }, async () => {
    for (const [first, line] of [["failure", "RED claude/a test run 1 (failure)"], ["cancelled", "CANCELLED claude/a test run 1"]]) {
      const world = makeGhWorld();
      const attempt = (run_attempt, conclusion) => () => world.set(onBranch({ ...RUN, run_attempt, conclusion, status: conclusion ? "completed" : "in_progress" }));
      attempt(1, null)();
      const { lines } = await watch(world, [[/SEEDED/, attempt(1, first)], [/(RED|CANCELLED) /, attempt(2, null)]].concat([[/(RED|CANCELLED) /, () => afterCycles(world, 3, attempt(2, "failure"))]]));
      assert.deepEqual(lines.filter((text) => /^(RED|CANCELLED) /.test(text)), [line, "RED claude/a test run 1 (failure)"]);
    }
  });

  test("a run that GitHub gave up is red, and its pull request is not mergeable", { skip }, async () => {
    const world = makeGhWorld();
    world.set(onBranch({ ...RUN, conclusion: "stale" }));
    const { lines } = await watch(world);
    assert.deepEqual(lines, ["SEEDED: 1 latest runs in scope, 0 in flight, 1 red already, 0 cancelled already", "TALLY: all terminal, 1 latest runs, 1 red, 0 cancelled"]);
  });

  test("a branch whose runs are not read, and a run that waits for a person, each have a line while the watch goes on", { skip }, async () => {
    const world = makeGhWorld();
    world.set({ "actions/runs?branch=claude/a": { http: 403 }, "actions/runs?branch=main": { workflow_runs: [{ ...RUN, event: "push", head_branch: "main" }] } });
    const unread = await watch(world, [[/(RUNS FAILED claude\/a[\s\S]*){3}/, () => world.set({})]]);
    assert.match(unread.lines.at(-1), /^TALLY/);

    const other = makeGhWorld();
    other.set(onBranch({ ...RUN, status: "waiting", conclusion: null }));
    const { lines } = await watch(other, [[/WAITING/, () => afterCycles(other, 4, () => other.set({}))]]);
    assert.deepEqual(lines.filter((line) => line.startsWith("WAITING")), ["WAITING claude/a test run 1: a person must approve it"]);
    assert.match(lines.at(-1), /^TALLY/);
  });

  test("the tally names a head that has no run, and is then no green", { skip }, async () => {
    const world = makeGhWorld();
    const head = { number: 7, draft: true, head: { ref: "claude/a", sha: "b".repeat(40) } };
    world.set({ "pulls": [head] });
    const { lines } = await watch(world);
    assert.equal(lines.at(-1), "TALLY: all terminal, 1 latest runs, 0 red, 0 cancelled, no run on the head of: claude/a");
  });

  test("a list that was not read never ends the watch with a tally", { skip }, async () => {
    const world = makeGhWorld();
    const main = { "actions/runs?branch=main": { workflow_runs: [{ ...RUN, event: "push" }] } };
    world.set({ ...main, "pulls": { http: 502 } });
    const { lines } = await watch(world, [[/(FAILED[\s\S]*){4}/, () => world.set(main)]]);
    assert.match(lines[0], /^PR LIST FAILED: /);
    assert.ok(lines.indexOf("TALLY: all terminal, 2 latest runs, 0 red, 0 cancelled") > 4, lines.join("\n"));
  });
});
