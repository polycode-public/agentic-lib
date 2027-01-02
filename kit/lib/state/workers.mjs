// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The cloud workers: one work repository for each code name of a pool. A worker's tasks are in
// .collab/<name>.md on its `collab` branch, and its answer is the branch claude/<name>-<task>.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contentOn, gitIn } from "./checkout.mjs";
import { commitAt, graphql, repositoryField } from "./github.mjs";
import { failed, good } from "./reading.mjs";
import { addressOf, openWork } from "./work.mjs";

const POOLS = ".claude/skills/new-cloud-session";
const minutesBetween = (from, to) => Math.floor((new Date(to) - new Date(from)) / 60000);

export const parsePool = (text) =>
  text
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => line.trim().split(/\s+/)[0]);

// The pools: { app: ["anvil", ...], site: [...] }, for each repository that has workers.
export function readPools(here, repositories) {
  const pools = {};
  for (const { name, workers } of Object.values(repositories)) {
    if (!workers) continue;
    const file = join(here, POOLS, `pool-${name}.txt`);
    pools[name] = existsSync(file) ? parsePool(readFileSync(file, "utf8")) : [];
  }
  return pools;
}

// The tasks of a task file, in order: [{ task, base }]. Each one starts with a `task:` line.
export function parseTasks(text) {
  return (text ?? "").split(/^(?=task:)/m).flatMap((part) => {
    const task = part.match(/^task: *(.*)$/m)?.[1].toLowerCase().replaceAll(" ", "");
    return task ? [{ task, base: part.match(/^base: *(.*)$/m)?.[1].trim() || null }] : [];
  });
}

export function parseLease(text) {
  if (!text) return null;
  const value = (key) => text.match(new RegExp(`^${key}: *(.*)$`, "m"))?.[1].trim() || null;
  return { leased: value("leased"), coordinator: value("coordinator"), base: value("base") };
}

// The question of a report: its line, and the lines after it until the next one that starts with a name and a
// colon. "none" is no question.
function questionsIn(message) {
  return [...message.matchAll(/^Question: *((?:.+\n?)(?:(?![A-Z][\w -]*:).+\n?)*)/gm)].map(([, text]) => text.trim()).filter((text) => !/^(none|nothing)\.?$/im.test(text.split("\n")[0])).map((text) => text.replace(/\s+/g, " "));
}

// The status that a worker gave in its last commit, and the questions of its report.
export const parseReport = (message) => ({ status: message.match(/Collab-Status: *([a-z-]+)/)?.[1] ?? "none", questions: questionsIn(message) });

// The session that the newest of these commits names in its trailer. A task with no push yet has no commit, and then
// the worker's setup branches have one.
const SESSION = /^Claude-Session: *(https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+) *$/gm;
export function sessionOf(commits) {
  const newestFirst = commits.filter(Boolean).sort((a, b) => b.committedDate.localeCompare(a.committedDate));
  return newestFirst.map(({ message }) => [...message.matchAll(SESSION)].at(-1)?.[1]).find(Boolean) ?? null;
}

// The commit time of each commit in the output of `git cat-file --batch`, in the order of the input. A name that
// the repository does not have gives null.
export function parseCommitTimes(buffer) {
  const times = [];
  let at = 0;
  while (at < buffer.length) {
    const end = buffer.indexOf("\n", at);
    const [, kind, size] = buffer.toString("utf8", at, end).split(" ");
    at = end + 1;
    if (!/^\d+$/.test(size ?? "")) {
      times.push(null);
      continue;
    }
    const committer = buffer.toString("utf8", at, at + Number(size)).match(/^committer .* (\d+) [+-]\d{4}$/m);
    times.push(kind === "commit" && committer ? Number(committer[1]) : null);
    at += Number(size) + 1;
  }
  return times;
}

const setupPrefix = (name) => `${name}-setup-`;

// What a change on main since the worker's last setup asks for: { sha, changed } by worker, and the sha is null
// when the worker has no setup branch that this checkout knows.
async function readSetups(git, catFile, setupsOf, paths) {
  const shas = [...new Set(Object.values(setupsOf).flat())];
  const times = shas.length ? parseCommitTimes(await catFile(`${shas.map((sha) => `${sha}^{commit}`).join("\n")}\n`)) : [];
  const timeOf = Object.fromEntries(shas.map((sha, index) => [sha, times[index]]));
  const newest = {};
  for (const [worker, own] of Object.entries(setupsOf)) newest[worker] = own.filter((sha) => timeOf[sha]).sort((a, b) => timeOf[b] - timeOf[a])[0] ?? null;
  const changedSince = {};
  await Promise.all(
    [...new Set(Object.values(newest).filter(Boolean))].map(async (sha) => {
      changedSince[sha] = (await git("diff", "--name-only", sha, "refs/remotes/origin/main", "--", ...paths)).split("\n").filter(Boolean);
    }),
  );
  return Object.fromEntries(Object.entries(newest).map(([worker, sha]) => [worker, { sha, changed: sha ? changedSince[sha] : [] }]));
}

