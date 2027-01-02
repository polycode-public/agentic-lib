// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The three starts of a worker by a push: a repository that stands alone, a supervisor for a product beside it, and each of them from a session
// in the cloud. GitHub is a folder of bare repositories. No cloud task runs here: a test takes the task as a worker does.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { LAID } from "./laid.mjs";

const { START, brief, documentOf, makeWorld, sh } = await import(pathToFileURL(join(LAID, "test/kit/lane-world.mjs")).href);
const SKILLS = ".claude/skills";
const MODEL = ["--model", "claude-haiku-5-5"];
const ADDRESS = { supervisor: "org/factory", shop: "org/shop" };
const madeFor = (name) => ({ tick: { id: "trig_tick", events: [`branches:${name}=${ADDRESS[name] ?? `org/${name}`}`, "commands=org/factory"] }, worker: { id: "trig_worker", events: ["tasks=org/factory"] } });
const OLD = (name) => ({ tick: { id: "trig_tick", events: [`branches:${name}`, "commands"] }, worker: { id: "trig_worker", events: ["tasks"] } });

// A world of the lanes with this part's program in it. `place` is laptop, terminal, cloud, or tick: the session that world.run() has.
function startWorld(name, { approve = true, made = madeFor(name) } = {}) {
  const alone = name === "supervisor";
  const text = documentOf([brief("AB1", { repository: name })], { merge: `Merge in the cloud: ${name}\n` }).replace("### shop", `### ${name}`);
  const world = makeWorld(text, { alone });
  const { factory } = world;
  for (const path of [`${SKILLS}/new-cloud-session`, `${SKILLS}/cloud-supervisor`]) cpSync(join(LAID, path), join(factory, path), { recursive: true });
  writeFileSync(join(factory, SKILLS, "cloud-supervisor/made.json"), JSON.stringify(made));
  if (approve) {
    assert.equal(world.run("tick", "lock").status, 0);
    world.command(START);
    assert.equal(world.run("tick", "unlock").status, 0);
  }
  const envOf = (place) => {
    const env = { ...process.env, PATH: `${join(world.home, "programs")}${delimiter}${process.env.PATH}`, FAKE_GH: join(world.home, "gh.json"), GIT_AUTHOR_NAME: "Claude", GIT_AUTHOR_EMAIL: "claude@example.com", GIT_COMMITTER_NAME: "Claude", GIT_COMMITTER_EMAIL: "claude@example.com" };
    for (const one of ["CLAUDE_CODE_REMOTE_SESSION_ID", "CLAUDE_CODE_SESSION_ID"]) delete env[one];
    if (place === "cloud") env.CLAUDE_CODE_REMOTE_SESSION_ID = "cse_other";
    if (place === "tick") env.CLAUDE_CODE_REMOTE_SESSION_ID = "cse_tick";
    if (place === "laptop") env.CLAUDE_CODE_SESSION_ID = "session-of-the-laptop";
    return env;
  };
  const program = (args) => ["bash", [join(factory, SKILLS, "new-cloud-session/new-cloud-session.sh"), "--repo", name, ...args]];
  const start = (place, ...args) => {
    const { status, stdout, stderr } = spawnSync(...program(args), { cwd: world.home, encoding: "utf8", env: envOf(place) });
    return { status, text: `${stdout}${stderr}` };
  };
  // The same in a process group of its own, as a terminal has one. `ended` gives its answer.
  const begin = (place, ...args) => {
    const child = spawn(...program(args), { cwd: world.home, env: envOf(place), detached: true });
    let text = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (text += data));
    return { child, ended: new Promise((done) => child.on("close", (status) => done({ status, text }))) };
  };
  // What GitHub does with a push to main: a line of shell.
  const onMainPush = (line) => writeFileSync(join(world.origins.factory, "hooks/pre-receive"), `#!/bin/sh\nwhile read -r _ _ ref; do if [ "$ref" = refs/heads/main ]; then ${line}; fi; done\n`, { mode: 0o755 });
  const isLocked = () => sh(world.origins.factory, "ls-tree", "--name-only", "tick").split("\n").includes("lock.json");
  const tasks = () => sh(world.origins.factory, "ls-tree", "-r", "--name-only", "main").split("\n").filter((file) => file.startsWith("tasks/"));
  return { ...world, start, begin, onMainPush, isLocked, tasks };
}

