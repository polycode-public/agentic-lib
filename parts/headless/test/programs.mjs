// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Stand-ins for `gh api`, `claude` and `timeout`: programs.mjs gh|claude <words>. GitHub is one JSON file, WORLD. A call that they do not
// know fails, so a new call of a program shows in the tests. claude does what WORLD.claude says and costs nothing.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";

const [program, ...words] = process.argv.slice(2);
const file = process.env.WORLD;
const option = (name) => words[words.indexOf(name) + 1];
const end = (text, status = 1) => {
  console.error(text);
  process.exit(status);
};
const load = () => JSON.parse(readFileSync(file, "utf8"));
// By a new name, so that no reader sees half of it.
const save = (world) => {
  writeFileSync(`${file}.new`, JSON.stringify(world));
  renameSync(`${file}.new`, file);
};
const shaOf = (text) => createHash("sha1").update(text).digest("hex");

// Several programs of a test run at the same time. A folder is the lock of one call.
for (;;) {
  try {
    mkdirSync(`${file}.lock`);
    break;
  } catch {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
  }
}
process.on("exit", () => rmdirSync(`${file}.lock`));

if (program === "claude") {
  const world = load();
  const prompt = readFileSync(0, "utf8");
  world.asked.push({ words, prompt, env: Object.keys(process.env).filter((name) => process.env[name] !== "") });
  save(world);
  const { write = {}, result, status = 0 } = world.claude;
  for (const [name, text] of Object.entries(write)) writeFileSync(name, text);
  if (result) console.log(JSON.stringify(result));
  process.exit(status);
}

const world = load();
const method = option("--method");
const url = new URL(words.find((word) => word.startsWith("repos/")), "https://x/");
const path = url.pathname.replace(/^\/repos\/owner\/app\/?/, "");
const body = method === "GET" ? null : JSON.parse(readFileSync(0, "utf8") || "{}");
const actor = { login: process.env.GITHUB_ACTIONS === "true" ? "github-actions[bot]" : "owner" };
const missing = () => {
  console.log(JSON.stringify({ message: "Not Found", status: "404" }));
  end("gh: Not Found (HTTP 404)");
};
if (method !== "GET") world.writes.push(`${method} ${path}`);
const moved = (type) => {
  const before = world.head;
  world.head = shaOf(`${before}${world.activity.length}`);
  world.activity.unshift({ before, after: world.head, actor, activity_type: type });
};
const month = path.match(/^contents\/(\d{4}-\d\d\.jsonl)$/)?.[1];
const routes = [
  [/^GET $/, () => ({ owner: { id: world.owner ?? 7 } })],
  [/^GET collaborators\/.+\/permission$/, () => ({ permission: world.people[decodeURIComponent(path.split("/")[1])] ?? "read" })],
  [/^GET contents\/.+$/, () => (world.files?.[month] === undefined ? missing() : { encoding: "base64", sha: shaOf(world.files[month]), content: Buffer.from(world.files[month]).toString("base64") })],
  [/^PUT contents\/.+$/, () => {
    if (!world.files) missing();
    const now = world.files[month];
    if (now !== undefined && body.sha !== shaOf(now)) end("gh: does not match (HTTP 409)");
    world.files[month] = Buffer.from(body.content, "base64").toString("utf8");
    moved("push");
    return {};
  }],
  // Each push has a number of its own, also two to one commit.
  [/^GET activity$/, () => world.activity.slice(0, 100).map((entry, index) => ({ id: world.activity.length - index, ...entry }))],
  [/^GET pulls$/, () => world.pulls],
  [/^POST pulls$/, () => (world.noPulls ? end("gh: GitHub Actions is not permitted to create or approve pull requests (HTTP 403)") : world.pulls.push({ ...body, user: actor, html_url: "https://github.test/pull/9" }) && { html_url: "https://github.test/pull/9" })],
  [/^POST issues\/\d+\/comments$/, () => (world.noComments ? end("gh: Unable to create comment because issue is locked (HTTP 403)") : 1) && world.comments.push({ issue: path.split("/")[1], ...body }) && {}],
  [/^GET actions\/secrets\/ANTHROPIC_API_KEY$/, () => (world.secret ? {} : missing())],
  [/^GET actions\/(organization-)?variables$/, () => ({ variables: Object.entries(path.includes("organization") ? world.shared : world.variables).map(([name, value]) => ({ name, value })).slice((url.searchParams.get("page") - 1) * 30, url.searchParams.get("page") * 30) })],
  [/^GET actions\/variables\/\w+$/, () => (path.split("/")[2] in world.variables ? {} : missing())],
  [/^(POST|PATCH) actions\/variables(\/\w+)?$/, () => ((world.variables[body.name] = body.value), {})],
  [/^GET actions\/workflows\/headless.yml\/runs$/, () => ({ workflow_runs: world.runs.filter(({ status }) => status === url.searchParams.get("status")) })],
  [/^POST actions\/runs\/\d+\/cancel$/, () => ({})],
  [/^GET git\/ref\/heads\/headless-ledger$/, () => (world.files ? {} : missing())],
  [/^POST git\/(trees|commits)$/, () => ({ sha: "made" })],
  [/^POST git\/refs$/, () => {
    world.files = {};
    world.activity.unshift({ before: "0", after: body.sha, actor, activity_type: "branch_creation" });
    return {};
  }],
];
const route = routes.find(([shape]) => shape.test(`${method} ${path}`));
if (!route) end(`the test world does not know: ${method} ${path}`);
const answer = route[1]();
save(world);
console.log(JSON.stringify(answer));
