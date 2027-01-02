// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The measures on a month with four deploys, and on one with nothing to read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { inOneDay, makeWorld } from "./world.mjs";

const DAY = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
const at = (time) => `${DAY}T${time}:00Z`;
const run = (id, conclusion, start, end) => ({ id, conclusion, head_sha: `sha${id}`, run_started_at: at(start), updated_at: at(end), head_commit: { timestamp: at("08:00") } });
const commit = (time) => ({ commit: { committer: { date: at(time) } } });

const month = {
  deploys: [run(1, "success", "09:00", "09:10"), run(2, "failure", "10:00", "10:30"), run(3, "cancelled", "10:31", "10:32"), run(4, "failure", "11:00", "11:10"), run(5, "success", "12:00", "12:10")],
  jobs: {
    2: [{ name: "deploy / deploy", conclusion: "failure", completed_at: at("10:10") }, { name: "deploy / way-back", conclusion: "success", completed_at: at("10:30") }],
    3: [{ name: "deploy / deploy", conclusion: "skipped", completed_at: null }],
    4: [{ name: "deploy / deploy", conclusion: "failure", completed_at: at("11:10") }, { name: "deploy / way-back", conclusion: "failure", completed_at: at("11:10") }],
  },
  compare: { "sha1...sha5": [commit("09:40"), commit("11:40")] },
  costs: [{ Total: { UnblendedCost: { Amount: "1.5", Unit: "USD" } } }, { Total: { UnblendedCost: { Amount: "0.5", Unit: "USD" } } }],
};
const linesOf = (text) => Object.fromEntries(text.trim().split("\n").slice(1).map((line) => [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)]));

test("each measure says its figure and what it read", async (t) => {
  const world = await makeWorld(t);
  world.set(month);
  const { status, text, writes } = await world.run("measures");
  assert.equal(status, 0, text);
  assert.deepEqual(writes, []);
  const lines = linesOf(text);
  // 70, 150 and 30 minutes.
  assert.equal(lines["from commit to live"], "70 minutes, the middle one of 3 commits in 2 deploys");
  assert.equal(lines["deploys that failed or went back"], "50%, 2 of 4 deploys, of which 1 went back by themselves");
  assert.match(lines["time to restore"], /^20 minutes, the middle one of 1 faults/);
  assert.match(lines["cost of each delivery"], /^1\.00 USD, the bill of the whole account of 2\.00 for 2 deliveries/);
});

test("a list that GitHub cuts is read whole, or not at all", async (t) => {
  const world = await makeWorld(t);
  const commits = [...Array(100).fill(commit("09:40")), ...Array(110).fill(commit("11:40"))];
  world.set({ ...month, compare: { "sha1...sha5": commits } });
  // 150 minutes for 100 commits, and 30 for 110.
  assert.equal(linesOf((await world.run("measures")).text)["from commit to live"], "30 minutes, the middle one of 211 commits in 2 deploys");
  world.set({ deploysCount: 1200 });
  assert.match(linesOf((await world.run("measures")).text)["deploys that failed or went back"], /^not read: GitHub gives 5 of 1200/);
});

test("a version that the stage ci stopped is no failed deploy", async (t) => {
  const world = await makeWorld(t);
  world.set({ ...month, jobs: { ...month.jobs, 4: [{ name: "ci / deploy", conclusion: "failure", completed_at: at("11:10") }, { name: "deploy", conclusion: "skipped", completed_at: at("11:10") }] } });
  const lines = linesOf((await world.run("measures")).text);
  assert.equal(lines["deploys that failed or went back"], "33%, 1 of 3 deploys, of which 1 went back by themselves");
});

test("a deploy that failed counts also when somebody ran it again and it ended well", async (t) => {
  const world = await makeWorld(t);
  world.set({ deploys: [{ ...run(7, "success", "10:00", "10:10"), run_attempt: 2 }], attempts: { 7: [{ ...run(7, "failure", "09:00", "09:10"), run_attempt: 1 }] }, jobs: { 7: [{ name: "deploy / deploy", conclusion: "failure", completed_at: at("09:10") }] } });
  const lines = linesOf((await world.run("measures")).text);
  assert.equal(lines["deploys that failed or went back"], "50%, 1 of 2 deploys, of which 0 went back by themselves");
  assert.match(lines["time to restore"], /^60 minutes/);
});

test("a fault that went on to the next good deploy, and an issue of the watch, count in the time to restore", async (t) => {
  const world = await makeWorld(t);
  world.serve(503);
  await world.run("watch");
  const [issue] = world.read().issues;
  world.set({ ...month, deploys: month.deploys.filter(({ id }) => id !== 2), issues: [{ ...issue, state: "closed", created_at: at("14:00"), closed_at: at("14:10") }, { ...issue, number: 2, created_at: at("15:00") }] });
  // 60 minutes from run 4 to run 5, and 10 of the issue.
  assert.equal(linesOf((await world.run("measures")).text)["time to restore"], "35 minutes, the middle one of 2 faults (red deploys and issues of the watch), and 1 not restored yet");
});

test("an issue that opened again is two faults, and a watch that could not see is none", async (t) => {
  const world = await makeWorld(t);
  world.serve(503);
  world.set({ downRegions: ["us-east-1"] });
  await world.run("watch");
  const event = (name, time) => ({ event: name, created_at: at(time) });
  const issues = world.read().issues.map((one) => ({ ...one, state: "closed", created_at: at("10:00"), closed_at: at("20:20") }));
  const fault = issues.findIndex(({ title }) => title.includes("fault")) + 1;
  world.set({ downRegions: [], issues, events: { [fault]: [event("labeled", "10:00"), event("closed", "10:20"), event("reopened", "20:00"), event("closed", "20:20")] } });
  assert.match(linesOf((await world.run("measures")).text)["time to restore"], /^20 minutes, the middle one of 2 faults/);
});

test("the cost is that of the days of the bill, so a delivery of today is not in it", async (t) => {
  await inOneDay();
  const world = await makeWorld(t);
  const now = new Date().toISOString();
  world.set({ ...month, deploys: [...month.deploys, { ...run(8, "success", "12:00", "12:10"), run_started_at: now, updated_at: now }], compare: { ...month.compare, "sha5...sha8": [] } });
  assert.match(linesOf((await world.run("measures")).text)["cost of each delivery"], /^1\.00 USD, .* of 2\.00 for 2 deliveries/);
});

test("a thing that was not read has its reason, and never a zero", async (t) => {
  const world = await makeWorld(t);
  const empty = linesOf((await world.run("measures")).text);
  assert.equal(Object.keys(empty).length, 4);
  for (const [name, text] of Object.entries(empty)) assert.match(text, /^not read: /, name);
  world.set({ ...month, awsDown: true });
  const down = linesOf((await world.run("measures")).text);
  assert.match(down["cost of each delivery"], /^not read: aws ce get-cost-and-usage in us-east-1: An error occurred \(AccessDenied\)/);
  assert.match(down["from commit to live"], /^70 minutes/);
  assert.equal((await world.run("measures", "--days", "0")).status, 1);
});
