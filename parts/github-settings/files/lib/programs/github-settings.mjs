// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/github-settings, which describes its use.

import { createInterface } from "node:readline/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { makeGh } from "../github-settings/gh.mjs";
import { makePlan } from "../github-settings/plan.mjs";
import { findTarget } from "../github-settings/target.mjs";

const HERE = dirname(dirname(import.meta.dirname));
const USAGE = "usage: bin/github-settings plan|apply [--repo <short name>] [--yes]";

function print(title, lines) {
  if (lines.length === 0) return;
  console.log(`\n${title}:`);
  for (const line of lines) console.log(`  ${line}`);
}

function show(target, plan) {
  console.log(`${target.github}, settings from ${target.file}`);
  const changes = plan.steps.flatMap((step) => step.lines);
  if (changes.length === 0) console.log("\nNo difference to write.");
  print(`${changes.length} to change`, changes);
  print("Waits", plan.waiting);
  print("Can cost money in a private repository, so not written. `pay_in_a_private_repository` in the file allows them", plan.paid);
  print("Not offered to this repository", plan.notOffered);
  print("On GitHub and not in the file, left as it is", plan.kept);
  print("Secrets and variables that the workflows use and GitHub does not have", plan.missing);
  print("Warnings", plan.warnings);
  return changes.length;
}

async function confirmed(count, github) {
  if (!process.stdin.isTTY) {
    console.error("\nNo terminal to ask on. Read the plan, then run apply with --yes.");
    return false;
  }
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await ask.question(`\nWrite these ${count} changes to ${github}? Type yes: `);
  ask.close();
  return answer.trim() === "yes";
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { repo: { type: "string" }, yes: { type: "boolean", default: false } },
    allowPositionals: true,
  });
  const [verb] = positionals;
  if (positionals.length !== 1 || !["plan", "apply"].includes(verb)) throw new Error(USAGE);

  const gh = makeGh();
  const target = findTarget(HERE, values.repo, gh);
  const plan = makePlan(gh, target);
  const count = show(target, plan);
  if (count === 0) return 0;
  if (verb === "plan") return 1;
  if (!values.yes && !(await confirmed(count, target.github))) return 1;

  console.log("");
  for (const step of plan.steps) {
    let outcome;
    try {
      outcome = step.write();
    } catch (error) {
      console.error(`Stopped at: ${step.lines.join("; ")}\nNothing after it was written.`);
      throw error;
    }
    if (outcome.refused) console.log(`not offered: ${step.lines.join("; ")} (${outcome.refused})`);
    else {
      for (const line of step.lines) console.log(`wrote: ${line}`);
      for (const name of outcome.ignored) console.log(`not offered: GitHub did not take ${name}`);
    }
  }
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`bin/github-settings: ${error.message}`);
  process.exitCode = 2;
}
