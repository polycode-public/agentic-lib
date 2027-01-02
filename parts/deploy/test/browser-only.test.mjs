// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A repository that a person set up with a browser alone: aws_account and aws_region, no aws_profile and no aws_sso_session. Each step of each
// workflow that runs a program of this repository runs here as a runner has it: the keys of a role in the environment, an empty home folder and no
// profile. So a program that asks for a fact of a laptop fails here. AWS, GitHub and the CDK are stand-ins. A step that gets as far as a
// question that they do not know has its facts, and the tests of its own part say what it does then.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import yaml from "js-yaml";
import { GOOD, makeRepository } from "./world.mjs";

const PARTS = ["board-page", "cloud-workers", "film", "headless", "npm", "operation", "relay", "secrets", "security-checks", "site", "youtube"];
const RUNS_OURS = /(?:^|[\s"/$(])(?:bin|lib|infra|scripts)\/[\w.-]|node --test test\//m;
// What only a laptop has: a fact of repositories.toml, a profile of the AWS CLI, a file in the home of a person.
const OF_A_LAPTOP = /has no (?:aws_|cloud_|folder|workers)\w*|aws_profile|config profile|\.ssh\/|ENOENT[^\n]*\/home\//;
// The values that GitHub gives. Every other expression is empty, as an absent one is.
const VALUES = { "inputs.stage": "prod", "steps.stage.outputs.stage": "b-x", "github.ref_name": "v1.0.0", "inputs.branch": "claude/x", "needs.templates.outputs.stage": "b-x", "github.token": "token", "github.repository": "owner/app", "github.server_url": "https://github.com", "github.run_id": "1", "inputs.issue": "1" };
const fill = (text) => String(text).replace(/\$\{\{\s*([^}]*?)\s*\}\}/g, (_all, name) => VALUES[name] ?? "");

const stepsOf = (text) => {
  const { jobs, env } = yaml.load(text);
  return Object.entries(jobs).flatMap(([job, { steps = [], env: own }]) => steps.filter(({ run }) => run && RUNS_OURS.test(run)).map((step) => ({ job, name: step.name ?? step.run.split("\n")[0], run: fill(step.run), env: Object.fromEntries(Object.entries({ ...env, ...own, ...step.env }).map(([name, value]) => [name, fill(value)])) })));
};

// These wait for the real npm, or install from it. Each has a world of its own, and none of their programs reads a fact of AWS.
const WITH_THE_NETWORK = ["npm-release.yml", "security-checks.yml"];

// Runs steps in their order, each with what the runner gives it: [{ file, name, status, text }].
async function runSteps({ root, base, env }, files, isMeant = () => true) {
  const runner = join(base, "runner");
  mkdirSync(runner, { recursive: true });
  const answers = [];
  for (const file of files) {
    for (const step of stepsOf(readFileSync(join(root, ".github/workflows", file), "utf8")).filter(isMeant)) {
      const output = join(runner, "output");
      writeFileSync(output, "");
      const given = { GITHUB_ACTIONS: "true", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: output, GITHUB_ENV: output, GITHUB_PATH: output, GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "owner/app", GITHUB_RUN_ID: "1", GITHUB_RUN_ATTEMPT: "1", GITHUB_WORKSPACE: root, RUNNER_TEMP: runner, OPERATION_PAUSE: "1" };
      const child = spawn("bash", ["-eo", "pipefail", "-c", step.run], { cwd: root, env: { ...env, ...given, ...step.env }, stdio: ["ignore", "pipe", "pipe"] });
      let text = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (text += data));
      const status = await new Promise((resolve) => child.on("close", resolve));
      answers.push({ file, name: `${step.job}, ${step.name}`, status, text });
    }
  }
  return answers;
}
const says = ({ file, name, text }) => `${file}, ${name}: ${text.trim().slice(-300)}`;

test("no step of a workflow needs a fact of a laptop", async (t) => {
  const world = await makeRepository(t);
  world.lay("add", ...PARTS);
  world.commit("the first");
  world.set({ branches: ["main"] });
  const files = readdirSync(join(world.root, ".github/workflows")).sort().filter((file) => !WITH_THE_NETWORK.includes(file));
  const answers = await runSteps(world, files);
  for (const file of ["cloud-credentials.yml", "deploy-stage.yml", "deploy-branch-stage.yml", "deploy-film.yml", "film.yml", "headless-run.yml", "operation-watch.yml"]) assert.ok(answers.some((one) => one.file === file), file);
  assert.deepEqual(answers.filter(({ text }) => OF_A_LAPTOP.test(text)).map(says), []);
  // This world has no S3, so the files of the site are refused. The step says that, and not how its own program fell over it.
  const change = answers.find(({ name }) => name === "deploy, Deploy each stack that changed");
  assert.match(change.text, /bin\/deploy: [^]*aws s3api/);
  assert.deepEqual(answers.filter(({ text }) => /TypeError/.test(text)).map(says), []);
});

test("a deploy of main, its way back, and the sweep end well, each by the steps of its workflow", async (t) => {
  const world = await makeRepository(t);
  world.write("infra/functions/hello/index.mjs", GOOD("world"));
  world.commit("the first");
  world.set({ branches: ["main"] });
  // Without the part deploy these two are the deploy.
  const isMeant = ({ name }) => !["Deploy each stack", "Each stack answers", "Deploy the templates of the branch"].includes(name);
  const answers = await runSteps(world, ["deploy-check.yml", "deploy-stage.yml", "deploy-branch-stage.yml"], isMeant);
  assert.ok(answers.some(({ name }) => name === "way-back, Serve the last good version again"));
  assert.deepEqual(answers.filter(({ status }) => status !== 0).map(says), []);
});
