// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { flakyJobs, jobMinutes, prodDeploys, pullsMerged, testRuns } from "../../lib/measure/ci.mjs";
import { namedFiles, parseNamed, startText } from "../../lib/measure/documents.mjs";
import { measuredMinutes } from "../../lib/intent/size.mjs";
import { fieldsNotFound, findings, parseLimits, readLimits, setRanOn } from "../../lib/measure/findings.mjs";
import { changedAgain, codeWithTest, commitKinds, faultsFound, hotFiles, kindOf, parseLog } from "../../lib/measure/git.mjs";
import { dailyRows, setRow } from "../../lib/measure/measure.mjs";
import { measured, rowsOf, setField, writeRow } from "../../lib/measure/rows.mjs";
import { makeSources } from "../../lib/measure/sources.mjs";
import { agentUse, tokensPerTask, transcriptFiles, typedIn } from "../../lib/measure/transcripts.mjs";
import { setStart, setTasks, setWaves, setWorkers, tasksInSeries } from "../../lib/measure/wave-sets.mjs";
import { changesFiles, cover, landedBranches, landingsOf, postsOf, reportOf, waitToLand, workerTime } from "../../lib/measure/workers.mjs";
import { makeRun } from "../../lib/state/run.mjs";

const at = (text) => Date.parse(`${text}Z`);
const raw = (file, blob) => `:100644 100644 ${"1".repeat(40)} ${blob.repeat(40)} M\t${file}`;
const commit = (sha, time, subject, files, { parents = "p", author = "someone" } = {}) => `\x01${sha}\x02${parents}\x02${time}+00:00\x02${author}\x02${subject}\n\n${files.map(([file, blob]) => raw(file, blob)).join("\n")}\n`;

const LOG_TEXT = [
    commit("a1", "2030-01-01T10:00:00", "First", [["app/lib/a.js", "a"]]),
    commit("a2", "2030-01-05T10:00:00", "Change a and test it", [["app/lib/a.js", "b"], ["app/unit-tests/a.test.js", "c"]]),
    commit("a3", "2030-01-05T11:00:00", "board: a row", [["NEXT.md", "d"]]),
    commit("a4", "2030-01-05T12:00:00", "Generate packages", [["packages/x.xlsx", "e"]], { author: "github-actions[bot]" }),
    commit("a5", "2030-01-05T13:00:00", "Bump", [["package.json", "f"], ["package-lock.json", "9"]]),
    commit("a6", "2030-01-05T14:00:00", "Merge", [], { parents: "a5 w9" }),
].join("");
const LOG = parseLog(LOG_TEXT);
const DAY_OF = [at("2030-01-05T00:00:00"), at("2030-01-06T00:00:00")];

test("a commit has one kind, and generated and factory commits are not hand commits", () => {
  assert.deepEqual(LOG.map(kindOf), ["hand", "hand", "factory", "generated", "dependency", "merge"]);
  assert.deepEqual(commitKinds.of(LOG, ...DAY_OF), { hand: 1, factory: 1, generated: 1, dependency: 1 });
});

test("a new version of the kit and a file of the tick are factory commits, also where the kit shares a repository with a product", () => {
  const kind = (...files) => kindOf({ parents: ["p"], author: "someone", files });
  assert.deepEqual([kind(".agentic-lib/kit.json", "lib/repositories.mjs", "package.json"), kind("tasks/heron-ab1.md"), kind("commands/x.json"), kind("lib/repositories.mjs"), kind("NEXT.md", "src/a.js")], ["factory", "factory", "factory", "hand", "hand"]);
});

test("git measures count the day, with the days before it for a file that changed again", () => {
  assert.deepEqual(codeWithTest.of(LOG, ...DAY_OF), { code: 1, withTest: 1 });
  assert.deepEqual(changedAgain.of(LOG, ...DAY_OF), { changes: 2, again: 1 });
  const [first] = hotFiles.of(LOG, DAY_OF[1]);
  assert.deepEqual(first, { file: "app/lib/a.js", commits: 2, with: [{ file: "app/unit-tests/a.test.js", commits: 1 }] });
});

test("faults are counted by their trailer, and with none the measure is unknown", async () => {
  assert.deepEqual(faultsFound.of("ci\n\nProd\nci\n"), { ci: 2, prod: 1 });
  assert.match((await measured(() => faultsFound.of("\n"))).unknown, /Found-by/);
});

test("a named file is gone only when no repository holds it", () => {
  const sha = "abc123";
  const named = parseNamed(
    [`${sha}:CLAUDE.md:\`lib/a.js\``, `${sha}:CLAUDE.md:\`node bin/gone.js --x\``, `${sha}:CLAUDE.md:\`scripts/theirs.sh\``, `${sha}:CLAUDE.md:\`target/out.json\``, `${sha}:CLAUDE.md:\`<name>/x.js\``, `${sha}:sessions/x.md:\`lib/a.js\``].join("\n"),
  );
  assert.deepEqual(
    named.map(({ path }) => path),
    ["lib/a.js", "bin/gone.js", "scripts/theirs.sh"],
  );
  const changedAt = new Map([["CLAUDE.md", 1], ["app/lib/a.js", 2]]);
  const value = namedFiles.of(named, new Set(["CLAUDE.md", "app/lib/a.js"]), changedAt, { other: new Set(["scripts/theirs.sh"]) });
  assert.deepEqual(value, { documents: 1, named: 3, gone: 1, behind: 1, furthest: [{ document: "CLAUDE.md", changed: 1 }] });
});

