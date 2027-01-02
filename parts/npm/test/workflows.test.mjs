// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The workflow of the part, and the workflows that options.md gives.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import yaml from "js-yaml";
import { workflowFindings } from "../../security-checks/files/lib/security-checks/workflows.mjs";
import { ENVIRONMENT } from "../files/lib/npm-release/environment.mjs";
import { FILES } from "./world.mjs";

const read = (path) => readFileSync(join(FILES, path), "utf8");
const RELEASE = ".github/workflows/npm-release.yml";
const { on, jobs, permissions } = yaml.load(read(RELEASE));
const scripts = (job) => job.steps.map(({ run = "" }) => run).join("\n");

test("the publication waits for the tests and the packed file, and the proof waits for the publication", () => {
  assert.deepEqual(on, { push: { tags: ["v[0-9]+.[0-9]+.[0-9]+"] } });
  assert.equal(jobs.publish.needs, "test");
  assert.equal(jobs.prove.needs, "publish");
  const steps = ["bin/npm-release check", "bin/npm-release environment", "npm ci", "npm test", "bin/npm-release pack"].map((command) => scripts(jobs.test).indexOf(command));
  assert.ok(steps[0] >= 0 && steps.every((at, index) => index === 0 || at > steps[index - 1]), steps.join());
});

test("the right to sign in to npm is in the job that installs nothing, and no job has a secret", () => {
  assert.deepEqual(permissions, { contents: "read" });
  const withRight = Object.keys(jobs).filter((name) => jobs[name].permissions?.["id-token"] === "write");
  assert.deepEqual(withRight, ["publish"]);
  // npm trusts the environment, so the job that signs in runs in it, and no other job does.
  assert.deepEqual(Object.keys(jobs).filter((name) => jobs[name].environment), ["publish"]);
  assert.equal(jobs.publish.environment, ENVIRONMENT);
  assert.doesNotMatch(scripts(jobs.publish), /npm (?:ci|install|run|test)\b/);
  assert.doesNotMatch(read(RELEASE), /secrets\./);
});

const options = [...read(".claude/skills/npm-release/options.md").matchAll(/```yaml\n([\s\S]*?)```/g)].map(([, text]) => [yaml.load(text).name, text]);

test("options.md has a workflow for each place that needs one, and none of them is laid", () => {
  assert.deepEqual(options.map(([name]) => name), ["github-packages", "container", "mcp-registry"]);
  for (const [name] of options) assert.equal(existsSync(join(FILES, `.github/workflows/${name}.yml`)), false);
});

for (const [name, text] of [["npm-release", read(RELEASE)], ...options])
  test(`the workflow ${name} pins its actions, asks for few permissions, and has a timeout and a group`, () => {
    assert.deepEqual(workflowFindings(`.github/workflows/${name}.yml`, text, {}), []);
    const workflow = yaml.load(text);
    assert.equal(workflow.concurrency["cancel-in-progress"], false);
    for (const job of Object.values(workflow.jobs)) assert.ok(job["timeout-minutes"] > 0);
  });
