// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The plans of this repository have the form that the skill write-plan gives. The skills run this file alone after a change
// of a plan.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE, readRepositories } from "../../lib/repositories.mjs";
import { parseBoard, parseTask } from "../../lib/state/board.mjs";
import { nameProblems, roadmapProblems, taskProblems } from "../../lib/state/plans.mjs";

const textOf = (file) => (existsSync(join(HERE, file)) ? readFileSync(join(HERE, file), "utf8") : "");
const plansIn = (folder) => (existsSync(join(HERE, folder)) ? readdirSync(join(HERE, folder)).filter((file) => /^PLAN_.*\.md$/i.test(file)) : []);
const plans = Object.fromEntries(plansIn(".").map((file) => [file, textOf(file)]));
const names = Object.keys(readRepositories());

test("each plan of this repository has a name that the board, a wave set and a person can read", () => {
  assert.deepEqual(nameProblems([".", "plans/strategy"].flatMap(plansIn), names), []);
});

test("the tasks of the plans have their fields, one label each, and an order", () => {
  const archived = plansIn("plans/archive").flatMap((file) => textOf(`plans/archive/${file}`).split("\n"));
  const elsewhere = [...archived.map(parseTask).filter(Boolean), ...parseBoard(textOf("NEXT.md")).rows].map(({ label }) => label);
  assert.deepEqual(taskProblems(plans, elsewhere), []);
});

test("NEXT.md lists its default roadmap and the roadmap of each plan and row", () => {
  assert.deepEqual(roadmapProblems(textOf("NEXT.md"), plans), []);
});

test("beside products the name starts with a repository, and in a repository that stands alone with the subject", () => {
  const wrong = (files, ...repositories) => nameProblems(files, repositories).map((problem) => problem.split(":")[0]);
  const products = ["supervisor", "app", "web-site"];
  assert.deepEqual(wrong(["PLAN_APP.md", "PLAN_APP_SEARCH.md", "PLAN_SUPERVISOR_IN_THE_CLOUD.md", "PLAN_WEB_SITE_LOOKS_v2.md"], ...products), []);
  const bad = ["PLAN_SEARCH_APP.md", "PLAN_APPS.md", "PLAN_app_SEARCH.md", "PLAN_.md", "PLAN_APP_.md"];
  assert.deepEqual(wrong(bad, ...products), bad);
  assert.deepEqual(wrong(["PLAN_X.md", "PLAN_REPAIR_CAFE.md", "PLAN_REPAIR_CAFE_v3.md"], "supervisor"), []);
  assert.deepEqual(wrong(["PLAN_cafe.md", "PLAN_REPAIR-CAFE.md", "PLAN_.md"], "supervisor"), ["PLAN_cafe.md", "PLAN_REPAIR-CAFE.md", "PLAN_.md"]);
});

const task = (label, { follows, owner = " **Owner**: Claude Code.", mark = " " } = {}) =>
  `- [${mark}] **${label}. A task.** Text.${follows ? ` **Follows**: ${follows}.` : ""}${owner} **Model**: Sonnet. **Size**: ~2 files. **Repository**: garden.`;

test("the check finds a missing field, a task with no label, a label twice, a label that is not there and a circle", () => {
  const problems = (...lines) => taskProblems({ "A.md": lines.join("\n") }, ["ACC1"]);
  assert.deepEqual(problems(task("GDN1"), task("GDN2", { follows: "GDN1; ACC1" })), []);
  assert.deepEqual(problems(task("GDN1", { owner: "" })), ["A.md: GDN1 has no owner"]);
  assert.deepEqual(problems(task("GDN1", { owner: "", mark: "x", follows: "GDN9" })), [], "a task that is done");
  assert.match(problems("- [ ] **A task.** Text.")[0], /^A\.md: a task with no label/);
  assert.deepEqual(taskProblems({ "A.md": task("GDN1"), "B.md": task("GDN1") }), ["B.md: GDN1 is also in A.md"]);
  assert.deepEqual(problems(task("GDN1", { follows: "GDN9a" })), ["A.md: GDN1 follows GDN9a, which no plan holds"]);
  assert.deepEqual(problems(task("GDN1", { follows: "GDN2" }), task("GDN2", { follows: "GDN1" }), task("GDN3")), ["these tasks wait on each other: GDN1, GDN2"]);
});

test("the check finds a roadmap that NEXT.md does not list, and asks for none in a repository with no list", () => {
  const list = "## Roadmaps\n\n**Default roadmap**: one.\n\n- `one`: the first.\n\n## Machine-only\n\n";
  const plan = (roadmap) => ({ "PLAN_A.md": `# PLAN: a\n${roadmap ? `\n**Roadmap**: ${roadmap}.\n` : ""}` });
  assert.deepEqual(roadmapProblems(list, plan("one")), []);
  assert.deepEqual(roadmapProblems(list, plan()), []);
  assert.deepEqual(roadmapProblems("## Machine-only\n", plan()), []);
  assert.deepEqual(roadmapProblems(list, plan("two")), ['PLAN_A.md: "## Roadmaps" of NEXT.md does not list two']);
  assert.deepEqual(roadmapProblems(`${list}- [ ] **AB1. One.** Text. **Roadmap**: two.`, {}), ['NEXT.md, AB1: "## Roadmaps" of NEXT.md does not list two']);
  assert.match(roadmapProblems(list.replace(": one.\n", ": three.\n"), {})[0], /the default: .* three$/);
  assert.match(roadmapProblems(list.replace("**Default roadmap**: one.\n", ""), {})[0], /no line/);
});

// The examples of a skill are what a session copies.
for (const file of [".claude/skills/write-plan/SKILL.md", ".claude/skills/build-intent/forms.md"]) {
  test(`the example tasks of ${file} have the form that the check asks for`, { skip: !existsSync(join(HERE, file)) && "the skill is not there" }, () => {
    const examples = textOf(file).split("\n").filter((line) => /^WEB/.test(parseTask(line)?.label ?? ""));
    assert.ok(examples.length > 0);
    assert.deepEqual(taskProblems({ [file]: examples.join("\n") }, ["WEB1"]), []);
  });
}
