// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The buttons of the page. Each command that a button can make goes to the reader of the tick, on a clone of a bare
// origin, so that the page and the reader cannot differ.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { WAIT, fill, commands, formAddress, isToken, makeId, makeOffers, refusalOf, sayOf, textOf, tokenAnswer, tokenCall, typedWrong } from "../../lib/board/send.mjs";
import { waveSets, workers } from "../../lib/board/screens.mjs";
import { HERE } from "../../lib/repositories.mjs";
import { KINDS, fileOf, parseCommand } from "../../lib/state/command-list.mjs";
import { ALLOWED, readCommands } from "../../lib/state/commands.mjs";
import { makeRun } from "../../lib/state/run.mjs";
import { joinState, readState } from "../../lib/state/state.mjs";
import { fetchTickAndMain, gitAt, recordResult, takeLock } from "../../lib/state/tick.mjs";

const NOW = new Date("2027-01-05T12:00:00Z");
const work = mkdtempSync(join(tmpdir(), "send-test-"));
after(() => rmSync(work, { recursive: true, force: true }));
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "W", GIT_AUTHOR_EMAIL: "w@example.com", GIT_COMMITTER_NAME: "W", GIT_COMMITTER_EMAIL: "w@example.com" });

const here = join(work, "factory");
function sh(...args) {
  const { status, stdout, stderr } = spawnSync("git", args, { encoding: "utf8", cwd: work });
  assert.equal(status, 0, `git ${args.join(" ")}: ${stderr}`);
  return stdout.trim();
}
function push(files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(here, path)), { recursive: true });
    writeFileSync(join(here, path), text);
  }
  sh("-C", here, "add", "-A");
  sh("-C", here, "commit", "-q", "-m", "x");
  sh("-C", here, "push", "-q", "origin", "HEAD:main");
  pushes.push({ before: pushes.at(-1)?.after ?? "0".repeat(40), after: sh("-C", here, "rev-parse", "HEAD"), type: "push", login: "olive", at: new Date(NOW.getTime() + pushes.length * 1000).toISOString() });
}
const pushes = [];
sh("init", "-q", "--bare", "-b", "main", "origin.git");
sh("clone", "-q", join(work, "origin.git"), "factory");
sh("-C", here, "checkout", "-q", "-B", "main");

const lanes = (tasks) => `| Lane | Tasks in order | Files |\n|---|---|---|\n| one | ${tasks} | x |\n`;
const waveSet = (name, status, waves) => `# WAVE SET: ${name}\n\n## Status\n\n${status}\n\n## Waves\n\n${waves}`;
push({
  "NEXT.md": "## In flight\n\n- [ ] **AB1. One.** Text.\n\n## Machine-ask\n\n- [ ] **AB2. Two.** Text.\n\n## Human-driven\n\n- [ ] **AB5. Five.** Text.\n\n## Blocked\n\n- [ ] **AB6. Six.** Text. **Blocked** on AB2.\n\n## Discipline\n",
  "PLAN_X.md": "# PLAN: x\n\n- [ ] **AB1. One.** Text.\n- [ ] **AB3. Three.** Text.\n- [x] **AB4. Four.** Text.\n",
  "WAVE_SET_HERON.md": waveSet("heron", "approved 2027-01-02. held 2027-01-04.", `### garden\n\n**W1**\n\n${lanes("AB1, then AB6")}\nState: building. Landed: AB6 1234567.\n\n**W2**\n\nState: pending.\n\n### www\n\n**W1**\n\nState: pending.\n`),
  "WAVE_SET_STORK.md": waveSet("stork", "approved 2027-01-04.", `### garden\n\n**W1**\n\n${lanes("AB2")}\nState: building.\n\n**W2**\n\nState: gated 1234567.\n`),
  "WAVE_SET_ROBIN.md": waveSet("robin", "garden is live and proven.", `### garden\n\n**W1**\n\n${lanes("AB3")}\nState: done.\n`),
  ".claude/skills/new-cloud-session/pool-garden.txt": "anvil\nbugle\ncyclone\n",
  ".claude/skills/new-cloud-session/pool-kitchen.txt": "pencil\nruler\n",
  [ALLOWED]: JSON.stringify({ people: ["olive"], skills: { run: ["board", "refine"], ask: { clean: "it deletes branches" } } }),
});

