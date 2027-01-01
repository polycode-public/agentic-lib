// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the workflows of a deploy must keep to. Each rule is a function of the files that gives its problems, so that a test can
// put a fault in a file and see that the rule finds it.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import yaml from "js-yaml";

const folders = [new URL("../../aws/files/.github/workflows/", import.meta.url), new URL("../files/.github/workflows/", import.meta.url)];
const texts = Object.fromEntries(folders.flatMap((folder) => readdirSync(folder).map((name) => [name, readFileSync(new URL(name, folder), "utf8")])));

// `on` is the word true in YAML 1.1.
const read = (name, all) => {
  const { true: on, ...rest } = yaml.load(all[name]);
  return { on: on ?? rest.on, ...rest };
};
const jobsOf = (workflow) => Object.entries(workflow.jobs);
const TRUSTS = /configure-aws-credentials/;

const RULES = {
  "the check of a pull request has no AWS, and no way to be skipped": (all) => {
    const { on, jobs, permissions } = read("deploy-check.yml", all);
    const text = all["deploy-check.yml"];
    const problems = [];
    if (on.pull_request !== null) problems.push("a filter on the trigger");
    for (const [name, job] of Object.entries(jobs)) if ("if" in job) problems.push(`${name} has an if`);
    for (const given of [permissions, ...Object.values(jobs).map((job) => job.permissions)]) if (JSON.stringify(given) !== '{"contents":"read"}') problems.push("more than contents: read");
    if (TRUSTS.test(text) || /secrets\./.test(text)) problems.push("a sign-in");
    return problems;
  },
  "deploys wait in a group of their own, and nothing cancels them": (all) => {
    const problems = [];
    for (const name of Object.keys(all)) {
      const { concurrency } = read(name, all);
      if (!concurrency) problems.push(`${name} has no group`);
      if ((concurrency?.group === "deploy") !== (name === "deploy.yml")) problems.push(`${name} has the group ${concurrency?.group}`);
      if (TRUSTS.test(all[name]) && concurrency?.["cancel-in-progress"] !== false) problems.push(`${name} can be cancelled`);
    }
    if (read("deploy.yml", all).concurrency["cancel-in-progress"] !== false) problems.push("deploy.yml can be cancelled");
    return problems;
  },
  "prod waits for a good ci when ci is on": (all) => {
    const { if: condition, needs } = read("deploy.yml", all).jobs.deploy;
    return needs === "ci" && condition.includes("needs.ci.result == 'success'") && condition.includes("needs.ci.result == 'skipped' && vars.DEPLOY_CI != 'on'") ? [] : ["prod can pass ci"];
  },
  "the way back runs after each deploy that did not succeed, with a sign-in of its own": (all) => {
    const { "way-back": back, deploy } = read("deploy-stage.yml", all).jobs;
    const problems = [];
    if (back.if !== "always() && inputs.way-back && needs.deploy.result != 'success' && needs.deploy.result != 'skipped'") problems.push("the condition of way-back");
    if (!back.steps.some(({ uses }) => TRUSTS.test(uses))) problems.push("way-back has no sign-in");
    if (back.steps[0].with["fetch-depth"] !== 0) problems.push("way-back does not have each version");
    const order = ["playwright install", "configure-aws", "deploy change", "deploy smoke", "deploy good"].map((what) => deploy.steps.findIndex((step) => `${step.uses} ${step.run}`.includes(what)));
    if (order.some((at, index) => at < 0 || at <= (order[index - 1] ?? -1))) problems.push("the order of the steps");
    return problems;
  },
  "the options are off until a variable says on": (all) => {
    const problems = [];
    for (const [name, job] of [...jobsOf(read("deploy-branch.yml", all)).filter(([, { needs }]) => !needs), ["ci", read("deploy.yml", all).jobs.ci]])
      if (!new RegExp(`vars\\.DEPLOY_${name === "ci" ? "CI" : "BRANCHES"} == 'on'`).test(job.if)) problems.push(`${name} is on by itself`);
    return problems;
  },
  "the code of a branch runs in no job that can sign in": (all) => {
    const problems = [];
    for (const [name, { steps, permissions }] of jobsOf(read("deploy-branch.yml", all))) {
      if (steps.some(({ with: given }) => given?.ref) && permissions["id-token"]) problems.push(name);
    }
    return problems;
  },
  "each job has an end, each action a commit, and no value of a stranger is in a script": (all) => {
    const problems = [];
    for (const [file, text] of Object.entries(all)) {
      const workflow = read(file, all);
      if (JSON.stringify(workflow.permissions) !== '{"contents":"read"}') problems.push(`${file}: permissions`);
      for (const [name, job] of jobsOf(workflow)) {
        if (!job.uses && !job["timeout-minutes"]) problems.push(`${file} ${name}: no timeout`);
        for (const { run = "" } of job.steps ?? []) if (/\$\{\{/.test(run)) problems.push(`${file} ${name}: an expression in a script`);
        if (job.environment) problems.push(`${file} ${name}: an environment changes the subject that the role trusts`);
      }
      for (const [, uses] of text.matchAll(/uses: (\S+.*)$/gm)) if (!/^(\.\/|[\w./-]+@[0-9a-f]{40} # v\d+$)/.test(uses)) problems.push(`${file}: ${uses}`);
    }
    return problems;
  },
};

for (const [name, rule] of Object.entries(RULES)) test(name, () => assert.deepEqual(rule(texts), []));

const FAULTS = [
  [0, "deploy-check.yml", "  pull_request:\n", '  pull_request:\n    paths: ["infra/**"]\n'],
  [0, "deploy-check.yml", "    runs-on:", "    if: vars.X == 'on'\n    runs-on:"],
  [0, "deploy-check.yml", "    permissions:\n", "    permissions:\n      id-token: write\n"],
  [1, "deploy.yml", "cancel-in-progress: false", "cancel-in-progress: true"],
  [1, "deploy-branch.yml", "group: deploy-branch-${{ inputs.branch || 'sweep' }}", "group: deploy"],
  [1, "deploy-stage.yml", "cancel-in-progress: false", "cancel-in-progress: true"],
  [2, "deploy.yml", "(needs.ci.result == 'skipped' && vars.DEPLOY_CI != 'on')", "needs.ci.result == 'skipped'"],
  [3, "deploy-stage.yml", "always() && inputs.way-back", "failure() && inputs.way-back"],
  [3, "deploy-stage.yml", "fetch-depth: 0", "fetch-depth: 1"],
  [3, "deploy-stage.yml", "run: bin/deploy smoke", "run: true"],
  [4, "deploy-branch.yml", "vars.DEPLOY_BRANCHES == 'on' && github.event_name != ", "github.event_name != "],
  [4, "deploy.yml", "vars.DEPLOY_CI == 'on' && ", ""],
  [5, "deploy-branch.yml", "    permissions:\n      contents: read\n    outputs:", "    permissions:\n      id-token: write\n      contents: read\n    outputs:"],
  [6, "deploy-stage.yml", "    timeout-minutes: 55\n", ""],
  [6, "deploy-branch.yml", 'stage-of "$BRANCH"', "stage-of ${{ inputs.branch }}"],
  [6, "deploy-check.yml", "@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7", "@v7"],
];
for (const [index, file, from, to] of FAULTS) {
  const [name, rule] = Object.entries(RULES)[index];
  test(`"${name}" finds the fault "${(to || `no ${from}`).trim().replace(/\s+/g, " ")}" in ${file}`, () => {
    assert.ok(texts[file].includes(from), "the fault has its place");
    assert.notDeepEqual(rule({ ...texts, [file]: texts[file].replace(from, to) }), []);
  });
}
