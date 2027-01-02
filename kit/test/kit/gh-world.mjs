// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A stand-in for gh, as a cloud session has it: REST answers from a table, and each call that uses GraphQL (gh pr, gh issue and
// gh api graphql) ends with HTTP 403. It is a program, so that the tests run bin/merge and bin/watch-ci as a person does.

import "./own-env.mjs";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const work = mkdtempSync(join(tmpdir(), "gh-world-"));
after(() => rmSync(work, { recursive: true, force: true }));

// The answers are files of one folder for each table, so that the stand-in needs no process of its own to read one: the first
// line is empty, or the error that gh prints, and the second one is the body. An answer for one query alone comes before that of
// its path. Each write goes to a log, and then lays the answers of `after`.
const GH = `#!/bin/bash
fail() { printf '%s\\n' "$2"; printf '%s\\n' "$1" >&2; exit 1; }
no() { fail "gh: $2 (HTTP $1)" "{\\"message\\":\\"$2\\"}"; }
[ "$1" = api ] || no 403 "GitHub GraphQL is not available: gh $1"
shift
method=GET jq= fields= input=null path=
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method=$2; shift ;;
    --jq) jq=$2; shift ;;
    --input) input=$(cat); shift ;;
    -f|-F) fields="$fields&$2"; shift ;;
    *) path=\${path:-$1} ;;
  esac
  shift
done
here='{owner}/{repo}'
path=\${path/"$here"/$GH_REPO}
path=\${path#repos/org/app/}
query=
case "$path" in *\\?*) query=\${path#*\\?}; path=\${path%%\\?*} ;; esac
query="$query$fields"
query=\${query#&}
# Each cycle of bin/watch-ci starts with this read. So the next table comes here, and a cycle has one table from its start to its end.
if [ "$path?$query" = "pulls?state=open&per_page=100&page=1" ] && [ -s "$FAKE_GH/cycles" ]; then
  { read -r table; cat > "$FAKE_GH/left"; } < "$FAKE_GH/cycles"
  mv "$FAKE_GH/left" "$FAKE_GH/cycles"
  printf '%s\\n' "$table" > "$FAKE_GH/now"
fi
read -r table < "$FAKE_GH/now"
answers="$FAKE_GH/$table"
if [ "$path" = graphql ]; then query=; method=GET; [ -f "$answers/graphql" ] || no 403 "GitHub GraphQL is not available"; fi
if [ "$method" != GET ]; then printf '{"method":"%s","path":"%s","input":%s}\\n' "$method" "$path" "$input" >> "$FAKE_GH/writes"; fi
key=$path
case "&$query" in *"&branch="*) branch="&$query"; branch=\${branch#*&branch=}; key="$key?branch=\${branch%%&*}" ;; esac
[ "$method" = GET ] || key="$method $key"
file="$answers/\${path//\\//%}?\${query//\\//%}"
[ -f "$file" ] || file="$answers/\${key//\\//%}"
[ -f "$file" ] || no 404 "Not Found"
{ IFS= read -r error; IFS= read -r body; } < "$file"
[ -z "$error" ] || fail "$error" "$body"
if [ "$method" != GET ] && [ -d "$answers/after" ]; then cp "$answers/after/"* "$answers/"; fi
if [ -n "$jq" ]; then jq -rc "$jq" <<< "$body"; else printf '%s\\n' "$body"; fi
`;

// Writes each answer of a table to its file.
function lay(folder, answers) {
  mkdirSync(folder, { recursive: true });
  for (const [key, answer] of Object.entries(answers)) {
    const text = answer.text ?? "no";
    writeFileSync(join(folder, key.replaceAll("/", "%")), answer.http ? `gh: ${text} (HTTP ${answer.http})\n${JSON.stringify({ message: text })}\n` : `\n${JSON.stringify(answer)}\n`);
  }
}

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
  writeFileSync(join(home, "programs/gh"), GH);
  chmodSync(join(home, "programs/gh"), 0o755);
  const gh = join(home, "gh");
  const env = { ...process.env, PATH: `${join(home, "programs")}${delimiter}${process.env.PATH}`, FAKE_GH: gh, GH_REPO: "org/app" };
  const linesOf = (name) => (existsSync(join(gh, name)) ? readFileSync(join(gh, name), "utf8").trim().split("\n") : []);
  let tables = 0;
  function table(rest, { after, graphql } = {}) {
    const name = `table-${++tables}`;
    lay(join(gh, name), { ...ready(), ...rest, ...(graphql && { graphql: { data: graphql } }) });
    if (after) lay(join(gh, name, "after"), after);
    return name;
  }
  return {
    home,
    // Not while a program runs: it would read a part of the old table and a part of the new one.
    set(rest, more) {
      writeFileSync(join(gh, "now"), `${table(rest, more)}\n`);
    },
    // The answers of each cycle of bin/watch-ci. Those of the last one stay.
    setCycles(...cycles) {
      writeFileSync(join(gh, "cycles"), cycles.map((rest) => `${table(rest)}\n`).join(""));
    },
    writes: () => linesOf("writes").map((line) => JSON.parse(line)),
    env,
    // The same as run, for cases side by side.
    start(program, ...args) {
      const child = spawn(join(home, "bin", program), args, { cwd: home, env });
      let [stdout, stderr] = ["", ""];
      child.stdout.on("data", (data) => (stdout += data));
      child.stderr.on("data", (data) => (stderr += data));
      return new Promise((done, fail) => child.on("error", fail).on("close", (status) => done({ status, stdout, text: `${stdout}${stderr}` })));
    },
    run(program, ...args) {
      const { status, stdout, stderr } = spawnSync(join(home, "bin", program), args, { cwd: home, env, encoding: "utf8" });
      return { status, stdout, text: `${stdout}${stderr}` };
    },
  };
}
