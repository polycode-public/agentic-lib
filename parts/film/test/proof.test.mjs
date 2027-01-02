// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The film as the proof of a deploy, from the record of the deploy to the comment: a repository with its history, a live address on
// this machine and a stand-in for gh. The films themselves are files of a stand-in for bin/film, but in the last test.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { planOf } from "../files/lib/film-proof/plan.mjs";
import { publish, tooOld } from "../files/lib/film-proof/publish.mjs";
import { journey, lay, run, whyNoFilm } from "./world.mjs";

const NOW = "Sun, 31 Jan 2027 09:15:20 GMT";
const FILM = `#!/usr/bin/env node
const { appendFileSync, mkdirSync, writeFileSync } = require("node:fs");
const [, name, ...options] = process.argv.slice(2);
const given = (option) => options[options.indexOf(option) + 1];
appendFileSync("target/films.txt", JSON.stringify({ name, token: process.env.GH_TOKEN ?? null, password: process.env.TEST_USER_PASSWORD, secrets: process.env.FILM_SECRETS }) + "\\n");
if (name === "broken") process.exit(1);
const folder = given("--out") + "/" + name;
mkdirSync(folder, { recursive: true });
const record = { name, title: "How to " + name, commit: given("--commit"), servedAt: given("--served-at"), address: given("--base-url"), durationMs: 17100, video: name + ".mp4", captions: name + ".vtt" };
writeFileSync(folder + "/" + name + ".film.json", JSON.stringify(record));
writeFileSync(folder + "/" + name + ".mp4", "film");
writeFileSync(folder + "/" + name + ".vtt", "WEBVTT");
`;

