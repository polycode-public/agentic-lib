// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeGh, newWorld, table } from "./world.mjs";

const TITLE = "Replace the secret KEY";
const LIST = "api repos/{owner}/{repo}/issues?labels=secret-rotation&state=open&per_page=100&page=1";

function setUp(t, issues) {
  const world = newWorld(t);
  const gh = fakeGh(world, issues);
  world.write("secrets.toml", table("KEY"));
  const run = (date, ...more) => {
    const { status, out } = world.secrets("issues", "--on", date, ...more);
    assert.equal(status, 0, out);
    return out.trim();
  };
  return { world, gh, run, issues: () => gh.read().issues };
}

test("one secret has one issue, from the notice to the replacement", (t) => {
  const { world, run, issues } = setUp(t);
  assert.equal(run("2026-02-01"), "Each issue is as it must be.");
  assert.equal(run("2026-03-10"), `create ${TITLE}`);
  assert.match(issues()[0].body, /^Replace it before 2026-04-01\.\n[\s\S]*https:\/\/host\.example\/tokens/);
  assert.equal(run("2026-03-17"), "Each issue is as it must be.");

  world.write("secrets.toml", table("KEY", { steps: ["Make one.", "Delete the old one."] }));
  assert.equal(run("2026-03-24"), `edit #1 ${TITLE}`);
  assert.match(issues()[0].body, /1\. Make one\.\n2\. Delete the old one\./);

  assert.equal(run("2026-04-07"), `edit #1 ${TITLE}\ncomment #1 ${TITLE}`);
  assert.match(issues()[0].body, /^\*\*Late\.\*\* It was due on 2026-04-01\./);
  assert.equal(run("2026-04-14"), "Each issue is as it must be.");

  world.write("secrets.toml", table("KEY", { replaced_on: "2026-04-14" }));
  assert.equal(run("2026-04-14"), `close #1 ${TITLE}`);
  assert.deepEqual([issues().length, issues()[0].state], [1, "closed"]);
  assert.match(issues()[0].comments.at(-1), /replacement on 2026-04-14\. The next one is due on 2026-07-13\./);
  assert.equal(run("2026-07-01"), `create ${TITLE}`);
});

test("a dry run asks GitHub and changes nothing", (t) => {
  const { gh, run, issues } = setUp(t);
  assert.equal(run("2026-05-01", "--dry-run"), `would create ${TITLE}`);
  assert.deepEqual([issues(), gh.read().calls], [[], [LIST]]);
});

test("a second issue of one secret, and one of a secret that left the register, are closed", (t) => {
  const one = { title: TITLE, body: "", state: "open", labels: ["secret-rotation"], comments: [] };
  const { run, issues } = setUp(t, [
    { ...one, number: 1, body: "**Late.**" },
    { ...one, number: 2 },
    { ...one, number: 3, title: "Replace the secret GONE" },
    { ...one, number: 4, title: "Choose who replaces the secrets" },
    { ...one, number: 5, labels: [] },
  ]);
  run("2026-05-01");
  assert.deepEqual(issues().map(({ state }) => state), ["open", "closed", "closed", "open", "open"]);
});

test("a line end of Windows in an issue is no change", (t) => {
  const { gh, run, issues } = setUp(t);
  run("2026-05-01");
  gh.change({ issues: issues().map((issue) => ({ ...issue, body: `${issue.body.replaceAll("\n", "\r\n")}\r\n` })) });
  assert.equal(run("2026-05-01"), "Each issue is as it must be.");
});

test("a register with a fault, or a GitHub that refuses, stops before any change", (t) => {
  const { world, gh, run } = setUp(t);
  run("2026-05-01");
  world.write("secrets.toml", `${table("KEY", { every_days: 900 })}oops\n`);
  assert.equal(world.secrets("issues").status, 1);
  assert.deepEqual(gh.read().calls, [LIST, "label create", "issue create"]);
  world.write("secrets.toml", table("KEY"));
  gh.change({ broken: true });
  const { status, out } = world.secrets("issues");
  assert.equal(status, 1);
  assert.match(out, /gh api repos\/\S+ failed: HTTP 403/);
});

test("an issue on the second page is found, and a pull request with the label is no issue", (t) => {
  const open = (number, title, more = {}) => ({ number, title, body: null, state: "open", labels: ["secret-rotation"], comments: [], ...more });
  const others = Array.from({ length: 99 }, (_, index) => open(index + 2, "Replace the secret OTHER"));
  const { gh, run } = setUp(t, [open(1, TITLE, { pull_request: {} }), ...others, open(101, TITLE)]);
  const lines = run("2026-05-01", "--dry-run").split("\n");
  assert.ok(lines.includes(`would edit #101 ${TITLE}`), lines.join("\n"));
  assert.ok(!lines.some((line) => /create|#1 /.test(line)), lines.join("\n"));
  assert.deepEqual(gh.read().calls, [LIST, LIST.replace(/1$/, "2")]);
});

test("an issue that comes on two pages, because one was opened while they were read, is not closed as the second of its secret", (t) => {
  const open = (number, title) => ({ number, title, body: null, state: "open", labels: ["secret-rotation"], comments: [] });
  const others = Array.from({ length: 99 }, (_, index) => open(index + 2, "A note"));
  const twice = open(1, TITLE);
  const { run } = setUp(t, [...others, twice, twice]);
  assert.equal(run("2026-05-01", "--dry-run"), `would edit #1 ${TITLE}\nwould comment #1 ${TITLE}`);
});
