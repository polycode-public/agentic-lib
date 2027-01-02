// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The measures of the delivery, from the APIs of GitHub and AWS. Each one says what it read. A thing that was not read has the
// reason in place of a figure, because a zero would say that all is well.

import { AUTHOR, BLIND, LABEL, stateOf } from "./issues.mjs";

const DAY = 86400000;
const MINUTE = 60000;
const minutes = (from, to) => (Date.parse(to) - Date.parse(from)) / MINUTE;
const middle = (numbers) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};
export function spanOf(time) {
  if (time < 90) return `${Math.round(time)} minutes`;
  return time < 48 * 60 ? `${(time / 60).toFixed(1)} hours` : `${(time / 1440).toFixed(1)} days`;
}

const notRead = (why) => ({ value: null, text: `not read: ${why}` });
const measured = (value, text) => ({ value, text });

// GitHub gives a list in pages. Each page that is not full is the last one. Of a search it gives 1,000 at most, and its count says so.
function pages(gh, route, key) {
  const all = [];
  for (let page = 1; ; page++) {
    const answer = gh.get(`${route}${route.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    const some = key ? answer[key] : answer;
    all.push(...some);
    if (some.length < 100) {
      const count = answer.total_count ?? answer.total_commits ?? all.length;
      if (count > all.length) throw new Error(`GitHub gives ${all.length} of ${count}. Ask for fewer days`);
      return all;
    }
  }
}

// The runs of deploy.yml on main that came to an end, oldest first: { run, good, back, live }. `back` is the job way-back, when it
// put the last good version live again. A run whose job deploy of prod did not start, such as one that the stage ci stopped, changed
// nothing that is live, so it is no deploy.
function deploysOf(gh, repository, since) {
  const runs = pages(gh, `repos/${repository}/actions/workflows/deploy.yml/runs?branch=main&status=completed&created=${encodeURIComponent(`>=${since}`)}`, "workflow_runs")
    // The list has the last attempt of a run alone. One before it can have failed.
    .flatMap((run) => [...Array.from({ length: (run.run_attempt ?? 1) - 1 }, (_, index) => gh.get(`repos/${repository}/actions/runs/${run.id}/attempts/${index + 1}`)), run])
    .filter(({ conclusion }) => !["skipped", "neutral"].includes(conclusion))
    .sort((a, b) => Date.parse(a.run_started_at) - Date.parse(b.run_started_at));
  return runs.flatMap((run) => {
    if (run.conclusion === "success") return [{ run, good: true }];
    const jobs = pages(gh, `repos/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt ?? 1}/jobs`, "jobs");
    const named = (name) => jobs.find((job) => job.name === `deploy / ${name}` && job.conclusion !== "skipped");
    if (!named("deploy")) return [];
    const back = named("way-back");
    return [{ run, good: false, from: named("deploy").completed_at ?? run.updated_at, back: back?.conclusion === "success" ? back : null }];
  });
}

function toLive(gh, repository, deploys) {
  const good = deploys.filter((one) => one.good).map(({ run }) => run);
  const times = [];
  for (const [index, run] of good.entries()) {
    const before = good[index - 1];
    // The first deploy of the time has no one before it, so its own commit alone is counted.
    const commits = before ? pages(gh, `repos/${repository}/compare/${before.head_sha}...${run.head_sha}`, "commits") : [{ commit: { committer: { date: run.head_commit.timestamp } } }];
    for (const { commit } of commits) times.push(minutes(commit.committer.date, run.updated_at));
  }
  if (times.length === 0) return notRead("no deploy ended well in this time");
  return measured(middle(times), `${spanOf(middle(times))}, the middle one of ${times.length} commits in ${good.length} deploys`);
}

function failures(deploys) {
  if (deploys.length === 0) return notRead("no deploy ran in this time");
  const red = deploys.filter(({ good }) => !good);
  const share = red.length / deploys.length;
  return measured(share, `${Math.round(share * 100)}%, ${red.length} of ${deploys.length} deploys, of which ${red.filter(({ back }) => back).length} went back by themselves`);
}

// The times of an issue with a fault, { from, to }. The watch opens the same issue again within a day, and each time is a fault of its own.
function timesOf(gh, repository, { number, created_at: from }) {
  const times = [{ from, to: null }];
  for (const { event, created_at: at } of pages(gh, `repos/${repository}/issues/${number}/events`)) {
    if (event === "closed") times.at(-1).to ??= at;
    if (event === "reopened") times.push({ from: at, to: null });
  }
  return times;
}

function restores(deploys, incidents) {
  const times = [];
  let open = 0;
  for (const [index, { good, run, from, back }] of deploys.entries()) {
    if (good || deploys[index - 1]?.good === false) continue;
    const next = deploys.slice(index + 1).find((one) => one.good || one.back);
    const end = back?.completed_at ?? next?.back?.completed_at ?? next?.run.updated_at;
    if (end) times.push(minutes(from ?? run.updated_at, end));
    else open++;
  }
  for (const { from, to } of incidents) if (to) times.push(minutes(from, to)); else open++;
  const rest = open > 0 ? `, and ${open} not restored yet` : "";
  if (times.length === 0) return notRead(`no fault ended in this time${rest}`);
  return measured(middle(times), `${spanOf(middle(times))}, the middle one of ${times.length} faults (red deploys and issues of the watch)${rest}`);
}

function costEach(aws, deploys, { start, end }) {
  // The bill ends with yesterday, so a delivery of today is left out too.
  const good = deploys.filter((one) => one.good && one.run.updated_at < end).length;
  if (good === 0) return notRead("no deploy ended well in the days of the bill, which ends with yesterday");
  const { ResultsByTime } = aws(["ce", "get-cost-and-usage", "--time-period", `Start=${start},End=${end}`, "--granularity", "DAILY", "--metrics", "UnblendedCost"], "us-east-1");
  const amounts = ResultsByTime.map(({ Total }) => Total.UnblendedCost).filter(Boolean);
  if (amounts.length === 0) return notRead("the Cost Explorer gave no day");
  const units = [...new Set(amounts.map(({ Unit }) => Unit))];
  if (units.length !== 1) return notRead(`the cost is in ${units.join(" and ")}`);
  const sum = amounts.reduce((total, { Amount }) => total + Number(Amount), 0);
  return measured(sum / good, `${(sum / good).toFixed(2)} ${units[0]}, the bill of the whole account of ${sum.toFixed(2)} for ${good} deliveries. The minutes of GitHub Actions and the cost of a model are not read`);
}

export function measure({ gh, aws, repository, days = 30, now = Date.now() }) {
  const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
  const time = { start: dayOf(now - days * DAY), end: dayOf(now) };
  const guard = (read) => {
    try {
      return read();
    } catch (error) {
      return notRead(error.message.split("\n")[0]);
    }
  };
  const list = guard(() => deploysOf(gh, repository, time.start));
  const deploys = (then) => (Array.isArray(list) ? guard(() => then(list)) : list);
  const incidents = () => pages(gh, `repos/${repository}/issues?labels=${LABEL}&state=all&creator=${encodeURIComponent(AUTHOR)}&since=${time.start}T00:00:00Z`)
    // A watch that could not see is no fault of the system.
    .filter((issue) => ![undefined, BLIND].includes(stateOf(issue)?.cause))
    .flatMap((issue) => timesOf(gh, repository, issue))
    .filter(({ from }) => from >= time.start);
  return {
    "from commit to live": deploys((all) => toLive(gh, repository, all)),
    "deploys that failed or went back": deploys(failures),
    "time to restore": deploys((all) => restores(all, incidents())),
    "cost of each delivery": deploys((all) => costEach(aws, all, time)),
  };
}
