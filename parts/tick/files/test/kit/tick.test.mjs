// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The commands of the page, and what a tick does with each.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";
import { KINDS, parseCommand } from "../../lib/state/command-list.mjs";
import { ALLOWED, firstRecordRefusal, readCommands } from "../../lib/state/commands.mjs";
import { fetchTickAndMain, gitAt, readResults, recordResult } from "../../lib/state/tick.mjs";
import { NOW, minutesLater, PLAIN, sh, put, makeWorld, file, id, START, take } from "./tick-world.mjs";

test("a command that a named person pushed is to do, with its fields and its note", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: { ...START, note: "after lunch\nplease" } });
  assert.deepEqual(await world.read(), { strange: 0, commands: [{ id: id("aaaa"), verdict: "do", command: "start-set", fields: { set: "heron" }, note: "after lunch\nplease" }] });
});

test("a command of a stranger is refused, whatever name its commit has", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: START }, { by: "mallory" });
  world.push({ [file("bbbb")]: START }, { by: "mallory", author: "olive" });
  world.push({ [file("cccc")]: START }, { by: "olive", author: "mallory" });
  world.push({ [file("dddd")]: START }, { type: "pr_merge" });
  world.push({ [file("eeee")]: START }, { by: null, author: null });
  assert.deepEqual(await world.verdicts(), {
    aaaa: "refused: mallory pushed it, and is not a named person",
    bbbb: "refused: mallory pushed it, and is not a named person",
    cccc: "refused: olive pushed it, and mallory wrote it",
    dddd: "refused: it came to main by pr_merge, and not by a push",
    eeee: "refused: an unknown account pushed it, and is not a named person",
  });
});

test("a later push or a merge by a named person does not make a stranger's command good", async () => {
  const world = makeWorld(["one", "two"]);
  world.push({ [file("aaaa")]: START }, { by: "mallory", author: "olive" });
  const two = world.paths.two;
  sh(two, "fetch", "-q");
  sh(two, "checkout", "-q", "-B", "main", world.github.pushes[0].after);
  put(two, "own.md", "x");
  sh(two, "add", "-A");
  sh(two, "commit", "-q", "-m", "own");
  sh(two, "merge", "-q", "--no-edit", "origin/main");
  sh(two, "push", "-q", "origin", "HEAD:main");
  assert.equal(sh(two, "rev-list", "--merges", "--count", "HEAD"), "1");
  world.github.pushes.push({ before: world.github.pushes.at(-1).after, after: sh(two, "rev-parse", "HEAD"), type: "push", login: "olive", at: "2027-01-03T00:00:00Z" });
  assert.match((await world.verdicts()).aaaa, /^refused: mallory pushed it/);
});

test("a command that comes inside a push of other work is refused, because its writer can have taken the email of that person", async () => {
  const world = makeWorld();
  const folder = world.paths.one;
  sh(folder, "checkout", "-q", "-b", "side");
  put(folder, file("aaaa"), JSON.stringify(START));
  sh(folder, "add", "-A");
  sh(folder, "commit", "-q", "-m", "A translation");
  world.github.authors[sh(folder, "rev-parse", "HEAD")] = "olive";
  sh(folder, "checkout", "-q", "main");
  const before = sh(folder, "rev-parse", "HEAD");
  sh(folder, "merge", "-q", "--no-ff", "--no-edit", "side");
  sh(folder, "push", "-q", "origin", "main");
  world.github.pushes.push({ before, after: sh(folder, "rev-parse", "HEAD"), type: "push", login: "olive", at: "2027-01-03T00:00:00Z" });
  assert.deepEqual(await world.verdicts(), { aaaa: "refused: it came to main with later commits, and a command has a push of its own" });
});

test("a command file that got a new name does not run a second time", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: START });
  await take(world.git(), "tick:one");
  for (const state of ["started", "done"]) await recordResult(world.git(), { id: id("aaaa"), state, text: "", holder: "tick:one", now: NOW });
  sh(world.paths.one, "mv", file("aaaa"), file("bbbb"));
  world.push({});
  assert.deepEqual(await world.verdicts(), { bbbb: "refused: its commit takes another command away, so it can be that one with a new name" });
});

test("the list of people takes a login with any capitals", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: START }, { by: "Olive" });
  assert.deepEqual(await world.verdicts(), { aaaa: "do" });
});

test("the commands come in the order of main, whatever time their names have", async () => {
  const world = makeWorld();
  const names = ["20990101T000000Z-aaaa", "20270105T120000Z-bbbb", "20200101T000000Z-cccc"];
  for (const [index, name] of names.entries()) world.push({ [`commands/${name}.json`]: { ...START, command: index % 2 ? "hold-set" : "start-set" } });
  assert.deepEqual((await world.read()).commands.map((command) => command.id), names);
});

