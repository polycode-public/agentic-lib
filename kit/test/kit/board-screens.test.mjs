// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What each screen of the page says about a state: a part that was not read is never "none" and never fine.

import assert from "node:assert/strict";
import { test } from "node:test";
import { addressLink, agoText, alarms, board, branchLink, commitLink, documents, fileLink, freshness, landedIn, lanesOf, live, measures, pieces, plans, questions, repositories, repositoryLink, safeLink, sessionLink, unknowns, waveSets, workers } from "../../lib/board/screens.mjs";

const NOW = new Date("2027-01-05T12:00:00Z");
const READ = "2027-01-05T11:59:00.000Z";
const EARLIER = "2027-01-05T09:00:00.000Z";
const good = (value, at = READ) => ({ at, value });
const failedNow = (cause) => ({ at: null, value: null, unknown: { at: READ, cause } });
const kept = (value, cause) => ({ at: EARLIER, value, unknown: { at: READ, cause } });

const row = (section, label, more = {}) => ({ section, line: 10, label, title: `Title of ${label}`, owner: "Claude Code", model: "Sonnet", size: "1 file", repository: "garden", source: null, waveSet: null, inFlight: null, waiting: null, blocked: null, ...more });
const asked = (section, label, more = {}) => ({ from: "board", label, title: `Title of ${label}`, section, waiting: null, blocked: null, ...more });
const withBoard = (rows, more = {}) => ({ read: { at: READ }, board: good({ coolDown: null, rows }), questions: [], workers: {}, ...more });

const task = (more) => ({ task: "ab1-one", base: "main", branch: "claude/anvil-ab1-one", tip: "abc123456", status: "wip", questions: [], pushedAt: "2027-01-05T11:50:00Z", ...more });
const worker = (tasks, more = {}) => good({ repository: "garden", github: "org/garden-cloud-anvil", setup: { state: "current", sha: "abc", changed: [] }, lease: null, postedAt: "2027-01-05T11:40:00Z", pushedAt: null, branches: 1, tasks, ...more });
const repository = (more = {}) => ({ folder: "garden", github: "org/garden", fetch: good(true), main: good({ sha: "a".repeat(40), committedAt: EARLIER, subject: "Last" }), worktrees: good([]), branches: good([]), pulls: good([]), runs: good([]), issues: good([]), ...more });

test("the age of a time, in words", () => {
  assert.equal(agoText("2027-01-05T11:59:59Z", NOW), "1 second ago");
  assert.equal(agoText("2027-01-05T11:50:00Z", NOW), "10 minutes ago");
  assert.equal(agoText("2027-01-05T06:00:00Z", NOW), "6 hours ago");
  assert.equal(agoText("2027-01-01T12:00:00Z", NOW), "4 days ago");
  assert.equal(agoText("2027-01-05T12:00:30Z", NOW), "0 seconds ago");
});

test("the code and the strong words of a Markdown sentence are pieces, and a tag stays text", () => {
  assert.deepEqual(pieces("run `npm test` on **main** <b>x</b>"), [
    { text: "run ", kind: "text" },
    { text: "npm test", kind: "code" },
    { text: " on ", kind: "text" },
    { text: "main", kind: "strong" },
    { text: " <b>x</b>", kind: "text" },
  ]);
  assert.deepEqual(pieces(null), []);
});

test("the page is as old as its oldest part, and says why nothing new comes", () => {
  const state = { read: { at: READ }, board: good({}), workers: { anvil: good({}, EARLIER), bugle: failedNow("x") }, page: { commit: good({ sha: "abc", changed: ["NEXT.md"] }), everySeconds: 120, error: null } };
  assert.deepEqual(freshness(state, NOW), { at: EARLIER, boardAt: READ, commit: "abc", commitLink: null, changed: ["NEXT.md"], everySeconds: 120, old: true, reasons: [] });
  const fresh = { ...state, workers: {} };
  assert.equal(freshness(fresh, NOW).boardAt, null, "one read has one age");
  assert.equal(freshness({ ...state, board: kept({}, "x") }, NOW).boardAt, null, "a board that was not read is not newer");
  assert.equal(freshness(fresh, NOW).old, false);
  assert.match(freshness(fresh, NOW, { answers: false }).reasons[0], /does not answer/);
  assert.equal(freshness(fresh, NOW, { answers: false }).old, true);
  const broken = freshness({ ...fresh, page: { ...fresh.page, error: { cause: "gh is not signed in" } } }, NOW);
  assert.deepEqual([broken.old, broken.reasons], [true, ["The last read failed: gh is not signed in."]]);
  assert.equal(freshness({ ...fresh, page: { commit: failedNow("x"), everySeconds: null } }, new Date("2027-01-05T13:00:00Z")).old, true);
  assert.equal(freshness(null, NOW).old, true);
});

