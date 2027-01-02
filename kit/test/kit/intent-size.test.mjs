// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The size of a wave set, from the facts of a machine.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readMachine } from "../../lib/intent/machine.mjs";
import { lanesOf, measuredMinutes, MINUTES, proposeSize, timeText } from "../../lib/intent/size.mjs";

const BIG = { place: "laptop", cores: 16, memory: 64, load: 2 };
const SMALL = { place: "laptop", cores: 4, memory: 8, load: 1 };
const CLOUD = { place: "cloud", cores: 4, memory: 16, load: 0.3 };
const best = (facts) => proposeSize(facts).choices.find(({ recommended }) => recommended);
const reasonsOf = (facts) => proposeSize(facts).reasons.join("\n");

test("a large laptop takes the most lanes that were measured, a small one takes one, a cloud session two", () => {
  assert.deepEqual([BIG, SMALL, CLOUD].map((machine) => lanesOf(machine).lanes), [5, 1, 2]);
});

test("memory can be the limit", () => {
  assert.deepEqual([lanesOf({ ...BIG, memory: 16 }).lanes, lanesOf({ ...BIG, memory: 4 }).lanes], [4, 1]);
});

test("other work on the machine takes lanes away, and a full machine is named", () => {
  assert.deepEqual([lanesOf({ ...BIG, load: 8 }).lanes, lanesOf({ ...BIG, load: 130 }).lanes], [4, 1]);
  assert.match(reasonsOf({ ...BIG, load: 130, tasks: 4 }), /It is full now/);
  assert.doesNotMatch(reasonsOf({ ...SMALL, tasks: 4 }), /full/);
});

test("two tasks on one page are one lane, one wave and one set", () => {
  const { tasks, sets, lanes, tasksInWave, waves, minutes } = best({ ...BIG, tasks: 2, groups: 1 });
  assert.deepEqual({ tasks, sets, lanes, tasksInWave, waves, minutes }, { tasks: 2, sets: 1, lanes: 1, tasksInWave: 2, waves: 1, minutes: 16 });
  assert.match(reasonsOf({ ...BIG, tasks: 2, groups: 1 }), /1 group of files is separate/);
});

test("a wave holds two tasks of a lane when that ends sooner, and the last wave can be smaller", () => {
  const { tasks, tasksInWave, waves, minutes } = best({ ...BIG, tasks: 3, groups: 1 });
  assert.deepEqual({ tasks, tasksInWave, waves, minutes }, { tasks: 3, tasksInWave: 2, waves: 2, minutes: 23 });
});

test("workers beyond the separate groups of files add no lane", () => {
  assert.equal(best({ ...BIG, tasks: 24, groups: 4, workers: 12 }).lanes, 4);
  assert.equal(best({ ...BIG, tasks: 24, groups: 24, workers: 12 }).lanes, 12);
});

test("the work goes to the workers when they are as many as the lanes of the machine, or more", () => {
  const where = (workers) => proposeSize({ ...BIG, tasks: 24, workers }).inCloud;
  assert.deepEqual([where(0), where(4), where(5)], [false, false, true]);
});

test("a day given by the person is the one choice, and it bounds the set", () => {
  const { choices } = proposeSize({ ...SMALL, tasks: 24, groups: 8, hours: 1 });
  assert.equal(choices.length, 1);
  assert.ok(choices[0].minutes <= 60 && choices[0].tasks < 24);
});

test("every choice ends in its hours, but for one task that is longer", () => {
  for (const machine of [BIG, SMALL, CLOUD]) for (const tasks of [1, 5, 24, 60]) {
    for (const { hours, minutes, tasks: inSet, tasksInWave, waves } of proposeSize({ ...machine, tasks }).choices) {
      assert.ok(minutes <= hours * 60 || inSet === 1, `${tasks} tasks: ${minutes} minutes in ${hours} h`);
      assert.ok(tasksInWave * waves >= inSet);
    }
  }
  assert.equal(best({ ...SMALL, tasks: 3, hours: 0.1 }).tasks, 1);
});

test("a budget bounds the tasks at the high price, and one task is the least", () => {
  assert.equal(best({ ...BIG, tasks: 24, budget: 60 }).tasks, 5);
  assert.deepEqual(best({ ...BIG, tasks: 24, budget: 5 }).cost, { low: 3, high: 12 });
  assert.match(reasonsOf({ ...BIG, tasks: 24, budget: 5 }), /too little for that one/);
  assert.equal(best({ ...BIG, tasks: 24 }).cost, null);
});

test("with no measure of its own, a set takes the time of the measured sets", () => {
  assert.equal(best({ ...BIG, tasks: 4, groups: 2 }).minutes, 16);
  const afterPush = MINUTES.workers.end;
  for (const tasks of [10, 7]) assert.equal(best({ ...SMALL, tasks, workers: 5 }).minutes - afterPush, 105, `${tasks} tasks`);
  assert.match(reasonsOf({ ...BIG, tasks: 4 }), /They come from a measured set of 4 small tasks by sub-agents, 16 minutes/);
  assert.match(reasonsOf({ ...SMALL, tasks: 10, workers: 5 }), /They come from measured sets of 10 and of 7 tasks by cloud workers/);
});

test("the sets that the repository measured replace the defaults for their way of work, and a time of the person wins", () => {
  const row = (tasks, hoursToProd, workers) => ({ measures: { tasks: { value: tasks }, hoursToProd: { value: hoursToProd }, workers: { value: workers } } });
  // 10 tasks with 5 workers are 109 minutes by the defaults.
  const own = measuredMinutes([row(10, (109 * 2) / 60, 5), row(10, 109 / 60, 5), row(10, (109 * 9) / 60, 5), { measures: { tasks: { value: 3 }, hoursToProd: { unknown: "no deploy" } } }]);
  assert.deepEqual([own.workers.task, own.workers.gate, own.workers.end], [90, 30, 8]);
  assert.equal(own.agents, MINUTES.agents);
  const facts = { ...SMALL, tasks: 10, workers: 5, measured: own };
  assert.equal(proposeSize({ ...facts, hours: 8 }).choices[0].minutes, 218);
  assert.match(reasonsOf(facts), /They come from 3 sets that this repository measured/);
  assert.equal(proposeSize({ ...facts, hours: 8, given: { task: 10 } }).choices[0].minutes, 58);
  assert.match(reasonsOf({ ...facts, given: { task: 10 } }), /Those that you did not give come from 3 sets/);
  assert.doesNotMatch(reasonsOf({ ...facts, given: { task: 1, gate: 1, end: 1 } }), /come from/);
  assert.deepEqual(measuredMinutes([]), MINUTES);
});

test("there are at most four choices, one of them recommended", () => {
  for (let tasks = 1; tasks <= 80; tasks++) {
    const { choices } = proposeSize({ ...CLOUD, tasks });
    assert.ok(choices.length >= 1 && choices.length <= 4);
    assert.equal(choices.filter(({ recommended }) => recommended).length, 1);
  }
});

test("the machine is read, and a key is only seen to be there", () => {
  const { place, cores, memory, load, billed } = readMachine({ CLAUDE_CODE_REMOTE: "true", ANTHROPIC_API_KEY: "a" });
  assert.deepEqual([place, billed], ["cloud", true]);
  assert.ok(cores >= 1 && memory > 0 && load >= 0);
  assert.deepEqual([readMachine({}).place, readMachine({}).billed], ["laptop", false]);
});

test("a time is said in hours and minutes", () => {
  assert.deepEqual([45, 60, 80].map(timeText), ["45 min", "1 h", "1 h 20 min"]);
});
