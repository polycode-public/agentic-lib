// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The size of a wave set, from the facts of a machine.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMachine } from "../../lib/intent/machine.mjs";
import { lanesOf, proposeSize, timeText } from "../../lib/intent/size.mjs";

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
  assert.deepEqual({ tasks, sets, lanes, tasksInWave, waves, minutes }, { tasks: 2, sets: 1, lanes: 1, tasksInWave: 2, waves: 1, minutes: 80 });
  assert.match(reasonsOf({ ...BIG, tasks: 2, groups: 1 }), /1 group of files is separate/);
});

test("a wave holds two tasks of a lane when that ends sooner, and the last wave can be smaller", () => {
  const { tasks, tasksInWave, waves, minutes } = best({ ...BIG, tasks: 3, groups: 1 });
  assert.deepEqual({ tasks, tasksInWave, waves, minutes }, { tasks: 3, tasksInWave: 2, waves: 2, minutes: 110 });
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
  const { choices } = proposeSize({ ...SMALL, tasks: 24, groups: 8, hours: 3 });
  assert.equal(choices.length, 1);
  assert.ok(choices[0].minutes <= 180 && choices[0].tasks < 24);
});

test("every choice ends in its hours, but for one task that is longer", () => {
  for (const machine of [BIG, SMALL, CLOUD]) for (const tasks of [1, 5, 24, 60]) {
    for (const { hours, minutes, tasks: inSet, tasksInWave, waves } of proposeSize({ ...machine, tasks }).choices) {
      assert.ok(minutes <= hours * 60 || inSet === 1, `${tasks} tasks: ${minutes} minutes in ${hours} h`);
      assert.ok(tasksInWave * waves >= inSet);
    }
  }
  assert.equal(best({ ...SMALL, tasks: 3, hours: 0.5 }).tasks, 1);
});

test("a budget bounds the tasks at the high price, and one task is the least", () => {
  assert.equal(best({ ...BIG, tasks: 24, budget: 60 }).tasks, 5);
  assert.deepEqual(best({ ...BIG, tasks: 24, budget: 5 }).cost, { low: 3, high: 12 });
  assert.match(reasonsOf({ ...BIG, tasks: 24, budget: 5 }), /too little for that one/);
  assert.equal(best({ ...BIG, tasks: 24 }).cost, null);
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