test("questions: a step with a later date is apart, and a deadline is not a later date", () => {
  const state = withBoard([row("Human-driven", "AB1"), row("Blocked", "CD1", { blocked: "AB1, the operator's step" })], {
    questions: [asked("Human-driven", "AB1"), asked("Human-driven", "AB2", { waiting: "2027-02-01, the next month" }), asked("Human-driven", "AB3", { waiting: "decide by 2027-01-19" }), { from: "worker", worker: "anvil", task: "ab9", branch: "claude/anvil-ab9", tip: "abc", status: "not-done", pushedAt: EARLIER, text: "Which of the two?" }],
    workers: { anvil: worker([]) },
  });
  const found = questions(state, NOW);
  assert.equal(found.title, "2 tasks and 1 question wait for you");
  assert.equal(found.holds, "CD1 cannot go on without them");
  assert.deepEqual(found.later.map(({ name }) => name), ["AB2"]);
  assert.equal(found.open[2].link, "https://github.com/org/garden-cloud-anvil/tree/claude/anvil-ab9");
});

test("questions: a board or a worker that was not read is said", () => {
  const unread = questions({ board: failedNow("no file"), questions: [], workers: { anvil: failedNow("refused") } }, NOW);
  assert.equal(unread.title, "What waits for you is unknown");
  assert.deepEqual(unread.workersUnread, ["anvil"]);
  assert.equal(questions(withBoard([]), NOW).title, "Nothing waits for you");
});

// ---- Links

const SHA = "a".repeat(40);
const SESSION = "https://claude.ai/code/session_01AbCd";
const PLAN = { file: "PLAN_X.md", title: "x", held: false, tasks: [{ label: "CD7", title: "a", onBoard: false }], done: 1 };
// A state in which each kind of link has something to go to.
const linked = (rows = [row("Human-driven", "AB1")], more = {}) =>
  withBoard(rows, {
    plans: good([PLAN]),
    waveSets: good([]),
    repositories: {
      supervisor: repository({ folder: "factory", github: "org/factory" }),
      garden: repository({ folder: "garden.example", branches: good([{ name: "claude/here", onOrigin: false, ahead: 1, state: "ahead" }, { name: "origin/claude/there", onOrigin: true, ahead: 1, state: "ahead" }]) }),
      www: repository({ folder: "www.example", github: "org/www" }),
    },
    workers: { anvil: worker([task()], { session: SESSION }) },
    alarms: good([{ number: 10, name: "prod-x", url: "https://github.com/org/garden/issues/10", createdAt: EARLIER, updatedAt: EARLIER, github: "org/garden" }]),
    page: { commit: good({ sha: SHA, onOrigin: true, changed: [], notOnOrigin: [] }) },
    ...more,
  });
const linksIn = (text, github = null, state = linked()) => pieces(text, state, github).filter(({ link }) => link).map(({ text: words, link }) => [words, link]);

test("a row links to its line only in a commit that GitHub has", () => {
  const linkOf = (commit) => questions(linked(undefined, { questions: [asked("Human-driven", "AB1")], page: { commit: good(commit) } }), NOW).open[0].link;
  assert.equal(linkOf({ sha: SHA, onOrigin: true, changed: [] }), `https://github.com/org/factory/blob/${SHA}/NEXT.md?plain=1#L10`);
  assert.equal(linkOf({ sha: SHA, onOrigin: true, changed: ["NEXT.md"] }), "https://github.com/org/factory/blob/main/NEXT.md");
  assert.equal(linkOf({ sha: SHA, onOrigin: false, changed: [] }), "https://github.com/org/factory/blob/main/NEXT.md");
});

test("the commit of the page is a link only when GitHub has it", () => {
  const linkOf = (commit) => freshness({ ...linked(), page: { commit } }, NOW).commitLink;
  assert.equal(linkOf(good({ sha: SHA, onOrigin: true, changed: [] })), `https://github.com/org/factory/commit/${SHA}`);
  assert.equal(linkOf(good({ sha: SHA, onOrigin: false, changed: [] })), null);
  assert.equal(linkOf(failedNow("x")), null);
});

test("a link goes to GitHub or nowhere", () => {
  assert.equal(safeLink("https://github.com/org/x/pull/1"), "https://github.com/org/x/pull/1");
  for (const url of ["javascript:alert(1)", "https://github.com.example/x", "https://github.com/org/x/pull/1/../../y", "https://github.com/../x/pull/1", null]) assert.equal(safeLink(url), null, String(url));
});

test("a session link has one form alone", () => {
  assert.equal(sessionLink(SESSION), SESSION);
  for (const url of [`${SESSION}/x`, `${SESSION}?a=1`, `${SESSION}\n`, "http://claude.ai/code/session_1", "https://claude.ai/code/session_", "https://claude.ai/code/", "https://claude.ai.example/code/session_1", "https://x@claude.ai/code/session_1", undefined]) assert.equal(sessionLink(url), null, String(url));
});