for (const [what, name, place] of [
  ["a repository that stands alone, from the laptop", "supervisor", "laptop"],
  ["a repository that stands alone, from a terminal with no session", "supervisor", "terminal"],
  ["a product beside its supervisor, from the laptop", "shop", "laptop"],
  ["a product beside its supervisor, from a session in the cloud", "shop", "cloud"],
  ["a repository that stands alone, from a session in the cloud", "supervisor", "cloud"],
]) {
  test(`one command starts a worker by a push: ${what}`, () => {
    const world = startWorld(name);
    const dry = world.start(place, "task", "heron", "AB1", ...MODEL, "--dry-run");
    assert.equal(dry.status, 0, dry.text);
    assert.match(dry.text, /AB1: new[^]*dry-run: take the lock/);
    assert.deepEqual(world.tasks(), []);

    const { status, text } = world.start(place, "task", "heron", "AB1", ...MODEL);
    assert.equal(status, 0, text);
    assert.match(text, /tasks\/heron-ab1\.md is on main, and its push starts a worker/);
    assert.deepEqual(world.tasks(), ["tasks/heron-ab1.md"]);
    assert.equal(world.isLocked(), false, "the lock is given back");

    // The worker that the push starts takes this task.
    const claimed = world.lane("claim");
    assert.equal(claimed.status, 0, claimed.text);
    assert.match(claimed.text, /\nbranch: claude\/heron-ab1\n[^]*brief: change the file of AB1/);
    assert.match(world.start(place, "task", "heron", "AB1", ...MODEL).text, /was on main before/);
  });
}

test("another session starts nothing while a tick has the lock, and a tick that has it keeps it after its start", () => {
  const world = startWorld("shop");
  assert.equal(world.run("tick", "lock").status, 0);
  const other = world.start("cloud", "task", "heron", "AB1", ...MODEL);
  assert.equal(other.status, 3, other.text);
  assert.match(other.text, /cse_tick has the lock/);
  assert.deepEqual(world.tasks(), []);
  assert.equal(world.start("tick", "task", "heron", "AB1", ...MODEL).status, 0);
  assert.deepEqual([world.tasks(), world.isLocked()], [["tasks/heron-ab1.md"], true]);
});

test("a record of an earlier version counts, and one of another repository does not", () => {
  const dry = (made) => startWorld("shop", { made }).start("cloud", "task", "heron", "AB1", ...MODEL, "--dry-run");
  const old = dry(OLD("shop"));
  assert.equal(old.status, 0, old.text);
  const template = madeFor("shop");
  template.worker.events = ["tasks=maker/template"];
  assert.match(dry(template).text, /no cloud task is set up for shop/);
});

test("a start by a push says what is missing, and writes nothing", () => {
  const refuses = (world, expected, ...args) => {
    const { status, text } = world.start("cloud", ...args);
    assert.notEqual(status, 0, text);
    assert.match(text, expected);
    assert.deepEqual(world.tasks(), []);
  };
  const nobody = startWorld("shop", { approve: false });
  refuses(nobody, /heron is not approved: no command start-set names it/, "task", "heron", "AB1", ...MODEL);
  const world = startWorld("shop");
  refuses(world, /has no task message CD2 for shop/, "task", "heron", "CD2", ...MODEL);
  refuses(world, /has no task message AB1 for shop/, "task", "wren", "AB1", ...MODEL);
  refuses(world, /--model/, "task", "heron", "AB1");
  for (const made of [{ tick: { id: null, events: [] }, worker: { id: null, events: [] } }, madeFor("barn"), { ...madeFor("shop"), worker: { id: "trig_worker", events: [] } }]) refuses(startWorld("shop", { approve: false, made }), /no cloud task is set up for shop[^]*\/cloud-supervisor/, "task", "heron", "AB1", ...MODEL);
});