test("the start text is CLAUDE.md and the descriptions of the skills", () => {
  assert.deepEqual(startText.of("12345", ["---\nname: x\ndescription: abc\n---\nbody"]), { claudeMd: 5, skillDescriptions: 3, total: 8 });
});

const run = (name, conclusion, extra = {}) => ({ path: `.github/workflows/${name}`, head_branch: "main", head_sha: "s1", conclusion, suite: name + conclusion, run_started_at: "2030-01-05T10:00:00Z", updated_at: "2030-01-05T10:30:00Z", ...extra });
const job = (name, conclusion, minutes) => ({ name, conclusion, startedAt: "2030-01-05T10:00:00Z", completedAt: new Date(at("2030-01-05T10:00:00") + minutes * 60000).toISOString() });

test("runs give the deploys, the test runs, the job minutes and the jobs that failed and passed", () => {
  const runs = [run("deploy.yml", "success"), run("deploy.yml", "failure"), run("deploy.yml", "success", { head_branch: "claude/x", suite: "other" }), run("test.yml", "cancelled"), run("test.yml", "success")];
  assert.deepEqual(prodDeploys.of(runs), { runs: 2, succeeded: 1, failed: 1, cancelled: 0, medianMinutes: 30, slowestTenthMinutes: 30 });
  assert.deepEqual(testRuns.of(runs), { runs: 2, cancelled: 1, failed: 0 });
  const jobs = new Map([
    ["test.ymlcancelled", [job("unit", "failure", 10), job("skipped", "skipped", 5)]],
    ["test.ymlsuccess", [job("unit", "success", 20)]],
  ]);
  assert.deepEqual(jobMinutes.of(runs, jobs), { total: 30, cancelledRuns: 10 });
  assert.deepEqual(flakyJobs.of(runs, jobs), { count: 1, jobs: { "test.yml: unit": 1 } });
});

const task = (name) => `task: ${name}\nbase: claude/oak-w01\nbrief: x\n`;

test("a task is posted at the first version of the file that has it", () => {
  const posts = postsOf([
    { at: 20, text: `${task("one")}---\n${task("two")}` },
    { at: 10, text: task("one") },
  ]);
  assert.deepEqual(
    posts.map(({ task: name, postedAt }) => [name, postedAt]),
    [["one", 10], ["two", 20]],
  );
});

test("a report counts when it ended the task after the post", () => {
  const branch = (status, time) => ({ committedDate: time, message: `x\n\nCollab-Status: ${status}` });
  const post = { postedAt: at("2030-01-05T00:00:00") };
  assert.equal(reportOf(post, branch("done", "2030-01-05T01:00:00Z")).status, "done");
  assert.equal(reportOf(post, branch("wip", "2030-01-05T01:00:00Z")), null);
  assert.equal(reportOf(post, branch("done", "2030-01-04T01:00:00Z")), null);
});

test("work lands by a merge, by the same content or by the same subject", () => {
  const landedAt = landingsOf(LOG);
  const own = (fields) => [{ oid: "w0", messageHeadline: "Work", committedDate: "2030-01-04T00:00:00Z", writes: [], ...fields }];
  assert.equal(landedAt(own({ oid: "w9" })), at("2030-01-05T14:00:00"));
  assert.equal(landedAt(own({ writes: [`app/lib/a.js\0${"b".repeat(40)}`] })), at("2030-01-05T10:00:00"));
  assert.equal(landedAt(own({ messageHeadline: "board: a row" })), at("2030-01-05T11:00:00"));
  assert.equal(landedAt(own({})), null);
  assert.equal(changesFiles(own({ writes: [".collab/x.md\0f"] }), 0), false);
  assert.deepEqual(landedBranches.of([{ name: "claude/oak-one", commits: own({ oid: "w9" }) }, { name: "claude/oak-setup-abc123", commits: [] }, { name: "claude/oak-two", commits: own({}) }], landedAt), { branches: 2, landed: 1 });
});