test("an address on GitHub is made from checked parts, and each part of a path is encoded", () => {
  assert.equal(repositoryLink("org/x"), "https://github.com/org/x");
  for (const name of ["org", "../x", "org/..", "org/x/y", "org/x?", null]) assert.equal(repositoryLink(name), null, String(name));
  assert.equal(fileLink("org/x", "a b/c#d.md"), "https://github.com/org/x/blob/main/a%20b/c%23d.md");
  assert.equal(fileLink("org/x", "app/lib/"), "https://github.com/org/x/tree/main/app/lib");
  for (const path of ["a/../../y", "../a", "/a", "a//b", "./a", "", "/", "a/<name>.md", "a/*.md", "a\\b", "a/\ud800", null]) assert.equal(fileLink("org/x", path), null, String(path));
  assert.equal(branchLink("org/x", "claude/a#1"), "https://github.com/org/x/tree/claude/a%231");
  assert.equal(branchLink("org/x", "claude/../a"), null);
  assert.equal(commitLink("org/x", "abc1234"), "https://github.com/org/x/commit/abc1234");
  for (const sha of ["abc", "main", "g123456", undefined]) assert.equal(commitLink("org/x", sha), null, String(sha));
});

test("an address in a text: it links to itself, and what a placeholder leaves of one does not", () => {
  assert.equal(addressLink("https://a.example/b?c=1#d"), "https://a.example/b?c=1#d");
  for (const url of ["http://a.example", "https://a", "https://u@a.example", "https://a.example/../b", "https://a.example/*", "https://claude.ai/new"]) assert.equal(addressLink(url), null, url);
  assert.deepEqual(linksIn("see https://a.example/b, (https://a.example/c). And `https://a.example/d`"), [["https://a.example/b", "https://a.example/b"], ["https://a.example/c", "https://a.example/c"], ["https://a.example/d", "https://a.example/d"]]);
  assert.deepEqual(linksIn("https://a.example/<id> https://a.example/{id} https://a.example/... https://claude.ai/code"), []);
  assert.equal(pieces("(https://a.example/c).", linked()).map(({ text }) => text).join(""), "(https://a.example/c).");
});

test("a path in code is a link when a repository or a tracking document has it by rule", () => {
  assert.deepEqual(linksIn("`../garden.example/app/a.js` `../garden.example/app/` `../www.example` `NEXT.md` `PLAN_X.md`"), [
    ["../garden.example/app/a.js", "https://github.com/org/garden/blob/main/app/a.js"],
    ["../garden.example/app/", "https://github.com/org/garden/tree/main/app"],
    ["../www.example", "https://github.com/org/www"],
    ["NEXT.md", "https://github.com/org/factory/blob/main/NEXT.md"],
    ["PLAN_X.md", "https://github.com/org/factory/blob/main/PLAN_X.md"],
  ]);
  const refused = ["../unknown/a.js", "../garden.example/a/../../b", "../garden.example/.../b", "../garden.example/<name>.md", "../garden.example/*.md", "../garden.example/a b", "../garden.example/a.sh:start", "../garden.example/target/x.txt", "../garden.example/mcp/node_modules/x", "../garden.example/.claude/worktrees/x", "../../garden.example/a", "PLAN_OTHER.md", "PLAN_<NAME>.md", "app/a.js", "npm test"];
  assert.deepEqual(linksIn(refused.map((text) => `\`${text}\``).join(" ")), []);
  assert.deepEqual(linksIn("`PLAN_X.md`", null, linked(undefined, { page: { commit: good({ sha: SHA, onOrigin: true, changed: [], notOnOrigin: ["PLAN_X.md"] }) } })), [], "a plan that was not pushed");
});

test("a branch in code is a link when it is on origin, and a branch on the laptop alone is not", () => {
  assert.deepEqual(linksIn("`claude/there` and `claude/here`, of `garden-cloud-anvil`"), [["claude/there", "https://github.com/org/garden/tree/claude/there"], ["garden-cloud-anvil", "https://github.com/org/garden-cloud-anvil"]]);
  const state = linked();
  state.repositories.www.branches = state.repositories.garden.branches;
  assert.deepEqual(linksIn("`claude/there`", null, state), [], "two repositories have it");
});

test("a number is of the repository that is named with it, of the open alarm with that number, else of the row's one repository", () => {
  const addresses = (text, github) => linksIn(text, github).map(([, link]) => link.replace("https://github.com/org/", ""));
  assert.deepEqual(linksIn("PR #7 (#8)", "org/www"), [["PR #7", "https://github.com/org/www/pull/7"], ["#8", "https://github.com/org/www/issues/8"]]);
  assert.deepEqual(addresses("garden PR #7 and #8, then #9", "org/www"), ["garden/pull/7", "garden/pull/8", "www/issues/9"]);
  assert.deepEqual(addresses("alarm #99, close #10", "org/www"), ["www/issues/99", "garden/issues/10"]);
  assert.deepEqual(addresses("PR #7"), []);
  assert.deepEqual(addresses("a#7 &#39; #abc", "org/www"), []);
});

test("a label in a text links to its row, or to the one plan that lists it", () => {
  assert.deepEqual(linksIn("AB1, CD7, CT600 and `AB1`"), [["AB1", `https://github.com/org/factory/blob/${SHA}/NEXT.md?plain=1#L10`], ["CD7", "https://github.com/org/factory/blob/main/PLAN_X.md"]]);
  assert.deepEqual(linksIn("prod-AB1 AB1-x x/AB1"), []);
});

