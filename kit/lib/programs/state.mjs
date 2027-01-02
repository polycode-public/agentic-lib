// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/state, which describes its use.

import { join } from "node:path";
import { parseArgs } from "node:util";
import { HERE, otherOrigin, readRepositories, saysOther } from "../repositories.mjs";
import { boardTexts } from "../state/board.mjs";
import { ageText, unknownsOf } from "../state/reading.mjs";
import { makeRun } from "../state/run.mjs";
import { joinState, readFile, readState, writeFile } from "../state/state.mjs";
import { boardView, handoverView, issuesView, newIssuesView, repositoriesView, roadmapView, workersView } from "../state/views.mjs";
import { readPools } from "../state/workers.mjs";

const fail = (message) => {
  console.error(`bin/state: ${message}`);
  process.exit(2);
};

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { cached: { type: "boolean" }, out: { type: "string" }, repo: { type: "string" }, base: { type: "string" }, roadmap: { type: "string" }, new: { type: "boolean" } } });
} catch (error) {
  fail(error.message);
}
const { values, positionals } = options;
const [view, ...rest] = positionals;
const repositories = readRepositories();
const pools = readPools(HERE, repositories);
const pool = values.repo;
const VIEWS = {
  repositories: { parts: ["repositories"], print: repositoriesView },
  issues: { parts: ["repositories"], print: (state, now) => (values.new ? newIssuesView(state, boardTexts(HERE), now) : issuesView(state, now)) },
  workers: { parts: ["workers"], print: (state, now) => workersView(state, pools[pool], now) },
  handover: { parts: ["repositories", "handover"], print: handoverView },
  board: { parts: [], print: (state, now) => (values.roadmap === undefined ? boardView(state, now) : roadmapView(state, values.roadmap === "default" ? null : values.roadmap)) },
};
if (rest.length || (view && !VIEWS[view])) fail(`usage: bin/state [${Object.keys(VIEWS).join(" | ")}] [--cached] [--out <file>]`);
if (view !== "workers" && (values.repo || values.base)) fail("--repo and --base are for bin/state workers");
if (view !== "issues" && values.new) fail("--new is for bin/state issues");
if (view !== "board" && values.roadmap !== undefined) fail("--roadmap is for bin/state board");
if (view === "workers" && Object.keys(pools).length === 0) fail("no repository of repositories.toml has workers");
if (view === "workers" && !pools[pool]) fail(`--repo is one of ${Object.keys(pools).join(", ")}, not ${pool}`);
if (values.cached && (values.base || !view)) fail("--cached prints a view, and takes no --base");

// A name that NEXT.md does not have as a roadmap stops here.
const printView = (state) => {
  let lines;
  try {
    lines = VIEWS[view].print(state, now);
  } catch (error) {
    fail(error.message);
  }
  if (lines.length) console.log(lines.join("\n"));
};

const file = values.out ?? join(HERE, "target/state/state.json");
const now = new Date();
if (values.cached) {
  const state = readFile(file);
  const parts = view === "workers" ? pools[pool].map((name) => state?.workers[name]) : view === "handover" ? [state?.handover] : view === "board" ? [state?.board, state?.plans, state?.waveSets] : Object.values(state?.repositories ?? {}).flatMap(Object.values);
  const times = parts.map((part) => part?.unknown?.at ?? part?.at).filter(Boolean).sort();
  if (times.length === 0) fail(`${file} has no ${view}: run bin/state`);
  console.error(`From ${file}, ${ageText(times[0], now)}.`);
  printView(state);
  process.exit(0);
}

const other = otherOrigin(repositories.supervisor);
if (other) console.error(`bin/state: ${saysOther(repositories.supervisor.github, other)}`);

const run = makeRun();
const fresh = await readState({
  run,
  here: HERE,
  repositories,
  pools: view === "workers" ? { [pool]: pools[pool] } : pools,
  parts: view ? VIEWS[view].parts : undefined,
  bases: pool ? { [pool]: values.base } : {},
  staleMinutes: Number(process.env.COLLAB_STALE_MINUTES ?? 60),
  now,
});
const seconds = (Date.now() - now) / 1000;
const state = { read: { at: now.toISOString(), view: view ?? "all", seconds, commands: run.counts }, ...joinState(fresh, readFile(file), { repositories, names: Object.values(pools).flat() }) };
writeFile(file, state);

if (view) printView(state);
else {
  const { workers, board, plans, waveSets, alarms, deployments, questions } = state;
  const count = (value) => value?.length ?? "unknown";
  console.log(`${file}, read in ${seconds.toFixed(1)} s with ${Object.entries(run.counts).map(([command, times]) => `${times} ${command}`).join(", ")}`);
  console.log(`${count(Object.keys(state.repositories))} repositories, ${count(Object.keys(workers))} workers, ${count(board.value?.rows)} board rows, ${count(plans.value)} plans, ${count(waveSets.value)} wave sets, ${count(alarms?.value)} alarms, ${count(questions)} questions`);
  console.log(`live: ${Object.entries(deployments).map(([name, reading]) => `${name} ${reading.value?.live ?? "unknown"}`).join(", ") || "no repository has a site"}`);
  for (const [cause, reads] of Object.entries(Object.groupBy(unknownsOf(state), (unknown) => unknown.cause))) {
    console.log(`UNKNOWN (${cause}): ${reads.map(({ path, at }) => `${path}, ${at ? `last good read ${ageText(at, now)}` : "never read"}`).join("; ")}`);
  }
}
