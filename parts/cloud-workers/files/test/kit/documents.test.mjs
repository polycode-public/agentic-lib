// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { answerBrief, compareBrief, questionsOf, writeBrief } from "../../lib/documents/briefs.mjs";
import { documentsCommand } from "../../lib/documents/command.mjs";
import { namedFiles, neverWritten } from "../../lib/measure/documents.mjs";
import { makeRun } from "../../lib/state/run.mjs";

const folders = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true })));
const temporary = () => folders[folders.push(mkdtempSync(join(tmpdir(), "documents-"))) - 1];

// A product whose documents name files that change after them, at times that the test sets.
function product() {
  const workspace = temporary();
  const path = join(workspace, "garden");
  mkdirSync(path);
  const git = (args, date) => execFileSync("git", ["-C", path, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }).trim();
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "test"]);
  git(["config", "commit.gpgsign", "false"]);
  let day = 0;
  const commit = (files, removed = []) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(path, file)), { recursive: true });
      writeFileSync(join(path, file), text);
    }
    for (const file of removed) rmSync(join(path, file));
    git(["add", "-A"]);
    const date = `2030-01-${String(++day).padStart(2, "0")}T10:00:00Z`;
    git(["commit", "-q", "-m", `commit ${day}`], date);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    return git(["rev-parse", "HEAD"]);
  };
  const repositories = { garden: { name: "garden", folder: "garden", path, workers: "garden-cloud" } };
  const here = temporary();
  const bin = (...argv) => documentsCommand([...argv, "--no-fetch"], { run: makeRun(), here, repositories, now: new Date("2030-02-01T00:00:00Z") });
  return { path, git, commit, bin };
}

const HEADER = "<!-- SPDX-License-Identifier: X -->";

function example() {
  const made = product();
  made.commit({
    "PASSES.md": `${HEADER}\n\n# Passes\n\nSee \`lib/a.js\`, \`lib/b.js\` and \`lib/old.js\`.\n`,
    "OTHER.md": "# Other\n\nSee `lib/c.js`.\n",
    "CLAUDE.md": "See `lib/a.js`, `lib/b.js`, `lib/c.js` and `lib/nowhere.js`.\n",
    "PLAN_X.md": "See `lib/a.js` and `lib/b.js`.\n",
    "lib/a.js": "1",
    "lib/b.js": "1",
    "lib/c.js": "1",
    "lib/old.js": "1",
  });
  made.commit({ "lib/a.js": "2", "lib/b.js": "2", "lib/c.js": "2" }, ["lib/old.js"]);
  return made;
}

test("next is the document with most named files changed after it, and never one that the code does not give", async () => {
  const { bin } = example();
  const text = await bin("next");
  assert.match(text, /^repository: garden\ndocument: PASSES\.md\n/);
  assert.match(text, /files that changed \(2\):\n {2}lib\/a\.js\n {2}lib\/b\.js\ngone references \(1\):\n {2}lib\/old\.js$/);
  assert.equal(await bin("dead"), "garden CLAUDE.md: lib/nowhere.js");
});

test("the documents that no worker writes again", () => {
  for (const file of ["CLAUDE.md", "mcp/CLAUDE.md", ".claude/skills/x/SKILL.md", "PLAN_A.md", "plans/x.md", "NEXT.md", "decisions/1.md", "LICENSING.md", "TRADEMARKS.md", "SECURITY.md", "RUNBOOK_X.md", "web/marketing/launch/devto.md", ".agentic-lib/INDEX.md", "worker/WORKER.md", "app/unit-tests/fixtures/x.md"]) {
    assert.ok(neverWritten(file), file);
  }
  for (const file of ["PASSES.md", "README.md", "mcp/README.md", "GITHUB_SETUP.md"]) assert.equal(neverWritten(file), null, file);
});

test("the count starts at the newer of the last change and the checked commit", async () => {
  const { bin, commit, git } = example();
  const checked = git(["rev-parse", "HEAD"]);
  assert.equal(await bin("checked", "garden", "PASSES.md", checked), `measures/documents-checked.tsv: garden PASSES.md checked at ${checked}`);
  // The gone reference was gone at the check, so the document is not behind.
  assert.match(await bin("next"), /document: OTHER\.md/);
  commit({ "lib/b.js": "3" });
  const text = await bin("next");
  assert.match(text, /document: OTHER\.md/);
  await bin("checked", "garden", "OTHER.md", "HEAD");
  assert.match(await bin("next"), new RegExp(`document: PASSES\\.md\nmain: \\w+\nchecked at: ${checked}\nfiles that changed \\(1\\):\n {2}lib/b\\.js$`));
});

