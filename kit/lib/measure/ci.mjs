// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Pull requests, workflow runs and their jobs.

import { middle, round, slowestTenth } from "./numbers.mjs";

const minutes = (from, to) => (Date.parse(to) - Date.parse(from)) / 60000;
const workflowIs = (name) => ({ path }) => path.split("@")[0] === `.github/workflows/${name}`;

export const RUN_FIELDS = "{total: .total_count, runs: [.workflow_runs[] | {path, head_branch, head_sha, conclusion, run_attempt, created_at, run_started_at, updated_at, suite: .check_suite_id}]}";
export const JOB_FIELDS = "{total: .total_count, jobs: [.check_runs[] | {name, conclusion, startedAt: .started_at, completedAt: .completed_at}]}";
export const PULL_FIELDS = "[.[] | {number, createdAt: .created_at, mergedAt: .merged_at, updatedAt: .updated_at}]";

export const pullsMerged = {
  name: "pullRequests",
  definition: "Pull requests merged on the day: count, and hours from open to merged (middle one and slowest tenth).",
  of(pulls) {
    const hours = pulls.map(({ createdAt, mergedAt }) => minutes(createdAt, mergedAt) / 60);
    return { merged: pulls.length, medianHours: hours.length ? round(middle(hours), 2) : 0, slowestTenthHours: hours.length ? round(slowestTenth(hours), 2) : 0 };
  },
};

export const prodDeploys = {
  name: "prodDeploys",
  definition: "Runs of the deploy workflow on main that started on the day: count by result, and minutes of those that succeeded (middle one and slowest tenth).",
  of(runs, workflow = "deploy.yml") {
    const own = runs.filter((run) => workflowIs(workflow)(run) && run.head_branch === "main" && run.conclusion !== "skipped");
    const good = own.filter((run) => run.conclusion === "success").map((run) => minutes(run.run_started_at, run.updated_at));
    const count = (conclusion) => own.filter((run) => run.conclusion === conclusion).length;
    return { runs: own.length, succeeded: good.length, failed: count("failure"), cancelled: count("cancelled"), medianMinutes: good.length ? round(middle(good)) : null, slowestTenthMinutes: good.length ? round(slowestTenth(good)) : null };
  },
};

export const testRuns = {
  name: "testRuns",
  definition: "Runs of check.yml and test.yml created on the day, on every branch: count, cancelled and failed.",
  of(runs) {
    const own = runs.filter((run) => ["check.yml", "test.yml"].some((name) => workflowIs(name)(run)));
    return { runs: own.length, cancelled: own.filter((run) => run.conclusion === "cancelled").length, failed: own.filter((run) => run.conclusion === "failure").length };
  },
};

export const jobMinutes = {
  name: "jobMinutes",
  definition: "Minutes of every job attempt of the runs created on the day, and the part in runs that were cancelled.",
  // `jobs` holds the jobs of each run by its check suite.
  of(runs, jobs) {
    let total = 0;
    let cancelled = 0;
    for (const run of runs) {
      for (const { conclusion, startedAt, completedAt } of jobs.get(run.suite) ?? []) {
        if (conclusion === "skipped" || !startedAt || !completedAt) continue;
        const time = Math.max(0, minutes(startedAt, completedAt));
        total += time;
        if (run.conclusion === "cancelled") cancelled += time;
      }
    }
    return { total: Math.round(total), cancelledRuns: Math.round(cancelled) };
  },
};

export const flakyJobs = {
  name: "failedThenPassed",
  definition: "Jobs of the day's runs that failed and also passed on one commit, in one workflow.",
  of(runs, jobs) {
    const seen = new Map();
    for (const run of runs) {
      for (const { name, conclusion } of jobs.get(run.suite) ?? []) {
        const key = `${run.path.split("@")[0]}\0${run.head_sha}\0${name}`;
        seen.set(key, (seen.get(key) ?? new Set()).add(conclusion));
      }
    }
    const names = {};
    for (const [key, results] of seen) {
      if (!results.has("success") || !(results.has("failure") || results.has("timed_out"))) continue;
      const [workflow, , job] = key.split("\0");
      const name = `${workflow.replace(".github/workflows/", "")}: ${job}`;
      names[name] = (names[name] ?? 0) + 1;
    }
    return { count: Object.values(names).reduce((sum, times) => sum + times, 0), jobs: names };
  },
};