async function newWorld(t, { shows = { contact: ["site/**"], orders: ["shop/*.html"] }, standIn = true } = {}) {
  const root = lay();
  const git = (...words) => execFileSync("git", ["-C", root, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...words], { encoding: "utf8" }).trim();
  const write = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (files) => {
    for (const [path, text] of Object.entries(files)) write(path, text);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "a change");
    return git("rev-parse", "HEAD");
  };
  write(".gitignore", "target/\nnode_modules\nprograms/\n");
  for (const name of Object.keys(shows)) if (name !== "contact") write(`films/${name}.js`, "export default {};\n");
  write("films/settings.js", `export default ${JSON.stringify({ viewport: { width: 640, height: 480 }, scale: 1, fps: 30, secrets: [], shows })};\n`);
  if (standIn) {
    // package.json says "module", and the stand-in is a file with no ending.
    write("programs/film.cjs", FILM);
    write("bin/film", `#!/bin/sh\nexec "${process.execPath}" "${join(root, "programs/film.cjs")}" "$@"\n`);
    chmodSync(join(root, "bin/film"), 0o755);
  }
  write("programs/gh", `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(new URL("gh-world.mjs", import.meta.url))}" "$@"\n`);
  chmodSync(join(root, "programs/gh"), 0o755);
  git("init", "-q", "-b", "main");

  const gh = join(root, "programs/gh.json");
  const world = {
    root,
    git,
    commit,
    /** What version.txt gives, one answer for each question, and the last one stays. Undefined: there is no such file. */
    versions: [undefined],
    github: () => JSON.parse(readFileSync(gh, "utf8")),
    setGithub: (change) => writeFileSync(gh, JSON.stringify({ ...(existsSync(gh) ? JSON.parse(readFileSync(gh, "utf8")) : { runs: [[]], assets: [], pulls: {}, comments: [], calls: [] }), ...change })),
    made: () => (existsSync(join(root, "target/films.txt")) ? readFileSync(join(root, "target/films.txt"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    /** The record of a deploy, and the run 5 that made it. */
    good(record, source = {}) {
      write("target/deployed/good.json", JSON.stringify({ address: world.address, ...record }));
      world.setGithub({ sources: { 5: { head_sha: record.version, head_branch: "main", event: "push", head_repository: { full_name: "owner/app" }, ...source } } });
    },
    async step(words, env = {}) {
      const outputs = join(root, "target/outputs.txt");
      write("target/outputs.txt", "");
      const result = await run(root, "film-proof", words, { PATH: `${join(root, "programs")}${delimiter}${process.env.PATH}`, GH_WORLD: gh, GH_TOKEN: "token", GITHUB_REPOSITORY: "owner/app", GITHUB_OUTPUT: outputs, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "", RUN: "5", FILM_PAUSE: "5", ...env });
      return { ...result, outputs: Object.fromEntries(readFileSync(outputs, "utf8").split("\n").filter(Boolean).map((line) => line.split(/=(.*)/s))) };
    },
    /** The steps of deploy-film.yml, one after the other. */
    async workflow(env) {
      const plan = await world.step(["plan", "target/deployed/good.json"]);
      const { films, version, before, served } = plan.outputs;
      const make = plan.status === 0 && served ? await world.step(["make"], env) : undefined;
      const publish = films ? await world.step(["publish"], { FILMS: films, VERSION: version, BEFORE: before, RUN_URL: "https://github.example/run/1" }) : undefined;
      return { plan, make, publish, isRed: [plan, make, publish].some((step) => step && step.status !== 0) };
    },
  };
  const server = createServer(({ url }, response) => {
    response.setHeader("date", NOW);
    const version = url === "/version.txt" && (world.versions.length > 1 ? world.versions.shift() : world.versions[0]);
    // A site of one page answers each address with that page.
    response.setHeader("content-type", version ? "text/plain" : "text/html");
    response.end(version || "<!doctype html><html lang=en><title>Shop</title><h1>Here</h1></html>");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  world.address = `http://127.0.0.1:${server.address().port}/`;
  world.setGithub({});
  return world;
}

const OWN = { event: "push", head_repository: { full_name: "owner/app" } };
const success = (commit, at = "2027-01-31T09:00:00Z") => ({ ...OWN, head_sha: commit, status: "completed", conclusion: "success", run_started_at: at });

test("the settings as laid name no film that goes with the examples", async () => {
  const manifest = readFileSync(new URL("../part.toml", import.meta.url), "utf8");
  const examples = [.../^examples = \[(.*)\]$/m.exec(manifest)[1].matchAll(/"films\/([\w-]+)\.js"/g)].map(([, name]) => name);
  assert.deepEqual(examples, ["contact"]);
  const { default: settings } = await import("../files/films/settings.js");
  assert.deepEqual(planOf({ names: ["welcome"], shows: settings.shows, changed: null }).films, []);
});

test("a deploy films the journeys whose pages changed, and a deploy that changes no page says so", async (t) => {
  const world = await newWorld(t);
  const first = world.commit({ "site/index.html": "one", "shop/list.html": "one" });
  const second = world.commit({ "site/index.html": "two" });
  const third = world.commit({ "infra/stack.mjs": "two", "shop/readme.txt": "text" });
  world.versions = [second];
  world.good({ version: second, before: first });
  const one = await world.workflow();
  assert.equal(one.isRed, false, one.plan.output + one.make?.output + one.publish?.output);
  assert.deepEqual(world.made().map(({ name }) => name), ["contact"]);

  world.versions = [third];
  world.good({ version: third, before: second });
  const two = await world.workflow();
  assert.equal(two.isRed, false);
  assert.match(two.plan.output, /This deploy changed no page that a film shows\. There is no film\./);
  assert.equal(two.publish, undefined);
  assert.equal(world.made().length, 1);

  // With no good version before, each page is new. With no record, the holding page serves.
  world.good({ version: third, before: null });
  assert.equal((await world.step(["plan", "target/deployed/good.json"])).outputs.films, "contact orders");
  const held = await world.step(["plan", "target/absent.json"]);
  assert.equal(held.status, 0);
  assert.match(held.output, /left no record, because the holding page serves/);
});

test("a film with no line in shows is never made by a deploy, and the run names it", () => {
  const names = ["contact", "orders"];
  const plan = planOf({ names, shows: { contact: ["site/**"] }, changed: ["site/a/b.css", "shop/list.html"] });
  assert.deepEqual(plan.films, ["contact"]);
  assert.match(plan.notes[0], /never makes these films, .* orders\./);
  assert.deepEqual(planOf({ names, changed: null }).films, []);
  assert.throws(() => planOf({ names, shows: { contcat: ["site/**"] }, changed: [] }), /names the film "contcat", and there is no films\/contcat\.js/);
  assert.throws(() => planOf({ names, shows: { contact: "site/**" }, changed: [] }), /must give "contact" a list/);
});

test("the commit and the time are those that the live address gives, and not those of the run", async (t) => {
  const world = await newWorld(t);
  const first = world.commit({ "site/index.html": "one" });
  const second = world.commit({ "site/index.html": "two" });
  const third = world.commit({ "site/index.html": "three" });
  world.good({ version: second, before: first });
  const record = () => JSON.parse(readFileSync(join(world.root, "target/film-proof/contact/contact.film.json"), "utf8"));

  // A newer version went live before the film of the second one started.
  world.versions = [third];
  await world.workflow();
  assert.deepEqual([record().commit, record().servedAt], [third, "2027-01-31T09:15:20.000Z"]);

  // With no version.txt, the newest deploy that succeeded serves, also after one that failed and went back. One at work is waited for.
  world.versions = [undefined];
  const failed = { ...OWN, head_sha: third, status: "completed", conclusion: "failure", run_started_at: "2027-01-31T10:00:00Z" };
  const busy = { ...failed, status: "in_progress", conclusion: null };
  world.setGithub({ runs: [[busy, success(second)], [failed, success(first, "2027-01-31T08:00:00Z"), success(second)]] });
  const back = await world.workflow();
  assert.equal(back.isRed, false, back.plan.output);
  assert.equal(record().commit, second);
});

test("a run of a fork with the branch main and the file deploy.yml says nothing of the live address", async (t) => {
  const world = await newWorld(t);
  const first = world.commit({ "site/index.html": "one" });
  const second = world.commit({ "site/index.html": "two" });
  world.good({ version: second, before: first });
  // The commit of the pull request is on main after the merge, and its run can start again later.
  const fork = { ...success(first, "2027-01-31T10:00:00Z"), event: "pull_request", head_repository: { full_name: "stranger/app" } };
  world.setGithub({ runs: [[fork, { ...fork, status: "in_progress", conclusion: null, head_repository: null }, success(second)]] });
  const { plan, isRed } = await world.workflow({ FILM_PAUSE: "1" });
  assert.equal(isRed, false, plan.output);
  assert.equal(plan.outputs.served, second);
});

test("a film that another version came into is thrown away", async (t) => {
  const world = await newWorld(t);
  const first = world.commit({ "site/index.html": "one" });
  const second = world.commit({ "site/index.html": "two" });
  world.good({ version: first, before: null });
  world.versions = [first, first, second];
  const { make, isRed } = await world.workflow();
  assert.equal(isRed, true);
  assert.match(make.output, /contact: another version went live while the film was made\. Start the workflow deploy-film again/);
  assert.equal(world.github().assets.length, 0);
});

test("a film is thrown away when a deploy went live and back while it was made", async (t) => {
  const world = await newWorld(t, { shows: { contact: ["site/**"] } });
  const first = world.commit({ "site/index.html": "one" });
  const second = world.commit({ "site/index.html": "two" });
  world.good({ version: first, before: null });
  const before = { ...success(first), id: 1, run_attempt: 1 };
  const bad = { ...success(second, "2027-01-31T09:16:00Z"), id: 2, run_attempt: 1 };
  // It waits in the queue when the film starts. It is at work when the film ends, and the film waits for its end.
  const queued = { ...bad, status: "pending", conclusion: null };
  world.setGithub({ runs: [[before], [queued, before], [{ ...bad, status: "in_progress", conclusion: null }, before], [{ ...bad, conclusion: "failure" }, before]] });
  const { make, isRed } = await world.workflow();
  assert.equal(isRed, true);
  assert.match(make.output, /contact: another version went live while the film was made/);
  assert.equal(world.github().assets.length, 0);
});

test("the films go to one pre-release, and a second run changes the one comment", async (t) => {
  const world = await newWorld(t);
  const first = world.commit({ "site/index.html": "one" });
  const middle = world.commit({ "NOTES.txt": "a deploy that GitHub dropped" });
  const second = world.commit({ "site/index.html": "two" });
  const person = { id: 7, pull: 12, user: { login: "person" }, body: "<!-- deploy-film -->\nMine" };
  world.setGithub({ pulls: { [second]: [{ number: 12, merged_at: "x" }, { number: 13, merged_at: null }], [middle]: [{ number: 11, merged_at: "x" }], [first]: [{ number: 10, merged_at: "x" }] }, comments: [person] });
  world.versions = [second];
  world.good({ version: second, before: first });
  for (let times = 0; times < 2; times += 1) {
    const { isRed, publish } = await world.workflow();
    assert.equal(isRed, false, publish.output);
  }
  const { release, assets, comments, calls } = world.github();
  assert.deepEqual([release.tag_name, release.prerelease, release.make_latest], ["films", true, "false"]);
  assert.ok(!("target_commitish" in release), "GitHub can refuse a commit whose workflows differ from main");
  assert.equal(calls.filter((call) => call === "api --method POST repos/owner/app/releases").length, 1);
  const name = `contact-${second.slice(0, 12)}`;
  assert.deepEqual(assets.map((asset) => asset.name).sort(), [`${name}.film.json`, `${name}.mp4`, `${name}.vtt`]);
  assert.deepEqual(comments.map(({ pull }) => pull).sort(), [11, 12, 12]);
  assert.equal(comments.find(({ id }) => id === 7).body, person.body);
  const { body } = comments.find(({ id, pull }) => pull === 12 && id !== 7);
  assert.ok(body.includes(`[How to contact](https://github.example/${name}.mp4), 17 s`), body);
  assert.ok(body.includes(`The address served ${second} at 2027-01-31 09:15 UTC.`), body);
});

test("a film that fails makes the run red, and the comment says it beside the films that are there", async (t) => {
  const world = await newWorld(t, { shows: { broken: ["site/**"], contact: ["site/**"] } });
  const version = world.commit({ "site/index.html": "one" });
  world.setGithub({ pulls: { [version]: [{ number: 12, merged_at: "x" }] } });
  world.versions = [version];
  world.good({ version, before: null });
  const { make, publish, isRed } = await world.workflow();
  assert.equal(isRed, true);
  assert.equal(make.status, 1);
  assert.equal(publish.status, 0, publish.output);
  const { comments, calls } = world.github();
  assert.match(comments[0].body, /`broken`: \*\*there is no film, because it failed\.\*\* \[The run\]\(https:\/\/github\.example\/run\/1\)/);
  assert.match(comments[0].body, /\[How to contact\]/);
  assert.ok(!calls.some((call) => call.startsWith("issue") || /\/issues$/.test(call)));

  // Nobody knows what the address serves: no film, and the comment still comes.
  world.versions = [undefined];
  world.setGithub({ runs: [[]] });
  const unknown = await world.workflow();
  assert.equal(unknown.plan.status, 1);
  assert.match(world.github().comments[0].body, /`contact`: \*\*there is no film/);
  assert.equal(world.github().comments.length, 1);
});

test("the steps of a film get the test user, and no right on GitHub", async (t) => {
  const world = await newWorld(t);
  const version = world.commit({ "site/index.html": "one" });
  world.versions = [version];
  world.good({ version, before: null });
  await world.workflow({ TEST_USER_PASSWORD: "of-the-test-user" });
  assert.deepEqual(world.made()[0], { name: "contact", token: null, password: "of-the-test-user", secrets: "TEST_USER_NAME TEST_USER_PASSWORD" });
});

test("a version that is no commit of main is not filmed, and a record with another shape is refused", async (t) => {
  const world = await newWorld(t);
  const version = world.commit({ "site/index.html": "one" });
  world.good({ version, before: null });
  world.versions = ["f".repeat(40)];
  const other = await world.workflow();
  assert.equal(other.plan.status, 1);
  assert.match(other.plan.output, /which is no commit of this branch/);
  assert.equal(other.make, undefined);
  world.good({ version: "main --upload-pack=x", before: null });
  assert.equal((await world.step(["plan", "target/deployed/good.json"])).status, 1);
});

test("a record of a run that is no deploy of main here is not filmed", async (t) => {
  const world = await newWorld(t);
  const version = world.commit({ "site/index.html": "one" });
  const other = world.commit({ "site/index.html": "two" });
  world.versions = [other];
  for (const source of [{ head_repository: { full_name: "stranger/app" } }, { head_repository: null }, { head_branch: "side" }, { event: "pull_request" }, { event: "pull_request_target" }, { head_sha: other }]) {
    world.good({ version, before: null }, source);
    const { plan, make, publish } = await world.workflow();
    assert.equal(plan.status, 1, JSON.stringify(source));
    assert.match(plan.output, /The run 5 is no deploy of main of this repository/);
    assert.deepEqual([make, publish], [undefined, undefined]);
  }
  assert.equal((await world.step(["plan", "target/deployed/good.json"], { RUN: "5/../6" })).status, 1);
  assert.deepEqual(world.made(), []);
});

test("the job that can write takes three files of a film, whatever the record of the film says", () => {
  const root = lay();
  const folder = join(root, "target/film-proof");
  const version = "a".repeat(40);
  const good = { name: "contact", title: "How to contact", commit: version, servedAt: "2027-01-31T09:15:20.000Z", durationMs: 17100, video: "contact.mp4", captions: "contact.vtt" };
  mkdirSync(join(folder, "contact"), { recursive: true });
  for (const file of ["contact.mp4", "contact.vtt"]) writeFileSync(join(folder, "contact", file), "film");
  // What a process of the job can read, such as /proc/self/environ with its token.
  writeFileSync(join(root, "private.txt"), "token");
  const run = (record) => {
    writeFileSync(join(folder, "contact/contact.film.json"), JSON.stringify(record));
    const sent = { files: [], comments: [] };
    const github = { release: () => ({ id: 1 }), assets: () => sent.files.map((file) => ({ name: file.split("/").at(-1), browser_download_url: "https://github.example/x", created_at: "2027-01-01T00:00:00Z" })), remove() {}, upload: (files) => sent.files.push(...files), pulls: () => [12], comment: (_pull, _mark, text) => sent.comments.push(text) };
    publish({ films: ["contact"], folder, commits: [version], version, runUrl: "https://github.example/run/1", github, say() {} });
    return sent;
  };
  const { files } = run({ ...good, video: "../../../private.txt", captions: "../../../private.txt" });
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")).filter((text) => text === "token"), []);
  for (const wrong of [{ commit: "../../../../x" }, { servedAt: "now" }, { durationMs: "1" }, { name: "orders" }, { title: 7 }]) assert.throws(() => run({ ...good, ...wrong }), /The record of the film contact is not right/, JSON.stringify(wrong));
  const { comments } = run({ ...good, title: "A](https://evil.example) @team\n# <img src=x>" });
  assert.doesNotMatch(comments[0], /\]\(https:\/\/evil|@team|\n#|<img/);
});

test("a comment goes to a pull request that was merged to main alone", async (t) => {
  const world = await newWorld(t);
  const version = world.commit({ "site/index.html": "one" });
  world.versions = [version];
  world.good({ version, before: null });
  // A later pull request can bring the same commit from main to another branch.
  world.setGithub({ pulls: { [version]: [{ number: 12, merged_at: "x", base: { ref: "main" } }, { number: 20, merged_at: "x", base: { ref: "release" } }] } });
  const { isRed, publish: last } = await world.workflow();
  assert.equal(isRed, false, last.output);
  assert.deepEqual(world.github().comments.map(({ pull }) => pull), [12]);
});

test("the oldest films go before the release is full", () => {
  const bot = { login: "github-actions[bot]" };
  const assets = Array.from({ length: 899 }, (_, index) => ({ id: index, name: `contact-${String(index).padStart(12, "0")}.mp4`, uploader: bot, created_at: new Date(index * 1000).toISOString() }));
  assert.deepEqual(tooOld(assets, 3).map(({ id }) => id), [1, 0]);
  assert.deepEqual(tooOld(assets.slice(0, 300), 3), []);
  // A file that a person put there stays, and counts.
  const mixed = assets.map((asset) => (asset.id === 0 ? { ...asset, name: "trailer.mp4" } : asset.id === 1 ? { ...asset, uploader: { login: "person" } } : asset));
  assert.deepEqual(tooOld(mixed, 3).map(({ id }) => id), [3, 2]);
});

test("a release films that a person made gets no film and loses no file", async (t) => {
  const world = await newWorld(t);
  const version = world.commit({ "site/index.html": "one" });
  world.versions = [version];
  world.good({ version, before: null });
  world.setGithub({ release: { id: 1, tag_name: "films", author: { login: "person" } }, assets: [{ id: 3, name: "trailer.mp4", uploader: { login: "person" }, created_at: "2020-01-01T00:00:00Z" }] });
  const { publish } = await world.workflow();
  assert.equal(publish.status, 1);
  assert.match(publish.output, /The release "films" is not one of this workflow/);
  assert.deepEqual(world.github().assets.map(({ name }) => name), ["trailer.mp4"]);
});

test("a real film of the live address holds its commit and its time", { skip: await whyNoFilm() }, async (t) => {
  const world = await newWorld(t, { standIn: false, shows: { contact: ["site/**"] } });
  journey(world.root, "contact", [["Open the page", 'await page.goto("./");']], { settings: { shows: { contact: ["site/**"] } } });
  const version = world.commit({});
  world.versions = [version];
  world.good({ version, before: null });
  const { isRed, make } = await world.workflow();
  assert.equal(isRed, false, make?.output);
  const record = JSON.parse(readFileSync(join(world.root, "target/film-proof/contact/contact.film.json"), "utf8"));
  assert.deepEqual([record.commit, record.servedAt, record.address], [version, "2027-01-31T09:15:20.000Z", world.address]);
  assert.ok(world.github().assets.find(({ name }) => name.endsWith(".mp4")).size > 5000);
});
