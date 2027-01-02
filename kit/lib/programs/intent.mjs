// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/intent, which describes its use.

import { join } from "node:path";
import { parseArgs } from "node:util";
import { readIntent } from "../intent/intent.mjs";
import { countWorkers, readMachine } from "../intent/machine.mjs";
import { COST, measuredMinutes, proposeSize, timeText } from "../intent/size.mjs";
import { rowsOf } from "../measure/rows.mjs";
import { HERE, readRepositories } from "../repositories.mjs";

const fail = (message) => {
  console.error(`bin/intent: ${message}`);
  process.exit(2);
};

const NUMBERS = ["tasks", "groups", "hours", "budget", "workers", "task-minutes", "gate-minutes", "end-minutes", "task-cost"];
const ZERO = ["workers"];
let read;
try {
  read = parseArgs({ allowPositionals: true, options: { billed: { type: "boolean" }, ...Object.fromEntries(NUMBERS.map((name) => [name, { type: "string" }])) } });
} catch (error) {
  fail(error.message);
}
const { values, positionals } = read;
const [command = "state", ...rest] = positionals;
if (rest.length || !["state", "check", "size"].includes(command)) fail("usage: bin/intent [check | size --tasks <n>]");
if (command !== "size" && Object.keys(values).length) fail("the options are for bin/intent size");

const NEXT = {
  template: "INTENT.md has only the text of the template. Next: write one paragraph in it, or type /build-intent.",
  unplanned: "INTENT.md is written, and no plan has its criteria. Next: /build-intent plans it.",
  changed: "INTENT.md and the plans differ. Next: /build-intent plans the difference.",
  broken: "A plan has a hole in its map. Next: correct the plan.",
  building: "Next: /build-intent goes on with the tasks that are open.",
  done: "Each criterion has its proof. Nothing is open until INTENT.md changes.",
};

function printState() {
  const { state, elsewhere, criteria, differences, problems } = readIntent(HERE);
  for (const { label, text, done, tasks, proof, checkedBy, result } of criteria) {
    const work = tasks.length ? tasks.map((task) => `${task.label} ${task.done ? "done" : "open"}`).join(", ") : "no task";
    const check = done ? `Proved: ${result ?? "no result is written"}` : `${work}. Proof: ${proof || "none"}, by ${checkedBy || "nobody"}`;
    console.log(`${label ?? "--"} ${done ? "done" : "open"}  ${text}${state === "unplanned" ? "" : `\n         ${check}`}`);
  }
  for (const line of differences) console.log(`DIFFERENT  ${line}`);
  for (const line of problems) console.log(`HOLE  ${line}`);
  console.log(NEXT[state] ?? `The intent and its plans are read together, and ${elsewhere} is in another repository. Next: run bin/intent in the supervisor, with the product beside it.`);
  return ["changed", "broken", "unplanned", "template"].includes(state);
}

function printSize() {
  const given = {};
  for (const name of NUMBERS) {
    if (values[name] === undefined) continue;
    const number = Number(values[name]);
    if (!Number.isFinite(number) || number < 0 || (number === 0 && !ZERO.includes(name))) fail(`--${name} is a number above 0, and not ${values[name]}`);
    given[name] = number;
  }
  if (!given.tasks) fail("--tasks is needed: the number of tasks that the intent takes");
  for (const name of ["tasks", "groups", "workers"]) if (given[name] !== undefined && !Number.isInteger(given[name])) fail(`--${name} is a whole number`);
  const machine = readMachine();
  const workers = given.workers ?? countWorkers(HERE, readRepositories());
  const billed = machine.billed || values.billed || given.budget !== undefined;
  const { choices, reasons } = proposeSize({
    ...machine,
    ...given,
    workers,
    billed,
    measured: measuredMinutes(rowsOf(join(HERE, "measures/wave-sets.jsonl"))),
    given: Object.fromEntries(["task", "gate", "end"].filter((name) => given[`${name}-minutes`]).map((name) => [name, given[`${name}-minutes`]])),
    cost: given["task-cost"] ? { low: given["task-cost"], high: given["task-cost"] } : COST,
  });
  console.log(`${machine.place === "cloud" ? "This cloud session" : "This computer"}: ${machine.cores} cores, ${Math.round(machine.memory)} GB, load ${machine.load.toFixed(1)}. Cloud workers: ${workers || "none"}. ${billed ? "The work is billed by use." : "No key that is billed by use is set."}\n`);
  console.log("| Tasks in a set | Sets | Lanes at once | Tasks in a wave | Waves in a set | Time of a set |\n|---|---|---|---|---|---|");
  for (const { tasks, sets, lanes, tasksInWave, waves, minutes, cost, recommended } of choices) {
    const price = cost ? `, ${cost.low === cost.high ? cost.low : `${cost.low} to ${cost.high}`} USD` : "";
    console.log(`| ${tasks}${recommended ? " (recommended)" : ""} | ${sets} | ${lanes} | ${tasksInWave} | ${waves} | ${timeText(minutes)}${price} |`);
  }
  console.log(`\nWhy:\n${reasons.map((reason) => `- ${reason}`).join("\n")}`);
}

if (command === "size") printSize();
else {
  const isOpen = printState();
  if (command === "check" && isOpen) process.exitCode = 1;
}
