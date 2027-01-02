// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The map from INTENT.md to the plans, and the forms that the skill build-intent gives.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { differencesOf, newFactory, parseIntent, parseMap, problemsOf, readIntent } from "../../lib/intent/intent.mjs";
import { HERE } from "../../lib/repositories.mjs";
import { parseBoard, parsePlan, parseWaveSet } from "../../lib/state/board.mjs";

const folders = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

// A repository with these files: { "INTENT.md": text }.
function repository(files) {
  const folder = mkdtempSync(join(tmpdir(), "intent-"));
  folders.push(folder);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}

const TEMPLATE = "# Intent\n\nNothing is written here yet. Replace this line with one paragraph.\n\n<!-- Then type /build-intent.\n\n- [ ] A line of an example. -->\n\n## Acceptance criteria\n\n<!-- one on a line -->\n";
const INTENT = "# Intent\n\nA page that shows\nthe hours.\n\n## Acceptance criteria\n\n- [ ] C1. A visitor reads the hours | the place.\n- [ ] C2. The owner is\n  happy.\n\n## Assumptions\n\n- It is free.\n";
const ROW1 = "| C1 | A visitor reads the hours \\| the place. | `npm test` | a test |";
const ROW2 = "| C2 | The owner is happy. | The owner says so | a person: the owner |";
const TASK = "- [ ] **WEB1. The page.** It has the hours. **Serves**: C1, C2. **Proof**: the test passes. **Owner**: Claude Code.";
const plan = (rows = [ROW1, ROW2], tasks = [TASK], quotes = ["A page that shows the hours. (2026-12-29)", "It is free."]) =>
  `# PLAN: a page\n\n${quotes.map((quote) => `> ${quote}\n`).join("\n")}\n## The criteria\n\n| Criterion | Its words | Proof | Checked by |\n|---|---|---|---|\n${rows.join("\n")}\n\n## Tasks\n\n${tasks.join("\n")}\n`;
const mapOf = (...args) => parseMap("PLAN_X.md", plan(...args));
const differences = (intent, open = [mapOf()], closed = []) => differencesOf(parseIntent(intent), open, closed);

test("a product under a supervisor: its intent is read from the supervisor, with the plans, and no session plans it again", () => {
  const box = repository({
    "app/INTENT.md": INTENT,
    "app/NEXT.md": "# NEXT\n\n**The board is in**: `../factory/NEXT.md` of `org/factory`.\n",
    "factory/INTENT.md": "# Intent\n\n**The intent is in**: `../app/INTENT.md`.\n\nThis repository plans it.\n",
    "factory/PLAN_APP.md": plan(),
    "other/INTENT.md": "# Intent\n\n**The intent is in**: `../not-here/INTENT.md`.\n",
  });
  const states = ["app", "factory", "other"].map((name) => readIntent(join(box, name)));
  assert.deepEqual(states.map(({ state, elsewhere }) => [state, elsewhere]), [["elsewhere", "../factory/NEXT.md"], ["building", undefined], ["elsewhere", "../not-here/INTENT.md"]]);
  assert.deepEqual(states[1].criteria.map(({ label }) => label), ["C1", "C2"]);
  assert.deepEqual(["app", "factory", "other"].map((name) => newFactory(join(box, name))), [null, null, null]);
});

test("the template has no words and no criteria, also when the person leaves its first line", () => {
  assert.deepEqual(parseIntent(TEMPLATE), { criteria: [], words: [], results: {} });
  assert.deepEqual(parseIntent(`${TEMPLATE}\nMy own words.\n`).words, ["My own words."]);
});

test("reads the paragraphs, the items, the criteria with their labels, and the result", () => {
  const { criteria, words, results } = parseIntent(`${INTENT}- It is\n  small.\n\n## The result\n\n- C1: 2026-12-29, it passed.\n`);
  assert.deepEqual(words, ["A page that shows the hours.", "It is free.", "It is small."]);
  assert.deepEqual(criteria, [
    { label: "C1", done: false, line: 8, text: "A visitor reads the hours | the place." },
    { label: "C2", done: false, line: 9, text: "The owner is happy." },
  ]);
  assert.deepEqual(results, { C1: "2026-12-29, it passed." });
});

test("reads a criterion that a person wrote with no label, or with a bold one", () => {
  const { criteria } = parseIntent("## Acceptance Criteria\n* [x] `f(3)` gives C4\n- [X] **C2.** Bold.\n");
  assert.deepEqual(criteria.map(({ label, done, text }) => [label, done, text]), [
    [null, true, "`f(3)` gives C4"],
    ["C2", true, "Bold."],
  ]);
});

