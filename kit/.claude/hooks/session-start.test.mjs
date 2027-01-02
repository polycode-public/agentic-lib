// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Run: node --test .claude/hooks/session-start.test.mjs

import "../../test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HOOK = ".claude/hooks/session-start.mjs";
const LIBRARY = "lib/intent/intent.mjs";
const folder = mkdtempSync(join(tmpdir(), "session-start-"));
after(() => rmSync(folder, { recursive: true, force: true }));
for (const path of [HOOK, LIBRARY, "lib/repositories.mjs"]) cpSync(join(ROOT, path), join(folder, path));

const write = (name, text) => writeFileSync(join(folder, name), text);
function runHook({ env = {} } = {}) {
  const local = { ...process.env };
  delete local.GITHUB_ACTIONS;
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, HOOK)], { input: '{"hook_event_name":"SessionStart","source":"startup"}', encoding: "utf8", cwd: tmpdir(), env: { ...local, ...env } });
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

test("says nothing, and fails no session, when a file of the kit is gone", () => {
  write("INTENT.md", "# Intent\n");
  rmSync(join(folder, LIBRARY));
  assert.equal(runHook(), null);
});