const real = makeRun();
const run = async (command, args, options) => {
  if (command === "git") return real(command, args, options);
  return /\/commits\//.test(args[1]) ? "olive\n" : pushes.map((one) => `${JSON.stringify(one)}\n`).join("");
};
const git = gitAt(run, here);
const repositories = {
  supervisor: { name: "supervisor", folder: "factory", github: "org/factory", path: here },
  garden: { name: "garden", folder: "garden", github: "org/garden", path: here, workers: "garden-cloud" },
  kitchen: { name: "kitchen", folder: "kitchen", github: "org/kitchen", path: here, workers: "kitchen-cloud" },
};
const names = ["anvil", "bugle", "cyclone", "pencil", "ruler"];
const task = (name, status, questions = []) => ({ task: name, base: "main", branch: `claude/anvil-${name}`, tip: "abc1234", status, questions, pushedAt: NOW.toISOString() });
const worker = (repository, tasks) => ({ at: NOW.toISOString(), value: { repository, github: "org/x", session: null, setup: { state: "current", changed: [] }, postedAt: NOW.toISOString(), tasks } });
const before = { workers: { anvil: worker("garden", [task("ab0", "done"), task("ab1", "wip"), task("ab2-rest", "busy")]), bugle: worker("garden", [task("ab9", "not-done", ["Which of the two?"])]), cyclone: worker("garden", []), pencil: worker("kitchen", []), ruler: worker("kitchen", [task("cd1", "wip")]) } };
const readPage = async () => joinState(await readState({ run, here, repositories, pools: {}, parts: [], now: NOW }), before, { repositories, names });

// Each offer of the page, by the place where its button stands.
function offersOf(state) {
  const offers = makeOffers(state);
  const { sets } = waveSets(state);
  const found = {
    questions: state.questions.map((question) => offers.answer(question.from === "worker" ? `${question.worker}/${question.task}` : question.label, question.text ?? question.title)),
    board: state.board.value.rows.map(({ label, title }) => offers.answer(label, title)),
    sets: sets.map((set) => offers.set(set)),
    tasks: sets.flatMap((set) => set.roads.flatMap(({ repository, waves }) => waves.flatMap((wave) => wave.open.flatMap((one) => offers.task(set, { wave: wave.wave, repository }, one))))),
    plans: state.plans.value.flatMap(({ tasks }) => tasks.map((one) => offers.add(one))),
    workers: workers(state, NOW).list.flatMap(({ name }) => offers.worker(name)),
    skills: [offers.skill()],
    commands: commands(state, offers).open.map(({ answer }) => answer),
  };
  return Object.fromEntries(Object.entries(found).map(([place, list]) => [place, list.filter(Boolean)]));
}
// Each way to pick one option of each choice.
const picks = ({ choices }) => choices.reduce((ways, { name, options }) => ways.flatMap((way) => options.map((_, index) => ({ ...way, [name]: index }))), [{}]);

const HARD = `Ie: "tŷ" & <b>100%</b> #1 + it's ŵ \\ $(x) \`y\` ?a=b&c`;
let number = 0;
const newId = () => makeId(new Date(NOW.getTime() + ++number * 1000));

