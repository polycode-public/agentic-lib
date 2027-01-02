// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The work repositories of the cloud workers, read by git from repositories on this machine. GitHub's API has a stand-in that
// refuses GraphQL, as it does in a cloud session.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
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

// A work repository of a test alone, with one branch claude/<name>-one of two commits. The first one is in the checkout too.
function newWork(name) {
  const github = `org/garden-cloud-${name}`;
  mkdirSync(origin(github), { recursive: true });
  gitAt(origin(github), "08:00", "init", "-q", "--bare", "-b", "main");
  gitAt(garden, "08:00", "checkout", "-q", "-b", name, "main");
  commit(garden, "09:00", "First part", { [`${name}.js`]: "1\n" });
  gitAt(garden, "09:00", "push", "-q", origin(github), `${name}:refs/heads/claude/${name}-one`);
  const clone = join(work, `clone-${name}`);
  gitAt(work, "09:00", "clone", "-q", "-b", `claude/${name}-one`, origin(github), clone);
  commit(clone, "10:00", "Second part", { [`${name}.js`]: "2\n" });
  gitAt(clone, "10:00", "push", "-q", "origin", `claude/${name}-one`);
  gitAt(garden, "10:00", "checkout", "-q", "main");
  gitAt(garden, "10:00", "branch", "-q", "-D", name);
  return { github, clone, folder: join(here, "target/work", `garden-cloud-${name}.git`), branch: `claude/${name}-one`, open: (way = real) => openWork(way, { here, repository: repositories.garden, github }) };
}
const subjects = async ({ commits }, branch) => (await commits(branch, 9)).map(({ messageHeadline }) => messageHeadline);

test("a work repository whose commits the checkout has pruned is made again", async () => {
  const { open, branch } = newWork("ivy");
  const all = ["Second part", "First part", "Landed", "first"];
  assert.deepEqual(await subjects(await open(), branch), all);
  gitAt(garden, "11:00", "reflog", "expire", "--expire=now", "--all");
  gitAt(garden, "11:00", "gc", "-q", "--prune=now");
  assert.deepEqual(await subjects(await open(), branch), all);
});

test("a fetch that was cut off leaves no lock that stops the next one", async () => {
  const { open, clone, folder, branch } = newWork("yew");
  await open();
  commit(clone, "11:00", "Third part", {});
  gitAt(clone, "11:00", "push", "-q", "origin", branch);
  for (const lock of [`refs/heads/${branch}.lock`, "packed-refs.lock"]) {
    mkdirSync(dirname(join(folder, lock)), { recursive: true });
    writeFileSync(join(folder, lock), "");
  }
  // The process that held the folder is gone too.
  writeFileSync(`${folder}.lock`, "4194999");
  assert.equal((await subjects(await open(), branch))[0], "Third part");
  assert.ok(!existsSync(`${folder}.lock`));
});

test("programs that open one work repository at once wait for each other, and each one reads it", async () => {
  const { open, clone, branch } = newWork("fir");
  const program = join(work, "open.mjs");
  const [lib, runner] = ["work", "run"].map((name) => JSON.stringify(fileURLToPath(new URL(`../../lib/state/${name}.mjs`, import.meta.url))));
  writeFileSync(program, `const [{ openWork }, { makeRun }] = await Promise.all([import(${lib}), import(${runner})]);
const { commits } = await openWork(makeRun(), ${JSON.stringify({ here, repository: repositories.garden, github: "org/garden-cloud-fir" })});
console.log((await commits(${JSON.stringify(branch)}, 1))[0].messageHeadline);`);
  const start = () =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [program], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (out += data));
      child.on("close", () => resolve(out.trim()));
    });
  await open();
  for (let round = 1; round <= 4; round++) {
    const sha = commit(clone, "11:00", `Round ${round}`, {});
    const names = Array.from({ length: 60 }, (_, index) => `+${sha}:refs/heads/claude/fir-many-${index}`);
    gitAt(clone, "11:00", "push", "-q", "origin", branch, ...names);
    assert.deepEqual(await Promise.all([start(), start(), start()]), Array(3).fill(`Round ${round}`));
  }
});

