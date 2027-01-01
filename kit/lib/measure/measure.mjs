// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Puts the reads and the measures together into rows.

import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { flakyJobs, jobMinutes, prodDeploys, pullsMerged, testRuns } from "./ci.mjs";
import { readChecks } from "../documents/checked.mjs";
import { machineText, namedFiles, parseNamed, startText } from "./documents.mjs";
import { changedAgain, codeWithTest, commitKinds, dayWindow, factoryCommits, faultsFound, hotFiles } from "./git.mjs";
import { DAY, addDays, dayOf, startOf } from "./numbers.mjs";
import { known, measured, unknown } from "./rows.mjs";
import { hoursToMain, hoursToProd, setStart, setWorkers, taskCount, tasksInSeries } from "./wave-sets.mjs";
import { changesFiles, landedBranches, landingsOf, postsOf, reportOf, startsOf, waitToLand, workerTime } from "./workers.mjs";
import { agentUse, operatorMessages, tokensPerTask, transcriptFiles } from "./transcripts.mjs";
import { isAlone, productsAndSupervisor, productsOf } from "../repositories.mjs";
import { fetchOrigin } from "../state/checkout.mjs";
import { readPools } from "../state/workers.mjs";

const HISTORY_DAYS = 90;
const POSTS_BEFORE = 7;

// Measures that no program gives a day's row.
const NO_SOURCE = {
  [operatorMessages.name]: "the session report has not set it",
};

export const DEFINITIONS = [commitKinds, factoryCommits, codeWithTest, changedAgain, hotFiles, faultsFound, namedFiles, startText, machineText, pullsMerged, prodDeploys, testRuns, jobMinutes, flakyJobs, workerTime, waitToLand, landedBranches, tokensPerTask, operatorMessages].map(({ name, definition }) => [name, definition]);
export const SET_DEFINITIONS = [setStart, hoursToProd, hoursToMain, taskCount, setWorkers, tasksInSeries].map(({ name, definition }) => [name, definition]);

const once = (read) => {
  const held = new Map();
  return (key, ...args) => held.get(key) ?? held.set(key, read(key, ...args)).get(key);
};

// The reads that several days or sets share. `since` is the oldest time that the log of main must reach.
function makeReads({ sources, run, here, repositories, since }) {
  const log = once(async (name) => {
    await fetchOrigin(run, repositories[name].path);
    return sources.log(repositories[name], since);
  });
  const pools = readPools(here, repositories);

  // Every worker of every pool, with its tasks, their reports and their landing on main.
  async function workers(from) {
    const lists = Object.entries(pools).map(async ([product, pool]) => {
      const repository = repositories[product];
      const landedAt = landingsOf(await log(product));
      const owner = repository.github.split("/")[0];
      return Promise.all(
        pool.map(async (name) => {
          const github = `${owner}/${repository.workers}-${name}`;
          const { createdAt, versions } = await sources.taskFile(github, name, from);
          const posts = postsOf(versions);
          const branches = await sources.taskBranches(github, name, posts.map(({ task }) => task));
          const writes = await sources.writesOf(repository, join(here, "target/measure", `${product}.git`), github, name, branches);
          const reported = posts.map((post) => ({ ...post, report: reportOf(post, branches[post.task]) }));
          const starts = startsOf(reported);
          const tasks = reported.map((task, index) => {
            const own = branches[task.task]?.commits.map((commit) => ({ ...commit, writes: writes.get(commit.oid) }));
            const changed = changesFiles(own ?? [], starts[index]);
            return { ...task, changed, landedAt: task.report ? landedAt(own, { since: starts[index] }) : null };
          });
          return { name, product, github, createdAt, tasks };
        }),
      );
    });
    return (await Promise.all(lists)).flat();
  }

  const listed = new Map();
  const files = (name, time) => {
    const key = `${name} ${time}`;
    if (!listed.has(key)) listed.set(key, filesBefore(sources, repositories[name], time));
    return listed.get(key);
  };

  return { log, files, pools, workers };
}

async function filesAt(sources, repository, sha) {
  return new Set((await sources.git(repository, "ls-tree", "-r", "-z", "--name-only", sha)).split("\0").filter(Boolean));
}

const lastCommitBefore = async (sources, repository, time) => (await sources.git(repository, "rev-list", "-1", `--before=${new Date(time).toISOString()}`, "refs/remotes/origin/main")).trim();

// A repository that did not exist at that time has no files.
async function filesBefore(sources, repository, time) {
  const sha = await lastCommitBefore(sources, repository, time);
  return sha ? filesAt(sources, repository, sha) : new Set();
}

// git ends with status 1 when it finds nothing.
const grepNamed = (sources, repository, sha) =>
  sources.git(repository, "grep", "-I", "-o", "-E", "`[^`]+`", sha, "--", "*.md").catch((error) => (error.stdout === "" ? "" : Promise.reject(error)));