test("each command that a button can make is accepted by the reader of the tick", async () => {
  // A command with a question on the record, so that its answer has a button too.
  const asked = newId();
  push({ [fileOf(asked)]: textOf({ command: "run-skill", skill: "clean" }) });
  await takeLock(git, { holder: "tick:one", place: "laptop", minutes: 20, now: NOW });
  assert.deepEqual(await recordResult(git, { id: asked, state: "question", text: "Clean now?", holder: "tick:one", now: NOW }), { recorded: true });

  const state = await readPage();
  const places = offersOf(state);
  assert.deepEqual(Object.fromEntries(Object.entries(places).map(([place, list]) => [place, list.map(({ about }) => about)])), {
    questions: ["Answer AB2", "Answer AB5", "Answer bugle, ab9"],
    board: ["Answer AB2", "Answer AB5", "Answer AB6"],
    sets: ["Start heron", "Hold stork"],
    tasks: ["Move AB1 to another wave", "Take out AB1 from heron", "Take out AB2 from stork"],
    plans: ["Add to a set: AB3"],
    workers: ["Ask for a push from anvil", "Ask for its state: anvil", "Give its task to another: anvil", "Ask for a push from ruler", "Ask for its state: ruler", "Give its task to another: ruler", "Ask for a push from bugle", "Ask for its state: bugle", "Give its task to another: bugle", "Ask for its state: cyclone", "Ask for its state: pencil"],
    skills: ["Run a skill on the laptop"],
    commands: ["Answer the question of: Run /clean"],
  });

  const made = {};
  for (const offer of Object.values(places).flat()) {
    for (const picked of picks(offer)) {
      for (const note of ["", `One\n${HARD}`]) {
        const typed = { picked, answer: HARD, note };
        assert.equal(typedWrong(offer, typed), null, offer.about);
        made[newId()] = fill(offer, typed);
      }
    }
  }
  assert.deepEqual(new Set(Object.values(made).map(({ command }) => command)), new Set(Object.keys(KINDS)), "each command has a button");
  push(Object.fromEntries(Object.entries(made).map(([id, command]) => [fileOf(id), textOf(command)])));
  await fetchTickAndMain(git);
  const read = await readCommands(git, run, { github: "org/factory", place: "laptop" });
  assert.equal(read.strange, 0);
  assert.deepEqual(read.commands.filter(({ verdict }) => verdict !== "do"), []);
  for (const { id, command, fields, note } of read.commands) assert.deepEqual({ command, ...fields, ...(note && { note }) }, made[id], "the file holds what was typed");
  assert.equal(read.commands.length, Object.keys(made).length);

  const { title, open } = commands(await readPage());
  assert.equal(title, `Commands: 1 with a question, ${read.commands.length} waiting`);
  assert.deepEqual([open[0].chip.word, open[0].says, open[0].sentAt], ["A question", "Clean now?", "2027-01-05T12:00:01Z"]);
  assert.ok(open.every(({ text, link }) => text && !/undefined|null/.test(text) && link.startsWith("https://github.com/org/factory/blob/main/commands/")));
});

test("the choices come from the state: the open waves of the task's repository, and the workers of one pool", async () => {
  const { tasks, plans, workers: found, skills } = offersOf(await readPage());
  const texts = (offer) => offer.choices.map(({ options }) => options.map(({ text }) => text));
  assert.deepEqual(texts(tasks[0]), [["Wave 2 of garden"]]);
  assert.deepEqual(texts(plans[0]), [["heron, in the wave that the tick picks", "heron, wave 1 of garden", "heron, wave 2 of garden", "heron, wave 1 of www", "stork, in the wave that the tick picks", "stork, wave 1 of garden"]]);
  assert.deepEqual(texts(found.find(({ about }) => about === "Give its task to another: anvil")), [["ab1", "ab2-rest"], ["cyclone, free", "bugle, 1 open"]]);
  assert.deepEqual(texts(skills[0]), [["/board", "/refine"]]);
  assert.deepEqual(makeOffers(await readPage()).kept, [{ skill: "clean", reason: "it deletes branches" }]);
});