test("a text of the state is a piece as it stands, whatever it holds", () => {
  const text = 'a <img src=x onerror=alert(1)> `<b>` javascript:alert(1) "https://a.example/\"x';
  assert.equal(pieces(text, linked()).map(({ text: words }) => words).join(""), text.replaceAll("`", ""));
  assert.deepEqual(linksIn(text), []);
});

test("the fields of a row link to their repositories, and a number needs one repository", () => {
  const of = (repositoryField) => board(linked([row("In flight", "AB1", { repository: repositoryField })])).sections[0].rows[0];
  assert.deepEqual(of("garden, www").repositories.map(({ link }) => link), ["https://github.com/org/garden", null, "https://github.com/org/www"]);
  assert.deepEqual([of("garden").github, of("garden, www").github, of("all garden repositories").github], ["org/garden", null, null]);
  assert.deepEqual(of("all public repositories").repositories, [{ text: "all public repositories", link: null }]);
  assert.deepEqual(of("none").repositories, []);
});

test("a worker links to its session, its repositories, its branch, its commit and the files that changed", () => {
  const [found] = workers(linked(undefined, { workers: { anvil: worker([task()], { session: SESSION, setup: { state: "needed", sha: "abc", changed: ["CLAUDE.md"] } }) } }), NOW).list;
  const work = "https://github.com/org/garden-cloud-anvil";
  assert.deepEqual([found.session, found.work, found.product], [SESSION, { text: "garden-cloud-anvil", link: work }, { text: "garden", link: "https://github.com/org/garden" }]);
  assert.deepEqual([found.link, found.tip.link, found.base.link], [`${work}/tree/claude/anvil-ab1-one`, `${work}/commit/abc123456`, `${work}/tree/main`]);
  assert.deepEqual(found.changed, [{ text: "CLAUDE.md", link: "https://github.com/org/garden/blob/main/CLAUDE.md" }]);
});

test("a worker with no session, no push or no reading has no link to it, and the page can say why", () => {
  const of = (reading) => workers(linked(undefined, { workers: { anvil: reading } }), NOW).list[0];
  assert.deepEqual([of(worker([task()], { session: null })).session, of(worker([task()], { session: null })).sessionNote], [null, "no commit that was read names one"]);
  assert.equal(of(worker([task()])).sessionNote, "the state file does not have it");
  assert.equal(of(worker([task()], { session: "https://claude.ai/code/x" })).session, null);
  const unpushed = of(worker([task({ tip: null, status: "busy", pushedAt: null })], { session: SESSION }));
  assert.deepEqual([unpushed.link, unpushed.tip.link, unpushed.session], [null, null, SESSION]);
  assert.deepEqual([of(failedNow("refused")).session, of(failedNow("refused")).work.link], [null, null]);
});

test("the question of a worker links to its report, and to the session that can take the answer", () => {
  const state = linked(undefined, { questions: [{ from: "worker", worker: "anvil", task: "ab1-one", branch: "claude/anvil-ab1-one", tip: "abc123456", status: "not-done", pushedAt: EARLIER, text: "Which?" }] });
  const [found] = questions(state, NOW).open;
  assert.deepEqual([found.report, found.session], [{ text: "ab1-one", link: "https://github.com/org/garden-cloud-anvil/commit/abc123456" }, SESSION]);
});

test("the commits of a wave set are links when the set is on GitHub, and not before its push", () => {
  const waves = [{ repository: "garden", wave: "W1", state: "building. anvil AB1, CD7. Landed: AB1 (1234567)." }, { repository: "garden", wave: "W2", state: "gated 7654321" }];
  const linksOf = (branches) => {
    const state = linked(undefined, { waveSets: good([{ file: "WAVE_SET_X.md", name: "x", status: "", waves }]) });
    state.repositories.garden.branches = good(branches);
    const { link, roads: [road] } = waveSets(state).sets[0];
    return { link, road: road.link, session: road.waves[0].lanes[0].session, tasks: road.waves[0].lanes[0].tasks.map((one) => [one.link !== null, one.commit]), gated: road.waves[1].noteLink, gate: road.end[0].link };
  };
  const always = { link: "https://github.com/org/factory/blob/main/WAVE_SET_X.md", road: "https://github.com/org/garden", session: SESSION };
  const commit = (sha) => `https://github.com/org/garden/commit/${sha}`;
  assert.deepEqual(linksOf([{ name: "claude/x-w01", onOrigin: false, ahead: 1, state: "ahead" }]), { ...always, tasks: [[true, null], [true, null]], gated: null, gate: null });
  assert.deepEqual(linksOf([{ name: "origin/claude/x-w01", onOrigin: true, ahead: 1, state: "ahead" }]), { ...always, tasks: [[true, commit("1234567")], [true, null]], gated: commit("7654321"), gate: commit("7654321") });
});