test("a whole map has no problem and no difference", () => {
  assert.deepEqual(problemsOf(mapOf()), []);
  assert.deepEqual(differences(INTENT), []);
});

test("names each hole of a map", () => {
  const holes = (...args) => problemsOf(mapOf(...args)).join("\n");
  assert.match(holes([ROW1, ROW2], [TASK.replace("C1, C2", "C1")]), /C2 has no task/);
  assert.match(holes(["| C1 | Words | | a test |", ROW2]), /C1 has no proof/);
  assert.match(holes(["| C1 | Words | It works | a test |", ROW2]), /no command in backticks/);
  assert.match(holes(["| C1 | Words | `npm test` | |", ROW2]), /does not say who checks it/);
  assert.match(holes(["| C1 | Words | It works | a person: |", ROW2]), /does not say who checks it/);
  assert.match(holes([ROW1, ROW1, ROW2]), /C1 has two rows/);
  assert.match(holes(undefined, [TASK, TASK.replace("WEB1", "WEB2").replace("C1, C2", "C9")]), /WEB2 serves C9, which has no row/);
  assert.match(holes(undefined, [TASK, "- [ ] **WEB2. Extra.** Nobody asked."]), /WEB2 serves no criterion\n.*WEB2 has no proof/);
  assert.match(holes(undefined, [TASK, TASK.replace("WEB1", "C3")]), /the task C3 has the label of a criterion/);
});

test("a plan with no section of the criteria is not read", () => {
  assert.equal(parseMap("PLAN_Y.md", "# PLAN: other\n\n- [ ] **WEB1. A task.** Text.\n"), null);
});

test("finds what changed in INTENT.md since the plan", () => {
  assert.deepEqual(differences(INTENT.replace("reads the hours", "hears the hours")), ["C1 has other words than its plan: A visitor hears the hours | the place."]);
  assert.deepEqual(differences(INTENT.replace("## Assumptions", "- [ ] A third one.\n- [ ] C4. A fourth.\n\n## Assumptions")), ["line 12 is a criterion with no label: A third one.", "C4 is in no plan: A fourth."]);
  assert.deepEqual(differences(INTENT.replace("the hours.\n\n##", "the prices.\n\n##")), ["no plan quotes these words: A page that shows the prices."]);
  assert.deepEqual(differences(INTENT.replace(/- \[ \] C2.*\n.*\n/, "")), ["C2 is in PLAN_X.md and no longer in INTENT.md"]);
  assert.deepEqual(differences(INTENT.replace("C2.", "C1.")).filter((line) => /two criteria/.test(line)), ["C1 is the label of two criteria"]);
});

test("a tick needs a result, and a result needs a tick", () => {
  assert.deepEqual(differences(INTENT.replace("[ ] C1", "[x] C1")), ['C1 is ticked, and "The result" has no line for it']);
  assert.deepEqual(differences(`${INTENT}\n## The result\n\n- C1: it passed.\n`), ["C1 has a result and no tick"]);
});

test("a plan in the archive still holds the words that were proved", () => {
  const proved = `${INTENT.replaceAll("[ ]", "[x]")}\n## The result\n\n- C1: passed.\n- C2: the owner said so.\n`;
  const files = { "INTENT.md": proved, "plans/archive/PLAN_X.md": plan() };
  assert.equal(readIntent(repository(files)).state, "done");
  assert.equal(readIntent(repository({ ...files, "INTENT.md": proved.replace("reads the hours", "hears the hours") })).state, "changed");
});

test("says where the repository is on the way", () => {
  const stateOf = (files) => readIntent(repository(files)).state;
  assert.equal(stateOf({}), "template");
  assert.equal(stateOf({ "INTENT.md": TEMPLATE }), "template");
  assert.equal(stateOf({ "INTENT.md": INTENT }), "unplanned");
  assert.equal(stateOf({ "INTENT.md": INTENT, "PLAN_OTHER.md": "# PLAN: other\n" }), "unplanned");
  assert.equal(stateOf({ "INTENT.md": INTENT, "PLAN_X.md": plan() }), "building");
  assert.equal(stateOf({ "INTENT.md": INTENT, "PLAN_X.md": plan(undefined, []) }), "broken");
  assert.equal(stateOf({ "INTENT.md": `${INTENT}\nMore words.\n`, "PLAN_X.md": plan() }), "changed");
});