test("a button that the reader would refuse is not made, and there is none when the lists were not read", async () => {
  const state = await readPage();
  const offers = makeOffers(state);
  assert.equal(offers.answer("AB1", "x"), null);
  assert.equal(refusalOf(offers.documents, { command: "run-skill", skill: "clean" }), "it deletes branches");
  assert.equal(refusalOf(offers.documents, { command: "start-set", set: "constructor" }), "there is no wave set constructor");
  for (const broken of [{ ...state, sending: { at: null, value: null, unknown: { at: "x", cause: "no file" } } }, { ...state, sending: { at: "x", value: { ...state.sending.value, github: "org/../x" } } }]) assert.deepEqual(Object.values(offersOf(broken)).flat(), []);
  assert.equal(makeOffers(null).skill(), null);
  assert.deepEqual(commands({ commands: { at: null, value: null, unknown: { at: "x", cause: "y" } } }).title, "The commands are unknown");
});

test("the last of approved and held says whether a set has Start or Hold", () => {
  const phase = (status, line = "pending.") => waveSets({ waveSets: { at: "x", value: [{ file: "WAVE_SET_X.md", name: "x", status, labels: [], waves: [{ repository: "garden", wave: "W1", state: line, tasks: [] }] }] } }).sets[0].phase;
  assert.equal(phase("defined 2027-01-01."), "held");
  assert.equal(phase("defined 2027-01-01.", "building."), "running");
  assert.equal(phase("Defined 2027-01-01. Approved and started 2027-01-01 19:30Z."), "running");
  assert.equal(phase("held 2027-01-03 (20270103T1). Approved 2027-01-01."), "held");
  assert.equal(phase("approved 2027-01-03. held 2027-01-03."), "held");
  assert.equal(phase("garden is live and proven."), "over");
});

test("the name of a command: the time in UTC, and letters from the random source", () => {
  assert.equal(makeId(new Date("2027-01-05T12:00:00.789+02:00"), (bytes) => bytes.map((_, index) => index * 28)), "20270105T100000Z-a62wsniea6");
  const ids = Array.from({ length: 200 }, () => makeId(NOW));
  assert.equal(new Set(ids).size, 200);
  assert.ok(ids.every((id) => /^\d{8}T\d{6}Z-[a-z0-9]{10}$/.test(id)));
});