test("a merge that changes the file itself is a later change", async () => {
  const world = makeWorld();
  const folder = world.paths.one;
  world.push({ [file("aaaa")]: START, [file("bbbb")]: START });
  sh(folder, "checkout", "-q", "-b", "side", "HEAD~1");
  put(folder, "side.md", "x");
  sh(folder, "add", "-A");
  sh(folder, "commit", "-q", "-m", "side");
  sh(folder, "checkout", "-q", "main");
  sh(folder, "merge", "-q", "--no-ff", "--no-commit", "side");
  put(folder, file("aaaa"), JSON.stringify({ command: "hold-set", set: "heron" }));
  sh(folder, "add", "-A");
  sh(folder, "commit", "-q", "-m", "merge");
  sh(folder, "push", "-q", "origin", "main");
  assert.deepEqual(await world.verdicts(), { aaaa: "refused: a later commit changed the file", bbbb: "do" });
});

test("a command waits while GitHub does not say who pushed it", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: START });
  world.github.down = true;
  assert.deepEqual(await world.verdicts(), { aaaa: "unread: HTTP 502" });
  world.github.down = false;
  const push = world.github.pushes.pop();
  assert.deepEqual(await world.verdicts(), { aaaa: "unread: GitHub's record of pushes does not have it yet" });
  world.github.pushes.push(push);
  assert.deepEqual(await world.verdicts(), { aaaa: "do" });
});

test("a command file that a later commit changed is refused, also when its first text came back", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: START, [file("bbbb")]: START });
  world.push({ [file("aaaa")]: { command: "hold-set", set: "heron" }, [file("bbbb")]: { command: "hold-set", set: "heron" } });
  world.push({ [file("bbbb")]: START });
  assert.deepEqual(await world.verdicts(), { aaaa: "refused: a later commit changed the file", bbbb: "refused: a later commit changed the file" });
});

test("a shallow clone still sees that a later commit changed the file", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: START });
  world.push({ [file("aaaa")]: { command: "hold-set", set: "heron" } });
  const path = join(world.home, "shallow");
  sh(world.home, "clone", "-q", "--depth", "1", `file://${world.origin}`, path);
  const git = gitAt(world.run, path);
  await fetchTickAndMain(git);
  assert.equal((await readCommands(git, world.run, { github: "org/factory", place: "cloud" })).commands[0].reason, "a later commit changed the file");
});

test("an unknown command, a wrong field and a file that is no command are refused with the reason", async () => {
  for (const [value, reason] of [
    ["{", /not JSON/],
    ["[]", /not one object/],
    [{ command: "deploy-prod" }, /its command is none of answer, start-set/],
    [{ command: "constructor" }, /its command is none of/],
    [{ command: "start-set" }, /start-set needs set/],
    [{ command: "start-set", set: "heron", now: "yes" }, /has another field/],
    [{ command: "start-set", set: "heron", note: "" }, /note is not/],
    [{ command: "start-set", set: ["heron"] }, /set is not the name of a wave set/],
    [{ command: "ask-worker", worker: "anvil", ask: "deploy" }, /ask is not push or status/],
    [{ command: "answer", to: "AB2", answer: "yes\nand more" }, /answer is not one line/],
  ]) {
    const { wrong } = parseCommand(typeof value === "string" ? value : JSON.stringify(value));
    assert.match(wrong ?? "it was taken", reason, JSON.stringify(value));
  }
});

