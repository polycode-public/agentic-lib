// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A stand-in for gh, as a cloud session has it: REST answers from a table, and each call that uses GraphQL (gh pr, gh issue and
// gh api graphql) ends with HTTP 403. It is a program, so that the tests run bin/merge and bin/watch-ci as a person does.

import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const work = mkdtempSync(join(tmpdir(), "gh-world-"));
after(() => rmSync(work, { recursive: true, force: true }));

// `table.rest` holds the answers by path after repos/org/app/, with the query where it matters. An answer with `http` is an
// error. Each write goes to the log, and `table.after` then takes the place of answers.
const GH = `
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const file = process.env.FAKE_GH;
const table = JSON.parse(readFileSync(file, "utf8"));
const fail = (code, text) => { console.log(JSON.stringify({ message: text })); console.error("gh: " + text + " (HTTP " + code + ")"); process.exit(1); };
const [verb, ...args] = process.argv.slice(2);
if (verb !== "api") fail(403, "GitHub GraphQL is not available: gh " + verb);
const take = (name) => { const at = args.indexOf(name); return at < 0 ? null : args.splice(at, 2)[1]; };
const method = take("-X") ?? "GET";
const jq = take("--jq");
const hasInput = take("--input") !== null;
const fields = [];
for (let field; (field = take("-f") ?? take("-F")) !== null; ) fields.push(field);
const input = hasInput ? JSON.parse(readFileSync(0, "utf8")) : null;
if (args[0] === "graphql") {
  if (!table.graphql) fail(403, "GitHub GraphQL is not available");
  console.log(JSON.stringify({ data: table.graphql }));
  process.exit(0);
}
const [path, query = ""] = args[0].replace("{owner}/{repo}", process.env.GH_REPO ?? "").replace("repos/org/app/", "").split("?");
const asked = new URLSearchParams([query, ...fields].filter(Boolean).join("&"));
if (method !== "GET") appendFileSync(file + ".log", JSON.stringify({ method, path, input }) + "\\n");
const branch = asked.get("branch");
const key = [method === "GET" ? "" : method + " ", path, branch ? "?branch=" + branch : ""].join("");
// An answer for one query alone comes before that of its path.
const answer = table.rest[path + "?" + asked] ?? table.rest[key];
if (answer === undefined) fail(404, "Not Found");
if (answer.http) fail(answer.http, answer.text ?? "no");
if (method !== "GET" && table.after) writeFileSync(file, JSON.stringify({ ...table, rest: { ...table.rest, ...table.after } }));
const text = JSON.stringify(answer);
if (!jq) console.log(text);
else { const { status, stdout, stderr } = spawnSync("jq", ["-rc", jq], { input: text, encoding: "utf8" }); process.stdout.write(stdout); process.stderr.write(stderr); process.exitCode = status; }
`;

export const HEAD = "a".repeat(40);
export const RUN = { id: 1, workflow_id: 11, name: "the run of one change", event: "pull_request", status: "completed", conclusion: "success", head_sha: HEAD, head_branch: "claude/a" };

// A pull request with every gate at pass.
export const ready = () => ({
  "pulls?state=open": [],
  "pulls": [{ number: 7, draft: false, head: { ref: "claude/a", sha: HEAD } }],
  "pulls/7": { number: 7, state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", html_url: "https://example.com/7", base: { ref: "main" }, head: { ref: "claude/a", sha: HEAD, repo: { full_name: "org/app" } } },
  "pulls/7/commits": [{ sha: HEAD }],
  "pulls/7/reviews": [],
  "pulls/7/comments": [],
  "git/ref/heads/claude/a": { object: { sha: HEAD } },
  "actions/runs": { workflow_runs: [RUN] },
  "actions/runs?branch=main": { workflow_runs: [] },
  "actions/runs?branch=claude/a": { workflow_runs: [RUN] },
  "actions/workflows": { workflows: [{ id: 11, name: "test" }] },
  "commits/main": { sha: "c".repeat(40), commit: { committer: { date: "2027-01-01T00:00:00Z" } } },
  "branches/main": { protection: { enabled: false, required_status_checks: { enforcement_level: "off", contexts: [], checks: [] } } },
  "rules/branches/main": [],
  [`commits/${HEAD}/check-runs`]: { check_runs: [] },
  [`commits/${HEAD}/status`]: { statuses: [] },
});

export function makeGhWorld({ own = "" } = {}) {
  const home = mkdtempSync(join(work, "one-"));
  for (const path of ["bin", "lib"]) cpSync(join(HERE, path), join(home, path), { recursive: true });
  writeFileSync(join(home, "repositories.toml"), `[supervisor]\nfolder = "app"\ngithub = "org/app"\n${own}`);
  mkdirSync(join(home, "programs"));
  writeFileSync(join(home, "programs/gh.mjs"), GH);
  writeFileSync(join(home, "programs/gh"), `#!/bin/sh\nexec "${process.execPath}" "${join(home, "programs/gh.mjs")}" "$@"\n`);
  chmodSync(join(home, "programs/gh"), 0o755);
  const file = join(home, "gh.json");
  const env = { ...process.env, PATH: `${join(home, "programs")}${delimiter}${process.env.PATH}`, FAKE_GH: file, GH_REPO: "org/app" };
  return {
    home,
    set: (rest, more = {}) => writeFileSync(file, JSON.stringify({ rest: { ...ready(), ...rest }, ...more })),
    writes: () => (existsSync(`${file}.log`) ? readFileSync(`${file}.log`, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    env,
    run(program, ...args) {
      const { status, stdout, stderr } = spawnSync(join(home, "bin", program), args, { cwd: home, env, encoding: "utf8" });
      return { status, stdout, text: `${stdout}${stderr}` };
    },
  };
}
