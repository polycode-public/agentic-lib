// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The work repositories of the cloud workers, read by git from repositories on this machine. GitHub's API has a stand-in that
// refuses GraphQL, as it does in a cloud session.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { dailyRows } from "../../lib/measure/measure.mjs";
import { makeSources } from "../../lib/measure/sources.mjs";
import { makeRun } from "../../lib/state/run.mjs";
import { addressOf, openWork } from "../../lib/state/work.mjs";
import { readWorkers } from "../../lib/state/workers.mjs";

const work = mkdtempSync(join(tmpdir(), "work-"));
after(() => rmSync(work, { recursive: true, force: true }));
const here = join(work, "factory");
const garden = join(work, "garden");
const origin = (github) => join(work, "host", `${github}.git`);
const NOW = new Date("2030-01-06T12:00:00Z");
const DAY = "2030-01-05";
const LONG = `A subject that goes on ${"and on ".repeat(12)}to its end`;

function gitAt(folder, time, ...args) {
  const at = `${DAY}T${time}:00+01:00`;
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.com", GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
  const { status, stdout, stderr } = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", env });
  assert.equal(status, 0, stderr);
  return stdout.trim();
}
function commit(folder, time, message, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  gitAt(folder, time, "add", "-A");
  gitAt(folder, time, "commit", "-q", "--allow-empty", "-m", message);
  return gitAt(folder, time, "rev-parse", "HEAD");
}

const repositories = {
  supervisor: { name: "supervisor", folder: "factory", github: "org/factory", path: here },
  garden: { name: "garden", folder: "garden", github: "org/garden", path: garden, workers: "garden-cloud", worker_setup: "CLAUDE.md" },
};
const DONE = "Report one\n\nCollab-Status: done\nClaude-Session: https://claude.ai/code/session_one";
let shas;

before(() => {
  for (const github of ["org/garden", "org/factory", "org/garden-cloud-oak", "org/garden-cloud-elm"]) {
    mkdirSync(origin(github), { recursive: true });
    gitAt(origin(github), "08:00", "init", "-q", "--bare", "-b", "main");
  }
  for (const [folder, github] of [[garden, "org/garden"], [here, "org/factory"]]) {
    mkdirSync(folder);
    gitAt(folder, "08:00", "init", "-q", "-b", "main");
    gitAt(folder, "08:00", "remote", "add", "origin", origin(github));
    commit(folder, "08:00", "first", { "CLAUDE.md": "x\n" });
  }
  mkdirSync(join(here, ".claude/skills/new-cloud-session"), { recursive: true });
  writeFileSync(join(here, ".claude/skills/new-cloud-session/pool-garden.txt"), "oak\nelm\n");
  writeFileSync(join(here, "repositories.toml"), "");

  // The work repository of oak: two tasks on collab, one of them done, a branch of a setup, and one of nobody's task.
  const oak = origin("org/garden-cloud-oak");
  const first = gitAt(garden, "08:00", "rev-parse", "HEAD");
  gitAt(garden, "08:00", "push", "-q", oak, "main", `main:refs/heads/claude/oak-setup-${first.slice(0, 9)}`);
  gitAt(garden, "08:00", "checkout", "-q", "-b", "collab");
  commit(garden, "09:00", "Task", { ".collab/oak.md": "task: one\nbase: main\n" });
  commit(garden, "10:00", "Task", { ".collab/oak.md": "task: one\nbase: main\n\ntask: two\nbase: main\n", ".collab/lease": "leased: now\ncoordinator: me\nbase: main\n" });
  commit(garden, "10:30", "Another worker", { ".collab/ash.md": "task: zed\n" });
  gitAt(garden, "10:30", "push", "-q", oak, "collab");
  gitAt(garden, "10:30", "checkout", "-q", "-b", "one", "main");
  const made = commit(garden, "11:00", LONG, { "app/a.js": "1\n" });
  const tip = commit(garden, "12:00", DONE, {});
  gitAt(garden, "12:00", "push", "-q", oak, "one:refs/heads/claude/oak-one", "one:refs/heads/other");
  gitAt(garden, "12:00", "checkout", "-q", "main");
  gitAt(garden, "12:00", "push", "-q", oak, "main:refs/heads/claude/oak-old");
  // The work reaches main of the product three hours later, squashed, with another message.
  commit(garden, "15:00", "Landed", { "app/a.js": "1\n" });
  gitAt(garden, "15:00", "push", "-q", "origin", "main");
  for (const branch of ["collab", "one"]) gitAt(garden, "15:00", "branch", "-q", "-D", branch);
  gitAt(here, "08:00", "push", "-q", "origin", "main");
  shas = { first, made, tip };
});

const real = makeRun();
const calls = [];
// git as it is. Of GitHub's API each repository by itself, and a 403 for the rest.
const run = async (command, args, options) => {
  if (command === "git") return real(command, args, options);
  calls.push(args.join(" "));
  if (args[1] === "graphql") throw Object.assign(new Error("gh: GitHub GraphQL is not available (HTTP 403)"), { stdout: "" });
  if (/^repos\/org\/garden-cloud-\w+$/.test(args[1])) return args[2] === "--jq" ? '"2030-01-04T10:00:00Z"' : JSON.stringify({ pushed_at: "2030-01-05T11:00:00Z" });
  throw new Error("gh: API rate limit exceeded (HTTP 403)");
};

