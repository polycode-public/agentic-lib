// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The parsers of the state file, over text of the form that each source prints.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { firstSentence, parseBoard, parsePlan, parseWaveSet, questionsOf, scopeOf } from "../../lib/state/board.mjs";
import { contentOn, parseBranches, parseWorktrees, sameContent } from "../../lib/state/checkout.mjs";
import { liveOf } from "../../lib/state/deployments.mjs";
import { alarmsOf, graphql, readIssues, readPulls, readRuns } from "../../lib/state/github.mjs";
import { labelsOfPatch, parseHandover, placeBranches } from "../../lib/state/handover.mjs";
import { ageText, keepLast, unknownsOf } from "../../lib/state/reading.mjs";
import { causeOf, makeRun } from "../../lib/state/run.mjs";
import { workersView } from "../../lib/state/views.mjs";
import { isOldQueue, parseCommitTimes, parseLease, parsePool, parseReport, parseTasks, sessionOf, taskNow, taskState } from "../../lib/state/workers.mjs";

const NOW = new Date("2027-01-05T12:00:00Z");

test("worktrees: a branch, a detached head, a lock, and a path with a space", () => {
  const text = ["/work/garden                  9fa56010b [main]", "/work/garden trees/toolkit    fede34def (detached HEAD) locked", "/work/gone                    1234567 [claude/x] prunable"].join("\n");
  assert.deepEqual(parseWorktrees(`${text}\n`), [
    { path: "/work/garden", sha: "9fa56010b", branch: "main", locked: false, prunable: false },
    { path: "/work/garden trees/toolkit", sha: "fede34def", branch: null, locked: true, prunable: false },
    { path: "/work/gone", sha: "1234567", branch: "claude/x", locked: false, prunable: true },
  ]);
  assert.throws(() => parseWorktrees("a line of another form"));
});

test("branches: main and HEAD are left out, and a branch says how far it is ahead", () => {
  const text = ["refs/heads/claude/a\tb16d8c48e\t2027-01-04\t2 5", "refs/heads/main\t9fa56010b\t2027-01-05\t0 0", "refs/remotes/origin/HEAD\t9fa56010b\t2027-01-05\t0 0", "refs/remotes/origin/claude/a\tb16d8c48e\t2027-01-04\t0 5", "refs/remotes/origin/main\t9fa56010b\t2027-01-05\t0 0"].join("\n");
  assert.deepEqual(parseBranches(text), [
    { name: "claude/a", onOrigin: false, sha: "b16d8c48e", date: "2027-01-04", ahead: 2 },
    { name: "origin/claude/a", onOrigin: true, sha: "b16d8c48e", date: "2027-01-04", ahead: 0 },
  ]);
});

test("content: a branch is on its base when none of its files differs there", async () => {
  assert.equal(sameContent(["a", "b"], ["c"]), true);
  assert.equal(sameContent(["a", "b"], ["b"]), false);
  const git = (own, different) => async (...args) => (args.some((arg) => arg.includes("...")) ? own : different).map((path) => `${path}\0`).join("");
  assert.equal(await contentOn(git(["a"], ["z"]), "ref", "base"), "yes");
  assert.equal(await contentOn(git(["a"], ["a"]), "ref", "base"), "no");
  assert.equal(await contentOn(git([], ["a"]), "ref", "base"), "empty");
});

// Answers a path of REST from a table, as `gh api` does.
const rest = (answers) => async (command, [verb, path]) => {
  assert.deepEqual([command, verb], ["gh", "api"]);
  assert.ok(Object.hasOwn(answers, path), path);
  return JSON.stringify(answers[path]);
};

test("runs: only those that have not ended, with the name of their workflow", async () => {
  const one = { id: 7, workflow_id: 3, name: "deploy of a change", head_branch: "main", head_sha: "abc", event: "push", created_at: "2027-01-05T11:00:00Z" };
  const runs = (...statuses) => ({ "repos/org/a/actions/runs?per_page=100": { workflow_runs: statuses.map((status) => ({ ...one, status })) } });
  const names = { "repos/org/a/actions/workflows?per_page=100": { workflows: [{ id: 3, name: "deploy" }] } };
  assert.deepEqual(await readRuns(rest({ ...runs("completed", "in_progress"), ...names }), "org/a"), [{ id: 7, workflow: "deploy", branch: "main", sha: "abc", event: "push", status: "in_progress", createdAt: "2027-01-05T11:00:00Z" }]);
  assert.deepEqual(await readRuns(rest(runs("completed")), "org/a"), []);
});

