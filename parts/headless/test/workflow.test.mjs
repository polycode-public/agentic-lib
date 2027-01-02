// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the two workflows must keep to, each rule with a fault that it finds, and the role of Amazon Bedrock.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";
import { layFiles } from "./world.mjs";

const texts = ["headless", "headless-run"].map((name) => readFileSync(new URL(`../files/.github/workflows/${name}.yml`, import.meta.url), "utf8"));
const say = (...pairs) => pairs.filter(([right]) => !right).map(([, problem]) => problem);
const only = (permissions, ...rights) => JSON.stringify(Object.entries(permissions).map((pair) => pair.join(": ")).sort()) === JSON.stringify(rights.sort());

const RULES = {
  "the jobs with the model read, and hold no token of GitHub": ([, { jobs }]) =>
    say([only(jobs.key.permissions, "contents: read"), "the job of the key has more"], [only(jobs.bedrock.permissions, "contents: read", "id-token: write"), "the job of the role has more"], [jobs.key.steps[0].with["persist-credentials"] === false, "git keeps the token"], [!/github\.token|GH_TOKEN|GITHUB_TOKEN/.test(JSON.stringify(jobs.key.steps)), "a step has the token"]),
  "the key and the role are in no job without the model": ([outer, { jobs }]) =>
    say(...[outer.jobs.take, jobs.close, jobs.propose].map((job) => [!/secrets\.|configure-aws-credentials/.test(JSON.stringify(job)) && !("id-token" in job.permissions), "a job has a sign-in"])),
  "the run names no secret but the key": (files) => [...new Set(JSON.stringify(files).match(/secrets\.\w+/g))].filter((name) => name !== "secrets.ANTHROPIC_API_KEY"),
  "the model has file tools and sub-agents, and no hook, server or command": ([, { jobs }]) => {
    const { run } = jobs.key.steps.find(({ name }) => name === "Run the skill");
    return say([run.includes('--tools "Read,Grep,Glob,Edit,Write,Skill,Agent"'), "it has more tools"], [run.includes('{"disableAllHooks":true}'), "hooks run"], [run.includes("--strict-mcp-config") && run.includes('--disallowedTools "mcp__*"'), "it has the tools of a server"], [run.includes("env -u ACTIONS_ID_TOKEN_REQUEST_TOKEN -u ACTIONS_ID_TOKEN_REQUEST_URL"), "it can ask for a role"]);
  },
  "no sub-agent is lost in the background, and each has the model of the run": ([, { jobs }]) => {
    const { env } = jobs.key.steps.find(({ name }) => name === "Run the skill");
    return say([env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS === "1", "one can be in the background"], [env.CLAUDE_CODE_SUBAGENT_MODEL === env.MODEL && env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE === "1" && env.ANTHROPIC_DEFAULT_HAIKU_MODEL === env.MODEL, "one has another model"]);
  },
  "Claude Code has a fixed version, and no job restores a cache": ([outer, { jobs }]) => {
    const steps = Object.values({ ...outer.jobs, ...jobs }).flatMap(({ steps = [] }) => steps);
    return say([steps.filter(({ run = "" }) => run.includes("@anthropic-ai/claude-code")).every(({ run }) => /claude-code@\d+\.\d+\.\d+$/.test(run)), "any version"], [steps.filter(({ uses = "" }) => uses.includes("setup-node")).every((step) => step.with["package-manager-cache"] === false), "a cache"]);
  },
  "no run that is paid is dropped, and the cost is written after each end": ([, { concurrency, jobs }]) => say([concurrency.queue === "max" && concurrency["cancel-in-progress"] === false, "a waiting run can be dropped"], [jobs.close.if === "always()", "a cancelled run has no end"]),
  "the two lanes have the same steps": ([, { jobs }]) => say([JSON.stringify(jobs.key.steps) === JSON.stringify(jobs.bedrock.steps), "they differ"]),
  "the switch stops each job with the model": ([outer, { jobs }]) => say(...[outer.jobs.run, jobs.key, jobs.bedrock, jobs.propose].map((job) => [job.if.includes("vars.HEADLESS == 'on'"), "a job runs when it is off"])),
  "no value stands in a script": (files) => files.flatMap(({ jobs }) => Object.values(jobs)).flatMap(({ steps = [] }) => steps).filter(({ run = "" }) => run.includes("${{")).map(({ name }) => name),
  // Who may write can run the job of the model again, and GitHub does not ask `take` then. Its money was taken one time.
  "the job of the model finds no prompt when it runs again alone": ([outer, { jobs }]) => {
    const named = [...outer.jobs.take.steps, ...jobs.key.steps, ...jobs.bedrock.steps].map((step) => step.with?.name).filter((name) => name?.startsWith("prompt"));
    return named.filter((name) => name !== "prompt-${{ github.run_attempt }}").concat(named.length === 3 ? [] : ["a job has no prompt"]);
  },
};
for (const [name, rule] of Object.entries(RULES)) test(name, () => assert.deepEqual(rule(texts.map((text) => yaml.load(text))), []));