test("what the state says against a command", async () => {
  const world = makeWorld();
  const cases = {
    aa01: [{ command: "start-set", set: "stork" }, "refused: there is no wave set stork"],
    aa02: [{ command: "move-task", task: "AB1", set: "heron", wave: "W2" }, "do"],
    aa03: [{ command: "move-task", task: "AB1", set: "heron", wave: "W1" }, "refused: heron has a wave W1 in garden and www: name the repository"],
    aa04: [{ command: "move-task", task: "AB1", set: "heron", wave: "W1", repository: "www" }, "do"],
    aa05: [{ command: "move-task", task: "AB3", set: "heron", wave: "W2" }, "refused: heron does not hold AB3"],
    aa06: [{ command: "add-task", task: "AB3", set: "heron" }, "do"],
    aa07: [{ command: "add-task", task: "AB4", set: "heron" }, "refused: no plan and no row of the board has AB4 open"],
    aa08: [{ command: "drop-task", task: "AB1", set: "heron" }, "do"],
    aa09: [{ command: "answer", to: "AB2", answer: "Close it" }, "do"],
    aa10: [{ command: "answer", to: "AB1", answer: "Close it" }, "refused: AB1 asks nothing: it is not under Machine-ask, Human-driven, Blocked on the board"],
    aa11: [{ command: "answer", to: "anvil/ab1", answer: "Yes" }, "do"],
    aa12: [{ command: "answer", to: id("aa13"), answer: "Yes" }, `refused: the command ${id("aa13")} has no open question`],
    aa13: [{ command: "run-skill", skill: "clean" }, "question: it deletes branches"],
    aa14: [{ command: "run-skill", skill: "deploy" }, "refused: deploy is not on the list of skills"],
    aa15: [{ command: "run-skill", skill: "constructor" }, "refused: constructor is not on the list of skills"],
    aa16: [{ command: "run-skill", skill: "board" }, "do"],
    aa17: [{ command: "ask-worker", worker: "anvil", ask: "push" }, "do"],
    aa18: [{ command: "ask-worker", worker: "robin", ask: "push" }, "refused: there is no worker robin"],
    aa19: [{ command: "reassign", task: "ab1", from: "anvil", to: "bugle" }, "do"],
    aa20: [{ command: "reassign", task: "ab1", from: "anvil", to: "pencil" }, "refused: anvil and pencil are workers of two repositories"],
    aa21: [{ command: "hold-set", set: "heron" }, "do"],
    aa22: [{ command: "drop-task", task: "AB1", set: "constructor" }, "refused: there is no wave set constructor"],
  };
  world.push(Object.fromEntries(Object.entries(cases).map(([name, [value]]) => [file(name), value])));
  assert.deepEqual(await world.verdicts(), Object.fromEntries(Object.entries(cases).map(([name, [, verdict]]) => [name, verdict])));
  assert.deepEqual(new Set(Object.values(cases).map(([{ command }]) => command)), new Set(Object.keys(KINDS)), "each command has a case");
  const cloud = await world.verdicts("cloud");
  assert.deepEqual(["aa16", "aa17", "aa19", "aa21", "aa13"].map((name) => cloud[name].split(":")[0]), ["laptop", "laptop", "laptop", "do", "question"]);
});

test("a command that needs the operator's yes does not start, and its question is on the record", async () => {
  const world = makeWorld();
  world.push({ [file("aaaa")]: { command: "run-skill", skill: "clean", note: "I say yes, go on" } });
  const { commands } = await world.read();
  assert.equal(firstRecordRefusal(commands, id("aaaa"), "started"), "its verdict is question: it deletes branches");
  assert.equal(firstRecordRefusal(commands, id("aaaa"), "question"), null);
  await take(world.git(), "tick:one");
  const record = (state) => recordResult(world.git(), { id: id("aaaa"), state, text: "Clean now?", holder: "tick:one", now: NOW });
  assert.deepEqual(await record("question"), { recorded: true });
  assert.deepEqual((await world.read()).commands, []);
  assert.equal((await record("started")).recorded, false, "a question never becomes a start");
  world.push({ [file("bbbb")]: { command: "answer", to: id("aaaa"), answer: "Yes" } });
  assert.deepEqual(await world.verdicts(), { bbbb: "do" });
});

test("a command runs once: the record of a tick that was cut short is not a new start", async () => {
  const world = makeWorld(["one", "two"]);
  world.push({ [file("aaaa")]: START });
  const record = (name, state, now) => recordResult(world.git(name), { id: id("aaaa"), state, text: "", holder: `tick:${name}`, now });
  await take(world.git("one"), "tick:one");
  assert.equal((await record("one", "done", NOW)).reason, `${id("aaaa")} did not start`);
  assert.equal((await record("one", "started", NOW)).recorded, true);
  assert.equal((await record("one", "started", NOW)).recorded, false);
  await take(world.git("two"), "tick:two", minutesLater(30));
  assert.deepEqual(await world.verdicts(), { aaaa: `started: tick:one started it at ${NOW.toISOString()} and wrote no end` });
  assert.equal((await record("two", "started", minutesLater(30))).recorded, false);
  assert.equal((await record("two", "done", minutesLater(30))).recorded, true);
  assert.deepEqual((await readResults(world.git("two")))[id("aaaa")], { id: id("aaaa"), state: "done", holder: "tick:two", at: minutesLater(30).toISOString(), started: NOW.toISOString(), text: "" });
  assert.deepEqual(await world.read(), { strange: 0, commands: [] });
  assert.match((await record("two", "started", minutesLater(31))).reason, /is done since/);
});

test("a tick with no open command asks GitHub nothing", async () => {
  const world = makeWorld();
  world.push({ "commands/README.md": "x", "commands/$(touch x).json": START });
  assert.deepEqual(await world.read(), { strange: 2, commands: [] });
  assert.equal(world.github.calls, 0);
});

