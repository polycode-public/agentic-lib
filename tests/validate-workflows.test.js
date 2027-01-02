// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// scripts/validate-workflows.js, which `npm run lint:workflows` runs, on workflows of this repository and on wrong ones.

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import yaml from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const PARTS = readdirSync(join(ROOT, "parts"))
  .map((part) => `parts/${part}/files/.github/workflows`)
  .filter((dir) => existsSync(join(ROOT, dir)));
const SHA = "a".repeat(40);
const folder = mkdtempSync(join(tmpdir(), "workflows-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function validate(...folders) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(ROOT, "scripts/validate-workflows.js"), ...folders],
    {
      encoding: "utf8",
    },
  );
  return { code: status, out: stdout + stderr };
}
function withJob(job) {
  writeFileSync(join(folder, "x.yml"), `name: x\non: push\njobs:\n  a:\n    ${job}\n`);
  return validate(folder);
}
const withStep = (uses) => withJob(`steps:\n      - uses: ${uses}`);

describe("validate-workflows.js", () => {
  it("passes each workflow of this repository, of the seeds, of the kit and of the parts", () => {
    const { code, out } = validate();
    expect(code, out).toBe(0);
    const folders = [".github/workflows", "seeds/workflows", "kit/.github/workflows", ...PARTS];
    const count = folders.flatMap((dir) => readdirSync(join(ROOT, dir))).filter((file) => file.endsWith(".yml")).length;
    expect(out).toContain(`Checked ${count} workflow files`);
  });

  it.each([
    [`actions/checkout@${SHA} # v7`],
    [`owner/tool/part@${SHA} # v1.2.3`],
    ["./.github/actions/own"],
    [`docker://alpine@sha256:${"b".repeat(64)}`],
  ])("passes %s", (uses) => {
    const { code, out } = withStep(uses);
    expect(code, out).toBe(0);
  });

  it("passes a reusable workflow of this repository at a tag", () => {
    expect(withJob("uses: polycode-public/agentic-lib/.github/workflows/transform.yml@v9").code).toBe(0);
  });

  it("passes an input that is called run", () => {
    const input =
      "on:\n  workflow_dispatch:\n    inputs:\n      run:\n        description: the id\n        required: true\n";
    writeFileSync(join(folder, "x.yml"), `name: x\n${input}jobs:\n  a:\n    steps: []\n`);
    const { code, out } = validate(folder);
    expect(code, out).toBe(0);
  });

  it("passes a command that has a colon and single quotes", () => {
    const { code, out } = withJob("steps:\n      - run: git -c a.b='!c d' fetch origin 'x:y'");
    expect(code, out).toBe(0);
  });

  it.each([
    ["actions/checkout@v7", /is not at a commit/],
    ["actions/checkout@main", /is not at a commit/],
    ["actions/checkout", /is not at a commit/],
    [`actions/checkout@${SHA.slice(1)} # v7`, /is not at a commit/],
    ["polycode-public-x/tool@v1", /is not at a commit/],
    [`actions/checkout@${SHA}`, /has no version in a comment/],
    ["docker://alpine:3", /has no digest/],
  ])("fails on %s", (uses, cause) => {
    const { code, out } = withStep(uses);
    expect(code).toBe(1);
    expect(out).toMatch(cause);
  });

  it("fails on a reusable workflow of another owner at a tag", () => {
    expect(withJob("uses: owner/app/.github/workflows/y.yml@v1").out).toMatch(/is not at a commit/);
  });
});

describe(".github/dependabot.yml", () => {
  it("updates the actions of each folder that validate-workflows.js reads", () => {
    const { updates } = yaml.load(readFileSync(join(ROOT, ".github/dependabot.yml"), "utf8"));
    const actions = updates.find((update) => update["package-ecosystem"] === "github-actions");
    expect(actions.directories).toEqual([
      "/",
      "/seeds/workflows",
      "/kit/.github/workflows",
      "/parts/*/files/.github/workflows",
    ]);
  });
});