async function documentMeasures(reads, sources, here, repositories, name, day) {
  const [, to] = dayWindow(day);
  const repository = repositories[name];
  const sha = await lastCommitBefore(sources, repository, to);
  if (!sha) throw new Error("the repository had no commit on that day");
  const files = await reads.files(name, to);
  const siblings = {};
  await Promise.all(
    productsAndSupervisor(repositories).filter((other) => other !== name).map(async (other) => (siblings[repositories[other].folder] = await reads.files(other, to))),
  );
  const changedAt = new Map();
  for (const commit of await reads.log(name)) {
    if (commit.at >= to) continue;
    for (const file of commit.files) if (!(changedAt.get(file) >= commit.at)) changedAt.set(file, commit.at);
  }
  const skills = [...files].filter((file) => /^\.claude\/(skills\/[^/]+\/SKILL|agents\/[^/]+)\.md$/.test(file));
  const git = (...args) => sources.git(repository, ...args);
  const show = (file) => (files.has(file) ? sources.git(repository, "show", `${sha}:${file}`) : "");
  return {
    [namedFiles.name]: await measured(async () => namedFiles.of(parseNamed(await grepNamed(sources, repository, sha)), files, changedAt, siblings, await readChecks(git, here, name, to))),
    [startText.name]: await measured(async () => startText.of(await show("CLAUDE.md"), await Promise.all(skills.map(show)))),
  };
}

function machineBytes(here) {
  const memory = join(homedir(), ".claude/projects", here.replace(/[/.]/g, "-"), "memory/MEMORY.md");
  const files = { user: join(homedir(), ".claude/CLAUDE.md"), memory };
  const sizes = Object.entries(files).map(([name, file]) => [name, existsSync(file) ? readFileSync(file).length : 0]);
  return { ...Object.fromEntries(sizes), total: sizes.reduce((sum, [, size]) => sum + size, 0) };
}

async function dailyRow(reads, { sources, here, repositories, now }, day, shared) {
  const [from, to] = dayWindow(day);
  const latest = day === addDays(dayOf(now), -1);
  const products = productsOf(repositories);
  const row = { date: day, readAt: now.toISOString(), measures: {}, repositories: {} };

  const merged = sources.merged(products.map((name) => repositories[name]), day);
  merged.catch(() => {});
  await Promise.all(
    products.map(async (name) => {
      const repository = repositories[name];
      const into = (row.repositories[name] = {});
      const commits = reads.log(name);
      const fromGit = (measure, ...args) => measured(async () => measure.of(await commits, ...args));
      into[commitKinds.name] = await fromGit(commitKinds, from, to);
      into[codeWithTest.name] = await fromGit(codeWithTest, from, to);
      into[changedAgain.name] = await fromGit(changedAgain, from, to);
      into[hotFiles.name] = await fromGit(hotFiles, to);
      into[faultsFound.name] = await measured(async () =>
        faultsFound.of(await sources.git(repository, "log", `--since=${new Date(from).toISOString()}`, `--until=${new Date(to - 1000).toISOString()}`, "--format=%(trailers:key=Found-by,valueonly)", "refs/remotes/origin/main")),
      );
      Object.assign(into, await documentMeasures(reads, sources, here, repositories, name, day).catch((error) => ({ [namedFiles.name]: unknown(error.message), [startText.name]: unknown(error.message) })));
      into[pullsMerged.name] = await measured(async () => pullsMerged.of((await merged)[name]));

      const ci = sources.runs(repository, day).then(async (runs) => ({ runs, jobs: sources.jobs(runs.map(({ suite }) => suite)) }));
      const fromRuns = (measure, ...args) => measured(async () => measure.of((await ci).runs, ...args));
      const fromJobs = (measure) => measured(async () => measure.of((await ci).runs, await (await ci).jobs));
      if (repository.deploy) into[prodDeploys.name] = await fromRuns(prodDeploys, repository.deploy);
      into[testRuns.name] = await fromRuns(testRuns);
      into[jobMinutes.name] = await fromJobs(jobMinutes);
      into[flakyJobs.name] = await fromJobs(flakyJobs);
    }),
  );

  const alone = products.includes("supervisor");
  row.repositories.supervisor ??= await documentMeasures(reads, sources, here, repositories, "supervisor", day).catch((error) => ({ [namedFiles.name]: unknown(error.message), [startText.name]: unknown(error.message) }));
  row.measures[factoryCommits.name] = await measured(async () => factoryCommits.of(await Promise.all(products.map((name) => reads.log(name))), alone ? [] : await reads.log("supervisor"), from, to));
  row.measures[workerTime.name] = await measured(async () => workerTime.of(await shared.workers, from, to));
  row.measures[waitToLand.name] = await measured(async () => waitToLand.of(await shared.workers, from, to));
  row.measures[landedBranches.name] = latest ? await measured(() => shared.branches()) : unknown("the branches are read as they are now, not as they were on the day");
  row.measures[machineText.name] = latest ? await measured(() => machineBytes(here)) : unknown("only the files of today are on disk");
  row.measures[tokensPerTask.name] = await measured(async () => tokensPerTask.of(await shared.agents(), from, to));
  for (const [name, cause] of Object.entries(NO_SOURCE)) row.measures[name] = unknown(cause);
  return row;
}