test("issues: each page, and no pull request", async () => {
  const issue = (number, more = {}) => ({ number, title: "t", html_url: "u", labels: [{ name: "ops" }], created_at: "c", updated_at: "d", ...more });
  const first = [issue(200, { pull_request: {} }), ...Array.from({ length: 99 }, (_, index) => issue(199 - index))];
  const issues = await readIssues(rest({ "repos/org/a/issues?state=open&per_page=100&page=1": first, "repos/org/a/issues?state=open&per_page=100&page=2": [issue(1)] }), "org/a");
  assert.equal(issues.length, 100);
  assert.deepEqual(issues.at(-1), { number: 1, title: "t", url: "u", labels: ["ops"], createdAt: "c", updatedAt: "d" });
});

test("pull requests: each one says whether it merges, and unknown while GitHub works it out", async () => {
  const pull = (number) => ({ number, title: "t", html_url: "u", draft: false, head: { ref: `claude/${number}`, sha: "f00" }, created_at: "c" });
  const answers = { "repos/org/a/pulls?state=open&per_page=100&page=1": [pull(2), pull(1)], "repos/org/a/pulls/2": { mergeable_state: "blocked" }, "repos/org/a/pulls/1": { mergeable_state: null } };
  const pulls = await readPulls(rest(answers), "org/a");
  assert.deepEqual(pulls.map(({ branch, merge }) => [branch, merge]), [["claude/2", "BLOCKED"], ["claude/1", "UNKNOWN"]]);
});

test("alarms: the environment, the deployment and the family come from the name", () => {
  const issue = (title, labels = ["alarm", "ops"]) => ({ number: 1, title, url: "u", labels, createdAt: "c", updatedAt: "d" });
  const alarms = alarmsOf(["[ALARM] prod-env-dmarc-source", "[ALARM] prod-661bd1c-app-api-5xx", "[ALARM] ci-set2-app-api-5xx", "[ALARM] prod-app-lambda-errors", "[ALARM] budget"].map((title) => issue(title)).concat(issue("A task", ["ops"])));
  assert.deepEqual(
    alarms.map(({ environment, deployment, family }) => [environment, deployment, family]),
    [
      ["prod", null, "env-dmarc-source"],
      ["prod", "prod-661bd1c", "app-api-5xx"],
      ["ci", "ci-set2", "app-api-5xx"],
      ["prod", null, "app-lambda-errors"],
      [null, null, "budget"],
    ],
  );
});

test("GraphQL: one repository that fails does not take the others with it", async () => {
  const run = async () => {
    const stdout = JSON.stringify({ data: { r0: { a: 1 }, r1: null }, errors: [{ path: ["r1"], message: "Could not resolve" }] });
    throw Object.assign(new Error("gh: Could not resolve"), { stdout });
  };
  assert.deepEqual(await graphql(run, []), { data: { r0: { a: 1 }, r1: null }, causes: { r1: "Could not resolve" } });
  await assert.rejects(graphql(async () => { throw Object.assign(new Error("no answer in 40 seconds"), { stdout: "" }); }, []), /no answer/);
});

test("the pool file: one name a line, with its comments left out", () => {
  assert.deepEqual(parsePool("# a comment\nanvil\n\nbugle  # from May\n"), ["anvil", "bugle"]);
});

test("a task file: each task of a queue, with its base", () => {
  const text = "task: UKF 52\nbase: claude/a\nbrief: do it\n  task: not this one\n---\ntask: gate-unit-c65a2f8\nbrief: run it\n";
  assert.deepEqual(parseTasks(text), [
    { task: "ukf52", base: "claude/a" },
    { task: "gate-unit-c65a2f8", base: null },
  ]);
  assert.deepEqual(parseTasks(undefined), []);
  assert.deepEqual(parseTasks("a file with no task\n"), []);
});

