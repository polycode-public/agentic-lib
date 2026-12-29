// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the relay keeps on disk: one file for each message under events/<day>/, the files that a session has
// read, the last tips of the workers' branches, the state of the connection, and the lock of the one process.

import { execFileSync } from "node:child_process";
import { appendFileSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { HERE } from "../repositories.mjs";

export const MESSAGE_ID = /^\d{16}\.[a-z]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GUARD_STALE_MS = 30000;

// COLLAB_RELAY_DIR puts events/ and target/ in another folder.
export function pathsOf(root = process.env.COLLAB_RELAY_DIR || HERE) {
  const events = join(root, "events");
  return {
    events,
    read: join(events, "read"),
    tips: join(events, "tips.json"),
    status: join(events, "status.json"),
    lock: join(events, "relay.lock"),
    log: join(root, "target", "relay.log"),
  };
}

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The temporary file is outside the day folders, so a reader of a day never meets half a file.
export function writeJson(paths, file, value) {
  mkdirSync(paths.events, { recursive: true });
  mkdirSync(dirname(file), { recursive: true });
  const part = join(paths.events, `.part-${process.pid}-${Math.random().toString(36).slice(2)}`);
  writeFileSync(part, `${JSON.stringify(value)}\n`);
  renameSync(part, file);
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// The id starts with the sender's time in milliseconds. So the same message has the same file on each arrival.
export function eventFile(paths, id) {
  return join(paths.events, dayOf(Number(id.slice(0, 16))), `${id}.json`);
}

// Answers whether it wrote a file: false when the event is on disk already.
export function writeEvent(paths, event) {
  const file = eventFile(paths, event.id);
  if (existsSync(file)) return false;
  writeJson(paths, file, event);
  return true;
}

// The event files as "<day>/<name>", oldest first.
export function listEvents(paths) {
  let days;
  try {
    days = readdirSync(paths.events).filter((name) => DAY.test(name));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return days.sort().flatMap((day) =>
    readdirSync(join(paths.events, day))
      .filter((name) => name.endsWith(".json"))
      .sort()
      .map((name) => `${day}/${name}`),
  );
}

export const readEvent = (paths, name) => readJson(join(paths.events, name));

export const readMarks = (paths) => new Set((readText(paths.read) ?? "").split("\n").filter(Boolean));

export function markRead(paths, name) {
  appendFileSync(paths.read, `${name}\n`);
}

// The time at which a process started, or null when no process with that id runs. With the id it names one process,
// because the system gives an id again after its process ends. A process that ended stays in the list with the state Z
// until its parent asks for its result, which can take seconds in a container.
export function startOf(pid) {
  try {
    const line = execFileSync("ps", ["-o", "stat=", "-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }).trim();
    const [state, ...start] = line.split(/\s+/);
    return state && !state.startsWith("Z") ? start.join(" ") : null;
  } catch {
    return null;
  }
}

// The process that the lock names, when it still runs: { pid, start }, else null.
export function holderOf(paths, started = startOf) {
  const lock = readJson(paths.lock);
  return lock && started(lock.pid) === lock.start ? lock : null;
}

function guarded(paths, work) {
  const guard = `${paths.lock}.guard`;
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      mkdirSync(guard);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(guard).mtimeMs > GUARD_STALE_MS) rmSync(guard, { recursive: true, force: true });
      } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      continue;
    }
    try {
      return work();
    } finally {
      rmSync(guard, { recursive: true, force: true });
    }
  }
  throw new Error(`${guard} stays in place`);
}

// Takes the lock for this process. Answers null, or the process that holds it.
export function takeLock(paths, { pid = process.pid, started = startOf } = {}) {
  mkdirSync(paths.events, { recursive: true });
  return guarded(paths, () => {
    const holder = holderOf(paths, started);
    if (holder) return holder;
    rmSync(paths.lock, { force: true });
    const part = `${paths.lock}.${pid}`;
    writeFileSync(part, JSON.stringify({ pid, start: started(pid) }));
    linkSync(part, paths.lock);
    rmSync(part);
    return null;
  });
}

export function releaseLock(paths, pid = process.pid) {
  guarded(paths, () => {
    if (readJson(paths.lock)?.pid === pid) rmSync(paths.lock, { force: true });
  });
}
