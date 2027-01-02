// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The lock of a tick, and the record of what a tick did with each command. Both are on the branch `tick`, which
// holds nothing else, so that only another tick can move it. Each change is one commit on the tip that was read,
// and a plain push. So of two ticks that read the same tip, the server takes one push and refuses the other.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const TICK_BRANCH = "tick";
export const MAIN = "refs/remotes/origin/main";
const TICK = `refs/remotes/origin/${TICK_BRANCH}`;
const LOCK = "lock.json";
export const MOST_MINUTES = 60;

// The states that can follow each state of a command. A command with no record yet has the state "new".
const NEXT_STATES = {
  new: ["started", "refused", "question"],
  started: ["done", "not-done", "question"],
  question: ["done", "not-done"],
};
export const RESULT_STATES = ["started", "done", "not-done", "question", "refused"];

// git(args, options) in one checkout.
export const gitAt = (run, path) => (args, options) => run("git", ["-C", path, ...args], options);

// A clone can be shallow, and then the oldest commit that it has looks like the one that added each file.
export async function fetchTickAndMain(git) {
  const shallow = (await git(["rev-parse", "--is-shallow-repository"])).trim() === "true";
  // The glob is there because git fails on the name of a branch that does not exist yet.
  const refs = [`+refs/heads/main:${MAIN}`, `+refs/heads/${TICK_BRANCH}*:${TICK}*`];
  await git(["fetch", "-q", "--prune", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", ...(shallow ? ["--unshallow"] : []), "origin", ...refs], { seconds: 60 });
}

const tipOf = async (git) => (await git(["for-each-ref", "--format=%(objectname)", TICK])).trim() || null;

async function readLock(git, tip) {
  if (!tip || !(await git(["ls-tree", tip, "--", LOCK])).trim()) return null;
  const lock = JSON.parse(await git(["cat-file", "blob", `${tip}:${LOCK}`]));
  if (!lock.holder || Number.isNaN(Date.parse(lock.end))) throw new Error(`${LOCK} on the branch ${TICK_BRANCH} names no holder or no end time`);
  return lock;
}

// No tick takes a lock for longer than MOST_MINUTES. An end that is further away comes from a clock that was wrong, and it would
// hold each tick until then. The clocks of two places can differ by some minutes.
const isHeld = (lock, now) => Boolean(lock) && new Date(lock.end) > now && new Date(lock.end) - now <= (MOST_MINUTES + 10) * 60000;

// Makes a commit on `tip` with each file of `files` written, or taken away when its value is null.
async function commitOn(git, tip, files, message) {
  const folder = mkdtempSync(join(tmpdir(), "tick-"));
  const env = { GIT_INDEX_FILE: join(folder, "index") };
  try {
    if (tip) await git(["read-tree", tip], { env });
    for (const [path, value] of Object.entries(files)) {
      if (value === null) {
        await git(["rm", "-q", "--cached", "--ignore-unmatch", "--", path], { env });
        continue;
      }
      const blob = (await git(["hash-object", "-w", "--stdin"], { input: `${JSON.stringify(value)}\n` })).trim();
      await git(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], { env });
    }
    const tree = (await git(["write-tree"], { env })).trim();
    return (await git(["commit-tree", tree, ...(tip ? ["-p", tip] : []), "-m", message])).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Answers whether the commit is on origin now. After a push that failed, the branch says which of three things
// happened: this commit is there (its answer was lost), another tick moved the branch, or nothing did.
async function change(git, tip, files, message) {
  const commit = await commitOn(git, tip, files, message);
  try {
    await git(["push", "-q", "origin", `${commit}:refs/heads/${TICK_BRANCH}`], { seconds: 60 });
    return true;
  } catch (error) {
    // The server also refuses a push while another one that it will accept still has the branch locked.
    for (const wait of [0, 250, 1000]) {
      await sleep(wait);
      await fetchTickAndMain(git);
      const now = await tipOf(git);
      if (now === commit) return true;
      if (now !== tip) return false;
    }
    throw error;
  }
}

// Takes the lock, or renews it for the holder that has it. Answers { taken, lock }: when `taken` is false, `lock` is
// the other holder's, or null when that one gave it back already.
export async function takeLock(git, { holder, place, minutes, now }) {
  await fetchTickAndMain(git);
  const tip = await tipOf(git);
  const before = await readLock(git, tip);
  if (isHeld(before, now) && before.holder !== holder) return { taken: false, lock: before };
  const renewed = isHeld(before, now);
  const lock = { holder, place, start: renewed ? before.start : now.toISOString(), end: new Date(now.getTime() + minutes * 60000).toISOString() };
  if (await change(git, tip, { [LOCK]: lock }, `The lock is with ${holder} until ${lock.end}`)) return { taken: true, renewed, lock };
  return { taken: false, lock: await readLock(git, await tipOf(git)) };
}

export async function giveLockBack(git, { holder }) {
  await fetchTickAndMain(git);
  const tip = await tipOf(git);
  const lock = await readLock(git, tip);
  if (lock?.holder !== holder) return { given: false, lock };
  if (await change(git, tip, { [LOCK]: null }, `${holder} gave the lock back`)) return { given: true, lock };
  return { given: false, lock: await readLock(git, await tipOf(git)) };
}

// Whether this holder has the lock now.
export async function holdsLock(git, { holder, now }) {
  await fetchTickAndMain(git);
  const lock = await readLock(git, await tipOf(git));
  return isHeld(lock, now) && lock.holder === holder;
}

const resultFile = (id) => `results/${id}.json`;

// The record of each command: { <id>: { state, holder, at, text } }.
export async function readResults(git) {
  const tip = await tipOf(git);
  if (!tip) return {};
  const blobs = (await git(["ls-tree", "-r", "--format=%(objectname)", tip, "--", "results/"])).trim();
  if (!blobs) return {};
  // Each record is one line, so the lines of the answer that open with a brace are the records.
  const lines = (await git(["cat-file", "--batch"], { input: `${blobs}\n` })).split("\n");
  return Object.fromEntries(lines.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)).map((record) => [record.id, record]));
}

// Writes what this tick did with a command. It answers { recorded, reason }. Only the holder of the lock writes, and a
// state follows the one before it, so a command that started once does not start again.
export async function recordResult(git, { id, state, text, holder, now }) {
  await fetchTickAndMain(git);
  const tip = await tipOf(git);
  const lock = await readLock(git, tip);
  if (lock?.holder !== holder) return { recorded: false, reason: `${holder} does not have the lock` };
  const before = (await readResults(git))[id];
  if (!(NEXT_STATES[before?.state ?? "new"] ?? []).includes(state)) {
    return { recorded: false, reason: before ? `${id} is ${before.state} since ${before.at}, by ${before.holder}` : `${id} did not start` };
  }
  const started = before?.state === "started" ? before.at : before?.started;
  const record = { id, state, holder, at: now.toISOString(), ...(started && { started }), text };
  if (await change(git, tip, { [resultFile(id)]: record }, `${id}: ${state}`)) return { recorded: true };
  return { recorded: false, reason: "another tick took the lock" };
}