const FAULTS = [
  [0, "    permissions:\n      contents: read\n    steps:", "    permissions:\n      contents: write\n    steps:"],
  [0, "          MODEL: ${{ inputs.model }}\n", "          MODEL: ${{ inputs.model }}\n          GH_TOKEN: ${{ github.token }}\n"],
  [1, "          LINE: ${{ inputs.line }}\n        run: bin/headless close", "          LINE: ${{ inputs.line }}\n          KEY: ${{ secrets.ANTHROPIC_API_KEY }}\n        run: bin/headless close"],
  [2, "secrets.ANTHROPIC_API_KEY", "secrets.NPM_TOKEN"],
  [3, "Skill,Agent", "Skill,Agent,Bash"],
  [3, `--settings '{"disableAllHooks":true}' `, ""],
  [3, " -u ACTIONS_ID_TOKEN_REQUEST_URL", ""],
  [4, '          CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1"\n', ""],
  [4, "ANTHROPIC_DEFAULT_HAIKU_MODEL: ${{ inputs.model }}", "ANTHROPIC_DEFAULT_HAIKU_MODEL: haiku"],
  [5, "claude-code@2.1.358", "claude-code"],
  [5, "          package-manager-cache: false\n", "          cache: npm\n"],
  [6, "  queue: max\n", ""],
  [6, "    if: always()\n", "    if: ${{ !cancelled() }}\n"],
  [7, "TURNS: ${{ inputs.turns }}", "TURNS: 9"],
  [8, "    if: inputs.lane == 'bedrock' && vars.HEADLESS == 'on'\n", "    if: inputs.lane == 'bedrock'\n"],
  [9, "run: bin/headless propose", "run: bin/headless propose ${{ inputs.issue }}"],
  [10, "name: prompt-${{ github.run_attempt }}", "name: prompt"],
];
for (const [index, from, to] of FAULTS) {
  const [name, rule] = Object.entries(RULES)[index];
  test(`"${name}" finds: ${(to || `no ${from}`).trim().replace(/\s+/g, " ")}`, () => {
    const at = texts.findLastIndex((text) => text.includes(from));
    assert.ok(at >= 0, "the fault has its place");
    assert.notDeepEqual(rule(texts.map((text, one) => yaml.load(one === at ? text.replace(from, () => to) : text))), []);
  });
}

test("the setup makes a role that headless-run.yml of main alone takes, and that calls one model", async (t) => {
  const root = layFiles(["aws", "github-settings", "headless"]);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { makeWorld } = await import(pathToFileURL(join(root, "test/kit/aws-world.mjs")));
  const without = makeWorld();
  t.after(without.remove);
  const refused = without.run("headless-setup");
  assert.deepEqual([refused.status, refused.writes], [1, []]);
  assert.match(refused.text, /Run bin\/aws-setup first/);

  const { run, read, remove } = makeWorld({ provider: true, bootstrap: true });
  t.after(remove);
  assert.deepEqual(run("headless-setup", "--dry-run").writes, []);
  const done = run("headless-setup");
  assert.equal(done.status, 0, done.text);
  const { roles, variables } = read();
  assert.equal(variables.AWS_HEADLESS_ROLE_ARN, "arn:aws:iam::111122223333:role/app-headless");
  const { trust, policies } = roles["app-headless"];
  assert.deepEqual(trust.Statement[0].Condition, {
    StringEquals: {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": "repo:owner/app:ref:refs/heads/main",
      "token.actions.githubusercontent.com:repository_id": "34",
      "token.actions.githubusercontent.com:job_workflow_ref": "owner/app/.github/workflows/headless-run.yml@refs/heads/main",
    },
  });
  assert.deepEqual(policies.headless.Statement.map(({ Action, Resource }) => [Action, Resource]), [
    [
      ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
      ["arn:aws:bedrock:eu-west-2:111122223333:inference-profile/eu.anthropic.claude-sonnet-5-6", "arn:aws:bedrock:*::foundation-model/anthropic.claude-sonnet-5-6"],
    ],
  ]);
  assert.equal(run("headless-setup").status, 0);
  const gone = run("headless-setup", "--remove");
  assert.equal(gone.status, 0, gone.text);
  assert.deepEqual([read().roles, read().variables], [{}, {}]);
  assert.equal(run("headless-setup", "--dryrun").status, 2);
});