test("a worker's hours are building, then waiting until the work lands, and the rest free", () => {
  const hour = (number) => at("2030-01-05T00:00:00") + number * 3600000;
  const workers = [
    {
      createdAt: 0,
      tasks: [
        { postedAt: hour(0), report: { at: hour(2), status: "done" }, landedAt: hour(5), changed: true },
        { postedAt: hour(0), report: { at: hour(3), status: "done" }, landedAt: null, changed: true },
        { postedAt: hour(4), report: null, landedAt: null },
      ],
    },
  ];
  assert.equal(cover([[0, 10], [5, 20]], 0, 30, [[0, 4]]), 16);
  assert.deepEqual(workerTime.of(workers, ...DAY_OF), { workers: 1, building: 3, waiting: 2, free: 19, busyShare: 0.125, reportsNotMatchedOnMain: 1 });
  assert.deepEqual(waitToLand.of(workers, ...DAY_OF), { done: 2, matched: 1, medianHours: 3 });
});

test("a wave set has the tasks of its table and the workers of its branches", () => {
  assert.deepEqual(setTasks("## Status\n| XYZ9 |\n## The set\n\n| Where | Tasks |\n|---|---|\n| one (W2) | ABC1, ABC2 |\n| two | ABC1 |\n\n## Waves\n| DEF3 |\n"), ["ABC1", "ABC2"]);
  const workers = [{ tasks: [{ base: "claude/oak-w01", postedAt: 5 }] }, { tasks: [{ base: "main", postedAt: 6 }] }];
  assert.equal(setStart.of(workers, "oak"), 5);
  assert.equal(setWorkers.of(workers, "oak", 5, 9), 1);
});

