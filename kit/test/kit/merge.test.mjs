// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The gates of a pull request, its merge and a new pull request, by bin/merge against a gh that refuses GraphQL.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { answerOf, mergeableGate, requiredGate, reviewGate, runGate, threadGate } from "../../lib/state/merge.mjs";
import { HEAD, RUN as PASSED, makeGhWorld, ready } from "./gh-world.mjs";

const world = makeGhWorld();
const pull = (more) => ({ "pulls/7": { ...ready()["pulls/7"], ...more } });
const comment = { "pulls/7/comments": [{ id: 1 }] };
const thread = (resolved) => ({ "pulls/7/ccr/review_threads": { threads: [{ resolved, path: "a.txt", comment_ids: [1] }] } });

test("a pull request with every gate at pass says so, and names each gate", () => {
  world.set({});
  const { status, stdout } = world.run("merge", "gates", "7");
  assert.equal(status, 0);
  assert.equal(stdout.split("\n")[0], "pass");
  assert.deepEqual([...stdout.matchAll(/^ {2}pass +([a-z ]+):/gm)].map(([, gate]) => gate), ["repository", "own merge gate", "branch tip", "head and merge", "reviews", "threads", "runs", "required checks", "main is quiet"]);
});

// One seeded fault for each gate: the answers that differ, and the line that gates prints.
const FAULTS = {
  "a closed pull request": [pull({ state: "closed" }), /^stop\n[\s\S]*stop +head and merge: it is closed/],
  "a draft": [pull({ draft: true }), /^stop\n[\s\S]*stop +head and merge: it is a draft/],
  "a conflict": [pull({ mergeable: false, mergeable_state: "dirty" }), /^stop\n[\s\S]*stop +head and merge: it conflicts/],
  "another base": [pull({ base: { ref: "next" } }), /^stop\n[\s\S]*stop +head and merge: it goes to next/],
  "a branch with a newer commit": [{ "git/ref/heads/claude/a": { object: { sha: "b".repeat(40) } } }, /^wait\n[\s\S]*wait +branch tip: claude\/a is at bbbbbbbbb/],
  "a branch of a fork": [pull({ head: { ref: "claude/a", sha: HEAD, repo: { full_name: "else/app" } } }), /^question\n[\s\S]*question branch tip: its branch is in else\/app/],
  "a request for changes": [{ "pulls/7/reviews": [{ state: "CHANGES_REQUESTED", user: { login: "olive" } }] }, /^stop\n[\s\S]*stop +reviews: olive asked for changes/],
  "an open review thread": [{ ...comment, ...thread(false) }, /^stop\n[\s\S]*stop +threads: 1 review threads are not resolved: a\.txt/],
  "a red run": [{ "actions/runs": { workflow_runs: [{ ...PASSED, conclusion: "failure" }] } }, /^stop\n[\s\S]*stop +runs: .* ended with failure/],
  "no run": [{ "actions/runs": { workflow_runs: [] } }, /^wait\n[\s\S]*wait +runs: the head has no run yet/],
  "a required check that did not run": [{ "rules/branches/main": [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }] }, /^wait\n[\s\S]*wait +required checks: main needs test/],
  "a run on main": [{ "actions/runs?branch=main": { workflow_runs: [{ ...PASSED, status: "in_progress", conclusion: null }] } }, /^wait\n[\s\S]*wait +main is quiet: on main/],
};
for (const [name, [answers, line]] of Object.entries(FAULTS)) {
  test(`${name} is found, and merge then merges nothing`, () => {
    world.set(answers);
    const { status, stdout } = world.run("merge", "gates", "7");
    assert.equal(status, 3);
    assert.match(stdout, line);
    const merge = world.run("merge", "merge", "7");
    assert.equal(merge.status, 3);
    assert.match(merge.text, /so nothing merged/);
    assert.deepEqual(world.writes(), []);
  });
}

test("each gate that GitHub did not answer is a question, and merges nothing", () => {
  for (const [path, gate] of [["pulls/7/reviews", "reviews"], ["pulls/7/comments", "threads"], ["actions/runs", "runs"], ["rules/branches/main", "required checks"], ["actions/runs?branch=main", "main is quiet"], ["git/ref/heads/claude/a", "branch tip"]]) {
    world.set({ [path]: { http: 502 } });
    const { status, text } = world.run("merge", "merge", "7");
    assert.equal(status, 3, path);
    assert.match(text, new RegExp(`question, so nothing merged\\n[\\s\\S]*question +${gate}: it was not read: .*HTTP 502`));
  }
  assert.deepEqual(world.writes(), []);
});