test("hard text arrives through GitHub's form as it was typed", () => {
  const text = textOf({ command: "answer", to: "AB2", answer: HARD, note: `a\n+ %20 %26 &value=x\u2028 😀`.replace("\u2028", "") });
  const { address } = formAddress("org/factory", "20270105T120000Z-abcd", text);
  const url = new URL(address);
  assert.equal(`${url.origin}${url.pathname}${url.hash}`, "https://github.com/org/factory/new/main");
  assert.deepEqual([...url.searchParams], [["filename", "commands/20270105T120000Z-abcd.json"], ["value", text]]);
  assert.equal(parseCommand(url.searchParams.get("value")).fields.answer, HARD);
  assert.match(address, /^[\w:/.?=&%!~*'()-]+$/);
});

test("words that are too long, empty or hidden are refused in plain words", async () => {
  const [offer] = offersOf(await readPage()).questions;
  const wrong = (typed) => typedWrong(offer, { answer: "Yes", ...typed });
  assert.deepEqual(wrong({ answer: " " }), { field: "answer", text: "Write an answer." });
  assert.match(wrong({ answer: "x".repeat(301) }).text, /has 301 characters, and the most is 300/);
  assert.match(wrong({ note: "x".repeat(1001) }).text, /^The note has 1001/);
  assert.match(wrong({ answer: "a\tb" }).text, /hidden character/);
  assert.match(wrong({ answer: "\ud800" }).text, /hidden character/);
  const longest = { answer: "€".repeat(300), note: "€".repeat(1000) };
  assert.equal(wrong(longest), null);
  assert.equal(refusalOf(makeOffers(await readPage()).documents, fill(offer, longest)), null, "the longest words fit in one command file");
  const { address, wrong: long } = formAddress("org/factory", newId(), textOf(fill(offer, { answer: "Yes", note: "€".repeat(1000) })));
  assert.equal(address, undefined);
  assert.equal(long, "The words are too long for GitHub's form. Make the answer or the note shorter, or send it with a token.");
  assert.ok(formAddress("org/factory", newId(), textOf(fill(offer, { answer: "Yes", note: "x".repeat(1000) }))).address.length <= 8000);
});

test("the token goes in one header of one call, and in no text", () => {
  const token = `github_pat_${"Ab1_".repeat(8)}`;
  const text = textOf({ command: "answer", to: "AB2", answer: HARD });
  const { address, options } = tokenCall("org/factory", "20270105T120000Z-abcd", text, token);
  assert.equal(address, "https://api.github.com/repos/org/factory/contents/commands/20270105T120000Z-abcd.json");
  assert.equal(options.headers.Authorization, `Bearer ${token}`);
  const { content, ...body } = JSON.parse(options.body);
  assert.deepEqual(body, { message: "Command 20270105T120000Z-abcd: answer", branch: "main" }, "no sha, so no file is written over");
  assert.equal(Buffer.from(content, "base64").toString("utf8"), text);
  assert.ok(!`${address}${options.body}`.includes(token));
  for (const status of [0, 201, 401, 403, 404, 409, 422, 500]) {
    const answer = tokenAnswer(status, "org/factory");
    assert.equal(Boolean(answer.sent), status === 201);
    assert.match(answer.text, /^[A-Z].*\.$/);
  }
  assert.ok(isToken(token));
  for (const other of ["", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", `${token} x`, `${token}\n`, "github_pat_ŵ"]) assert.ok(!isToken(other), other);
});

test("nothing keeps, logs or shows the token", () => {
  const source = (name) => readFileSync(join(HERE, "lib/board", name), "utf8");
  for (const name of ["dialog.mjs", "send.mjs", "dom.mjs"]) assert.doesNotMatch(source(name), /localStorage|sessionStorage|indexedDB|cookie|console\.|history\.|location|dataset/, name);
  const dialog = source("dialog.mjs");
  assert.match(dialog, /type: "password", id: "send-token", autocomplete: "off"/);
  assert.match(dialog, /addEventListener\("pagehide", \(\) => \(token = null\)\)/);
  assert.doesNotMatch(dialog, /catch \(/, "an error of the browser is never read");
  assert.equal([...source("render.mjs").matchAll(/\btoken\b/g)].length, 0);
});

test("each state of a command has its own word", () => {
  const list = ["waiting", "started", "question", "done", "not-done", "refused"].map((is, index) => ({ id: `20270105T12000${index}Z-abcd`, command: "hold-set", fields: { set: "heron" }, record: { state: is, at: NOW.toISOString(), holder: "x", text: is === "waiting" ? "" : `why ${is}` } }));
  const { open, ended } = commands({ commands: { at: NOW.toISOString(), value: { strange: 0, list: [...list, { id: "20270105T120009Z-abcd", wrong: "it is not JSON", record: { state: "waiting", at: null, holder: null, text: "" } }] } } });
  assert.deepEqual(open.map(({ chip, says }) => [chip.word, says]), [["A question", "why question"], ["Started", "why started"], ["Waiting", null], ["Waiting", "The tick will refuse it: it is not JSON."]]);
  assert.deepEqual(ended.map(({ chip, says }) => [chip.word, says]), [["Done", "why done"], ["Not done", "why not-done"], ["Refused", "why refused"]]);
  assert.equal(sayOf({ command: "move-task", fields: { task: "AB1", set: "heron", wave: "W2", repository: "garden" } }), "Move AB1 to wave 2 of garden, in heron");
  assert.equal(sayOf({ command: "add-task", fields: { task: "AB1", set: "heron" } }), "Add AB1 to heron");
});

// The page cannot see whether a tick runs in the cloud, so the words hold in both cases.
test("what the page says of the wait is true with a tick in the cloud and with none", () => {
  assert.doesNotMatch(WAIT, /no tick runs in the cloud|the laptop's next tick/i);
  assert.match(WAIT, /laptop shut.* until a tick in the cloud runs, or until the laptop is open again/);
});
