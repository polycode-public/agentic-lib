// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The cloud workers: the tasks that were posted to them, their reports, and when the work reached main.

import { DAY, middle, round } from "./numbers.mjs";
import { parseReport, parseTasks } from "../state/workers.mjs";

// The versions of a task file, each { at, text }, give the tasks with the time of their first post.
export function postsOf(versions) {
  const posts = new Map();
  for (const { at, text } of [...versions].sort((a, b) => a.at - b.at)) {
    for (const { task, base } of parseTasks(text)) if (!posts.has(task)) posts.set(task, { task, base, postedAt: at });
  }
  return [...posts.values()];
}

// The report of a task, out of its branch: the last commit, when it came after the post and says that it ended.
export function reportOf({ postedAt }, branch) {
  if (!branch) return null;
  const at = Date.parse(branch.committedDate);
  const { status } = parseReport(branch.message);
  return at >= postedAt && (status === "done" || status === "not-done") ? { at, status } : null;
}

// Looks up in the log of main when the work of a branch arrived there: a merge of one of its commits, a commit
// that writes a file with the same content, or a commit with the same subject. The content finds a landing that
// was squashed and got another message.
export function landingsOf(commits) {
  const bySubject = new Map();
  const byWrite = new Map();
  const merged = new Map();
  const first = (map, key, at) => map.has(key) || map.set(key, at);
  for (const commit of [...commits].sort((a, b) => a.at - b.at)) {
    first(bySubject, commit.subject, commit.at);
    for (const write of commit.writes ?? []) first(byWrite, write, commit.at);
    for (const parent of commit.parents.slice(1)) first(merged, parent, commit.at);
  }

  // `own` are the commits of the branch, each { oid, messageHeadline, committedDate, writes }.
  return function landedAt(own, { since = 0 } = {}) {
    const recent = own.filter((commit) => Date.parse(commit.committedDate) >= since);
    const times = recent.flatMap(({ oid, messageHeadline, writes = [] }) => [
      merged.get(oid),
      messageHeadline.startsWith("Report") ? undefined : bySubject.get(messageHeadline),
      ...writes.filter((write) => !write.startsWith(".collab/")).map((write) => byWrite.get(write)),
    ]);
    const found = times.filter((time) => time !== undefined && time >= since);
    return found.length ? Math.min(...found) : null;
  };
}

// Whether a task changed a file: a proof, a setup or a merge changes none, so it has nothing to land.
export const changesFiles = (own, since) => own.some((commit) => Date.parse(commit.committedDate) >= since && (commit.writes ?? []).some((write) => !write.startsWith(".collab/")));

// The union of intervals, cut to a window, without the parts in `without`.
export function cover(intervals, from, to, without = []) {
  const merge = (list) => {
    const out = [];
    for (const [start, end] of list.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
      if (out.length && start <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], end);
      else out.push([start, end]);
    }
    return out;
  };
  const size = (list) => list.reduce((sum, [start, end]) => sum + end - start, 0);
  return size(merge([...intervals, ...without])) - size(merge(without));
}

// The building intervals of one worker: it does its tasks one after another.
function buildingOf(tasks) {
  let free = 0;
  return tasks
    .filter(({ report }) => report)
    .sort((a, b) => a.report.at - b.report.at)
    .map(({ postedAt, report }) => {
      const interval = [Math.max(postedAt, free), report.at];
      free = report.at;
      return interval;
    });
}

// The time after which a branch's own commits were made: the post, or the report before it.
export function startsOf(tasks) {
  const reports = tasks.flatMap(({ report }) => (report ? [report.at] : [])).sort((a, b) => a - b);
  return tasks.map(({ postedAt, report }) => Math.max(postedAt, ...reports.filter((at) => report && at < report.at)));
}

// `workers` holds { createdAt, tasks: [{ task, postedAt, report, landedAt }] } for each worker.
export const workerTime = {
  name: "workerHours",
  definition: "Worker hours of the day: building (a task posted, no report yet), waiting (a report not yet on main), free (the rest).",
  of(workers, from, to) {
    const hours = (time) => round(time / 3600000);
    const own = workers.filter(({ createdAt }) => createdAt < to);
    let building = 0;
    let waiting = 0;
    let unmatched = 0;
    for (const { tasks } of own) {
      const built = buildingOf(tasks);
      building += cover(built, from, to);
      waiting += cover(tasks.filter((task) => task.report && task.landedAt).map((task) => [task.report.at, task.landedAt]), from, to, built);
      unmatched += tasks.filter((task) => task.report && task.changed && !task.landedAt && task.report.at >= from && task.report.at < to).length;
    }
    const all = own.length * DAY;
    return { workers: own.length, building: hours(building), waiting: hours(waiting), free: hours(all - building - waiting), busyShare: all ? round(building / all, 3) : null, reportsNotMatchedOnMain: unmatched };
  },
};

export const waitToLand = {
  name: "doneToLanded",
  definition: "Hours from a `done` report of the day, of a task that changed a file, to its commit on main, matched by merge, file content or subject (middle one).",
  of(workers, from, to) {
    const done = workers.flatMap(({ tasks }) => tasks).filter(({ report, changed }) => changed && report?.status === "done" && report.at >= from && report.at < to);
    const hours = done.filter(({ landedAt }) => landedAt).map(({ report, landedAt }) => Math.max(0, landedAt - report.at) / 3600000);
    return { done: done.length, matched: hours.length, medianHours: hours.length ? round(middle(hours), 2) : null };
  },
};

export const landedBranches = {
  name: "workBranches",
  definition: "Branches claude/* of the work repositories at the read (setup branches left out), and those found on main by merge or subject: at least this many are landed.",
  of(branches, landedAt) {
    const own = branches.filter(({ name }) => !/-setup-[0-9a-f]+$/.test(name));
    const landed = own.filter(({ commits }) => landedAt(commits)).length;
    return { branches: own.length, landed };
  },
};