test("a site links to its address, its commit and the run of a later deploy that failed", () => {
  const state = linked(undefined, { deployments: { garden: good({ live: SHA, liveSince: EARLIER, run: null, failed: { sha: SHA, at: READ, run: "https://github.com/org/garden/actions/runs/8", conclusion: "failure" } }) } });
  state.repositories.garden.site = "garden.example.com";
  const [garden] = live(state);
  assert.deepEqual([garden.site.link, garden.commit], ["https://garden.example.com/", { text: SHA.slice(0, 9), link: `https://github.com/org/garden/commit/${SHA}` }]);
  assert.deepEqual([garden.failed.run, garden.failed.at], ["https://github.com/org/garden/actions/runs/8", READ]);
});

test("plans, measures and documents link to their files on main", () => {
  const own = { filesThatChangeMost: { value: [{ file: "a/b.js", commits: 1, with: [] }] }, documentsBehind: { value: { documents: 1, named: 1, gone: 0, behind: 1, furthest: [{ document: "docs/A.md", changed: 2 }] } } };
  const state = linked(undefined, { page: { commit: good({ sha: SHA, onOrigin: true, changed: [], notOnOrigin: [] }), measures: { daily: good([{ date: "2027-01-04", measures: {}, repositories: { garden: own, gone: own } }]), waveSets: failedNow("x") } } });
  assert.equal(plans(state).list[0].link, "https://github.com/org/factory/blob/main/PLAN_X.md");
  assert.deepEqual(measures(state).hot.map(({ link, of }) => [link, of.link]), [["https://github.com/org/garden/blob/main/a/b.js", "https://github.com/org/garden"], [null, null]]);
  assert.deepEqual(measures(state).daily.source, { text: "measures/daily.jsonl", link: "https://github.com/org/factory/blob/main/measures/daily.jsonl" });
  assert.deepEqual(documents(state).furthest.map(({ link, repository: { text, link: home } }) => [link, text, home]), [["https://github.com/org/garden/blob/main/docs/A.md", "garden", "https://github.com/org/garden"], [null, "gone", null]]);
});

// ---- The wave sets

test("the lanes of a state line: each worker with its tasks, or with its words", () => {
  const names = ["anvil", "bugle", "cyclone"];
  assert.deepEqual(lanesOf("building since 2027-01-05 on `claude/x-w01`. anvil AB1, AB2 (a, b); bugle AB3; cyclone the proof of the old one. Landed: AB1 (1234567).", names), [
    { worker: "anvil", tasks: [{ label: "AB1", note: "" }, { label: "AB2", note: "(a, b)" }], text: null },
    { worker: "bugle", tasks: [{ label: "AB3", note: "" }], text: null },
    { worker: "cyclone", tasks: [], text: "the proof of the old one" },
  ]);
  assert.equal(lanesOf("building since 05:25Z on aa0083177: anvil the tax return, bugle the Welsh. It starts early.", names).length, 2);
  assert.deepEqual(lanesOf("done on 2027-01-05. anvil's look corrected two states.", names), []);
  assert.deepEqual(lanesOf(null, names), []);
});

test("what a state line says landed", () => {
  assert.deepEqual(landedIn("building. Landed: AB1 (1234567), AB2 (2) to (6) (7654321), and a review of AB1 (abcdef0). More."), [
    { label: "AB1", note: "", sha: "1234567" },
    { label: "AB2", note: "(2) to (6)", sha: "7654321" },
    { label: null, note: "a review of AB1", sha: "abcdef0" },
  ]);
  assert.deepEqual(landedIn("pending"), []);
});

const setOf = (state, waves, more = {}) => waveSets({ ...withBoard([row("In flight", "AB9", { waveSet: "x W1 lane" })], { workers: { anvil: worker([]) }, repositories: { garden: repository(more) } }), waveSets: good([{ file: "WAVE_SET_X.md", name: "x", status: state, waves }]) }).sets[0];
const steps = ({ roads: [{ waves, end }] }) => [...waves, ...end].map(({ name, chip }) => `${name}: ${chip.word}`);

test("a wave set on its way: the wave counts what landed, and nothing is guessed", () => {
  const set = setOf("Approved.", [
    { repository: "garden", wave: "W1", state: "building since 03:10Z. anvil AB1, AB2. Landed: AB1 (1234567)." },
    { repository: "garden", wave: "W2", state: "the uploads come first" },
    { repository: "garden", wave: "W3", state: null },
  ]);
  assert.deepEqual(steps(set), ["Wave 1: Building", "Wave 2: Not stated", "Wave 3: Not stated", "Gate: Not stated", "Pull request: None yet", "Prod: Not stated"]);
  assert.equal(set.roads[0].waves[0].note, "1 of 2 landed");
  assert.equal(set.title, "garden is on wave 1 of 3");
  assert.equal(set.command, "/collab-loop x");
  assert.deepEqual(set.left.map(({ label }) => label), ["AB9"]);
});