test("a row is written once, and again only when asked", () => {
  const folder = mkdtempSync(join(tmpdir(), "measure-"));
  const file = join(folder, "daily.jsonl");
  try {
    assert.equal(writeRow(file, { date: "d1", n: 1 }, { key: "date" }), "added");
    assert.equal(writeRow(file, { date: "d2", n: 2 }, { key: "date" }), "added");
    const before = readFileSync(file, "utf8");
    assert.equal(writeRow(file, { date: "d1", n: 3 }, { key: "date" }), "kept");
    assert.equal(readFileSync(file, "utf8"), before);
    assert.equal(writeRow(file, { date: "d1", n: 3 }, { key: "date", replace: true }), "replaced");
    assert.deepEqual(
      rowsOf(file).map(({ n }) => n),
      [3, 2],
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("the runs of a day are read page by page, and the calls are counted", async () => {
  const pages = [
    { total: 3, runs: [{}, {}] },
    { total: 3, runs: [{}] },
  ];
  const sources = makeSources(async () => JSON.stringify(pages.shift()));
  assert.equal((await sources.runs({ github: "o/r" }, "2030-01-05")).length, 3);
  assert.equal(sources.restCalls(), 2);
});

const noJq = spawnSync("jq", ["--version"]).error ? "jq is not installed" : false;
// A cloud session gets a 403 from GraphQL. So the stand-in answers REST, and refuses the rest.
const restOf = (answers, asked = []) => async (_command, [verb, path, , jq]) => {
  asked.push(path);
  const answer = answers.find(([start, page]) => path.startsWith(start) && path.endsWith(`page=${page}`));
  if (verb !== "api" || !answer) throw new Error(`no answer for ${path}`);
  return execFileSync("jq", ["-c", jq], { input: JSON.stringify(answer[2]), encoding: "utf8" });
};

test("the merged pull requests and the jobs of a day come by REST, page by page, with the jobs that a rerun replaced", { skip: noJq }, async () => {
  let number = 0;
  const pull = (merged, updated = merged) => ({ number: (number += 1), created_at: "2030-01-01T00:00:00Z", merged_at: merged && `${merged}T12:00:00Z`, updated_at: `${updated}T12:00:00Z` });
  const twice = pull("2030-01-05");
  const check = (name, conclusion) => ({ name, conclusion, started_at: "2030-01-05T10:00:00Z", completed_at: conclusion && "2030-01-05T10:10:00Z" });
  const list = "repos/o/r/pulls?state=closed&sort=updated&direction=desc";
  const suite = (id) => `repos/o/r/check-suites/${id}/check-runs?filter=all`;
  const asked = [];
  const sources = makeSources(
    restOf(
      [
        // An update while the pages are read moves the last one of a page to the next page, so it comes twice.
        // A pull request that was closed on the day was not merged, and a comment after the day moves an older one up.
        [list, 1, [pull("2030-01-05", "2030-01-09"), ...Array(97).fill(pull("2030-01-06")), pull(null, "2030-01-05"), twice]],
        [list, 2, [twice, ...Array(99).fill(pull("2030-01-04"))]],
        [suite(7), 1, { total_count: 101, check_runs: [check("unit", "failure"), ...Array(99).fill(check("other", "skipped"))] }],
        [suite(7), 2, { total_count: 101, check_runs: [check("unit", "success")] }],
        [suite(8), 1, { total_count: 1, check_runs: [check("unit", null)] }],
      ],
      asked,
    ),
  );
  const repository = { github: "o/r" };
  const merged = await sources.merged(repository, "2030-01-05");
  assert.deepEqual(merged, Array(2).fill({ createdAt: "2030-01-01T00:00:00Z", mergedAt: "2030-01-05T12:00:00Z" }));
  assert.deepEqual(pullsMerged.of(merged), { merged: 2, medianHours: 108, slowestTenthHours: 108 });
  const jobs = await sources.jobs(repository, [7, 8]);
  const runs = [7, 8].map((id) => ({ path: ".github/workflows/test.yml", head_sha: "s", conclusion: "success", suite: id }));
  assert.deepEqual(jobMinutes.of(runs, jobs), { total: 20, cancelledRuns: 0 });
  assert.deepEqual(flakyJobs.of(runs, jobs), { count: 1, jobs: { "test.yml: unit": 1 } });
  assert.equal(asked.length, 5);
});

test("--help prints the definition of each measure", () => {
  const text = execFileSync(process.execPath, [fileURLToPath(new URL("../../bin/measure", import.meta.url)), "--help"], { encoding: "utf8" });
  for (const name of ["codeCommitsWithTest", "workerHours", "jobMinutes", "hoursToProd"]) assert.match(text, new RegExp(`  ${name}: .+`));
});

test("a set field changes one field of one row, and a field that the row does not have is refused", () => {
  const folder = mkdtempSync(join(tmpdir(), "measure-"));
  const file = join(folder, "daily.jsonl");
  const row = (date, n) => ({ date, measures: { asked: { unknown: "not set" }, counted: { value: n } } });
  try {
    writeRow(file, row("d1", 1), { key: "date" });
    writeRow(file, row("d2", 2), { key: "date" });
    setField(file, "d1", "asked", { questions: 3 });
    const [first, second] = rowsOf(file);
    assert.deepEqual(first.measures, { asked: { value: { questions: 3 }, by: "field" }, counted: { value: 1 } });
    assert.deepEqual(second, row("d2", 2));
    const before = readFileSync(file, "utf8");
    assert.throws(() => setField(file, "d1", "other", 1), /no field other/);
    assert.throws(() => setField(file, "d1", "toString", 1), /no field toString/);
    assert.throws(() => setField(file, "d3", "asked", 1), /no row of d3/);
    assert.throws(() => setField(file, "d1", "asked", null), /no value/);
    assert.equal(readFileSync(file, "utf8"), before);
    assert.equal(writeRow(file, row("d1", 9), { key: "date" }), "kept");
    assert.equal(writeRow(file, row("d1", 9), { key: "date", replace: true }), "replaced");
    assert.deepEqual(rowsOf(file)[0].measures, { asked: { value: { questions: 3 }, by: "field" }, counted: { value: 9 } });
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("bin/measure field sets a field of a row, and ends with status 2 for a field that is not there", () => {
  const folder = mkdtempSync(join(tmpdir(), "measure-"));
  const bin = fileURLToPath(new URL("../../bin/measure", import.meta.url));
  const set = (name) => execFileSync(process.execPath, [bin, "field", "--date", "2030-01-05", "--dir", folder, name, '{"typed":2}'], { encoding: "utf8", stdio: "pipe" });
  try {
    writeRow(join(folder, "daily.jsonl"), { date: "2030-01-05", measures: { asked: { unknown: "not set" } } }, { key: "date" });
    set("asked");
    assert.deepEqual(rowsOf(join(folder, "daily.jsonl"))[0].measures.asked.value, { typed: 2 });
    assert.throws(() => set("other"), (error) => error.status === 2 && /no field other/.test(error.stderr));
  } finally {
    rmSync(folder, { recursive: true });
  }
});

const entry = (uuid, time, content, more = {}) => ({ type: "user", uuid, timestamp: `2030-01-05T${time}:00Z`, message: { content }, ...more });
const human = { origin: { kind: "human" } };
const TRANSCRIPT = [
  entry("1", "09:00", "typed", human),
  entry("2", "09:01", "<command-message>a</command-message>", human),
  entry("3", "09:02", "<command-name>/compact</command-name>"),
  entry("4", "09:03", "<bash-input>ls</bash-input>"),
  entry("5", "09:04", [{ type: "text", text: "with a picture" }, { type: "image" }], human),
  { type: "attachment", uuid: "6", timestamp: "2030-01-05T09:05:00Z", attachment: { type: "queued_command", origin: { kind: "human" }, prompt: "sent while it worked" } },
  entry("n1", "10:00", [{ type: "tool_result", content: "x" }], { toolUseResult: {} }),
  entry("n2", "10:01", "<task-notification>x</task-notification>", { origin: { kind: "task-notification" } }),
  entry("n3", "10:02", "<system-reminder>x</system-reminder>", { isMeta: true }),
  entry("n4", "10:03", "<local-command-stdout>x</local-command-stdout>"),
  entry("n5", "10:04", "<bash-stdout>x</bash-stdout>"),
  entry("n6", "10:05", "[Request interrupted by user]"),
  entry("n7", "10:06", "<command-message>loop</command-message>", { scheduledTaskId: "s" }),
  entry("n8", "10:07", "a summary", { isCompactSummary: true }),
  entry("n9", "10:08", "from a peer", { origin: { kind: "peer" } }),
  entry("n10", "10:09", "a brief", { ...human, isSidechain: true }),
  { type: "attachment", uuid: "n11", timestamp: "2030-01-05T10:10:00Z", attachment: { type: "queued_command", origin: { kind: "task-notification" }, prompt: "x" } },
  { type: "queue-operation", operation: "enqueue", timestamp: "2030-01-05T10:11:00Z", content: "typed" },
];
const use = (id, time, usage) => ({ timestamp: `2030-01-05T${time}:00Z`, message: { id, usage } });
const lines = (list) => list.map((line) => `${JSON.stringify(line)}\n`).join("");

test("what a person typed is counted once, and the tokens of a sub-agent once a message", async () => {
  const projects = mkdtempSync(join(tmpdir(), "measure-"));
  const own = join(projects, "-w-space-one");
  try {
    mkdirSync(join(own, "s1/subagents"), { recursive: true });
    mkdirSync(join(projects, "-w-spaces-other"), { recursive: true });
    writeFileSync(join(own, "s1.jsonl"), `${lines(TRANSCRIPT)}{"type":"us`);
    writeFileSync(join(own, "s2.jsonl"), lines(TRANSCRIPT.slice(0, 1)));
    writeFileSync(join(own, "s1/subagents/agent-a.jsonl"), lines([use("m1", "11:00", { input_tokens: 1, output_tokens: 1 }), use("m1", "11:01", { input_tokens: 1, cache_creation_input_tokens: 9, cache_read_input_tokens: 100, output_tokens: 5 }), use("m2", "11:02", { input_tokens: 10, output_tokens: 5 })]));
    writeFileSync(join(projects, "-w-spaces-other/s3.jsonl"), lines(TRANSCRIPT));

    const files = transcriptFiles("/w/space/one/.claude/worktrees/x", { projects });
    assert.deepEqual([files.sessions.length, files.agents.length], [2, 1]);
    // The files are as old as the days that they hold, so that a window can pass over them by their age.
    for (const file of files.sessions) utimesSync(file, new Date(DAY_OF[1]), new Date(DAY_OF[1]));
    const messages = await typedIn(files.sessions, { from: DAY_OF[0], to: DAY_OF[1] });
    assert.equal(messages.length, 6);
    assert.equal((await typedIn(files.sessions, { from: DAY_OF[1] })).length, 0);

    const agents = await Promise.all(files.agents.map(agentUse));
    assert.deepEqual(tokensPerTask.of(agents, ...DAY_OF), { agents: 1, medianNewTokens: 20, medianCachedTokens: 100, medianOutputTokens: 10 });
    assert.throws(() => tokensPerTask.of(agents, DAY_OF[1], DAY_OF[1] + 1), /no sub-agent transcript/);
  } finally {
    rmSync(projects, { recursive: true });
  }
});

test("a repository that stands alone counts its own sessions, and not those of the projects beside it", () => {
  const projects = mkdtempSync(join(tmpdir(), "measure-"));
  try {
    for (const folder of ["-w-one", "-w-one--claude-worktrees-x", "-w-worktrees-one-x", "-w-one-two", "-w-other", "-w"]) {
      mkdirSync(join(projects, folder));
      writeFileSync(join(projects, folder, "s.jsonl"), "");
    }
    const folders = (options) => transcriptFiles("/w/one", { projects, ...options }).sessions.map((file) => basename(dirname(file))).sort();
    assert.deepEqual(folders({ alone: true }), ["-w-one", "-w-one--claude-worktrees-x", "-w-worktrees-one-x"]);
    assert.equal(folders({}).length, 6);
  } finally {
    rmSync(projects, { recursive: true });
  }
});

// Answers git from a log, and refuses GitHub, so each measure of GitHub is unknown.
const offline = async (command, args) => {
  if (command === "gh") throw new Error("no sign-in");
  const line = args.join(" ");
  if (line.includes("--raw")) return LOG_TEXT;
  if (line.includes("rev-list")) return "a5\n";
  if (line.includes("ls-tree")) return "CLAUDE.md\0app/lib/a.js\0";
  if (line.includes("CLAUDE.md")) return "# x\n";
  return "";
};

test("the row of a day of a repository that stands alone has its commits, its documents and its start text", async () => {
  const here = mkdtempSync(join(tmpdir(), "measure-"));
  try {
    const repositories = { supervisor: { name: "supervisor", folder: "one", github: "org/one", path: here } };
    const [row] = await dailyRows({ sources: makeSources(offline), run: offline, here, repositories, now: new Date("2030-01-07T12:00:00Z") }, ["2030-01-05"]);
    assert.deepEqual(Object.keys(row.repositories), ["supervisor"]);
    const { commits, startText: start, pullRequests } = row.repositories.supervisor;
    assert.deepEqual(commits.value, { hand: 1, factory: 1, generated: 1, dependency: 1 });
    assert.equal(start.value.claudeMd, 4);
    assert.deepEqual(pullRequests, { unknown: "no sign-in" });
    assert.deepEqual(row.measures.factoryAgainstProduct.value, { factory: 1, product: 1 });
  } finally {
    rmSync(here, { recursive: true });
  }
});

test("a set that sub-agents built starts when its status first says approved, and its time sizes the next set", async () => {
  const home = mkdtempSync(join(tmpdir(), "measure-"));
  try {
    const here = join(home, "one");
    const git = (at, ...args) => {
      const day = `2030-01-05T${at}:00Z`;
      const { status, stderr } = spawnSync("git", ["-C", here, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.com", GIT_AUTHOR_DATE: day, GIT_COMMITTER_DATE: day } });
      assert.equal(status, 0, stderr);
    };
    const origin = join(home, "origin.git");
    mkdirSync(here);
    git("08:00", "init", "-q", "-b", "main");
    git("08:00", "init", "-q", "--bare", "-b", "main", origin);
    git("08:00", "remote", "add", "origin", origin);
    const write = (at, status) => {
      writeFileSync(join(here, "WAVE_SET_OAK.md"), `# WAVE SET: oak\n\n## Status\n\n${status}\n\n## The set\n\n| Task |\n|---|\n| ABC1 |\n| ABC2 |\n\nThe operator approved the plan.\n`);
      git(at, "add", "-A");
      git(at, "commit", "-q", "-m", status);
    };
    write("09:00", "defined 2030-01-04, not approved.");
    write("10:00", "defined 2030-01-04, approved 2030-01-05.");
    write("10:30", "building wave 1.");
    mkdirSync(join(here, "plans/archive"), { recursive: true });
    git("12:00", "mv", "WAVE_SET_OAK.md", "plans/archive/WAVE_SET_OAK.md");
    git("12:00", "commit", "-q", "-m", "archived");
    git("12:00", "push", "-q", "origin", "main");
    const real = makeRun();
    const pulls = [{ headRefName: "claude/oak-set", mergedAt: "2030-01-05T10:45:00Z" }, { headRefName: "claude/elm-set", mergedAt: "2030-01-05T11:00:00Z" }];
    const run = async (command, args, options) => (command === "git" ? real(command, args, options) : args[1].includes("/pulls?") ? JSON.stringify(pulls) : Promise.reject(new Error("HTTP 403")));
    const repositories = { supervisor: { name: "supervisor", folder: "one", github: "org/one", path: here } };
    const row = await setRow({ sources: makeSources(run), run, here, repositories, now: new Date("2030-01-07T12:00:00Z") }, "OAK");
    assert.deepEqual([row.measures.startedAt, row.measures.hoursToMain, row.measures.workers, row.measures.tasks], [{ value: "2030-01-05T10:00:00.000Z" }, { value: 0.8 }, { value: 0 }, { value: 2 }]);
    assert.match(row.measures.hoursToProd.unknown, /put on prod/);
    assert.match(measuredMinutes([row]).agents.source, /^1 set that this repository measured/);

    // A clone with one commit has the whole history read first.
    const shallow = join(home, "shallow");
    git("12:00", "clone", "-q", "--depth", "1", `file://${origin}`, shallow);
    const again = await setRow({ sources: makeSources(run), run, here: shallow, repositories: { supervisor: { ...repositories.supervisor, path: shallow } }, now: new Date("2030-01-07T12:00:00Z") }, "oak");
    assert.deepEqual(again.measures.startedAt, row.measures.startedAt);
  } finally {
    rmSync(home, { recursive: true });
  }
});

test("the post to a worker wins over the status, and a set with neither has no start", () => {
  const version = (at, status) => ({ at, text: `## Status\n\n${status}\n` });
  const workers = [{ tasks: [{ base: "claude/oak-w01", postedAt: 7 }] }];
  assert.equal(setStart.of(workers, "oak", [version(3, "approved")]), 7);
  assert.equal(setStart.of(workers, "elm", [version(2, "defined"), version(3, "building wave 1"), version(4, "approved")]), 3);
  assert.throws(() => setStart.of([], "oak", [version(2, "defined")]), /never said approved or building/);
});

test("a task behind another in a lane shares a file when no other lane of the wave changes it", () => {
  const set = "## Waves\n\n### one\n\n| Lane | Tasks in order | Model |\n|---|---|---|\n| a | ABC1, then ABC2, ABC3 | x |\n| b | DEF1, DEF2 | x |\n\nState: ABC9.\n\n## Status\n| Lane | Tasks in order |\n";
  assert.deepEqual(setWaves(set), [[["ABC1", "ABC2", "ABC3"], ["DEF1", "DEF2"]]]);
  const work = (subject, files, parents = ["p"]) => ({ subject, files, parents });
  const commits = [
    work("ABC1: x", ["a.js", "words.toml", "NEXT.md"]),
    work("ABC2: x", ["a.js"]),
    work("ABC3: x", ["words.toml", "NEXT.md"]),
    work("DEF1: x", ["words.toml", "d.js"]),
    work("DEF1, DEF2: both", ["d.js"]),
    work("Merge ABC3: x", ["a.js"], ["p", "q"]),
  ];
  assert.deepEqual(tasksInSeries.of(commits, set), { inSeries: 3, shared: 1, notRead: 1 });
  assert.throws(() => tasksInSeries.of([], set), /no commit of main/);
  assert.throws(() => tasksInSeries.of(commits, "## Waves\n"), /no wave table/);
});

// ---- The limits and the findings

const WHEN = new Date("2030-02-01T12:00:00Z");
const value = (own) => ({ value: own });
const limitOf = (more = {}) => ({ id: "a", name: "A", measure: "measures.doneToLanded.medianHours", rows: "daily", limit: 0.5, direction: "over", unit: "hours", title: "T", do: "D", shows: "S", ...more });
const waits = (...hours) => hours.map((one, index) => ({ date: `2030-01-0${index + 1}`, measures: { doneToLanded: one === "unknown" ? { unknown: "no source" } : value({ medianHours: one }) }, repositories: {} }));
const foundIn = (limit, daily, waveSets = []) => findings([limit], { daily, waveSets }, WHEN);
const ran = (set, start, hours, readAt = "2030-01-20T00:00:00Z") => ({ set, readAt, measures: { startedAt: value(start), hoursToProd: hours === null ? { unknown: "not on prod" } : value(hours) }, repositories: {} });

test("two values past the limit in series are a finding, and one is none", () => {
  const [found] = foundIn(limitOf(), waits(0.1, 0.8, 0.9)).list;
  assert.deepEqual([found.title, found.do, found.limit, found.subjects], ["T", "D", 0.5, [{ repository: null, values: [{ date: "2030-01-02", value: 0.8 }, { date: "2030-01-03", value: 0.9 }], skipped: [] }]]);
  assert.deepEqual(foundIn(limitOf(), waits(0.8, 0.1, 0.9)).list, []);
  assert.deepEqual(foundIn(limitOf(), waits(0.8, 0.9, 0.5)).list, []);
  assert.deepEqual(foundIn(limitOf(), waits(0.9)).list, []);
});

test("an unknown value is no pass and no reset, and the finding says that it was passed over", () => {
  const [found] = foundIn(limitOf(), waits(0.8, "unknown", 0.9, "unknown")).list;
  assert.deepEqual(found.subjects[0].values.map(({ date }) => date), ["2030-01-01", "2030-01-03"]);
  assert.deepEqual(found.subjects[0].skipped, [{ date: "2030-01-02" }, { date: "2030-01-04" }]);
  assert.deepEqual(foundIn(limitOf(), waits(0.1, "unknown", 0.9)).list, []);
  // A day with nothing to measure has no number, and is not an unknown one.
  assert.deepEqual(foundIn(limitOf(), waits(0.8, null, 0.9)).list[0].subjects[0].skipped, []);
});

test("a limit can be a floor, and the value at the limit is not past it", () => {
  const under = limitOf({ direction: "under" });
  assert.equal(foundIn(under, waits(0.1, 0.2)).list.length, 1);
  assert.deepEqual(foundIn(under, waits(0.8, 0.9)).list, []);
  assert.deepEqual(foundIn(under, waits(0.5, 0.5)).list, []);
  assert.deepEqual(foundIn(limitOf(), waits(0.5, 0.5)).list, []);
});

test("a day counts for a limit of a running set only when a set ran on it", () => {
  const sets = [ran("x", "2030-01-02T22:00:00Z", 4), ran("y", "2030-01-05T01:00:00Z", 2)];
  assert.deepEqual(["01", "02", "03", "04", "05"].map((day) => setRanOn(`2030-01-${day}`, sets)), [false, true, true, false, true]);
  // A set that was not on prod at the read ran until the read.
  assert.deepEqual([setRanOn("2030-01-08", [ran("z", "2030-01-06T00:00:00Z", null, "2030-01-08T09:00:00Z")]), setRanOn("2030-01-09", [ran("z", "2030-01-06T00:00:00Z", null, "2030-01-08T09:00:00Z")])], [true, false]);
  const busy = limitOf({ measure: "measures.workerHours.busyShare", direction: "under", limit: 0.15, unit: "share", only: "running-set" });
  const days = [0.01, 0.1, 0.5, 0.02, 0.03].map((busyShare, index) => ({ date: `2030-01-0${index + 1}`, measures: { workerHours: value({ busyShare }) } }));
  assert.deepEqual(foundIn(busy, days, sets).list, [], "the third day is busy, so the fifth has no second day");
  days[2].measures.workerHours = value({ busyShare: 0.14 });
  assert.deepEqual(foundIn(busy, days, sets).list[0].subjects[0].values.map(({ date }) => date), ["2030-01-03", "2030-01-05"]);
  assert.deepEqual(foundIn(busy, days, []).list, []);
  assert.deepEqual(findings([busy], { daily: days, waveSets: null }, WHEN), { list: [], dropped: [], unjudged: [{ id: "a", name: "A" }] });
});

test("the sets are judged in the order of their start", () => {
  const hours = limitOf({ measure: "measures.hoursToProd", rows: "wave-sets", limit: 10 });
  const sets = [ran("late", "2030-01-03T00:00:00Z", 12), ran("old", "2030-01-01T00:00:00Z", 5), ran("middle", "2030-01-02T00:00:00Z", 11)];
  assert.deepEqual(foundIn(hours, [], sets).list[0].subjects[0].values, [{ set: "middle", date: "2030-01-02", value: 11 }, { set: "late", date: "2030-01-03", value: 12 }]);
});

test("a limit of each repository names those that are past it, and a share of no runs has no value", () => {
  const share = limitOf({ measure: "repositories.*.testRuns.cancelled + repositories.*.testRuns.failed", of: "repositories.*.testRuns.runs", limit: 0.25, unit: "share" });
  const runs = (runs, cancelled, failed) => ({ testRuns: value({ runs, cancelled, failed }) });
  const days = [
    { date: "2030-01-01", repositories: { garden: runs(4, 1, 1), www: runs(4, 1, 0), root: runs(2, 2, 0) } },
    { date: "2030-01-02", repositories: { garden: runs(4, 0, 2), www: runs(4, 2, 0), root: runs(0, 0, 0) } },
    { date: "2030-01-03", repositories: { root: runs(1, 0, 1) } },
  ];
  const [found] = foundIn(share, days).list;
  assert.deepEqual(found.subjects.map(({ repository, values }) => [repository, values.map((one) => one.value)]), [["garden", [0.5, 0.5]], ["root", [1, 1]]]);
});

test("a dropped finding is apart with its reason until its date, and then comes back", () => {
  const dropped = limitOf({ droppedUntil: "2030-02-02", reason: "Known." });
  assert.deepEqual(foundIn(dropped, waits(1, 1)), { list: [], dropped: [{ id: "a", name: "A", until: "2030-02-02", reason: "Known." }], unjudged: [] });
  assert.equal(foundIn({ ...dropped, droppedUntil: "2030-02-01" }, waits(1, 1)).list.length, 1);
  assert.deepEqual(foundIn(dropped, waits(0, 0)).dropped, []);
});

test("the limits file is read with its numbers and dates, and a wrong one is refused", () => {
  const table = 'name = "A"\nmeasure = "measures.x"\nrows = "daily"\nlimit = 0.5\ndirection = "over"\nunit = "hours"\ntitle = "T"\ndo = "D"\nshows = "S"\n';
  assert.deepEqual(parseLimits(`# a comment\n[a]\n${table}droppedUntil = 2030-01-01\nreason = "R"\n`)[0].droppedUntil, "2030-01-01");
  assert.equal(parseLimits(`[a]\n${table}`)[0].limit, 0.5);
  assert.throws(() => parseLimits(`[a]\n${table}droppedUntil = 2030-01-01\n`), /has no reason/);
  assert.throws(() => parseLimits(`[a]\n${table.replace('direction = "over"', 'direction = "up"')}`), /direction is one of/);
  assert.throws(() => parseLimits(`[a]\n${table.replace("limit = 0.5", 'limit = "0.5"')}`), /limit is a number/);
  assert.throws(() => parseLimits(`[a]\n${table.replace('title = "T"\n', "")}`), /has no title/);
  assert.throws(() => parseLimits("[a]\nwhat = 1\n"), /:2 is neither/);
});

test("each limit of the repository names a field that the rows have, and a name that no row has is found", () => {
  const limits = readLimits(fileURLToPath(new URL("../../measures/limits.toml", import.meta.url)));
  const rows = (name) => rowsOf(fileURLToPath(new URL(`../../measures/${name}.jsonl`, import.meta.url)));
  const cell = (value) => ({ value });
  const daily = [{ date: "2030-01-01", measures: { startTextOfMachine: cell({ total: 1 }), doneToLanded: cell({ medianHours: 1 }), workerHours: cell({ busyShare: 1 }) }, repositories: { supervisor: { startText: cell({ total: 1 }) }, garden: { documentsBehind: cell({ gone: 0 }), testRuns: cell({ runs: 1, cancelled: 0, failed: 0 }) } } }];
  // The files hold no row until the first day is measured. The shape above is that of lib/measure.
  const read = { daily: [...rows("daily"), ...daily], waveSets: [...rows("wave-sets"), { set: "x", measures: { hoursToProd: cell(1) } }] };
  assert.deepEqual(fieldsNotFound(limits, read), []);
  const renamed = limitOf({ measure: "repositories.*.testRuns.broken", of: "repositories.*.testRuns.runs" });
  assert.deepEqual(fieldsNotFound([renamed, limitOf({ measure: "measures.renamed" })], read), ["[a] repositories.*.testRuns.broken", "[a] measures.renamed"]);
});
