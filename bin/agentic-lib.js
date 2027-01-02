#!/usr/bin/env node
// SPDX-License-Identifier: (AGPL-3.0-only OR MIT)
// Copyright (C) 2025-2026 Polycode Limited
// bin/agentic-lib.js — CLI for @polycode-public/agentic-lib.
//
// A command <name> is the file src/commands/<name>.mjs. It exports `run(args)`, which gives the exit code (none is 0),
// and `help`, its lines for the help text. src/README.md describes the interface.

import { readdirSync, readFileSync } from "node:fs";
import { WrongUsage } from "../src/refusal.mjs";

// Before a command is loaded: an older Node.js can fail on its code, and the laid programs need this version too.
const needed = /\d[\d.]*/.exec(
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).engines.node,
)[0];
if (Number.parseInt(process.versions.node, 10) < Number.parseInt(needed, 10)) {
  console.error(
    `agentic-lib needs Node.js ${needed} or later, and this is ${process.versions.node}. Install it, then run the command again.`,
  );
  process.exit(1);
}

const COMMANDS = new URL("../src/commands/", import.meta.url);
const names = readdirSync(COMMANDS)
  .filter((file) => file.endsWith(".mjs"))
  .map((file) => file.slice(0, -4));
const load = (name) => import(new URL(`${name}.mjs`, COMMANDS));

const OPTIONS = `
Options:
  --target <path>         Target repository (default: current directory)
  --dry-run               Print each write, and write nothing
  --adopt                 init, reset, update, add: replace files and values that the command did not lay, and say how to get them back

Exit codes: 0 done, 1 refused or the check failed, 2 wrong usage.
`;

async function showHelp() {
  const modules = await Promise.all(names.map(load));
  const lines = modules.flatMap(({ help }) => help).map(([usage, text]) => `  ${usage.padEnd(24)} ${text}`);
  console.log(
    [
      "@polycode-public/agentic-lib — the software factory's kit, and the delivery engine\n",
      "Usage:",
      ...lines,
      OPTIONS,
    ]
      .join("\n")
      .trim(),
  );
}

async function main([command, ...args]) {
  if (!command || ["--help", "-h", "help"].includes(command)) return showHelp();
  const name = ["--version", "-v"].includes(command) ? "version" : command;
  if (!names.includes(name)) throw new WrongUsage(`Unknown command: ${command}\nRun with --help for usage.`);
  return (await load(name)).run(args);
}

try {
  process.exitCode = (await main(process.argv.slice(2))) ?? 0;
} catch (error) {
  if (error.exitCode === undefined) throw error;
  console.error([error.message, ...error.lines.map((line) => `  ${line}`)].join("\n"));
  process.exitCode = error.exitCode;
}
