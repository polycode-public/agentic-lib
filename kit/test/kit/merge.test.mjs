// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The gates of a pull request, its merge and a new pull request, by bin/merge against a gh that refuses GraphQL.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { answerOf, mergeableGate, neededOf, orderGate, requiredGate, reviewGate, runGate, threadGate } from "../../lib/state/merge.mjs";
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
  assert.deepEqual([...stdout.matchAll(/^ {2}pass +([a-z ]+):/gm)].map(([, gate]) => gate), ["repository", "own merge gate", "branch tip", "head and merge", "reviews", "threads", "runs", "required checks", "other pull requests", "main is quiet"]);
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
  "a red run, with a green one of another branch at the same commit": [{ "actions/runs": { workflow_runs: [{ ...PASSED, conclusion: "failure" }, { ...PASSED, id: 2, head_branch: "claude/b" }] } }, /^stop\n[\s\S]*stop +runs: .* ended with failure/],
  "a green run of another branch at the same commit alone": [{ "actions/runs": { workflow_runs: [{ ...PASSED, head_branch: "claude/b" }] } }, /^wait\n[\s\S]*wait +runs: the head has no run yet/],
  "no run": [{ "actions/runs": { workflow_runs: [] } }, /^wait\n[\s\S]*wait +runs: the head has no run yet/],
  "a required check that did not run": [{ "rules/branches/main": [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }] }, /^wait\n[\s\S]*wait +required checks: main needs test/],
  "a deploy on main that is older than a page of runs": [{ "actions/runs?branch=main": { workflow_runs: Array.from({ length: 30 }, (_, index) => ({ ...PASSED, id: 100 + index })) }, "actions/runs?branch=main&status=in_progress&per_page=30": { workflow_runs: [{ ...PASSED, name: "deploy", status: "in_progress", conclusion: null }] } }, /^wait\n[\s\S]*wait +main is quiet: on main: deploy$/m],
  "a check that a branch protection needs, and that did not run": [{ "branches/main": { protection: { enabled: true, required_status_checks: { enforcement_level: "non_admins", contexts: ["test"], checks: [{ context: "test", app_id: null }] } } } }, /^wait\n[\s\S]*wait +required checks: main needs test/],
  "a run on main": [{ "actions/runs?branch=main": { workflow_runs: [{ ...PASSED, status: "in_progress", conclusion: null }] } }, /^wait\n[\s\S]*wait +main is quiet: on main/],
};
describe("one fault for each gate", { concurrency: true }, () => {
  for (const [name, [answers, line]] of Object.entries(FAULTS)) {
    test(`${name} is found, and merge then merges nothing`, async () => {
      const own = makeGhWorld();
      own.set(answers);
      const { status, stdout } = await own.start("merge", "gates", "7");
      assert.equal(status, 3);
      assert.match(stdout, line);
      const merge = await own.start("merge", "merge", "7");
      assert.equal(merge.status, 3);
      assert.match(merge.text, /so nothing merged/);
      assert.deepEqual(own.writes(), []);
    });
  }
});