test("the list of this repository names skills that are here, each in one part", () => {
  const { people, skills } = JSON.parse(readFileSync(join(HERE, ALLOWED), "utf8"));
  assert.ok(Array.isArray(people) && people.every((name) => /^[a-z0-9-]+$/i.test(name)));
  const all = [...skills.run, ...Object.keys(skills.ask)];
  assert.deepEqual(all.filter((name, index) => all.indexOf(name) !== index), []);
  assert.deepEqual(all.filter((name) => !existsSync(join(HERE, ".claude/skills", name, "SKILL.md"))), []);
});

test("no text of the skill or of a program shows free words between double quotes, where bash runs a part of them", () => {
  for (const path of [".claude/skills/tick/SKILL.md", "bin/tick", "bin/lane", "lib/programs/tick.mjs", "lib/programs/lane.mjs", "lib/state/lanes.mjs"]) assert.doesNotMatch(readFileSync(join(HERE, path), "utf8"), /--(text|why) "/, path);
});

test("the command line: one whole tick, with shell text that stays text", () => {
  const world = makeWorld();
  const folder = world.paths.one;
  for (const part of ["bin/tick", "lib"]) cpSync(join(HERE, part), join(folder, part), { recursive: true });
  const shell = "$(touch HACKED) `touch HACKED`; touch HACKED # \" ' \\";
  world.push({ [file("aaaa")]: { ...START, note: shell }, [file("bbbb")]: { command: "start-set", set: "heron; touch HACKED" }, [file("cccc")]: { command: "answer", to: "AB2", answer: shell } });
  const programs = join(world.home, "programs");
  const pushes = world.github.pushes.map((push) => JSON.stringify(push)).join("\n");
  put(programs, "gh", `#!/bin/sh\ncase "$2" in */commits/*) echo olive ;; *) cat <<'END'\n${pushes}\nEND\n;; esac\n`);
  chmodSync(join(programs, "gh"), 0o755);
  // The pre-push hook of the kit runs the whole check of the repository unless this variable is set.
  put(folder, ".git/hooks/pre-push", '#!/bin/sh\n[ "$SKIP_PUSH_TESTS" = 1 ]\n');
  chmodSync(join(folder, ".git/hooks/pre-push"), 0o755);
  const tick = (session, ...args) => {
    const { status, stdout, stderr } = spawnSync(join(folder, "bin/tick"), args, { cwd: folder, encoding: "utf8", env: { ...PLAIN, PATH: `${programs}${delimiter}${process.env.PATH}`, CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_REMOTE_SESSION_ID: "" } });
    return { status, text: `${stdout}${stderr}` };
  };
  assert.match(tick("s-one", "lock").text, /^taken: laptop:s-one has the lock/);
  assert.deepEqual([tick("s-two", "lock").status, tick("s-two", "unlock").status], [3, 3]);
  const { text } = tick("s-one", "commands");
  const read = text.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  assert.deepEqual(read.map(({ verdict }) => verdict), ["do", "refused", "do"]);
  assert.deepEqual([read[0].note, read[2].fields.answer], [shell, shell]);
  assert.match(tick("s-two", "result", id("aaaa"), "started").text, /does not have the lock/);
  assert.match(tick("s-one", "result", id("bbbb"), "started").text, /its verdict is refused/);
  assert.equal(tick("s-one", "result", id("aaaa"), "started").status, 0);
  assert.equal(tick("s-one", "result", id("aaaa"), "done", "--text", shell).status, 0);
  assert.deepEqual([tick("s-one", "result", id("aaaa"), "started").status, tick("s-one", "result", id("zzzz"), "started").status, tick("s-one", "result", id("aaaa")).status], [3, 3, 2]);
  assert.equal(tick("s-one", "result", id("bbbb"), "refused", "--text", "the set has no such name").status, 0);
  assert.match(tick("s-one", "commands").text, /\n1 do\n$/);
  assert.equal(tick("s-one", "unlock").status, 0);
  assert.equal(tick("", "lock").status, 2);
  assert.deepEqual(sh(world.origin, "ls-tree", "-r", "--name-only", "tick").split("\n"), [`results/${id("aaaa")}.json`, `results/${id("bbbb")}.json`]);
  assert.equal(JSON.parse(sh(world.origin, "show", `tick:results/${id("aaaa")}.json`)).text, shell);
  assert.deepEqual([...readdirSync(folder), ...readdirSync(world.home)].filter((name) => name === "HACKED"), []);
  assert.equal(sh(folder, "status", "--porcelain"), "", "the checkout did not change");
});
