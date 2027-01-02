// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The ledger of the cost: a file for each month on the branch `headless-ledger`, with one line of JSON for each run.
//
//   {"run":"<id>.<attempt>","start":"<time>","skill":"refine","model":"...","by":"hand","cap":1,"cost":null,"result":"open"}
//
// The line comes before the run, and `cost` is null until the run ends and says it. A null counts as the whole cap. So a run that is
// cancelled, or whose end is never written, has taken its cap with no further step. Only jobs with no model write here.
//
// Each write names the version of the file that it read, and GitHub refuses it when another run wrote first. Then it reads again and
// decides again. So two runs cannot take the same money, and no line is lost.

import { dayOf, dollars, fullPeriod } from "../agent/budget.mjs";

export const BRANCH = "headless-ledger";
const BOT = "github-actions[bot]";
const TRIES = 8;
const fileOf = (start) => `${start.slice(0, 7)}.jsonl`;

const isLine = (line) => typeof line?.run === "string" && /^\d{4}-\d\d-\d\dT/.test(line.start) && line.cap > 0 && (line.cost === null || (typeof line.cost === "number" && line.cost >= 0));

// { lines, sha } of the month of a time. With no file, the month has no run yet.
export function readMonth(gh, repository, time) {
  const file = fileOf(new Date(time).toISOString());
  const found = gh.read(`repos/${repository}/contents/${file}?ref=${BRANCH}`, [404], null);
  if (!found) return { lines: [] };
  if (found.encoding !== "base64") throw new Error(`GitHub did not give ${file} of ${BRANCH}`);
  const lines = Buffer.from(found.content, "base64").toString("utf8").split("\n").filter(Boolean).map((text, index) => {
    let line;
    try {
      line = JSON.parse(text);
    } catch {
      line = null;
    }
    if (!isLine(line)) throw new Error(`line ${index + 1} of ${file} on ${BRANCH} is no line of the ledger`);
    return line;
  });
  return { lines, sha: found.sha };
}

const write = (gh, repository, start, { lines, sha }, message) =>
  gh.send("PUT", `repos/${repository}/contents/${fileOf(start)}`, { message, branch: BRANCH, ...(sha && { sha }), content: Buffer.from(lines.map((line) => `${JSON.stringify(line)}\n`).join("")).toString("base64") });

// `change` gets the month and gives its new lines, or null for no write. It is asked again when another run wrote first.
function rewrite(gh, repository, start, message, change) {
  for (let count = 1; ; count++) {
    const month = readMonth(gh, repository, start);
    const lines = change(month.lines);
    if (!lines) return;
    try {
      write(gh, repository, start, { ...month, lines }, message);
      return;
    } catch (error) {
      if (![409, 422].includes(error.status) || count === TRIES) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.random() * 200 * count);
    }
  }
}

// What the runs of the day and of the month of `now` took.
export function spentOf(lines, now) {
  const sum = (some) => dollars(some.reduce((total, { cost, cap }) => total + (cost ?? cap), 0));
  return { day: sum(lines.filter(({ start }) => start.startsWith(dayOf(now)))), month: sum(lines) };
}

// The last change of the branch by somebody else than the workflow, { after, login, type }, or undefined. GitHub keeps each push, also
// one that rewrites or deletes the branch. Each run looks, so the newest hundred hold each change that no run has seen.
export function lastByHand(gh, repository) {
  const entry = gh.get(`repos/${repository}/activity?ref=${encodeURIComponent(`refs/heads/${BRANCH}`)}&per_page=100`).find(({ actor }) => actor?.login !== BOT);
  return entry && { after: entry.after, login: entry.actor?.login ?? "somebody", type: entry.activity_type };
}

// Stops when somebody changed the ledger by hand, until a person accepts that change.
export function checkHands(gh, repository, accepted) {
  const last = lastByHand(gh, repository);
  if (!last || last.after === accepted) return;
  throw new Error(`no run starts. ${last.login} changed the ledger by hand (${last.type}, now at ${last.after}). Look at it: https://github.com/${repository}/commits/${BRANCH}. Correct it when it is wrong, and then a person accepts it: bin/headless accept`);
}

// Takes the whole cap of a run: writes its line. Gives null, or the reason why no run starts.
export function takeMoney(gh, repository, line, caps, now) {
  let full = null;
  rewrite(gh, repository, line.start, `${line.skill}: run ${line.run} takes ${line.cap}`, (lines) => {
    full = fullPeriod(caps, spentOf(lines, now));
    return full ? null : [...lines, line];
  });
  return full;
}

// Writes what a run cost and how it ended. With a null the line goes on to count as the cap. A line that somebody took out comes back.
export function settle(gh, repository, line, { cost, result }) {
  const done = { ...line, cost, result };
  rewrite(gh, repository, line.start, `${line.skill}: run ${line.run}, ${result}, ${cost ?? `its cap of ${line.cap}`}`, (lines) =>
    lines.some(({ run }) => run === line.run) ? lines.map((one) => (one.run === line.run ? done : one)) : [...lines, done],
  );
}

// Makes the branch, with no commit of main on it. Gives its first commit, or null when it is there.
export function makeLedger(gh, repository) {
  const at = `repos/${repository}/git`;
  if (gh.read(`${at}/ref/heads/${BRANCH}`, [404], null)) return null;
  const text = "# The ledger of the headless runs\n\nThe workflow `headless` writes one line for each run. Do not change it by hand: the next run stops until a person accepts the change.\n";
  const { sha: tree } = gh.send("POST", `${at}/trees`, { tree: [{ path: "README.md", mode: "100644", type: "blob", content: text }] });
  const { sha } = gh.send("POST", `${at}/commits`, { message: "The ledger of the headless runs", tree, parents: [] });
  gh.send("POST", `${at}/refs`, { ref: `refs/heads/${BRANCH}`, sha });
  return sha;
}