test("a wave set on prod: the gate, the merge and the proof come from its lines", () => {
  const set = setOf("On `main`: garden is live and proven since 2027-01-05 09:32Z (PR #7).", [
    { repository: "garden", wave: "W1", state: "building since 03:10Z. anvil AB1. Landed: AB1 (1234567)." },
    { repository: "garden", wave: "W2", state: "building since 05:00Z. The final gate passed on a57a351c2: unit 3. Pull request #7 is open. **Merged at 08:40Z** (ba1bf28f4)." },
  ]);
  assert.deepEqual(steps(set), ["Wave 1: Landed", "Wave 2: Merged", "Gate: Passed", "Pull request: Merged", "Prod: Live"]);
  assert.equal(set.roads[0].waves[1].note, "its line still says building");
  assert.equal(set.roads[0].end[1].link, "https://github.com/org/garden/pull/7");
  assert.equal(set.title, "live in garden");
  assert.equal(set.command, null);
});

test("the pull request of a set comes from GitHub, and is unknown when GitHub was not read", () => {
  const waves = [{ repository: "garden", wave: "W1", state: "gated 1234567" }];
  const pull = { number: 8, title: "x", url: "https://github.com/org/garden/pull/8", draft: false, branch: "claude/x-set", sha: "1", merge: "CLEAN", createdAt: READ };
  assert.deepEqual(setOf("", waves, { pulls: good([pull]) }).roads[0].end[1], { name: "Pull request", chip: { word: "Open", tone: "work" }, note: "#8, clean", link: pull.url });
  assert.equal(setOf("", waves, { pulls: kept([], "no answer") }).roads[0].end[1].chip.word, "Unknown");
  assert.equal(steps(setOf("", waves))[0], "Wave 1: Gated");
  assert.equal(steps(setOf("", waves))[1], "Gate: Passed");
});

test("repositories: one with nothing on the way is quiet, and one that was not read is not", () => {
  const branch = { name: "claude/x", onOrigin: false, sha: "1", date: "2027-01-05", ahead: 2, state: "ahead" };
  const found = repositories({ repositories: { garden: repository({ branches: good([branch, { ...branch, name: "claude/old", state: "merged" }, { ...branch, name: "claude/two" }, { ...branch, name: "origin/claude/two", onOrigin: true }]) }), www: repository(), root: repository({ pulls: failedNow("refused") }) } });
  assert.deepEqual(found.quiet.map(({ name }) => name), ["www"]);
  assert.deepEqual(found.moving.map(({ name }) => name), ["garden", "root"]);
  assert.deepEqual(found.moving[0].branches.list, [
    { text: "claude/x", note: "2 ahead, on the laptop alone", link: null },
    { text: "claude/two", note: "2 ahead, on the laptop", link: null },
    { text: "origin/claude/two", note: "2 ahead", link: "https://github.com/org/garden/tree/claude/two" },
  ]);
  assert.equal(found.title, "no pull requests open, no runs going, and a part is unknown");
});

test("workers: at work, to look at, and free", () => {
  const state = withBoard([row("In flight", "AB1"), row("In flight", "CD2", { inFlight: "bugle, `next-one`, on main" })], {
    workers: {
      anvil: worker([task()]),
      bugle: worker([task({ task: "next-one", pushedAt: "2027-01-05T10:00:00Z" })]),
      cyclone: worker([task({ status: "done" }), task({ task: "ab3", tip: null, status: "busy", pushedAt: null }), task({ task: "ab4", tip: null, status: "busy", pushedAt: null })]),
      dusk: worker([task({ tip: null, status: "stale", pushedAt: null })], { postedAt: "2027-01-04T10:00:00Z" }),
      epoch: worker([task({ status: "not-done" })]),
      flint: worker([task({ status: "done" })]),
      garnet: worker([], { setup: { state: "needed", sha: null, changed: [] } }),
      harbour: failedNow("GitHub gave no answer for it"),
    },
  });
  const found = workers(state, NOW);
  const words = Object.fromEntries(found.list.map(({ name, group, chip }) => [name, `${group}: ${chip.word}`]));
  assert.deepEqual(words, { anvil: "busy: Building", cyclone: "busy: No push yet", bugle: "look: Quiet", epoch: "look: Stopped, not done", dusk: "look: No push yet", harbour: "look: Unknown", flint: "free: Done", garnet: "free: Free" });
  assert.equal(found.title, "2 workers busy, 4 to look at, 2 free");
  assert.equal(found.setups, "1 of 8 workers need their setup again before the next task");
  const named = Object.fromEntries(found.list.map((one) => [one.name, one]));
  assert.equal(named.anvil.task, "AB1: Title of AB1");
  assert.equal(named.bugle.task, "CD2: Title of CD2");
  assert.deepEqual(named.cyclone.queue, ["ab4"]);
});

test("live: a site that was not read keeps its last value and its cause", () => {
  const [garden, www] = live({ deployments: { garden: kept({ live: "1234567890", liveSince: EARLIER, failed: null }, "expired"), www: failedNow("no deploy succeeded") } });
  assert.deepEqual([garden.commit.text, garden.unknown], ["123456789", { cause: "expired", at: EARLIER }]);
  assert.deepEqual([www.commit, www.unknown.at], [null, null]);
  assert.deepEqual(live({}), []);
});

