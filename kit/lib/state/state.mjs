// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads the parts of the state side by side, and joins them with the last file.

import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { questionsOf, readBoard, readPlans, readWaveSets } from "./board.mjs";
import { fetchOrigin, readCheckout } from "./checkout.mjs";
import { readDeployments } from "./deployments.mjs";
import { alarmsOf, readOpenItems, readRuns } from "./github.mjs";
import { readHandover } from "./handover.mjs";
import { failed, good, keepLast, reading } from "./reading.mjs";
import { readSending, readSent } from "./sent.mjs";
import { gitAt } from "./tick.mjs";
import { readWorkers } from "./workers.mjs";

export const PARTS = ["repositories", "workers", "deployments", "handover"];
const DAYS_OF_EVENTS = 2;

// The messages of the relay: one file for each, under events/<day>/. The newest days only. A repository with no relay has
// none.
export function readEvents(here, hasRelay) {
  const folder = join(here, "events");
  let days;
  try {
    days = readdirSync(folder).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name));
  } catch {
    if (!hasRelay) return [];
    throw new Error("there is no events folder, so no message of the relay is on disk");
  }
  return days
    .sort()
    .slice(-DAYS_OF_EVENTS)
    .flatMap((day) =>
      readdirSync(join(folder, day))
        .sort()
        .map((file) => {
          const text = readFileSync(join(folder, day, file), "utf8");
          return { day, file, event: file.endsWith(".json") ? JSON.parse(text) : text };
        }),
    );
}

async function readRepositories(run, repositories, fetched, now) {
  const list = Object.values(repositories);
  const items = readOpenItems(run, list).catch((error) => ({ cause: error.message }));
  const read = await Promise.all(
    list.map(async ({ name, github, site, path }) => {
      const runs = reading(() => readRuns(run, github), now);
      const fetch = await fetched(name);
      const checkout = await readCheckout(run, path, fetch, now);
      const answer = await items;
      const own = answer.cause ? answer : answer[name];
      const [pulls, issues] = own.cause ? [failed(own.cause, now), failed(own.cause, now)] : [good(own.pulls, now), good(own.issues, now)];
      return [name, { folder: basename(path), github, ...(site && { site }), fetch, ...checkout, pulls, runs: await runs, issues }];
    }),
  );
  return Object.fromEntries(read);
}

// The reads of `parts`, and the tracking documents and the commands always, because they cost no network. `pools` names the workers
// to read, and `bases` a branch by repository: { app: "claude/x-w01" }.
export async function readState({ run, here, repositories, pools, parts = PARTS, bases = {}, staleMinutes, now = new Date() }) {
  const fetches = {};
  const fetched = (name) => (fetches[name] ??= reading(async () => (await fetchOrigin(run, repositories[name].path), true), now));
  const wants = (part) => parts.includes(part);

  const board = await reading(() => readBoard(here), now);
  const rows = board.value?.rows ?? [];
  const state = { board, plans: await reading(() => readPlans(here, rows), now), waveSets: await reading(() => readWaveSets(here), now), events: await reading(() => readEvents(here, Boolean(repositories.supervisor.relay_namespace)), now) };

  const reads = [];
  reads.push(
    (async () => {
      state.sending = await reading(() => readSending(here, repositories), now);
      state.commands = await reading(async () => {
        const fetch = wants("repositories") ? await fetched("supervisor") : {};
        if (fetch.unknown) throw new Error(`origin was not fetched: ${fetch.unknown.cause}`);
        return readSent(gitAt(run, here));
      }, now);
    })(),
  );
  if (wants("repositories") || wants("handover")) {
    reads.push(
      (async () => {
        state.repositories = await readRepositories(run, repositories, fetched, now);
        if (wants("handover")) state.handover = await reading(() => readHandover(run, { here, repositories, read: state.repositories, rows }), now);
      })(),
    );
  }
  if (wants("workers")) {
    reads.push(
      Promise.all(Object.entries(pools).map(async ([name, pool]) => readWorkers(run, { repository: repositories[name], pool, fetched: await fetched(name), base: bases[name], staleMinutes }, now))).then((read) => {
        state.workers = Object.assign({}, ...read);
      }),
    );
  }
  if (wants("deployments")) reads.push(readDeployments(run, repositories, now).then((read) => (state.deployments = read)));
  await Promise.all(reads);
  return state;
}

// The open alarm issues of every repository as one reading. It is unknown when the issues of one were not read, and the
// value then holds what is known.
export function alarmsIn(repositories) {
  const own = Object.entries(repositories).filter(([, { issues }]) => issues);
  if (own.length === 0) return null;
  const value = own.flatMap(([repository, { github, issues }]) => (issues.value ? alarmsOf(issues.value).map((alarm) => ({ ...alarm, repository, github })) : []));
  const bad = own.filter(([, { issues }]) => issues.unknown);
  const at = own.map(([, { issues }]) => issues.at).filter(Boolean).sort()[0] ?? null;
  if (bad.length === 0) return { at, value };
  return { at, value: at ? value : null, unknown: { ...bad[0][1].issues.unknown, cause: bad.map(([name, { issues }]) => `${name}: ${issues.unknown.cause}`).join("; ") } };
}

// Joins the parts that were read now with the last file, and works out what follows from them.
export function joinState(fresh, before, { repositories, names }) {
  const known = (entries, keep) => Object.fromEntries(Object.entries(entries).filter(([key]) => keep.includes(key)));
  const kept = keepLast(fresh, before);
  const state = {
    repositories: kept.repositories ?? known(before?.repositories ?? {}, Object.keys(repositories)),
    workers: known({ ...before?.workers, ...kept.workers }, names),
    board: kept.board,
    plans: kept.plans,
    waveSets: kept.waveSets,
    sending: kept.sending,
    commands: kept.commands,
    deployments: kept.deployments ?? before?.deployments ?? {},
    handover: kept.handover ?? before?.handover ?? null,
    events: kept.events,
  };
  return {
    ...state,
    alarms: alarmsIn(state.repositories),
    questions: questionsOf(state.board.value?.rows ?? [], state.workers),
  };
}

export function readFile(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`${file} was not read: ${error.message}`);
  }
}

// A reader never meets half a file, because the new one takes the place of the old one in one step.
export function writeFile(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  const part = `${file}.${process.pid}`;
  writeFileSync(part, `${JSON.stringify(state, null, 1)}\n`);
  renameSync(part, file);
}