test("a lease: its time, its coordinator and its base", () => {
  assert.deepEqual(parseLease("worker: anvil\nleased: 2027-01-01T00:00:00Z\ncoordinator: https://claude.ai/code/x\nbase: main\n"), { leased: "2027-01-01T00:00:00Z", coordinator: "https://claude.ai/code/x", base: "main" });
  assert.equal(parseLease(undefined), null);
});

test("a report: its status, and a question that goes over two lines", () => {
  const report = (question) => `a-1: a change\n\nChanged: x\n${question}Adjacent bugs: none\nCollab-Status: not-done\n`;
  assert.deepEqual(parseReport(report("Question: may I write it,\nor is it yours?\n")), { status: "not-done", questions: ["may I write it, or is it yours?"] });
  for (const none of ["", "Question: none\n", "Question: None.\nAdjacent, not from this change: a page\n"]) assert.deepEqual(parseReport(report(none)).questions, []);
  assert.deepEqual(parseReport("a commit with no report"), { status: "none", questions: [] });
});

test("a task with no branch is busy, then stale, and a branch gives the worker's own status", () => {
  const task = { task: "a1", base: "main", branch: "claude/anvil-a1" };
  assert.deepEqual([taskState({ ...task, postedAt: "2027-01-05T11:01:00Z" }, NOW, 60)].map(({ status, ageMinutes }) => [status, ageMinutes]), [["busy", 59]]);
  assert.equal(taskState({ ...task, postedAt: "2027-01-05T11:00:00Z" }, NOW, 60).status, "stale");
  const done = taskState({ ...task, tip: { oid: "0123456789abcdef", committedDate: "2027-01-05T10:00:00Z", message: "x\n\nCollab-Status: done" } }, NOW, 60);
  assert.deepEqual([done.tip, done.status, done.ageMinutes], ["012345678", "done", 120]);
});

const QUEUED = (...statuses) => statuses.map((status, index) => ({ task: `ab${index + 1}`, branch: `claude/anvil-ab${index + 1}`, tip: status === "new" ? null : `tip${index + 1}`, status: status === "new" ? "busy" : status, ageMinutes: 5 }));

test("the line of a worker shows the task that it does now or next, by the rule that the worker has", () => {
  for (const [statuses, expected] of [
    [["new", "new"], "ab1"],
    [["done", "new", "new"], "ab2"],
    [["done", "wip", "new"], "ab2"],
    [["done", "none"], "ab2"],
    [["done", "not-done", "new"], "ab3"],
    [["done", "done"], "ab2"],
    [["done", "not-done"], "ab2"],
    [[], undefined],
  ]) assert.equal(taskNow({ tasks: QUEUED(...statuses), isOld: false })?.task, expected, statuses.join());
  assert.equal(taskNow({ tasks: QUEUED("new"), isOld: true }), null, "the queue of an earlier worker");

  const value = { setup: { state: "current" }, isOld: false, tasks: QUEUED("done", "done", "done", "new") };
  for (const [index, answer] of ["yes", "no", "?"].entries()) value.tasks[index].landed = { answer, cause: "no answer" };
  assert.deepEqual(workersView({ workers: { anvil: { at: "x", value } } }, ["anvil"], NOW).slice(1), [
    "anvil    current        ab4                    -                  busy(5m)  -",
    "to land: anvil ab2 at tip2",
    "to land: anvil ab3 at tip3 (not compared: no answer)",
  ]);
});

test("a queue from before the lease is of an earlier worker, by the order of the commits and not by the clocks", () => {
  const collab = (queued, leased, newest) => ({ target: { history: { nodes: [queued] }, leases: { nodes: [leased] }, newest: { nodes: newest.map((oid) => ({ oid })) } } });
  const [queue, lease] = [{ oid: "q", committedDate: "2030-01-01T10:00:00Z" }, { oid: "l", committedDate: "2030-01-01T11:00:00Z" }];
  assert.equal(isOldQueue({ text: "x" }, collab(queue, lease, ["q", "l"])), false, "the clock of the second coordinator is behind");
  assert.equal(isOldQueue({ text: "x" }, collab(queue, lease, ["l", "q"])), true);
  assert.equal(isOldQueue({ text: "x" }, collab(queue, queue, ["q"])), false);
  assert.equal(isOldQueue({ text: "x" }, collab(queue, lease, ["q", "a"])), false);
  assert.equal(isOldQueue({ text: "x" }, collab(queue, lease, ["l", "a"])), true);
  assert.equal(isOldQueue({ text: "x" }, collab(queue, lease, ["a"])), true, "with neither in sight the times decide");
  assert.equal(isOldQueue(null, collab(queue, lease, ["q", "l"])), true, "the worker is released");
  assert.equal(isOldQueue({ text: "x" }, null), false);
});