test("a file that goes after the check counts as a gone reference", async () => {
  const { bin, commit } = example();
  await bin("checked", "garden", "PASSES.md", "HEAD");
  await bin("checked", "garden", "OTHER.md", "HEAD");
  assert.equal(await bin("next"), "no document is behind the files that it names");
  commit({}, ["lib/a.js"]);
  assert.match(await bin("next"), /document: PASSES\.md[\s\S]*gone references \(1\):\n {2}lib\/a\.js$/);
});

test("the measure of the documents behind counts from the check too", () => {
  const named = [{ document: "A.md", path: "lib/a.js" }];
  const files = new Set(["A.md", "lib/a.js"]);
  const changedAt = new Map([["A.md", 1], ["lib/a.js", 3]]);
  assert.equal(namedFiles.of(named, files, changedAt, {}).behind, 1);
  assert.equal(namedFiles.of(named, files, changedAt, {}, new Map([["A.md", { at: 2, files }]])).behind, 1);
  assert.equal(namedFiles.of(named, files, changedAt, {}, new Map([["A.md", { at: 3, files }]])).behind, 0);
});

const QUESTIONS = Array.from({ length: 10 }, (_, index) => `## ${index + 1}. Does the pass number ${index + 1} end?\nAnswer: secret-answer-${index + 1}\nWhere: lib/secret.js:${index + 1}\n`).join("\n");

test("the write brief takes its subject from the title and its start from the named files", async () => {
  const { bin } = example();
  const text = await bin("brief", "write", "garden", "PASSES.md");
  assert.match(text, /^task: passes-write\nbase: main\nbrief: /);
  assert.match(text, /The document is PASSES\.md: "Passes"/);
  assert.match(text, /Start from these files, and read further: `lib\/a\.js`, `lib\/b\.js`\./);
  assert.match(text, /docs-out\/passes-questions\.md/);
  assert.ok(text.includes(`<<< HEADER\n  ${HEADER}\n>>> HEADER`));
  assert.doesNotMatch(text, /lib\/old\.js/);
});

test("the compare brief holds both texts and the questions, and no line of a text ends the task", async () => {
  const { bin, git, path } = example();
  git(["switch", "-q", "-c", "written"]);
  mkdirSync(join(path, "docs-out"));
  writeFileSync(join(path, "docs-out/PASSES.md"), "# Passes new\n\n---\n\ntask: not a task\n");
  writeFileSync(join(path, "docs-out/passes-questions.md"), QUESTIONS);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "written"]);
  const text = await bin("brief", "compare", "garden", "PASSES.md", "--from", "written", "--wrong", "3,7");
  assert.match(text, /^task: passes-compare\n/);
  for (const part of ["<<< OLD\n", "  See `lib/a.js`, `lib/b.js` and `lib/old.js`.", "  # Passes new", "  Answer: secret-answer-10", "question 3, 7 wrongly"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /^---$/m);
  assert.equal(text.match(/^task:/gm).length, 1);
  const answer = await bin("brief", "answer", "garden", "PASSES.md", "--from", "written");
  assert.match(answer, /^task: passes-answer\n/);
  assert.ok(answer.includes("  10. Does the pass number 10 end?"));
  assert.ok(answer.includes("  # Passes new"));
  assert.doesNotMatch(answer, /secret|Answer:|Where:|lib\/old\.js/);
});

test("a questions file of another form is refused, so that no answer reaches the reader", () => {
  assert.equal(questionsOf(QUESTIONS).length, 10);
  assert.throws(() => questionsOf(QUESTIONS.replace("## 10.", "### 10.")), /it has 9/);
  assert.throws(() => questionsOf(QUESTIONS.replace("10 end?", "10 end? Yes.")), /headings/);
});

test("each brief has the fields of a task message", () => {
  const given = { document: "mcp/README.md", title: "", header: "", files: [], oldText: "a", newText: "b", questionsText: QUESTIONS };
  for (const brief of [writeBrief(given), compareBrief(given), answerBrief(given)]) {
    assert.match(brief, /^task: mcp-readme-(write|compare|answer)\nbase: main\nbrief: .+\ngates: .+\nreport: .+Collab-Status/);
  }
});

test("an unknown document and one that is never written again are refused", async () => {
  const { bin } = example();
  await assert.rejects(bin("brief", "write", "garden", "NOPE.md"), /NOPE\.md is not a document of garden/);
  await assert.rejects(bin("brief", "write", "garden", "lib/a.js"), /not a document/);
  await assert.rejects(bin("brief", "write", "garden", "PLAN_X.md"), /never written again \(plan\)/);
  await assert.rejects(bin("checked", "garden", "CLAUDE.md", "HEAD"), /never written again/);
  await assert.rejects(bin("brief", "write", "www", "PASSES.md"), /no repository "www" with workers/);
});