test("alarms: each with its task on the board, and never none when they were not read", () => {
  const alarm = (number) => ({ number, name: `prod-${number}`, url: `https://github.com/org/garden/issues/${number}`, createdAt: EARLIER, updatedAt: EARLIER });
  const found = alarms(withBoard([row("Machine-only", "AL1", { source: "alarm #10" })], { alarms: good([alarm(10), alarm(1)]) }));
  assert.deepEqual(found.list.map(({ boarded }) => boarded.map(({ label }) => label)), [["AL1"], []]);
  assert.equal(found.title, "2 alarms open, 1 with no task on the board");
  assert.equal(alarms(withBoard([], { alarms: good([]) })).title, "No alarm is open");
  assert.equal(alarms(withBoard([], { alarms: failedNow("refused") })).title, "The alarms are unknown");
  assert.equal(alarms(withBoard([])).title, "The alarms are unknown");
});

test("the board by section, and the plans with what is off it", () => {
  const found = board(withBoard([row("In flight", "AB1", { inFlight: "anvil" }), row("Blocked", "AB2", { blocked: "an answer" })]));
  assert.equal(found.title, "2 tasks on the board");
  assert.deepEqual(found.sections.map(({ rows }) => rows.length), [1, 0, 0, 0, 1]);
  assert.equal(found.sections[4].rows[0].says, "Blocked: an answer");
  assert.equal(board({ board: failedNow("x") }).title, "The board is unknown");
  const plan = { file: "PLAN_X.md", title: "x", held: false, tasks: [{ label: "AB1", title: "a", onBoard: true }, { label: "AB2", title: "b", onBoard: false }], done: 1 };
  assert.equal(plans({ plans: good([plan]) }).title, "1 plan, 1 task not on the board");
});

const measured = (date, garden, more = {}) => ({ date, readAt: READ, measures: { workerHours: { value: { workers: 2, building: 6, waiting: 2, free: 40, busyShare: 0.125 } }, tokensPerTask: { unknown: "not readable" } }, repositories: { garden, www: { pullRequests: { value: { merged: 1, medianHours: 1, slowestTenthHours: 1 } } } }, ...more });
const paged = (daily, waveSets) => ({ page: { measures: { daily, waveSets } } });

test("measures: the days add up, and a day with a part missing says so", () => {
  const state = paged(
    good([
      measured("2027-01-03", { pullRequests: { unknown: "refused" } }),
      measured("2027-01-04", {
        pullRequests: { value: { merged: 3, medianHours: 1.4, slowestTenthHours: 5 } },
        prodDeploys: { value: { runs: 4, succeeded: 3, failed: 1, cancelled: 0, medianMinutes: 55.2, slowestTenthMinutes: 73 } },
        codeCommitsWithTest: { value: { code: 10, withTest: 9 } },
        filesThatChangeMost: { value: [{ file: "a.js", commits: 10, with: [] }, { file: "b.js", commits: 5, with: [] }] },
      }),
    ]),
    good([{ set: "x", readAt: READ, measures: { hoursToProd: { value: 8.5 }, startedAt: { unknown: "no post" } }, repositories: {} }, { set: "y", readAt: READ, measures: { hoursToProd: { unknown: "not on prod" } }, repositories: {} }]),
  );
  const found = measures(state);
  const tile = (label) => found.tiles.find((one) => one.label === label);
  assert.equal(tile("pull requests merged").figure, "5");
  assert.equal(tile("pull requests merged").missing, "A part is unknown on 1 day");
  assert.equal(tile("deploys to prod succeeded").figure, "3 of 4");
  assert.equal(tile("code commits with a test").figure, "90%");
  assert.equal(tile("of the workers' time is building").figure, "13%");
  assert.equal(tile("CI job minutes").figure, null);
  assert.deepEqual(found.hot.map(({ name, share }) => [name, share]), [["a.js", 1], ["b.js", 0.5]]);
  assert.deepEqual(found.days.rows[1], { date: "2027-01-03", cells: ["unknown", "unknown", "unknown", "unknown", "13%"] });
  assert.deepEqual(found.sets.bars.map(({ text, note }) => [text, note]), [["8.5", ""], ["unknown", "Unknown: not on prod"]]);
  assert.deepEqual(found.unmeasured, [{ cause: "not readable", names: ["tokens per task"] }]);
  const faults = { faultsFoundAt: { unknown: "no trailer" } };
  assert.deepEqual(measures(paged(good([measured("2027-01-04", faults, { measures: {}, repositories: { garden: faults, www: faults } })]), null)).unmeasured, [{ cause: "no trailer", names: ["faults found at (garden, www)"] }]);
});