test("the session of a worker is in the trailer of its newest commit that has one", () => {
  const commit = (day, ...lines) => ({ committedDate: `2027-01-0${day}T00:00:00Z`, message: ["x", "", ...lines].join("\n") });
  const session = (id) => `Claude-Session: https://claude.ai/code/session_${id}`;
  assert.equal(sessionOf([commit(1, session("1a")), undefined, commit(3, session("3c")), commit(2, session("2b"))]), "https://claude.ai/code/session_3c");
  assert.equal(sessionOf([commit(3), commit(2, session("2b"), "Collab-Status: done")]), "https://claude.ai/code/session_2b");
  assert.equal(sessionOf([commit(1, session("quoted"), "", session("own"))]), "https://claude.ai/code/session_own");
  for (const line of ["Claude-Session: https://claude.ai/code/x", "Claude-Session: https://evil.example/code/session_1", "Claude-Session: https://claude.ai/code/session_1/../x", ` ${session("1")}`, "none"]) assert.equal(sessionOf([commit(1, line)]), null, line);
  assert.equal(sessionOf([]), null);
});

test("commit times: read by size, so that a message can hold any line", () => {
  const commit = (time, message) => `tree 1\nauthor A <a@b> 1 +0000\ncommitter A <a@b> ${time} +0000\n\n${message}`;
  const first = commit(1700, "é committer X <x@y> 9 +0000\nmissing");
  const second = commit(1800, "two");
  const text = `aaa commit ${Buffer.byteLength(first)}\n${first}\nbbb^{commit} missing\nccc commit ${second.length}\n${second}\n`;
  assert.deepEqual(parseCommitTimes(Buffer.from(text)), [1700, null, 1800]);
});

const row = (label, text = "") => `- [ ] **${label}. A task (part 1).** Some text. ${text}**Source**: \`PLAN_X.md\` AB3; operator. **Owner**: Claude Code. **Model**: Sonnet. **Size**: ~2 files. **Repository**: garden.`;
const BOARD = ["# NEXT", "- [ ] outside", "## In flight", `${row("AB1", "**In flight**: kestrel, `a.b`, on 48c (on `main`. With more). Then more. ")} **Wave set**: yarrow W2 videos.`, "## Machine-only", row("AB2", "**Waiting**: 2027-01-11 (`aws x. Y`), a check. Do: it. "), "## Machine-ask", row("AB4"), "## Human-driven", row("AB5", "Waiting: decide by 2027-01-19. ").replace("Claude Code", "the operator"), "## Blocked", row("AB6", "**Blocked on**: the operator's yes. "), row("AB7", "**Blocked** on The supplier's answer: no reply. "), "## Discipline", "- a rule"].join("\n");

test("the board: each row with its section, its fields and what it waits for", () => {
  const { coolDown, rows } = parseBoard(BOARD);
  assert.equal(coolDown, null);
  assert.deepEqual(rows.map(({ label, section }) => [label, section]), [["AB1", "In flight"], ["AB2", "Machine-only"], ["AB4", "Machine-ask"], ["AB5", "Human-driven"], ["AB6", "Blocked"], ["AB7", "Blocked"]]);
  const [first, second, , fourth, fifth, sixth] = rows;
  assert.deepEqual(first, { section: "In flight", line: 4, label: "AB1", title: "A task (part 1)", owner: "Claude Code", model: "Sonnet", size: "~2 files", repository: "garden", roadmap: null, source: "`PLAN_X.md` AB3; operator", waveSet: "yarrow W2 videos", inFlight: "kestrel, `a.b`, on 48c (on `main`. With more)", waiting: null, blocked: null });
  assert.equal(second.waiting, "2027-01-11 (`aws x. Y`), a check");
  assert.equal(fourth.waiting, "decide by 2027-01-19");
  assert.equal(fifth.blocked, "the operator's yes");
  assert.equal(sixth.blocked, "The supplier's answer: no reply");
});

