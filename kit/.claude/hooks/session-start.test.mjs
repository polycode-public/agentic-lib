// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Run: node --test .claude/hooks/session-start.test.mjs

import "../../test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HOOK = ".claude/hooks/session-start.mjs";
const LIBRARY = "lib/intent/intent.mjs";
const folder = mkdtempSync(join(tmpdir(), "session-start-"));
after(() => rmSync(folder, { recursive: true, force: true }));
for (const path of [HOOK, LIBRARY, "lib/repositories.mjs", "lib/state/board.mjs"]) cpSync(join(ROOT, path), join(folder, path));

const write = (name, text) => writeFileSync(join(folder, name), text);
function runHook({ env = {}, source = "startup" } = {}) {
  const local = { ...process.env };
  for (const name of ["GITHUB_ACTIONS", "CLAUDE_ENV_FILE"]) delete local[name];
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, HOOK)], { input: JSON.stringify({ hook_event_name: "SessionStart", source }), encoding: "utf8", cwd: tmpdir(), env: { ...local, ...env } });
  assert.deepEqual([status, stderr], [0, ""]);
  return stdout ? JSON.parse(stdout).hookSpecificOutput : null;
}

test("offers /build-intent while INTENT.md is the template's", () => {
  write("INTENT.md", "# Intent\n\nNothing is written here yet. Replace this line.\n");
  const { hookEventName, additionalContext } = runHook();
  assert.equal(hookEventName, "SessionStart");
  assert.match(additionalContext, /new factory.*\/build-intent/);
});

test("names the other repository whose facts are here, as in a copy of a template", () => {
  const git = (...args) => assert.equal(spawnSync("git", ["-C", folder, ...args]).status, 0);
  const facts = (github) => write("repositories.toml", `[supervisor]\nfolder = "x"\ngithub = "${github}"\n`);
  facts("maker/template");
  assert.doesNotMatch(runHook().additionalContext, /facts of/, "with no remote");
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/person/shop.git");
  assert.match(runHook().additionalContext, /new factory.*facts of maker\/template, and this repository is person\/shop/);
  facts("Person/shop");
  assert.doesNotMatch(runHook().additionalContext, /facts of/);
  write("repositories.toml", "not toml");
  assert.match(runHook().additionalContext, /new factory/);
});

test("says that a written intent is not planned", () => {
  write("INTENT.md", "# Intent\n\nA page with the hours.\n");
  assert.match(runHook().additionalContext, /nothing is planned.*\/build-intent/);
});

test("says nothing in a run of GitHub Actions", () => {
  assert.equal(runHook({ env: { GITHUB_ACTIONS: "true" } }), null);
});

test("says nothing when there is a plan, or no INTENT.md", () => {
  write("PLAN_X.md", "# PLAN: x\n");
  assert.equal(runHook(), null);
  rmSync(join(folder, "PLAN_X.md"));
  rmSync(join(folder, "INTENT.md"));
  assert.equal(runHook(), null);
});

test("puts the Node of .nvmrc first on PATH, when an older one is first and it is on the machine", () => {
  // No machine of a test has a Node 999, so each Node is older than that.
  const machine = mkdtempSync(join(tmpdir(), "machine-"));
  after(() => rmSync(machine, { recursive: true, force: true }));
  const text = readFileSync(join(ROOT, HOOK), "utf8");
  assert.ok(text.includes("`/opt/node${wanted}/bin`"));
  write(HOOK, text.replace("`/opt/node${wanted}/bin`", `\`${machine}/node\${wanted}/bin\``));
  const file = join(machine, "env");
  const linesAfter = (source) => {
    rmSync(file, { force: true });
    runHook({ source, env: { CLAUDE_ENV_FILE: file } });
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  write(".nvmrc", "v999\n");
  assert.equal(linesAfter("startup"), "", "it is not on the machine");
  mkdirSync(join(machine, "node999/bin"), { recursive: true });
  writeFileSync(join(machine, "node999/bin/node"), "");
  for (const source of ["startup", "resume", "compact"]) assert.equal(linesAfter(source), `export PATH="${machine}/node999/bin:$PATH"\n`, source);
  write(".nvmrc", "1\n");
  assert.equal(linesAfter("startup"), "", "a later one is first");
  rmSync(join(folder, ".nvmrc"));
  assert.equal(linesAfter("startup"), "");
  write(HOOK, text);
});

test("makes its offer at a new session, and not after a compaction", () => {
  write("INTENT.md", "# Intent\n\nA page with the hours.\n");
  for (const source of ["startup", "clear"]) assert.ok(runHook({ source }), source);
  for (const source of ["resume", "compact"]) assert.equal(runHook({ source }), null, source);
});

test("says nothing, and fails no session, when a file of the kit is gone", () => {
  write("INTENT.md", "# Intent\n");
  rmSync(join(folder, LIBRARY));
  assert.equal(runHook(), null);
});