test("a work repository keeps few files after many fetches", async () => {
  const { open, clone, folder, branch } = newWork("elder");
  await open();
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`many/${index}.js`, `${index}\n`]));
  for (let round = 0; round < 3; round++) {
    commit(clone, "11:00", `Round ${round}`, Object.fromEntries(Object.entries(many).map(([path, text]) => [path, `${round} ${text}`])));
    gitAt(clone, "11:00", "push", "-q", "origin", branch);
    // A machine of a person keeps git's own limit of some thousand objects. The new git packs by the second setting, and -1 is "each time".
    const env = { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "gc.auto", GIT_CONFIG_VALUE_0: "20", GIT_CONFIG_KEY_1: "maintenance.geometric-repack.auto", GIT_CONFIG_VALUE_1: "-1" };
    await open((command, args, options) => real(command, args, { ...options, env }));
  }
  const loose = readdirSync(join(folder, "objects")).filter((name) => /^[0-9a-f]{2}$/.test(name));
  assert.ok(loose.length < 20, `${loose.length} folders of loose objects`);
  assert.equal((await subjects(await open(), branch))[0], "Round 2");
});

test("a message with control characters is no other branch, and an odd name is no option", async () => {
  const { open, clone, branch } = newWork("rowan");
  const sha = "a".repeat(40);
  const forged = `Odd\x02part\n\n\x01claude/rowan-two\x02${sha}\x022030-01-05T09:00:00+00:00\x02Collab-Status: done`;
  commit(clone, "11:00", forged, {});
  gitAt(clone, "11:00", "push", "-q", "origin", branch, `${branch}:refs/heads/claude/--output=x`, `${branch}:refs/heads/--all`);
  const opened = await open();
  assert.deepEqual(Object.keys(opened.tips).sort(), ["claude/--output=x", branch]);
  assert.equal(opened.tips[branch].message, forged);
  assert.equal((await subjects(opened, branch))[0], "Odd\x02part");
  assert.equal((await subjects(opened, "claude/--output=x")).length, 5);
});

test("a token in the address of origin is in no error and in no file", async () => {
  const token = "ghs_secretsecret";
  const { folder } = newWork("box");
  const repository = { ...repositories.garden, path: join(work, "with-token") };
  gitAt(work, "08:00", "clone", "-q", garden, repository.path);
  const open = (way) => openWork(way, { here, repository, github: "org/garden-cloud-box" });
  const failures = [];
  for (const address of [`http://x-access-token:${token}@127.0.0.1:9/org/garden.git`, `https://${token}@host.example/garden`]) {
    gitAt(repository.path, "08:00", "remote", "set-url", "origin", address);
    // git ends with its own message, and it can also be ended by the system with none: then the cause has the command line.
    for (const way of [real, async (command, args, options) => (args.includes("fetch") ? real("sh", ["-c", "exit 9", ...args], options) : real(command, args, options))]) {
      failures.push(await open(way).then(() => "no failure", (error) => `${error.message} ${error.stack}`));
    }
  }
  assert.equal(failures.length, 4);
  for (const failure of failures) assert.ok(!failure.includes(token) && failure !== "no failure", failure);
  const files = readdirSync(dirname(folder), { recursive: true }).map((path) => join(dirname(folder), path)).filter((path) => statSync(path).isFile());
  for (const file of files) assert.ok(!readFileSync(file).includes(token), file);
});

test("a work repository that is gone makes the measures of the workers unknown, and the program goes on", async () => {
  const pool = join(here, ".claude/skills/new-cloud-session/pool-garden.txt");
  const before = readFileSync(pool, "utf8");
  writeFileSync(pool, `${before}gone\n`);
  // GitHub answers after git, so nobody waits yet for the fetch that fails.
  const slow = async (command, args, options) => {
    if (command === "gh") await new Promise((done) => setTimeout(done, 400));
    return run(command, args, options);
  };
  try {
    const [row] = await dailyRows({ sources: makeSources(slow), run: slow, here, repositories, now: NOW }, [DAY]);
    assert.match(row.measures.workerHours.unknown, /not appear to be a git repository|not exist/);
  } finally {
    writeFileSync(pool, before);
  }
});