test("the board: a cool-down marker, and a row with no label is an error", () => {
  assert.equal(parseBoard("## In flight\n**COOL-DOWN is on since 2027-01-05 12:00Z.** Text").coolDown, "COOL-DOWN is on since 2027-01-05 12:00Z.");
  assert.throws(() => parseBoard("## In flight\n- [ ] A row with no label"), /NEXT.md:2/);
});

test("questions: the rows that a person must answer, and the workers' own", () => {
  const { rows } = parseBoard(BOARD);
  const task = { task: "a1", branch: "claude/anvil-a1", tip: "012345678", status: "not-done", pushedAt: "2027-01-05T10:00:00Z", questions: ["which one?"] };
  const questions = questionsOf(rows, { anvil: { at: "x", value: { tasks: [task] } }, bugle: { at: null, value: null, unknown: {} } });
  assert.deepEqual(questions.map(({ label, worker }) => label ?? worker), ["AB4", "AB5", "AB6", "anvil"]);
  assert.equal(questions.at(-1).text, "which one?");
});

test("a plan: its open tasks, and which of them are on the board", () => {
  const { rows } = parseBoard(BOARD);
  const text = ["# PLAN: a plan", "> held off the board (a quotation)", "## Status", "", "Opened today.", "- [x] **AB0. Done.** x", "- [ ] **AB1. One.** **Follows**: AB0. **Model**: Opus.", "- [ ] **AB3. Three**, and more.", "- [ ] **AB8.** The operator says so. More."].join("\n");
  const plan = parsePlan("PLAN_X.md", text, rows);
  assert.deepEqual([plan.title, plan.status, plan.held, plan.done], ["a plan", "Opened today.", false, 1]);
  assert.deepEqual(plan.tasks.map(({ label, title, done, onBoard }) => [label, title, done, onBoard]), [["AB1", "One", false, true], ["AB3", "Three", false, true], ["AB8", "The operator says so", false, false]]);
  assert.equal(plan.tasks[0].follows, "AB0");
});

test("a plan with a table alone does not say which tasks are open", () => {
  const plan = parsePlan("PLAN_Y.md", ["# PLAN: y", "Held off the board by the operator.", "| Id | What |", "|---|---|", "| HA1 | The page. More | x |", "| HA7 (done) | The video | x |"].join("\n"), []);
  assert.deepEqual([plan.held, plan.done], [true, 1]);
  assert.deepEqual(plan.tasks, [{ label: "HA1", title: "The page", done: null, onBoard: false }]);
});

test("roadmaps: the list and the default of the board, and the line of a plan", () => {
  const board = parseBoard(["## Roadmaps", "", "**Default roadmap**: one.", "- `one`: the first.", "- `two`: the second.", "## In flight", "- `three`: not a roadmap"].join("\n"));
  assert.deepEqual([board.defaultRoadmap, board.roadmaps], ["one", ["one", "two"]]);
  assert.deepEqual([parseBoard("## In flight").defaultRoadmap, parseBoard("## In flight").roadmaps], [null, []]);
  const roadmap = (...lines) => parsePlan("PLAN_X.md", ["# PLAN: x", ...lines].join("\n"), []).roadmap;
  assert.equal(roadmap("", "**Roadmap**: two.", "## Status"), "two");
  assert.equal(roadmap("> **Roadmap**: two.", "- [ ] **AB1. One.** Text. **Roadmap**: two."), null);
});

