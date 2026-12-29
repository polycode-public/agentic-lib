// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { workflowFindings } from "../files/lib/security-checks/workflows.mjs";

const SHA = "a".repeat(40);
const file = ".github/workflows/x.yml";
const found = (text, settings) => workflowFindings(file, text, settings).map(({ line, text }) => `${line} ${text}`);

const workflow = (steps, { on = "push", head = "permissions:\n  contents: read" } = {}) =>
  `name: x\non: ${on}\n${head}\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n${steps.replace(/^/gm, "      ")}\n`;

test("a commit with its version passes, and a local action needs none", () => {
  assert.deepEqual(found(workflow(`- uses: actions/checkout@${SHA} # v7\n- uses: ./.github/actions/y\n- uses: docker://alpine@sha256:${"b".repeat(64)}`)), []);
});

test("a commit with no version, an image with no digest and a tag of another owner fail", () => {
  const faults = found(workflow(`- uses: actions/checkout@${SHA}\n- uses: docker://alpine:3\n- uses: owner/app/x@v1\n- uses: owner/application@v1`), { tagAllowed: ["owner/app"] });
  assert.equal(faults.length, 3, faults.join("\n"));
  assert.match(faults[0], /^9 .*no version/);
  assert.match(faults[2], /^12 owner\/application@v1: not pinned/);
});

test("a reusable workflow of the list may use a tag, and its job needs permissions", () => {
  const text = "on: push\njobs:\n  a:\n    uses: owner/app/.github/workflows/y.yml@v1\n";
  assert.deepEqual(found(text, { tagAllowed: ["owner/app"] }), ["3 the job a has no permissions, and the workflow has none for all jobs"]);
  assert.match(found(text)[0], /^4 .*not pinned/);
});

test("permissions: each job or the whole workflow, and never write-all", () => {
  assert.equal(found(workflow("- run: true", { head: "" })).length, 1);
  assert.match(found(workflow("- run: true", { head: "permissions: write-all" }))[0], /write-all/);
  assert.deepEqual(found(workflow("- run: true", { head: "permissions: {}" })), []);
});

test("a value of a stranger in a script fails with its line, and in env: it passes", () => {
  for (const value of ["github.event.issue.title", "github.head_ref", "github.event['comment']['body']", "github.event.pull_request.head.ref", "toJSON(github.event)", "github.ref_name", "github.event.commits[0].message"]) {
    const block = found(workflow(`- run: |\n    echo start\n    echo "\${{ ${value} }}"`));
    assert.match(block.join(), /^11 a value of a stranger/, value);
    assert.equal(found(workflow(`- run: echo \${{ ${value} }}`)).length, 1, value);
  }
  const script = `- uses: actions/github-script@${SHA} # v8\n  with:\n    script: console.log("\${{ github.event.issue.body }}")`;
  assert.equal(found(workflow(script)).length, 1);
  const safe = "- env:\n    TITLE: ${{ github.event.issue.title }}\n  run: |\n    echo \"$TITLE\" ${{ github.event.issue.number }} ${{ github.event.pull_request.base.ref }} ${{ github.repository }}";
  assert.deepEqual(found(workflow(safe)), []);
});

test("a privileged run that gets the code of a pull request is refused", () => {
  const checkout = (ref) => `- uses: actions/checkout@${SHA} # v7\n  with:\n    ref: ${ref}`;
  for (const ref of ["${{ github.event.pull_request.head.sha }}", "refs/pull/${{ github.event.number }}/merge", "${{ steps.x.outputs.ref }}"]) {
    for (const on of ["pull_request_target", "[workflow_run]"]) assert.equal(found(workflow(checkout(ref), { on })).length, 1, `${on} ${ref}`);
    assert.deepEqual(found(workflow(checkout(ref), { on: "pull_request" })), []);
  }
  assert.deepEqual(found(workflow(checkout("${{ github.event.pull_request.base.sha }}"), { on: "pull_request_target" })), []);
  assert.equal(found(workflow("- run: gh pr checkout 1", { on: "\n  pull_request_target:\n    types: [opened]" })).length, 1);
});

test("what the check cannot read is a fault", () => {
  assert.match(found(workflow("- {uses: actions/checkout@v7}"))[0], /in \{\.\.\.\}/);
  assert.match(found(workflow("- run: true\n- *same"))[0], /alias/);
});

test("the workflows of the kit and of each part pass with the settings of the part", () => {
  const root = join(import.meta.dirname, "../../..");
  const settings = JSON.parse(readFileSync(join(root, "parts/security-checks/files/security-checks.json"), "utf8"));
  const sets = ["kit", ...readdirSync(join(root, "parts")).map((part) => `parts/${part}/files`)];
  const faults = sets.flatMap((set) => {
    const folder = join(root, set, ".github/workflows");
    return (existsSync(folder) ? readdirSync(folder) : []).flatMap((name) =>
      workflowFindings(`.github/workflows/${name}`, readFileSync(join(folder, name), "utf8"), { tagAllowed: settings.tag_allowed }).map(({ line, text }) => `${set}/${name}:${line} ${text}`),
    );
  });
  assert.deepEqual(faults, []);
});
