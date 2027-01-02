// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The program bin/spawn-repository, which describes its use.

import { parseArgs } from "node:util";
import { makeSpawn, Refused } from "../estate/spawn.mjs";
import { HERE, mainCheckout } from "../repositories.mjs";
import { makeRun } from "../state/run.mjs";

const USAGE = 'usage: bin/spawn-repository plan|apply supervisor|build <owner/name> --private|--public --about "<sentence>" [--short <name>] [--made] [--template <owner/name>] [--yes]';
const ADDRESS = /^[\w-][\w.-]*\/[\w-][\w.-]*$/;
const stop = (message, code) => {
  console.error(`bin/spawn-repository: ${message}`);
  process.exit(code);
};

let read;
try {
  read = parseArgs({
    allowPositionals: true,
    options: {
      ...Object.fromEntries(["private", "public", "made", "yes"].map((name) => [name, { type: "boolean", default: false }])),
      about: { type: "string" },
      short: { type: "string" },
      template: { type: "string" },
    },
  });
} catch (error) {
  stop(`${error.message}\n${USAGE}`, 2);
}
const { values, positionals } = read;
const [verb, direction, github, ...rest] = positionals;
const isRight = ["plan", "apply"].includes(verb) && ["supervisor", "build"].includes(direction) && ADDRESS.test(github ?? "") && ADDRESS.test(values.template ?? github);
if (!isRight || rest.length || values.private === values.public || !values.about?.trim()) stop(USAGE, 2);
if (mainCheckout(HERE) !== HERE) stop(`this is a worktree. Run it in ${mainCheckout(HERE)}`, 2);

try {
  const spawn = await makeSpawn(makeRun(), HERE, { ...values, direction, github, visibility: values.private ? "private" : "public" });
  const state = await spawn.refusals();
  if (state.reasons.length) stop(`refused, and nothing is written:\n${state.reasons.map((reason) => `  - ${reason}`).join("\n")}`, 1);
  if (state.is.second) console.log(`${github} is in the estate. What can be left is its settings on GitHub, and the last steps of a run that stopped.`);
  else {
    console.log(`The short name of ${spawn.build.github} is ${spawn.short}.`);
    console.log((await spawn.describe(state)).join("\n"));
  }
  if (verb === "apply" && !values.yes) stop("nothing is written. After a yes to this list, run it again with --yes", 1);
  if (verb === "apply") {
    console.log("");
    const left = await spawn.apply(state, (line) => console.log(`done: ${line}`));
    for (const step of left) console.log(`left: ${step}`);
    process.exitCode = left.length ? 1 : 0;
  }
} catch (error) {
  stop(error instanceof Refused ? `refused: ${error.message}` : `${error.message}\nRun the same command again: it goes on from here.`, 1);
}
