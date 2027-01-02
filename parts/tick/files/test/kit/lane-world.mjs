// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A world for the tests of a wave set in the cloud: two repositories as clones of bare origins, and a `gh` that is a
// program and answers from a file. With `alone` there is one repository, which is the factory and the product. Its tests are in files of their own, because node runs files side by side.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { after } from "node:test";
import { HERE } from "../../lib/repositories.mjs";
import { ALLOWED } from "../../lib/state/commands.mjs";

const work = mkdtempSync(join(tmpdir(), "lanes-test-"));
after(() => rmSync(work, { recursive: true, force: true }));
const PLAIN = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Writer", GIT_AUTHOR_EMAIL: "w@example.com", GIT_COMMITTER_NAME: "Writer", GIT_COMMITTER_EMAIL: "w@example.com" };

export function sh(folder, ...args) {
  const { status, stdout, stderr } = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", env: PLAIN });
  assert.equal(status, 0, `git ${args.join(" ")}: ${stderr}`);
  return stdout.trim();
}
function put(folder, path, text) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
}
export const brief = (task, { base = "main", repository = "shop" } = {}) => `task: ${task}\nrepository: ${repository}\nbase: ${base}\nbrief: change the file of ${task}.\ngates: npm test\nreport: the last commit body\n`;
export const documentOf = (briefs, { merge = "Merge in the cloud: shop\n", status = "defined.", table = "" } = {}) => `# WAVE SET: heron\n\n## Status\n\n${status}\n\n${merge}\n## Waves\n\n### shop\n\n**W1**\n\n${table}\n## Briefs\n\n${briefs.map((text) => `\`\`\`\n${text}\`\`\`\n`).join("\n")}`;

// Answers the calls of `gh api` from gh.json. The merge is a real one, on the origin of the product.
const GH = `#!${process.execPath}
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const file = process.env.FAKE_GH;
const hub = JSON.parse(readFileSync(file, "utf8"));
const git = (...args) => execFileSync("git", ["-C", hub.shop, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }).trim();
const args = process.argv.slice(3);
const method = args[0] === "-X" ? args.splice(0, 2)[1] : "GET";
const [path, query = ""] = args[0].split("?");
const body = method === "GET" ? null : JSON.parse(readFileSync(0, "utf8"));
const say = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value));
if (path.endsWith("/activity")) say(hub.pushes.map((push) => JSON.stringify(push)).join("\\n"));
else if (path.endsWith("/commits/main")) say({ sha: git("rev-parse", "main"), commit: { committer: { date: "2027-01-01T00:00:00Z" } } });
else if (/factory\\/commits\\/\\w+$/.test(path)) say(args.join(" ").includes("verified") ? { committer: hub.committer, verified: true } : hub.author);
else if (path.endsWith("/pulls") && method === "POST") { hub.pull = { number: 7, state: "open", merged: false, merged_at: null, draft: false, mergeable: true, mergeable_state: "clean", html_url: "https://example.com/7", ref: body.head, base: { ref: body.base }, title: body.title }; hub.opened = (hub.opened ?? 0) + 1; say(hub.pull); }
else if (path.endsWith("/pulls")) say(hub.pull && query.endsWith(":" + hub.pull.ref) ? [hub.pull] : []);
else if (path.endsWith("/merge")) { const tree = git("merge-tree", "--write-tree", "main", body.sha); const sha = git("-c", "user.name=G", "-c", "user.email=g@example.com", "commit-tree", tree, "-p", "main", "-p", body.sha, "-m", "Merge"); git("update-ref", "refs/heads/main", sha); if (hub.deletesBranch) git("update-ref", "-d", "refs/heads/" + hub.pull.ref); Object.assign(hub.pull, { state: "closed", merged: true, merged_at: "now", mergedHead: body.sha }); say({ sha }); }
else if (/\\/pulls\\/7$/.test(path)) say({ ...hub.pull, head: { sha: hub.pull.mergedHead ?? git("rev-parse", hub.pull.ref) } });
else if (path.includes("/compare/")) say({ ahead_by: Number(git("rev-list", "--count", "main.." + path.split("...")[1])) });
else if (path.endsWith("/ccr/review_threads")) say({ threads: hub.threads });
else if (path.endsWith("/reviews")) say(hub.reviews);
else if (path.endsWith("/comments")) say(hub.comments);
else if (path.endsWith("/actions/runs")) say({ workflow_runs: query.includes("branch=main") ? [] : hub.runs.map((run) => ({ head_branch: hub.pull?.ref, ...run })) });
else if (path.includes("/rules/")) say([]);
else if (path.endsWith("/branches/main")) say({ protection: { enabled: false } });
else if (path.endsWith("/check-runs")) say({ check_runs: [] });
else { console.error("no answer for " + path); process.exit(1); }
// The gates read side by side, and a read during a write would find half a file.
if (body) writeFileSync(file, JSON.stringify(hub));
`;
export const PASSED = { workflow_id: 1, id: 1, name: "test", event: "pull_request", status: "completed", conclusion: "success" };

let worlds = 0;
export function makeWorld(text, { alone = false } = {}) {
  const home = join(work, String(++worlds));
  const originOf = (name) => join(home, "org", `${name}.git`);
  const [factory, shop = factory] = (alone ? ["factory"] : ["factory", "shop"]).map((name) => {
    mkdirSync(originOf(name), { recursive: true });
    sh(originOf(name), "init", "-q", "--bare", "-b", "main");
    sh(home, "clone", "-q", originOf(name), name);
    sh(join(home, name), "checkout", "-q", "-B", "main");
    return join(home, name);
  });
  for (const part of ["bin", "lib", ".claude/hooks"]) cpSync(join(HERE, part), join(factory, part), { recursive: true });
  put(factory, "repositories.toml", '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\ndirect_to_main = ' + (alone ? '"docs"\n' : '"all"\n\n[shop]\nfolder = "shop"\ngithub = "org/shop"\ndirect_to_main = "docs"\n'));
  put(factory, ALLOWED, JSON.stringify({ people: ["olive"], skills: { run: [], ask: {} } }));
  put(factory, "NEXT.md", "## In flight\n");
  put(factory, "WAVE_SET_HERON.md", text);
  put(shop, "a.txt", "a\n");
  put(shop, "b.txt", "b\n");
  const file = join(home, "gh.json");
  const hub = { shop: originOf(basename(shop)), author: "olive", committer: "web-flow", pushes: [], pull: null, reviews: [], comments: [], threads: [], runs: [PASSED] };
  put(home, "programs/gh.mjs", GH);
  put(home, "programs/gh", `#!/bin/sh\nexec "${process.execPath}" "${join(home, "programs/gh.mjs")}" "$@"\n`);
  chmodSync(join(home, "programs/gh"), 0o755);
  const world = { home, factory, shop, origins: { factory: originOf("factory"), shop: originOf(basename(shop)) } };
  world.hub = () => JSON.parse(readFileSync(file, "utf8"));
  world.setHub = (values) => writeFileSync(file, JSON.stringify({ ...(existsSync(file) ? world.hub() : hub), ...values }));
  world.setHub({});
  world.push = (folder, message, files = {}) => {
    const before = sh(folder, "rev-parse", "--verify", "-q", "HEAD^{commit}");
    for (const [path, value] of Object.entries(files)) put(folder, path, value);
    sh(folder, "add", "-A");
    sh(folder, "commit", "-q", "-m", message);
    sh(folder, "push", "-q", "origin", "HEAD");
    return { before, after: sh(folder, "rev-parse", "HEAD") };
  };
  for (const folder of new Set([factory, shop])) {
    sh(folder, "add", "-A");
    sh(folder, "commit", "-q", "-m", "The first");
    sh(folder, "push", "-q", "origin", "main");
  }
  // A person's command on main, and the record that a tick took it.
  let count = 0;
  world.command = (value, { by = "olive", take = true } = {}) => {
    const id = `20270105T12000${count++}Z-aaaa`;
    sh(factory, "pull", "-q", "--ff-only", "origin", "main");
    const pushed = world.push(factory, "A command", { [`commands/${id}.json`]: JSON.stringify(value) });
    world.setHub({ pushes: [...world.hub().pushes, { ...pushed, type: "push", login: by, at: `2027-01-05T12:00:0${count}Z` }] });
    if (take) for (const state of ["started", "done"]) assert.equal(world.run("tick", "result", id, state).status, 0);
    return id;
  };
  world.run = (program, ...args) => {
    const env = { ...PLAIN, PATH: `${join(home, "programs")}${delimiter}${process.env.PATH}`, FAKE_GH: file, GIT_AUTHOR_NAME: "Claude", GIT_AUTHOR_EMAIL: "claude@example.com", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_tick" };
    const { status, stdout, stderr } = spawnSync(join(factory, "bin", program), args, { cwd: factory, encoding: "utf8", env });
    return { status, text: `${stdout}${stderr}` };
  };
  world.lane = (verb, ...args) => world.run("lane", verb, ...args, ...(["start", "claim", "land"].includes(verb) ? ["--model", "claude-haiku-5-5"] : []));
  world.answer = (task, files, status = "done") => {
    sh(shop, "switch", "-q", `claude/heron-${task}`);
    return world.push(shop, `${task} is built\n\n[skip ci]\n\nCollab-Status: ${status}`, files);
  };
  return world;
}

export const START = { command: "start-set", set: "heron" };

// A set whose one lane has landed and whose pull request is open.
export function openedWorld(text = documentOf([brief("AB1")]), command = {}) {
  const world = makeWorld(text);
  assert.equal(world.run("tick", "lock").status, 0);
  world.command(START, command);
  world.lane("start", "heron", "AB1");
  world.lane("claim");
  world.answer("ab1", { "a.txt": "A\n" });
  world.lane("land", "heron", "shop", "--why", "AB1: a capital");
  world.lane("open", "heron", "shop");
  return world;
}
export const refusesToMerge = (world, expected) => {
  const main = sh(world.origins.shop, "rev-parse", "main");
  const { status, text } = world.lane("merge", "heron", "shop");
  assert.equal(status, 3, text);
  assert.match(text, expected);
  assert.equal(sh(world.origins.shop, "rev-parse", "main"), main);
};
