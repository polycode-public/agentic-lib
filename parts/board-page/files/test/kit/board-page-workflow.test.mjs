// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The workflow board-page.yml: its fetch, run as it stands in the file against a small repository, its deploy, the files that renew the
// page, and the two checks that the page stays private.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { ALLOWED } from "../../lib/state/commands.mjs";

const work = mkdtempSync(join(tmpdir(), "board-page-"));
after(() => rmSync(work, { recursive: true, force: true }));

const workflow = readFileSync(new URL("../../.github/workflows/board-page.yml", import.meta.url), "utf8");
const fetch = workflow.match(/^ +run: (git -C factory .* fetch .*)$/m)[1];
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();

it("the fetch of the tick's records passes with no tick branch, and takes one that exists", () => {
  const origin = join(work, "origin");
  git("init", "-q", "-b", "main", origin);
  git("-C", origin, "commit", "-q", "--allow-empty", "-m", "one");
  git("clone", "-q", "--depth=1", `file://${origin}`, join(work, "factory"));
  const run = () => execFileSync("bash", ["-e", "-c", fetch], { cwd: work });
  const ticks = () => git("-C", join(work, "factory"), "for-each-ref", "--format=%(refname)", "refs/remotes/origin/tick*");

  run();
  assert.equal(ticks(), "");
  git("-C", origin, "branch", "tick");
  run();
  assert.equal(ticks(), "refs/remotes/origin/tick");
});

it("a change of the list of people and commands renews the page", () => {
  assert.ok(workflow.includes(`      - '${ALLOWED}'\n`), ALLOWED);
});

it("nothing is published unless the site is private", () => {
  assert.match(workflow, /gh api "repos\/\$GITHUB_REPOSITORY\/pages" --jq \.public\)" = false/);
  const program = readFileSync(new URL("../../bin/publish-board", import.meta.url), "utf8");
  const [reads, writes] = [/--jq \.private\)" = true \][^]*--jq \.public\)" = false \]/, /git push /].map((pattern) => program.search(pattern));
  assert.ok(reads > 0 && reads < writes);
});

it("a deploy that fails has one more attempt, whose failure fails the job", () => {
  const steps = workflow.split(/\n(?= {6}- )/).filter((step) => step.includes("uses: actions/deploy-pages@"));
  assert.equal(steps.length, 2);
  const [first, second] = steps;
  assert.match(first, /^ {6}- id: first$/m);
  assert.match(first, /^ {8}continue-on-error: true$/m);
  assert.match(second, /^ {6}- if: steps\.first\.outcome == 'failure'$/m);
  assert.doesNotMatch(second, /continue-on-error/);
});