test("the scope: the default roadmap and what has none, another roadmap, all, and a name that is not there", () => {
  const plan = (file, roadmap, label) => ({ file, roadmap, tasks: [{ label }] });
  const line = (label, source, more = {}) => ({ label, source, roadmap: null, ...more });
  const state = {
    board: { defaultRoadmap: "one", roadmaps: ["one", "two"], rows: [line("AB1", "`PLAN_A.md`"), line("CD1", "`PLAN_B.md`"), line("EF1", "the operator"), line("CD2", null), line("GH1", null, { roadmap: "two" })] },
    plans: [plan("PLAN_A.md", "one", "AB2"), plan("PLAN_B.md", "two", "CD2"), plan("PLAN_C.md", null, "XY1")],
    waveSets: [{ file: "WAVE_SET_A.md", labels: ["AB2", "CD2"] }, { file: "WAVE_SET_B.md", labels: ["CD2"] }, { file: "WAVE_SET_C.md", labels: [] }],
  };
  const shown = (name) => {
    const { rows, plans, waveSets } = scopeOf(state, name);
    return [rows.shown.map(({ label }) => label), plans.shown.map(({ file }) => file.at(-4)), waveSets.shown.map(({ file }) => file.at(-4))].map((list) => list.join(" "));
  };
  assert.deepEqual(shown(), ["AB1 EF1", "A C", "A C"]);
  assert.deepEqual(shown("two"), ["CD1 EF1 CD2 GH1", "B C", "A B C"]);
  assert.deepEqual(shown("all"), ["AB1 CD1 EF1 CD2 GH1", "A B C", "A B C"]);
  assert.deepEqual(scopeOf(state).rows.hidden.map(({ label }) => label), ["CD1", "CD2", "GH1"]);
  assert.deepEqual([scopeOf(state).untagged, scopeOf(state).isDefault, scopeOf(state, "two").isDefault], [["PLAN_C.md"], true, false]);
  assert.throws(() => scopeOf(state, "three"), /no roadmap "three": it has one, two/);
  assert.equal(scopeOf({ ...state, board: { ...state.board, defaultRoadmap: null } }).roadmap, "all", "a board with no default shows everything");
});

test("a wave set: the state line and the tasks of each wave of each repository", () => {
  const text = ["# WAVE SET: yarrow", "## Status", "", "Approved.", "## Briefs", "State: not this", "## Waves", "### garden", "**W1**", "| Lane | Tasks in order | Files |", "|---|---|---|", "| a | AB1 (1), then AB2 | `CD1.js` |", "| b | AB2 | x |", "", "| Other | AB7 |", "It shares files. State: building since today: anvil AB1.", "**W2 (look wave)**: a look. State: pending.", "### kitchen", "**W1**", "## Gates", "State: nor this"].join("\n");
  assert.deepEqual(parseWaveSet("WAVE_SET_YARROW.md", text), {
    file: "WAVE_SET_YARROW.md",
    name: "yarrow",
    status: "Approved.",
    labels: ["W1", "AB1", "AB2", "CD1", "AB7", "W2"],
    waves: [
      { repository: "garden", wave: "W1", state: "building since today: anvil AB1.", tasks: ["AB1", "AB2"] },
      { repository: "garden", wave: "W2", state: "pending.", tasks: [] },
      { repository: "kitchen", wave: "W1", state: null, tasks: [] },
    ],
  });
});

test("the first sentence ends at a full stop outside brackets and code", () => {
  assert.equal(firstSentence("Read `a. B` (see x. Y) at 1.2. Then go."), "Read `a. B` (see x. Y) at 1.2");
  assert.equal(firstSentence("no full stop"), "no full stop");
});

test("deployments: the newest success is live, and a later run that failed is named", () => {
  const run = (databaseId, conclusion, more = {}) => ({ databaseId, headSha: `sha${databaseId}`, status: "completed", conclusion, updatedAt: `at${databaseId}`, url: `url${databaseId}`, ...more });
  const running = run(9, null, { status: "in_progress" });
  assert.deepEqual(liveOf([run(3, "success"), run(5, "success"), running]), { live: "sha5", liveSince: "at5", run: "url5", failed: null });
  assert.deepEqual(liveOf([run(5, "success"), run(4, "failure"), run(7, "cancelled"), run(6, "timed_out")]).failed, { sha: "sha6", at: "at6", run: "url6", conclusion: "timed_out" });
  assert.throws(() => liveOf([run(4, "failure"), running]), /no deploy succeeded/);
});

test("the handover file: its sections, branches and labels", () => {
  const text = ["# Handover", "", `Written 2027-01-05. ${"x".repeat(200)}`, "## 1. Running", "- one", "  - under it", "text AB12", "## 2. Batches", "`claude/a-b`, ../x.claude/no and claude/family-* and claude/a-b.", "## 3. Paths"].join("\n");
  const { empty, written, sections, branches, labels } = parseHandover(text);
  assert.deepEqual([empty, written.length, branches, labels], [false, 160, ["claude/a-b"], ["AB12"]]);
  assert.deepEqual(sections, [{ name: "1. Running", entries: 2 }, { name: "2. Batches", entries: 1 }, { name: "3. Paths", entries: 0 }]);
  assert.equal(parseHandover("# Handover\n\n## 1. Running\n").empty, true);
});