test("measures: a finding has its two values and a task to copy, and there is one line when there is none", () => {
  const found = {
    list: [{ id: "test-runs", name: "Test runs cancelled or failed", unit: "share", direction: "over", limit: 0.25, title: "Stop them", do: "Read each run.", shows: "testRuns.", subjects: [{ repository: "garden", values: [{ date: "2027-01-01", value: 0.5 }, { date: "2027-01-03", value: 1 }], skipped: [{ date: "2027-01-02" }] }] }],
    dropped: [{ id: "x", name: "Hours", until: "2027-02-01", reason: "Known." }],
    unjudged: [],
  };
  const of = (findings) => measures({ repositories: { garden: repository() }, page: { measures: { daily: good([]), waveSets: good([]), findings } } }).findings;
  const { title, list, dropped } = of(good(found));
  assert.equal(title, "1 finding: a measure past its limit two times in series");
  assert.equal(list[0].limit, "The limit: over 25% is a finding.");
  assert.deepEqual(list[0].subjects[0], { repository: { text: "garden", link: "https://github.com/org/garden" }, values: ["50% on 2027-01-01", "100% on 2027-01-03"], skipped: "Passed over as unknown: 2027-01-02." });
  assert.equal(list[0].task, "Stop them\nRead each run.\nFinding: Test runs cancelled or failed. Limit: over 25%.\n- garden: 50% on 2027-01-01, 100% on 2027-01-03\nMeasure that shows whether it worked: testRuns.");
  assert.deepEqual(dropped, found.dropped);
  const sets = { ...found, list: [{ ...found.list[0], unit: "hours", limit: 10, subjects: [{ repository: null, values: [{ set: "walrus", date: "2027-01-01", value: 1 }, { set: "xeric", date: "2027-01-02", value: 1500 }], skipped: [] }] }] };
  assert.deepEqual(of(good(sets)).list[0].subjects[0], { repository: null, values: ["1 hour on walrus (2027-01-01)", "1,500 hours on xeric (2027-01-02)"], skipped: null });
  assert.equal(of(good({ list: [], dropped: [], unjudged: [] })).title, "No measure is past its limit two times in series");
  assert.deepEqual(of(good({ list: [], dropped: [], unjudged: [{ id: "h", name: "Hours" }] })).unjudged, ["Hours"]);
  assert.equal(of(failedNow("no file")).title, "Which measures are past a limit is unknown");
});

test("measures and documents: with no file there is no figure, and the cause is there", () => {
  const state = paged(failedNow("there is no file"), failedNow("there is no file"));
  const found = measures(state);
  assert.deepEqual([found.tiles, found.hot, found.sets.bars, found.daily.unknown.cause], [[], [], [], "there is no file"]);
  assert.equal(documents(state).title, "How far the documents are behind the code is unknown");
  assert.equal(measures({}).daily.count, 0);
});

test("documents: the newest row, the furthest behind first, and a repository that was not read", () => {
  const behind = (gone, furthest) => ({ documentsBehind: { value: { documents: 2, named: 10, gone, behind: furthest.length, furthest } } });
  const found = documents(paged(good([{ date: "2027-01-04", measures: {}, repositories: { garden: behind(1, [{ document: "A.md", changed: 2 }]), www: behind(0, [{ document: "B.md", changed: 5 }]), root: { documentsBehind: { unknown: "refused" } } } }]), null));
  assert.equal(found.title, "1 reference names a file that is gone");
  assert.equal(found.totals, "4 documents name 20 files of code");
  assert.deepEqual(found.furthest.map(({ document }) => document), ["B.md", "A.md"]);
  assert.deepEqual(found.unread, [{ repository: { text: "root", link: null }, cause: "refused" }]);
});

test("each reading that failed is listed with the age of its last good value", () => {
  assert.deepEqual(unknowns({ events: failedNow("no folder"), workers: { anvil: kept({}, "refused") }, page: { measures: { daily: failedNow("no file") } } }), [
    { what: "events", at: null, cause: "no folder" },
    { what: "workers, anvil", at: EARLIER, cause: "refused" },
    { what: "measures, daily", at: null, cause: "no file" },
  ]);
});

test("the card of a worker has the task that the state says it does now, what comes after it, and the question of one that it could not do", () => {
  const one = (task, status, more = {}) => ({ task, base: "main", branch: `claude/anvil-${task}`, tip: status === "busy" ? null : "0123456", status, questions: [], pushedAt: status === "busy" ? null : NOW.toISOString(), ageMinutes: 0, ...more });
  const tasks = [one("ab1", "done"), one("ab2", "not-done", { questions: ["a or b?"] }), one("ab3", "wip"), one("ab4", "busy")];
  const cardOf = (more) => workers(linked(undefined, { workers: { anvil: worker(tasks, more) } }), NOW).list.find(({ name }) => name === "anvil");
  const card = cardOf({ now: "ab3" });
  assert.deepEqual([card.slug, card.queue, card.questions, card.chip.word], ["ab3", ["ab4"], ["a or b?"], "Building"]);
  const free = cardOf({ now: null });
  assert.deepEqual([free.slug, free.queue, free.chip.word], [null, [], "Free"]);
});