test("the threads come from the route of a cloud session, or from GraphQL, and are a question where neither answers", () => {
  const graphql = (isResolved) => ({ graphql: { r: { pullRequest: { reviewThreads: { nodes: [{ isResolved, path: "a.txt", comments: { nodes: [{ databaseId: 1 }] } }] } } } } });
  const answer = (rest, more) => {
    world.set({ ...comment, ...rest }, more);
    return world.run("merge", "gates", "7").stdout;
  };
  assert.match(answer(thread(true)), /^pass\n[\s\S]*pass +threads: 1 review threads, all resolved/);
  assert.match(answer({}, graphql(true)), /^pass\n[\s\S]*pass +threads: 1 review threads, all resolved/);
  assert.match(answer({}, graphql(false)), /^stop\n[\s\S]*stop +threads/);
  assert.match(answer({}), /^question\n[\s\S]*question threads: it was not read: no way to read the threads answered \(.*HTTP 404.*HTTP 403/);
  assert.match(answer({ "pulls/7/ccr/review_threads": [] }), /^question\n[\s\S]*question threads: a review comment is in no thread/);
});

test("merge sends the head that the gates read, and proves the merge", () => {
  const own = makeGhWorld();
  const merged = { "pulls/7": { ...ready()["pulls/7"], state: "closed", merged: true } };
  const answers = { "PUT pulls/7/merge": { sha: "c0ffee" }, [`compare/main...${HEAD}`]: { ahead_by: 0 } };
  own.set(answers, { after: merged });
  const { status, text } = own.run("merge", "merge", "7");
  assert.equal(status, 0, text);
  assert.match(text, new RegExp(`^merged pull request 7, head ${HEAD}, as c0ffee`));
  assert.deepEqual(own.writes(), [{ method: "PUT", path: "pulls/7/merge", input: { merge_method: "merge", sha: HEAD } }]);
  assert.match(own.run("merge", "merge", "7").text, /was merged before/);
  assert.equal(own.writes().length, 1);

  own.set(answers);
  assert.match(own.run("merge", "merge", "7").text, /then: merged false/, "an answer of GitHub is no proof");
  own.set({ "PUT pulls/7/merge": { http: 409, text: "Head branch was modified" } });
  const moved = own.run("merge", "merge", "7");
  assert.equal(moved.status, 1);
  assert.match(moved.text, /Head branch was modified/);
});

test("an archived repository and one with a merge gate of its own do not merge here", () => {
  const other = (line) => makeGhWorld({ own: `\n[app]\nfolder = "app"\ngithub = "org/app"\n${line}\n` });
  for (const [line, expected] of [['archived = "yes"', /^stop\n[\s\S]*stop +repository: app is archived/], ['own_merge_gate = "yes"', /^question\n[\s\S]*question own merge gate/]]) {
    const own = other(line);
    own.set({});
    assert.match(own.run("merge", "gates", "7", "--repo", "app").stdout, expected);
    assert.equal(own.run("merge", "gates", "7").status, 0);
  }
});

test("open makes one pull request to main, and finds the one that is there", () => {
  const own = makeGhWorld();
  writeFileSync(join(own.home, "body.md"), "The body\n");
  own.set({ "pulls": [], "POST pulls": { number: 8, html_url: "https://example.com/8" } });
  const made = own.run("merge", "open", "--head", "claude/b", "--title", "A $(change)", "--body-file", join(own.home, "body.md"), "--draft");
  assert.equal(made.status, 0, made.text);
  assert.match(made.text, /^pull request 8 is open now: https:\/\/example\.com\/8/);
  assert.deepEqual(own.writes(), [{ method: "POST", path: "pulls", input: { title: "A $(change)", head: "claude/b", base: "main", body: "The body\n", draft: true } }]);
  own.set({ "pulls": [{ number: 8, state: "closed", merged_at: null, html_url: "https://example.com/8" }] });
  assert.match(own.run("merge", "open", "--head", "claude/b", "--title", "Again").text, /pull request 8 is closed already/);
  assert.equal(own.writes().length, 1);
});

test("find says what became of a branch, and none when it had no pull request", () => {
  world.set({ "pulls": [{ number: 8, state: "closed", merged_at: "2027-01-04T10:00:00Z", html_url: "https://example.com/8" }, { number: 7, state: "closed", merged_at: null, html_url: "https://example.com/7" }] });
  assert.match(world.run("merge", "find", "claude/a").stdout, /^pull request 8 of claude\/a is merged: https:\/\/example\.com\/8/);
  world.set({ "pulls": [] });
  assert.match(world.run("merge", "find", "claude/a").stdout, /^none: /);
  world.set({ "pulls": { http: 502 } });
  const { status, stdout } = world.run("merge", "find", "claude/a");
  assert.deepEqual([status, stdout], [1, ""]);
});

test("a wrong use ends with 2 and reads nothing", () => {
  for (const args of [[], ["gates"], ["gates", "x"], ["gates", "7", "8"], ["merge", "7", "--title", "x"], ["find"], ["find", "a b"], ["open", "--head", "a"], ["open", "7", "--head", "a", "--title", "b"], ["gates", "7", "--repo", "nowhere"], ["gates", "7", "--force"]]) assert.equal(world.run("merge", ...args).status, 2, args.join(" "));
});

test("each rule says pass for the one state that proves it", () => {
  const states = (gate, cases) => assert.deepEqual(cases.map(([value]) => gate(value).state), cases.map(([, state]) => state));
  const review = (state, login = "a") => ({ state, user: { login } });
  states(reviewGate, [[[], "pass"], [[review("CHANGES_REQUESTED")], "stop"], [[review("CHANGES_REQUESTED"), review("COMMENTED")], "stop"], [[review("CHANGES_REQUESTED"), review("APPROVED")], "pass"], [[review("CHANGES_REQUESTED"), review("APPROVED", "b")], "stop"]]);
  const thread = (resolved, ...ids) => ({ resolved, path: "a", comment_ids: ids });
  states(([comments, threads]) => threadGate(comments.map((id) => ({ id })), threads), [[[[], []], "pass"], [[[1], []], "question"], [[[1], [thread(false, 1)]], "stop"], [[[1, 2], [thread(true, 1, 2)]], "pass"], [[[1, 2], [thread(true, 1)]], "question"], [[[1, 2], [thread(true, 1), thread(false, 2)]], "stop"]]);
  const pull = { draft: false, mergeable: true, mergeable_state: "clean" };
  states(mergeableGate, [[pull, "pass"], [{ ...pull, draft: true }, "stop"], [{ ...pull, mergeable: false }, "stop"], [{ ...pull, mergeable: null }, "wait"], [{ ...pull, mergeable_state: "behind" }, "stop"], [{ ...pull, mergeable_state: "blocked" }, "wait"], [{ ...pull, mergeable_state: "unstable" }, "wait"]]);
  const again = { ...PASSED, id: 2 };
  states(runGate, [[[], "wait"], [[PASSED], "pass"], [[{ ...PASSED, event: "workflow_dispatch" }], "wait"], [[PASSED, { ...again, status: "in_progress", conclusion: null }], "wait"], [[{ ...PASSED, conclusion: "cancelled" }, again], "pass"], [[again, { ...PASSED, conclusion: "failure" }], "pass"], [[PASSED, { ...again, conclusion: "cancelled" }], "stop"], [[{ ...PASSED, conclusion: "skipped" }], "stop"]]);
  const rules = [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }];
  const check = (conclusion, id = 1) => ({ id, name: "test", status: "completed", conclusion });
  states((checks) => requiredGate(rules, checks), [[[], "wait"], [[check("success")], "pass"], [[check("skipped")], "pass"], [[check("failure")], "stop"], [[check("failure"), check("success", 2)], "pass"], [[check("success"), check("failure", 2)], "stop"]]);
  assert.equal(requiredGate([], []).state, "pass");
  assert.deepEqual([["pass", "wait", "question", "stop"], ["pass", "wait", "question"], ["pass", "wait"], ["pass"]].map((list) => answerOf(list.map((state) => ({ state })))), ["stop", "question", "wait", "pass"]);
});
