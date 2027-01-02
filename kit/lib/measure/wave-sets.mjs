// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// One wave set: its file, the tasks that were posted for it and the deploys that put it on prod.

import { isGenerated } from "./git.mjs";
import { round } from "./numbers.mjs";
import { parseWaveSet } from "../state/board.mjs";

const LABEL = /\b[A-Z]{2,6}\d+[a-z]?\b/g;
const labelsIn = (text) => [...new Set(text.match(LABEL) ?? [])];
// Files that each task writes to close itself.
const RECORDS = /^(NEXT\.md|PLAN_|WAVE_SET_|REPORT_)/;

export const branchOfSet = (name) => new RegExp(`claude/${name}-`);

// The task labels of the table under "## The set".
export function setTasks(text) {
  const section = text.split(/^## /m).find((part) => part.startsWith("The set\n")) ?? "";
  const rows = section.split("\n").filter((line) => line.startsWith("|"));
  return labelsIn(rows.join("\n"));
}

export const setStart = {
  name: "startedAt",
  definition: "The first task post to a worker whose base is a branch of the set. With no such post, sub-agents built the set, and it is the first commit on main in which the Status of its file says approved or building.",
  // `versions` are those of the file of the set, the oldest first: [{ at, text }].
  of(workers, name, versions = []) {
    const times = workers.flatMap(({ tasks }) => tasks).filter(({ base }) => branchOfSet(name).test(base ?? "")).map(({ postedAt }) => postedAt);
    if (times.length) return Math.min(...times);
    const first = versions.find(({ text }) => /(?<!not )\b(approved|building)\b/i.test(parseWaveSet("", text).status ?? ""));
    if (!first) throw new Error("no task post names a branch of the set, and the Status of its file never said approved or building");
    return first.at;
  },
};

export const setWorkers = {
  name: "workers",
  definition: "Workers with a task posted from the start to prod, or to the last merge when nothing was put on prod, whose base is a branch of the set.",
  of(workers, name, from, to) {
    return workers.filter(({ tasks }) => tasks.some(({ base, postedAt }) => branchOfSet(name).test(base ?? "") && postedAt >= from && postedAt <= to)).length;
  },
};

export const taskCount = {
  name: "tasks",
  definition: "Task labels in the table of the set in its file.",
  of(text) {
    const count = setTasks(text).length;
    if (count === 0) throw new Error("the file has no table of tasks under The set");
    return count;
  },
};

export const hoursToProd = {
  name: "hoursToProd",
  definition: "Hours from the start to the end of the first deploy that succeeded on main after the set's last pull request merged.",
  of: (from, deployedAt) => round((deployedAt - from) / 3600000),
};

export const hoursToMain = {
  name: "hoursToMain",
  definition: "Hours from the start to the merge of the set's last pull request. It is the time of a set in a repository with no deploy.",
  of: (from, mergedAt) => round((mergedAt - from) / 3600000),
};

// The lanes of each wave table under "## Waves", each with its tasks in the order of the table.
export function setWaves(text) {
  const section = text.split(/^## /m).find((part) => part.startsWith("Waves\n")) ?? "";
  const tables = section.match(/(^\|.*\n?)+/gm) ?? [];
  return tables
    .map((table) => table.split("\n").filter(Boolean).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim())))
    .filter(([head]) => head[1] === "Tasks in order")
    .map(([, , ...rows]) => rows.map((cells) => labelsIn(cells[1] ?? "")));
}

export const tasksInSeries = {
  name: "tasksInSeriesForASharedFile",
  definition: "Tasks that a wave table puts behind another in one lane; those that changed a file that an earlier task of the lane changed and no other lane of the wave did; and those with no commit of their own on main.",
  of(commits, text) {
    const waves = setWaves(text);
    const inSet = new Set(waves.flat(2));
    const files = new Map();
    for (const { subject, parents, files: changed } of commits) {
      const named = labelsIn(subject.split(":")[0]).filter((label) => inSet.has(label));
      // A commit that names two tasks does not say which of them changed a file.
      if (parents.length > 1 || named.length !== 1) continue;
      const own = files.get(named[0]) ?? files.set(named[0], new Set()).get(named[0]);
      for (const file of changed) if (!isGenerated(file) && !RECORDS.test(file)) own.add(file);
    }
    let inSeries = 0;
    let shared = 0;
    let notRead = 0;
    for (const lanes of waves) {
      for (const lane of lanes) {
        const elsewhere = new Set(lanes.flat().filter((label) => !lane.includes(label)).flatMap((label) => [...(files.get(label) ?? [])]));
        lane.forEach((label, index) => {
          if (index === 0) return;
          inSeries++;
          const before = new Set(lane.slice(0, index).flatMap((other) => [...(files.get(other) ?? [])]));
          if (!files.has(label)) notRead++;
          else if ([...files.get(label)].some((file) => before.has(file) && !elsewhere.has(file))) shared++;
        });
      }
    }
    if (waves.length === 0) throw new Error("the file has no wave table");
    if (inSeries && notRead === inSeries) throw new Error("no commit of main names a task that is behind another in its lane");
    return { inSeries, shared, notRead };
  },
};