test("a session in the cloud makes no work repository, and hears of the start that it has", () => {
  const world = startWorld("shop", { approve: false });
  const file = join(world.factory, "repositories.toml");
  writeFileSync(file, `${readFileSync(file, "utf8")}workers = "shop-cloud"\nworker_setup = "CLAUDE.md"\n`);
  for (const args of [[], ["--dry-run"]]) {
    const { status, text } = world.start("cloud", ...args);
    assert.equal(status, 1, text);
    assert.match(text, /this session is in the cloud[^]*--repo shop task <set> <task>/);
  }
});

const until = async (holds) => {
  while (!holds()) await new Promise((done) => setTimeout(done, 50));
};
// A push to main waits for the file `go` in the folder of the world, so that a test can look at the middle of a start.
const WAITS = (world) => `n=0; while [ ! -e "${world.home}/go" ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done`;

test("two terminals that start the same task in one second: one has the lock, and the other starts nothing and takes no lock away", async () => {
  const world = startWorld("shop");
  world.onMainPush(WAITS(world));
  const first = world.begin("terminal", "task", "heron", "AB1", ...MODEL);
  await until(world.isLocked);
  const second = world.start("terminal", "task", "heron", "AB1", ...MODEL);
  assert.equal(second.status, 3, second.text);
  assert.match(second.text, /laptop:terminal-\S+ has the lock/);
  assert.equal(world.isLocked(), true, "the lock of the first one is there");
  writeFileSync(join(world.home, "go"), "");
  const { status, text } = await first.ended;
  assert.equal(status, 0, text);
  assert.deepEqual([world.tasks(), world.isLocked()], [["tasks/heron-ab1.md"], false]);
});

test("the lock is given back when a person stops the start in the middle, and when GitHub refuses the push", async () => {
  for (const place of ["terminal", "laptop"]) {
    const world = startWorld("shop");
    world.onMainPush(WAITS(world));
    const { child, ended } = world.begin(place, "task", "heron", "AB1", ...MODEL);
    await until(() => world.isLocked());
    await new Promise((done) => setTimeout(done, 1500));
    process.kill(-child.pid, "SIGINT");
    const { status } = await ended;
    assert.notEqual(status, 0);
    assert.equal(world.isLocked(), false, place);
  }
  const world = startWorld("shop");
  world.onMainPush("exit 1");
  const { status, text } = world.start("cloud", "task", "heron", "AB1", ...MODEL);
  assert.equal(status, 1, text);
  assert.deepEqual([world.tasks(), world.isLocked()], [[], false]);
});

test("a set that is held or not approved, and a product with no clone here, are said before the lock, in a dry run too", () => {
  const tick = (world) => sh(world.origins.factory, "log", "--format=%s", "tick", "--");
  const held = startWorld("shop");
  assert.equal(held.run("tick", "lock").status, 0);
  held.command({ command: "hold-set", set: "heron" });
  assert.equal(held.run("tick", "unlock").status, 0);
  const away = startWorld("shop");
  renameSync(away.shop, `${away.shop}-away`);
  for (const [world, expected] of [[held, /heron is not approved: the command \S+ holds it/], [away, /this session has no clone of shop[^]*org\/shop/]]) {
    const before = tick(world);
    for (const more of [[], ["--dry-run"]]) {
      const { status, text } = world.start("cloud", "task", "heron", "AB1", ...MODEL, ...more);
      assert.equal(status, 3, text);
      assert.match(text, expected);
      assert.doesNotMatch(text, /dry-run/);
    }
    assert.deepEqual([world.tasks(), tick(world)], [[], before]);
  }
});

test("a start says how a person sees that the cloud tasks are switched off, and a second one does not say that a worker starts", () => {
  const world = startWorld("shop");
  assert.match(world.start("laptop", "task", "heron", "AB1", ...MODEL).text, /"supervisor: worker" within a minute[^]*switched off[^]*\/cloud-supervisor/);
  const again = world.start("laptop", "task", "heron", "AB1", ...MODEL);
  assert.match(again.text, /was on main before, so no second worker starts/);
  assert.doesNotMatch(again.text, /within a minute/);
});