export async function dailyRows({ sources, run, here, repositories, now }, days) {
  const oldest = startOf(days[0]);
  const reads = makeReads({ sources, run, here, repositories, since: oldest - HISTORY_DAYS * DAY });
  const shared = { workers: reads.workers(oldest - POSTS_BEFORE * DAY) };
  shared.workers.catch(() => {});
  let uses;
  shared.agents = () =>
    (uses ??= (async () => {
      const list = [];
      // A file that was last written before the oldest day holds no sub-agent that started in the days.
      for (const file of transcriptFiles(here, { alone: isAlone(repositories) }).agents) if (statSync(file).mtimeMs >= oldest) list.push(await agentUse(file));
      return list;
    })());
  let held;
  shared.branches = () =>
    (held ??= (async () => {
      const totals = await Promise.all(
        Object.entries(reads.pools).map(async ([product, pool]) => {
          const repository = repositories[product];
          const landedAt = landingsOf(await reads.log(product));
          const owner = repository.github.split("/")[0];
          const lists = await Promise.all(pool.map((name) => sources.branches(`${owner}/${repository.workers}-${name}`)));
          return landedBranches.of(lists.flat(), landedAt);
        }),
      );
      return totals.reduce((sum, { branches, landed }) => ({ branches: sum.branches + branches, landed: sum.landed + landed }), { branches: 0, landed: 0 });
    })());

  const rows = [];
  for (const day of days) rows.push(await dailyRow(reads, { sources, here, repositories, now }, day, shared));
  return rows;
}

export function setFile(here, name) {
  const file = `WAVE_SET_${name.toUpperCase()}.md`;
  const found = [join(here, file), join(here, "plans/archive", file)].find((path) => existsSync(path));
  if (!found) throw new Error(`there is no ${file}`);
  return found;
}

export async function setRow({ sources, run, here, repositories, now }, name) {
  const set = name.toLowerCase();
  const text = readFileSync(setFile(here, set), "utf8");
  const pulls = await Promise.all(productsOf(repositories).map(async (product) => [product, (await sources.setPulls(repositories[product])).filter(({ headRefName }) => headRefName.startsWith(`claude/${set}-`))]));
  const merges = pulls.flatMap(([, list]) => list.map(({ mergedAt }) => Date.parse(mergedAt)));
  const about = merges.length ? Math.min(...merges) : now.getTime();
  const reads = makeReads({ sources, run, here, repositories, since: about - 30 * DAY });
  const workers = reads.workers(about - 4 * DAY);
  const start = await measured(async () => {
    const posts = await workers;
    // It fetches the main of this repository, whose history has the status of the set.
    await reads.log("supervisor");
    return setStart.of(posts, set, await sources.setVersions(repositories.supervisor, basename(setFile(here, set))));
  });
  const mergedAt = merges.length ? Math.max(...merges) : null;

  const row = { set, readAt: now.toISOString(), measures: {}, repositories: {} };
  let end = null;
  for (const [product, list] of pulls) {
    if (list.length === 0) continue;
    const deployed = await measured(async () => {
      if (!repositories[product].deploy) throw new Error("the repository has no deploy");
      const mergedAt = list.map((pull) => pull.mergedAt).sort().at(-1);
      const after = (await sources.deploysAfter(repositories[product], mergedAt)).filter((run) => Date.parse(run.created_at) >= Date.parse(mergedAt));
      if (after.length === 0) throw new Error("no deploy succeeded on main in the 3 days after the merge");
      return Math.min(...after.map((run) => Date.parse(run.updated_at)));
    });
    if (deployed.value) end = Math.max(end ?? 0, deployed.value);
    row.repositories[product] = {
      onProdAt: deployed.value ? known(new Date(deployed.value).toISOString()) : deployed,
      [hoursToProd.name]: deployed.value && start.value ? known(hoursToProd.of(start.value, deployed.value)) : unknown(deployed.unknown ?? start.unknown),
    };
  }
  const noProd = "no merged pull request of the set was put on prod";
  row.measures[setStart.name] = start.value ? known(new Date(start.value).toISOString()) : start;
  row.measures[hoursToProd.name] = end && start.value ? known(hoursToProd.of(start.value, end)) : unknown(start.unknown ?? noProd);
  row.measures[hoursToMain.name] = mergedAt && start.value ? known(hoursToMain.of(start.value, mergedAt)) : unknown(start.unknown ?? "no pull request of the set merged");
  row.measures[taskCount.name] = await measured(() => taskCount.of(text));
  row.measures[tasksInSeries.name] = await measured(async () => tasksInSeries.of((await Promise.all(productsAndSupervisor(repositories).map((product) => reads.log(product)))).flat(), text));
  row.measures[setWorkers.name] = mergedAt && start.value ? await measured(async () => setWorkers.of(await workers, set, start.value, end ?? mergedAt)) : unknown(start.unknown ?? noProd);
  return row;
}