test("a repository is a new factory until it has a plan, a row on its board or a result", () => {
  const of = (files) => newFactory(repository(files));
  assert.equal(of({}), null);
  assert.equal(of({ "INTENT.md": TEMPLATE }), "template");
  assert.equal(of({ "INTENT.md": INTENT, "NEXT.md": "## In flight\n" }), "unplanned");
  assert.equal(of({ "INTENT.md": INTENT, "NEXT.md": "## In flight\n\n- [ ] **WEB1. A task.** Text.\n" }), null);
  assert.equal(of({ "INTENT.md": INTENT, "PLAN_OTHER.md": "# PLAN: other\n" }), null);
  assert.equal(of({ "INTENT.md": INTENT, "plans/archive/PLAN_OTHER.md": "# PLAN: other\n" }), null);
  assert.equal(of({ "INTENT.md": INTENT.replaceAll("[ ]", "[x]") }), null);
});

// The program reads the folder that it is in, so it runs from a copy.
test("bin/intent ends with 1 for a hole, a difference and an intent with no plan, and with 2 for a wrong use", () => {
  const folder = repository({ "INTENT.md": INTENT, "PLAN_X.md": plan(), "repositories.toml": '[supervisor]\nfolder = "x"\n' });
  for (const path of ["bin/intent", "lib"]) cpSync(join(HERE, path), join(folder, path), { recursive: true });
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, "bin/intent"), ...args], { encoding: "utf8" });
    return { status, out: stdout + stderr };
  };
  assert.equal(run("check").status, 0);
  assert.match(run().out, /C1 open {2}A visitor reads.*\n +WEB1 open\. Proof: `npm test`, by a test/);
  writeFileSync(join(folder, "PLAN_X.md"), plan(undefined, []));
  assert.deepEqual([run("check").status, run().status], [1, 0]);
  rmSync(join(folder, "PLAN_X.md"));
  assert.equal(run("check").status, 1);
  for (const args of [["size"], ["size", "--tasks", "0"], ["size", "--tasks", "x"], ["size", "--tasks", "1.5"], ["check", "--tasks", "2"], ["other"]]) assert.equal(run(...args).status, 2, args.join(" "));
  assert.match(run("size", "--tasks", "2", "--groups", "1").out, /\| 2 \(recommended\) \| 1 \| 1 \| 2 \| 1 \| 16 min \|/);
  assert.match(run("size", "--tasks", "2", "--budget", "50").out, /billed by use[\s\S]*6 to 24 USD/);
});

test("each plan of this repository gives each criterion a task and a proof", () => {
  assert.deepEqual(readIntent(HERE).problems, []);
});

const SKILL = join(HERE, ".claude/skills/build-intent/SKILL.md");
test("the skill takes the settings of GitHub along when the repository becomes public, and proves the report form", { skip: !existsSync(SKILL) && "there is no skill build-intent" }, () => {
  const steps = readFileSync(SKILL, "utf8").split("**When the repository has become public")[1]?.split("\n## ")[0] ?? "";
  const inOrder = ["--jq .visibility", "`bin/github-settings plan`", "`bin/github-settings apply --yes`", "private-vulnerability-reporting --jq .enabled"].map((text) => steps.indexOf(text));
  assert.ok(inOrder.every((at, index) => at > (inOrder[index - 1] ?? -1)), `${inOrder}`);
});

test("the skill replaces no file of the person by --adopt without their yes, and says what to do where nobody answers", { skip: !existsSync(SKILL) && "there is no skill build-intent" }, () => {
  const [step] = readFileSync(SKILL, "utf8").split("## 4. Add the parts")[1].split("\n## ");
  assert.match(step, /`--adopt`[^]*without the person's yes[^]*where nobody answers/);
});

const FORMS = join(HERE, ".claude/skills/build-intent/forms.md");
test("the example of the skill is read as one intent, its plan, its wave set and its board", { skip: !existsSync(FORMS) && "there is no skill build-intent" }, () => {
  const [intent, result, planned, set, row] = [...readFileSync(FORMS, "utf8").matchAll(/^```markdown\n([\s\S]*?)^```$/gm)].map(([, text]) => text);
  const folder = repository({ "INTENT.md": intent, "PLAN_REPAIR_CAFE.md": planned });
  assert.deepEqual(readIntent(folder).differences.concat(readIntent(folder).problems), []);
  assert.equal(readIntent(folder).state, "building");
  assert.deepEqual(Object.keys(parseIntent(intent + result).results), ["C1"]);
  const { tasks } = parsePlan("PLAN_REPAIR_CAFE.md", planned, []);
  assert.deepEqual(tasks.map(({ label, model, follows }) => [label, model, follows]), [["WEB1", "Opus", null], ["WEB2", "Sonnet", "WEB1"]]);
  assert.deepEqual(parseWaveSet("WAVE_SET_AVON.md", set).waves, [{ repository: "supervisor", wave: "W1", state: "pending", tasks: ["WEB1", "WEB2"] }]);
  assert.equal(parseBoard(`## Human-driven\n\n${row}`).rows[0].owner, "Operator");
});
