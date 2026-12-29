// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/secrets, which describes its use.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { configFaults, ignoreFaults } from "./allowed.mjs";
import { apply, openIssues, planOf } from "./issues.mjs";
import { dateOf, dayOf, readRegister, stateOf } from "./register.mjs";
import { compare } from "./workflows.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : "");

class Stop extends Error {
  constructor(code, lines) {
    super(lines.join("\n"));
    this.code = code;
  }
}
const usage = (text) => new Stop(2, [`bin/secrets: ${text}`, "usage: bin/secrets check | due [--on YYYY-MM-DD] | issues [--on YYYY-MM-DD] [--dry-run]"]);

function options() {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { on: { type: "string" }, "dry-run": { type: "boolean" } } });
    const day = values.on === undefined ? Math.floor(Date.now() / 86400000) : dayOf(values.on);
    if (day === undefined) throw new Error(`--on needs a date YYYY-MM-DD`);
    if (positionals.length !== 1) throw new Error("give one command");
    return { command: positionals[0], day, dryRun: values["dry-run"] === true };
  } catch (error) {
    throw usage(error.message);
  }
}

function register(day) {
  if (!existsSync(join(ROOT, "secrets.toml"))) throw new Stop(1, ["secrets.toml: there is no register"]);
  return readRegister(read("secrets.toml"), day);
}

// A register with a fault stops `due` and `issues`: a table that is not read would look like one with nothing due.
function soundRegister(day) {
  const { secrets, faults } = register(day);
  if (faults.length > 0) throw new Stop(1, faults);
  return secrets;
}

const COMMANDS = {
  check({ day }) {
    const { secrets, faults } = register(day);
    const { missing, unused, unnamed } = compare(ROOT, secrets);
    const all = [
      ...faults,
      ...missing.filter(({ optional }) => !optional).map(({ name, where }) => `${name}: ${where.join(", ")} uses it, and it is not in secrets.toml`),
      ...ignoreFaults(read(".gitleaksignore")),
      ...configFaults(read(".gitleaks.toml")),
    ];
    for (const { name, where } of missing.filter(({ optional }) => optional)) console.log(`note: ${name}: ${where.join(", ")} can use it. Put it in secrets.toml when you make it`);
    for (const name of unused) console.log(`note: ${name}: in secrets.toml, and no workflow uses it`);
    for (const file of unnamed) console.log(`note: ${file}: passes secrets with no name, so this check cannot compare them`);
    if (all.length > 0) throw new Stop(1, all);
    console.log(`${secrets.length} secrets in the register. No fault.`);
  },

  due({ day }) {
    const lines = soundRegister(day)
      .map((secret) => ({ secret, ...stateOf(secret, day) }))
      .filter(({ state }) => state !== "good")
      .sort((one, two) => (one.due ?? 0) - (two.due ?? 0))
      .map(({ secret, state, due }) => `${state.padEnd(4)}  ${secret.name}  ${due === undefined ? "last date unknown" : dateOf(due)}  ${secret.replaced_by}`);
    console.log(lines.length > 0 ? lines.join("\n") : `Nothing is due on ${dateOf(day)}.`);
  },

  issues({ day, dryRun }) {
    const steps = planOf(soundRegister(day), openIssues(), day);
    for (const step of steps) console.log(`${dryRun ? "would " : ""}${step.do} ${step.number ? `#${step.number} ` : ""}${step.title}`);
    if (steps.length === 0) console.log("Each issue is as it must be.");
    if (!dryRun) apply(steps);
  },
};

try {
  const { command, ...rest } = options();
  if (!Object.hasOwn(COMMANDS, command)) throw usage(`there is no command "${command}"`);
  COMMANDS[command](rest);
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === 2 ? 2 : 1;
}