const NEWEST = 100;
const workerFields = (name) => `
  pushedAt
  branches: refs(refPrefix: "refs/heads/claude/") { totalCount }
  setups: refs(refPrefix: "refs/heads/claude/", query: "${setupPrefix(name)}", first: 100) { nodes { name target { ... on Commit { committedDate message } } } }
  tasks: object(expression: "collab:.collab/${name}.md") { ... on Blob { text } }
  lease: object(expression: "collab:.collab/lease") { ... on Blob { text } }
  collab: ref(qualifiedName: "refs/heads/collab") { target { ... on Commit { history(first: 1, path: ".collab/${name}.md") { nodes { oid committedDate } } leases: history(first: 1, path: ".collab/lease") { nodes { oid committedDate } } newest: history(first: ${NEWEST}) { nodes { oid } } } } }`;

// Whether a worker still has to do a task: nothing of it is on GitHub, or its last commit says wip or nothing. WORKER.md has the same rule.
const isOpen = ({ tip, status }) => !tip || ["wip", "none"].includes(status);

// The task that a worker does now or next. When each one is answered it is the last one, and null when the worker has no queue.
export const taskNow = ({ tasks, isOld }) => (isOld ? null : (tasks.find(isOpen) ?? tasks.at(-1) ?? null));

// Whether a queue is of an earlier worker: there is no lease now, or the lease came after the queue. `newest` is the newest commits of collab,
// and their order decides, because two coordinators have two clocks. A commit that is not among them is older than those that are.
export function isOldQueue(lease, collab) {
  if (!lease) return true;
  const [[queued], [leased]] = [collab?.target.history.nodes ?? [], collab?.target.leases?.nodes ?? []];
  if (!queued || !leased) return false;
  const [at, from] = [queued, leased].map(({ oid }) => collab.target.newest.nodes.findIndex((one) => one.oid === oid));
  if (at === -1 && from === -1) return queued.committedDate < leased.committedDate;
  return from !== -1 && (at === -1 || at > from);
}

const branchOf = (name, { task }) => `claude/${name}-${task}`;

// What the branch of one task says. With no branch the worker is busy, and it is stale after `staleMinutes`.
export function taskState({ task, base, branch, tip, postedAt }, now, staleMinutes) {
  if (tip) {
    const { status, questions } = parseReport(tip.message);
    return { task, base, branch, tip: tip.oid.slice(0, 9), status, questions, pushedAt: tip.committedDate, ageMinutes: minutesBetween(tip.committedDate, now) };
  }
  const ageMinutes = minutesBetween(postedAt ?? 0, now);
  return { task, base, branch, tip: null, status: ageMinutes >= staleMinutes ? "stale" : "busy", questions: [], pushedAt: null, ageMinutes };
}

// Whether the files of a worker's branch are the same on `base`: yes, no, empty when it changed no file, or "?"
// when that was not compared.
async function landedOn(run, repository, github, sha, base) {
  const git = gitIn(run, repository.path);
  try {
    await git("cat-file", "-e", `${sha}^{commit}`).catch(async () =>
      run("git", ["-C", repository.path, "fetch", "-q", "--no-write-fetch-head", "--no-auto-maintenance", await addressOf(run, repository.path, github), sha], { seconds: 60 }),
    );
    return { base, answer: await contentOn(git, sha, base, [".collab"]) };
  } catch (error) {
    return { base, answer: "?", cause: error.message };
  }
}

// What both questions of GraphQL answer for one worker, where GitHub refuses GraphQL, as it does in a cloud session: one fetch by
// git, and one call of REST for the time of the last push.
async function readByGit(run, { here, repository, github, name }) {
  const [{ tips, file, versions, commits }, { pushed_at: pushedAt }] = await Promise.all([openWork(run, { here, repository, github }), run("gh", ["api", `repos/${github}`], { seconds: 40 }).then(JSON.parse)]);
  const own = Object.keys(tips).filter((branch) => branch.startsWith("claude/"));
  const path = `.collab/${name}.md`;
  const [tasks, lease, [posted], [leased], newest] = await Promise.all([file(path), file(".collab/lease"), versions(path, ["-1"]), versions(".collab/lease", ["-1"]), tips.collab ? commits("collab", NEWEST) : []]);
  const nodesOf = (one) => ({ nodes: one ? [{ oid: one.oid, committedDate: one.committedDate }] : [] });
  const setups = own.map((branch) => branch.slice("claude/".length)).filter((branch) => branch.startsWith(setupPrefix(name)));
  return {
    worker: { pushedAt, branches: { totalCount: own.length }, setups: { nodes: setups.map((branch) => ({ name: branch, target: tips[`claude/${branch}`] })) }, tasks: tasks === null ? null : { text: tasks }, lease: lease === null ? null : { text: lease }, collab: posted ? { target: { history: nodesOf(posted), leases: nodesOf(leased), newest: { nodes: newest } } } : null },
    tips: Object.fromEntries(parseTasks(tasks).map((task, index) => [`t${index}`, tips[branchOf(name, task)] ? { target: tips[branchOf(name, task)] } : null])),
  };
}

