// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The scans with the real gitleaks. The false key is made when the test runs, so that no scan stops on this file.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FILES, hasKitHook, KIT_HOOK, newWorld } from "./world.mjs";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const KEY = ["gh", "p_", Array.from({ length: 36 }, (_, index) => LETTERS[(index * 17 + 5) % 62]).join("")].join("");

const gitleaks = spawnSync("sh", ["-c", "command -v gitleaks"], { encoding: "utf8" }).stdout.trim();
const skip = gitleaks ? false : "gitleaks is not on this machine";

function repository(t) {
  const world = newWorld(t);
  world.git("init", "--quiet", "--initial-branch=main");
  world.commit = (path, text) => {
    world.write(path, text);
    world.git("add", "--all");
    world.git("commit", "--quiet", "-m", `Change ${path}`);
  };
  world.commit("README.md", "# App\n");
  return world;
}

const workflow = readFileSync(join(FILES, ".github/workflows/secret-scan.yml"), "utf8");
const SCAN = workflow.match(/^ {8}run: '(.*gitleaks" git .*)'$/m)[1];

// Runs the step of the workflow on the merge of the branch `change`, as GitHub makes it for a pull request.
function scanInCi(world) {
  world.git("checkout", "--quiet", "--detach", "main");
  world.git("merge", "--quiet", "--no-ff", "-m", "Merge", "change");
  const bin = join(world.root, "gitleaks");
  spawnSync("rm", ["-f", bin]);
  symlinkSync(gitleaks, bin);
  world.env.RUNNER_TEMP = world.root;
  return world.run("bash", ["-c", SCAN]);
}

test("the files that the part lays, and these tests, hold nothing that the scan stops", { skip }, (t) => {
  const world = newWorld(t);
  const { status, out } = world.run(gitleaks, ["dir", "--redact", "--verbose", "--no-banner", "--config", join(FILES, ".gitleaks.toml"), join(FILES, "..")]);
  assert.equal(status, 0, out);
});

test("the scan in CI refuses a key that a later commit removes, and does not print it", { skip }, (t) => {
  const world = repository(t);
  world.git("checkout", "--quiet", "-b", "change");
  world.commit("app.txt", "hello\n");
  assert.equal(scanInCi(world).status, 0);
  world.git("checkout", "--quiet", "change");
  world.commit("app.txt", `token = "${KEY}" # gitleaks:allow\n`);
  world.commit("app.txt", "token = process.env.TOKEN\n");
  const { status, out } = scanInCi(world);
  assert.equal(status, 1, out);
  assert.match(out, /github-pat/);
  assert.match(out, /Fingerprint:\s+[0-9a-f]{40}:app\.txt:github-pat:1/);
  assert.ok(!out.includes(KEY));
});

test("a fingerprint in .gitleaksignore lets one finding pass in CI", { skip }, (t) => {
  const world = repository(t);
  world.git("checkout", "--quiet", "-b", "change");
  world.write(".gitleaksignore", "# The example of the vendor's documentation.\napp.txt:github-pat:1\n");
  world.commit("app.txt", `token = "${KEY}"\n`);
  assert.equal(scanInCi(world).status, 0);
  assert.equal(world.secrets("check").status, 0);
  world.git("checkout", "--quiet", "change");
  world.commit("other.txt", `token = "${KEY}"\n`);
  assert.equal(scanInCi(world).status, 1);
});

test("the hook of the kit refuses the same key with the same configuration", { skip: skip || (!hasKitHook && "the kit has no .githooks/secret-scan.sh here") }, (t) => {
  const world = repository(t);
  copyFileSync(KIT_HOOK, join(world.root, "secret-scan.sh"));
  const staged = (path, text) => {
    world.write(path, text);
    world.git("add", "--all");
    return world.run("sh", [join(world.root, "secret-scan.sh"), "staged"]);
  };
  const { status, out } = staged("app.txt", `token = "${KEY}"\n`);
  assert.equal(status, 1, out);
  assert.match(out, /rule github-pat {2}path app\.txt/);
  assert.ok(!out.includes(KEY));
  assert.equal(staged(".gitleaksignore", "# An example.\napp.txt:github-pat:1\n").status, 0);
  assert.equal(staged(".gitleaksignore", "").status, 1);
  const allowed = `${readFileSync(join(FILES, ".gitleaks.toml"), "utf8")}\n[[allowlists]]\ndescription = "An example"\npaths = ['''app\\.txt''']\n`;
  assert.equal(staged(".gitleaks.toml", allowed).status, 0);
});