test("a required check that a tool reports as a commit status is read, and both must pass when both are there", () => {
  const rule = { "rules/branches/main": [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci/build" }] } }] };
  const answer = (states, checks = []) => {
    world.set({ ...rule, [`commits/${HEAD}/status`]: { statuses: states.map((state) => ({ context: "ci/build", state })) }, [`commits/${HEAD}/check-runs`]: { check_runs: checks } });
    return world.run("merge", "gates", "7").stdout.split("\n")[0];
  };
  const check = { id: 1, name: "ci/build", status: "completed", conclusion: "success" };
  assert.deepEqual([answer(["success"]), answer(["pending"]), answer(["failure"]), answer(["error"]), answer([])], ["pass", "wait", "stop", "stop", "wait"]);
  assert.deepEqual([answer(["success"], [check]), answer(["failure"], [check]), answer([], [check])], ["pass", "stop", "pass"]);
});

test("two deleted accounts are two reviewers", () => {
  // GitHub gives no user for the review of a deleted account.
  const review = (id, state) => ({ id, state, user: null });
  assert.equal(reviewGate([review(1, "CHANGES_REQUESTED"), review(2, "APPROVED")]).state, "stop");
  assert.equal(reviewGate([review(1, "DISMISSED"), review(2, "APPROVED")]).state, "pass");
});

test("a pull request that holds commits of another open one waits for that one", () => {
  const LOWER = "d".repeat(40);
  const open = (number, sha) => ({ number, draft: false, head: { ref: `claude/${number}`, sha } });
  const commits = (...shas) => shas.map((sha) => ({ sha }));
  const answer = (rest) => {
    world.set(rest);
    return world.run("merge", "gates", "7").stdout;
  };
  const upper = { "pulls": [open(7, HEAD), open(5, LOWER)], "pulls/5/commits": commits(LOWER), "pulls/7/commits": commits(LOWER, HEAD) };
  assert.match(answer(upper), /^stop\n[\s\S]*stop +other pull requests: it holds commits of #5, which is open/);
  // The lower one of the two passes, and so does one that shares nothing.
  assert.match(answer({ "pulls": [open(7, HEAD), open(9, LOWER)], "pulls/9/commits": commits(HEAD, LOWER) }), /^pass\n/);
  assert.match(answer({ "pulls": [open(7, HEAD), open(5, LOWER)], "pulls/5/commits": commits(LOWER) }), /^pass\n/);
  // Each page counts, and a list that GitHub cuts is not read.
  const page = (number, count) => Array.from({ length: count }, (_, index) => open(number + index, "e".repeat(40)));
  const pages = { "pulls?state=open&per_page=100&page=1": page(100, 100), "pulls?state=open&per_page=100&page=2": [open(5, LOWER)], ...Object.fromEntries(page(100, 100).map(({ number }) => [`pulls/${number}/commits`, []])) };
  assert.match(answer({ ...upper, ...pages }), /stop +other pull requests: it holds commits of #5/);
  assert.match(answer({ ...upper, "pulls/5/commits": { http: 403 } }), /^question\n[\s\S]*question other pull requests: it was not read/);
  const long = (from) => Array.from({ length: from === 3 ? 50 : 100 }, (_, index) => ({ sha: `${from}-${index}` }));
  assert.match(answer({ ...upper, ...Object.fromEntries([1, 2, 3].map((number) => [`pulls/5/commits?per_page=100&page=${number}`, long(number)])) }), /question other pull requests: it was not read: GitHub does not give each commit of #5/);
});

test("when two pull requests each have more than the other, the older one goes first", () => {
  const one = { number: 5, head: "b", commits: ["a", "b"] };
  const two = { number: 7, head: "c", commits: ["a", "c"] };
  assert.deepEqual([orderGate(one, [two]).state, orderGate(two, [one]).state], ["pass", "stop"]);
  const same = { ...one, number: 8 };
  assert.deepEqual([orderGate(one, [same]).state, orderGate(same, [one]).state], ["pass", "stop"]);
});

test("main is not quiet before the runs of its newest commit are there", () => {
  const main = (seconds) => ({ "commits/main": { sha: "c".repeat(40), commit: { committer: { date: new Date(Date.now() - seconds * 1000).toISOString() } } } });
  world.set(main(5));
  assert.match(world.run("merge", "gates", "7").stdout, /^wait\n[\s\S]*wait +main is quiet: main moved \d+ seconds ago, and its runs are not there yet/);
  world.set({ ...main(5), "actions/runs?branch=main": { workflow_runs: [{ ...PASSED, event: "push", head_branch: "main" }] } });
  assert.equal(world.run("merge", "gates", "7").status, 0);
  // A commit of text alone can start no run.
  world.set(main(200));
  assert.equal(world.run("merge", "gates", "7").status, 0);
});

test("each gate that GitHub did not answer is a question, and merges nothing", () => {
  for (const [path, gate] of [["pulls/7/reviews", "reviews"], ["pulls/7/comments", "threads"], ["actions/runs", "runs"], ["rules/branches/main", "required checks"], ["branches/main", "required checks"], ["actions/runs?branch=main", "main is quiet"], ["git/ref/heads/claude/a", "branch tip"]]) {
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
  states((runs) => runGate(runs, "claude/a"), [[[], "wait"], [[PASSED], "pass"], [[{ ...PASSED, event: "workflow_dispatch" }], "wait"], [[PASSED, { ...again, status: "in_progress", conclusion: null }], "wait"], [[{ ...PASSED, conclusion: "cancelled" }, again], "pass"], [[again, { ...PASSED, conclusion: "failure" }], "pass"], [[PASSED, { ...again, conclusion: "cancelled" }], "stop"], [[{ ...PASSED, conclusion: "skipped" }], "stop"]]);
  const rules = [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }];
  const check = (conclusion, id = 1) => ({ id, name: "test", status: "completed", conclusion });
  states((checks) => requiredGate(neededOf(rules, {}), checks), [[[], "wait"], [[check("success")], "pass"], [[check("skipped")], "pass"], [[check("failure")], "stop"], [[check("failure"), check("success", 2)], "pass"], [[check("success"), check("failure", 2)], "stop"]]);
  // A check can have the name that main needs, and come from another app than the one that main names.
  const app = (id) => [{ ...check("success"), app: { id } }];
  const named = [neededOf([{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test", integration_id: 15368 }] } }], {}), neededOf([], { protection: { required_status_checks: { contexts: ["test"], checks: [{ context: "test", app_id: 15368 }] } } })];
  for (const needed of named) states((checks) => requiredGate(needed, checks), [[app(15368), "pass"], [app(9), "wait"]]);
  states((checks) => requiredGate(neededOf([], { protection: { required_status_checks: { contexts: ["test"], checks: [{ context: "test", app_id: -1 }] } } }), checks), [[app(9), "pass"]]);
  assert.equal(requiredGate([], []).state, "pass");
  assert.deepEqual([["pass", "wait", "question", "stop"], ["pass", "wait", "question"], ["pass", "wait"], ["pass"]].map((list) => answerOf(list.map((state) => ({ state })))), ["stop", "question", "wait", "pass"]);
});

test("in a copy of a template it writes nothing to the template, and says where the right facts are", () => {
  const copy = makeGhWorld();
  copy.set({ "repos/person/shop": { full_name: "person/shop" } });
  const git = (...args) => assert.equal(spawnSync("git", ["-C", copy.home, ...args], { env: copy.env }).status, 0);
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/person/shop.git");
  for (const args of [["open", "--head", "claude/a", "--title", "x"], ["merge", "7"]]) {
    const { status, text } = copy.run("merge", ...args);
    assert.equal(status, 2, text);
    assert.match(text, /did nothing\. repositories\.toml here names org\/app, and origin is person\/shop.*worktree/);
  }
  assert.deepEqual(copy.writes(), []);
  const { text } = copy.run("merge", "gates", "7");
  assert.match(text, /names org\/app, and origin is person\/shop/);

  // The same repository with a new name: origin has the old one, and GitHub answers with the new one.
  copy.set({ "repos/person/shop": { full_name: "Org/app" } });
  const renamed = copy.run("merge", "merge", "7");
  assert.doesNotMatch(renamed.text, /did nothing/);
  assert.equal(copy.writes().length, 1, renamed.text);
});