// The same for a pool, in the form of the two answers of GraphQL. A worker that was not read has its cause.
async function readPoolByGit(run, { here, repository, pool, githubOf }) {
  const first = { data: {}, causes: {} };
  const second = { data: {}, causes: {} };
  await Promise.all(
    pool.map(async (name) => {
      try {
        const { worker, tips } = await readByGit(run, { here, repository, github: githubOf(name), name });
        first.data[name] = worker;
        second.data[name] = tips;
      } catch (error) {
        first.causes[name] = error.message;
      }
    }),
  );
  return [first, second];
}

// Reads one pool: { anvil: reading }. `fetched` is the reading of the product's own fetch, because a worker's
// setup is compared with its main.
export async function readWorkers(run, { here, repository, pool, fetched, base, staleMinutes = 60 }, now) {
  const owner = repository.github.split("/")[0];
  const githubOf = (name) => `${owner}/${repository.workers}-${name}`;
  const allFail = (cause) => Object.fromEntries(pool.map((name) => [name, failed(cause, now)]));

  let first;
  let second = { data: {}, causes: {} };
  const tasksOf = {};
  try {
    first = await graphql(run, pool.map((name) => `${repositoryField(name, githubOf(name))} { ${workerFields(name)} }`));
    for (const name of pool) tasksOf[name] = parseTasks(first.data[name]?.tasks?.text);
    const asked = pool.filter((name) => tasksOf[name].length);
    if (asked.length) {
      second = await graphql(run, asked.map((name) => `${repositoryField(name, githubOf(name))} { ${tasksOf[name].map((task, index) => commitAt(`t${index}`, branchOf(name, task))).join(" ")} }`));
    }
  } catch (error) {
    if (!/GraphQL/.test(error.message)) return allFail(error.message);
    [first, second] = await readPoolByGit(run, { here, repository, pool, githubOf });
    for (const name of pool) tasksOf[name] = parseTasks(first.data[name]?.tasks?.text);
  }

  const git = gitIn(run, repository.path);
  const catFile = (input) => run("git", ["-C", repository.path, "cat-file", "--batch"], { input, encoding: "buffer" });
  const setupsOf = Object.fromEntries(
    pool.map((name) => [name, (first.data[name]?.setups.nodes ?? []).map((node) => node.name).filter((branch) => branch.startsWith(setupPrefix(name))).map((branch) => branch.slice(setupPrefix(name).length)).filter((sha) => /^[0-9a-f]{7,40}$/.test(sha))]),
  );
  let setups = {};
  let setupCause = fetched.unknown && `origin was not fetched: ${fetched.unknown.cause}`;
  if (!setupCause) {
    try {
      setups = await readSetups(git, catFile, setupsOf, repository.worker_setup.split(" "));
    } catch (error) {
      setupCause = error.message;
    }
  }
  const setupOf = (name) => {
    if (setupCause) return { state: "unknown", cause: setupCause };
    const { sha, changed } = setups[name];
    return { state: sha === null || changed.length ? "needed" : "current", sha, changed };
  };

  const workers = {};
  await Promise.all(
    pool.map(async (name) => {
      const answer = first.data[name];
      const cause = first.causes[name] ?? second.causes[name];
      if (!answer || cause) {
        workers[name] = failed(cause ?? "GitHub gave no answer for it", now);
        return;
      }
      const postedAt = answer.collab?.target.history.nodes[0]?.committedDate ?? null;
      const tasks = tasksOf[name].map((task, index) => taskState({ ...task, branch: branchOf(name, task), tip: second.data[name][`t${index}`]?.target, postedAt }, now, staleMinutes));
      // A worker goes on with its queue while an earlier task waits for its landing.
      if (base) await Promise.all(tasks.map(async (task, index) => task.tip && (task.landed = await landedOn(run, repository, githubOf(name), second.data[name][`t${index}`].target.oid, base))));
      const lease = parseLease(answer.lease?.text);
      const session = sessionOf([...tasksOf[name].map((_, index) => second.data[name][`t${index}`]?.target), ...answer.setups.nodes.filter((node) => node.name.startsWith(setupPrefix(name))).map(({ target }) => target)]);
      const isOld = isOldQueue(answer.lease, answer.collab);
      // `now` is for the board page, which imports nothing.
      workers[name] = good({ repository: repository.name, github: githubOf(name), session, setup: setupOf(name), lease, postedAt, pushedAt: answer.pushedAt, branches: answer.branches.totalCount, tasks, isOld, now: taskNow({ tasks, isOld })?.task ?? null }, now);
    }),
  );
  return Object.fromEntries(pool.map((name) => [name, workers[name]]));
}