test("the labels that left the board, out of a patch", () => {
  assert.deepEqual([...labelsOfPatch("-- [ ] **AB1. Gone.** x\n+- [ ] **AB2. New.** x\n - [ ] **AB3. Beside.** x\n")], ["AB1", "AB2"]);
});

test("a branch: on an origin, local only, merged, or gone", () => {
  const read = { a: { branches: { at: "x", value: [{ name: "claude/x", onOrigin: false }, { name: "origin/claude/x", onOrigin: true }] } }, b: { branches: { at: "x", value: [{ name: "claude/y", onOrigin: false }] } }, c: { branches: { at: null, value: null, unknown: {} } } };
  assert.deepEqual(placeBranches(["claude/x", "claude/y", "claude/z"], read, { "claude/z": [{ repository: "a", number: 4 }] }), [
    { name: "claude/x", where: [{ repository: "a", onOrigin: true }], mergedIn: [] },
    { name: "claude/y", where: [{ repository: "b", onOrigin: false }], mergedIn: [] },
    { name: "claude/z", where: [], mergedIn: [{ repository: "a", number: 4 }] },
  ]);
});

test("a read that failed keeps the last good value with its own time", () => {
  const unknown = { at: "t2", cause: "no answer" };
  const fresh = { a: { runs: { at: null, value: null, unknown }, pulls: { at: "t2", value: [2] } }, b: { runs: { at: null, value: null, unknown } } };
  const before = { a: { runs: { at: "t1", value: [1] }, pulls: { at: "t1", value: [1] } }, b: { runs: { at: null, value: null, unknown: { at: "t1", cause: "older" } } } };
  const kept = keepLast(fresh, before);
  assert.deepEqual(kept, { a: { runs: { at: "t1", value: [1], unknown }, pulls: { at: "t2", value: [2] } }, b: { runs: { at: null, value: null, unknown } } });
  assert.deepEqual(keepLast(fresh, null), fresh);
  assert.deepEqual(unknownsOf(kept), [{ path: "a.runs", at: "t1", cause: "no answer" }, { path: "b.runs", at: null, cause: "no answer" }]);
});

test("an age in words", () => {
  assert.deepEqual(["2027-01-05T11:59:00Z", "2027-01-05T10:30:00Z", "2027-01-05T00:00:00Z", "2027-01-01T12:00:00Z"].map((at) => ageText(at, NOW)), ["1 minute old", "90 minutes old", "12 hours old", "4 days old"]);
});

test("a process: its output, its cause, its time limit, and the most at once", async () => {
  assert.equal(causeOf("warning: x\nfatal: no such ref (https://x/y)\n"), "fatal: no such ref");
  const run = makeRun({ most: 2 });
  assert.equal(await run("cat", [], { input: "in" }), "in");
  await assert.rejects(run("sh", ["-c", "echo out; echo 'error: bad' >&2; exit 3"]), { message: "error: bad", stdout: "out\n" });
  await assert.rejects(run("sleep", ["5"], { seconds: 0.1 }), /no answer in 0.1 seconds/);
  // Each process notes its start and its end, because a clock can be set while they run.
  const work = mkdtempSync(join(tmpdir(), "run-"));
  after(() => rmSync(work, { recursive: true, force: true }));
  const notes = join(work, "notes");
  await Promise.all([1, 2, 3, 4].map(() => run("sh", ["-c", 'echo 1 >> "$0"; sleep 0.1; echo -1 >> "$0"', notes])));
  let open = 0;
  const counts = readFileSync(notes, "utf8").trim().split("\n").map((step) => (open += Number(step)));
  assert.deepEqual([counts.length, open], [8, 0]);
  assert.ok(Math.max(...counts) <= 2, `${Math.max(...counts)} at once`);
  assert.deepEqual(run.counts, { cat: 1, sh: 5, sleep: 1 });
});