test("the day of a supervisor has its workers, the wait and the branches, with one call of GitHub's API for each worker and none of GraphQL", async () => {
  calls.length = 0;
  const [row] = await dailyRows({ sources: makeSources(run), run, here, repositories, now: NOW }, [DAY]);
  // elm has no task and no branch. oak was asked at 9 and at 10, and answered at 12, in the time zone +01:00.
  assert.deepEqual(row.measures.workerHours.value, { workers: 2, building: 3, waiting: 3, free: 42, busyShare: 0.063, reportsNotMatchedOnMain: 0 });
  assert.deepEqual(row.measures.doneToLanded.value, { done: 1, matched: 1, medianHours: 3 });
  assert.deepEqual(row.measures.workBranches.value, { branches: 2, landed: 2 });
  const own = calls.filter((call) => call.includes("garden-cloud"));
  assert.deepEqual(own.sort(), ["elm", "oak"].map((name) => `api repos/org/garden-cloud-${name} --jq .created_at | tojson`));
  assert.ok(!calls.some((call) => call.includes("graphql")));
  // What needs GitHub's own count is unknown at its limit, with the cause, and the rest of the row is there.
  assert.deepEqual(row.repositories.garden.pullRequests, { unknown: "gh: API rate limit exceeded (HTTP 403)" });
});

test("at the limit of the API the hours of the workers are unknown with the cause, and the branches are counted", async () => {
  const atLimit = async (command, args, options) => (command === "git" ? real(command, args, options) : Promise.reject(new Error("gh: API rate limit exceeded (HTTP 403)")));
  const [row] = await dailyRows({ sources: makeSources(atLimit), run: atLimit, here, repositories, now: NOW }, [DAY]);
  assert.deepEqual(row.measures.workerHours, { unknown: "gh: API rate limit exceeded (HTTP 403)" });
  assert.deepEqual(row.measures.workBranches.value, { branches: 2, landed: 2 });
});

test("a worker reads the same by git as by GraphQL", async () => {
  const pool = ["oak", "elm"];
  const at = (sha, time, message) => ({ target: { oid: sha, committedDate: time, message } });
  const answers = [
    {
      oak: {
        pushedAt: "2030-01-05T11:00:00Z",
        branches: { totalCount: 3 },
        setups: { nodes: [{ name: `oak-setup-${shas.first.slice(0, 9)}`, ...at(undefined, "2030-01-05T07:00:00Z", "first") }] },
        tasks: { text: "task: one\nbase: main\n\ntask: two\nbase: main\n" },
        lease: { text: "leased: now\ncoordinator: me\nbase: main\n" },
        collab: { target: { history: { nodes: [{ committedDate: "2030-01-05T09:00:00Z" }] } } },
      },
      elm: { pushedAt: "2030-01-05T11:00:00Z", branches: { totalCount: 0 }, setups: { nodes: [] }, tasks: null, lease: null, collab: null },
    },
    { oak: { t0: at(shas.tip, "2030-01-05T11:00:00Z", DONE), t1: null } },
  ];
  const byGraphql = async (command, args, options) => (args[1] === "graphql" ? JSON.stringify({ data: answers.shift() }) : run(command, args, options));
  const read = (way) => readWorkers(way, { here, repository: repositories.garden, pool, fetched: {}, base: "refs/remotes/origin/main" }, NOW);
  const expected = await read(byGraphql);
  const found = await read(run);
  assert.deepEqual(found, expected);
  assert.equal(found.oak.value.tasks[0].status, "done");
  assert.equal(found.oak.value.tasks[0].landed.answer, "yes");
  assert.equal(found.oak.value.session, "https://claude.ai/code/session_one");
});

test("a fetch leaves the checkout as it is, takes a branch away that is gone, and a repository that is not there has the cause", async () => {
  const github = "org/garden-cloud-oak";
  const refs = gitAt(garden, "16:00", "for-each-ref");
  const opened = await openWork(run, { here, repository: repositories.garden, github });
  assert.deepEqual(Object.keys(opened.tips).sort(), ["claude/oak-old", "claude/oak-one", `claude/oak-setup-${shas.first.slice(0, 9)}`, "collab"]);
  assert.deepEqual((await opened.commits("claude/oak-one", 2)).map(({ oid, messageHeadline }) => [oid, messageHeadline]), [[shas.tip, "Report one"], [shas.made, LONG]]);
  gitAt(origin(github), "16:00", "update-ref", "-d", "refs/heads/claude/oak-old");
  assert.equal((await openWork(run, { here, repository: repositories.garden, github })).tips["claude/oak-old"], undefined);
  assert.equal(gitAt(garden, "16:00", "for-each-ref"), refs);
  assert.ok(existsSync(join(here, "target/work/garden-cloud-oak.git/HEAD")));
  await assert.rejects(openWork(run, { here, repository: repositories.garden, github: "org/garden-cloud-none" }), /does not appear to be a git repository|not exist/);
});

test("the address of a work repository has the form of the checkout's origin", async () => {
  for (const [from, to] of [
    ["git@github.com:org/garden.git", "git@github.com:org/garden-cloud-oak.git"],
    ["https://github.com/org/garden", "https://github.com/org/garden-cloud-oak"],
    ["https://github.com/org/garden.git/", "https://github.com/org/garden-cloud-oak.git"],
    ["ssh://git@github.com:22/org/garden.git", "ssh://git@github.com:22/org/garden-cloud-oak.git"],
    ["http://proxy@127.0.0.1:4173/git/org/garden", "http://proxy@127.0.0.1:4173/git/org/garden-cloud-oak"],
  ])
    assert.equal(await addressOf(async () => `${from}\n`, garden, "org/garden-cloud-oak"), to);
});
