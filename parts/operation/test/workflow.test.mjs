// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the workflows of the watch and of its agent must keep to, each rule with a fault that it finds, and the role that it takes.

import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";
import { layFiles } from "./world.mjs";

const texts = ["operation-watch.yml", "operation-agent.yml"].map((name) => readFileSync(new URL(`../files/.github/workflows/${name}`, import.meta.url), "utf8"));
// Both files as one: the jobs of the agent beside the job that calls them.
const read = ([watch, agent]) => {
  const called = yaml.load(agent);
  const { jobs, ...rest } = yaml.load(watch);
  return { ...rest, jobs: { ...jobs, ...called.jobs }, called: called.on, queue: called.concurrency.queue };
};
const say = (...pairs) => pairs.filter(([right]) => !right).map(([, problem]) => problem);
const ofJob = ({ jobs }, test) => Object.entries(jobs).filter(([, job]) => test(JSON.stringify(job))).map(([name]) => name);

const RULES = {
  "the schedule and a person start it, and no issue or comment does": ({ on, called }) => say([JSON.stringify(Object.keys(called)) === '["workflow_call"]', "the agent has a trigger of its own"], [JSON.stringify(Object.keys(on).sort()) === '["schedule","workflow_dispatch"]', "another trigger"], [/^\d+-\d+\/5 \* \* \* \*$/.test(on.schedule[0].cron), "the delay is longer"]),
  "two watches never run at the same time, and none waits for the agent": ({ concurrency, jobs, queue }) => say([jobs.watch.concurrency?.group === "operation-watch" && jobs.watch.concurrency["cancel-in-progress"] === false, "they can"], [concurrency === undefined, "the whole run holds the group"], [queue === "max", "a run of the agent that is paid can be dropped"]),
  "the agent is off until the variable says on, in each of its steps": ({ jobs }) =>
    say(...[jobs.agent, jobs.triage, jobs.propose, jobs.watch.steps.find(({ id }) => id === "take")].map((one, index) => [one.if?.includes("vars.OPERATION_AGENT == 'on'"), `place ${index} runs by itself`])),
  "the job with the key writes nothing to GitHub and has no AWS": (workflow) => {
    const withKey = ofJob(workflow, (job) => job.includes("secrets.ANTHROPIC_API_KEY"));
    const { permissions, steps } = workflow.jobs.triage;
    return say([JSON.stringify(withKey) === '["triage"]', "another job has the key"], [Object.values(permissions).every((right) => right === "read") && !("id-token" in permissions), "it can write"], [!JSON.stringify(steps).includes("configure-aws-credentials"), "it signs in to AWS"], [steps[0].with?.["persist-credentials"] === false, "git keeps the token"]);
  },
  "the model has file tools alone, a limit in dollars, and a version that is fixed": ({ jobs }) => {
    const all = jobs.triage.steps.map(({ run = "" }) => run).join("\n");
    return say([all.includes("claude -p --restricted"), "it reaches the machine"], [/--tools "Read,Grep,Glob,Edit,Write"/.test(all), "it has more tools"], [all.includes('--strict-mcp-config') && all.includes('--disallowedTools "mcp__*" --'), "it has the tools of a server"], [all.includes('--max-budget-usd "$run"') && all.includes('--max-turns "$turns"'), "no limit"], [/claude-code@\d+\.\d+\.\d+$/m.test(all), "any version"]);
  },
  "no job deploys, and the one that writes code has no model": (workflow) => say([ofJob(workflow, (job) => job.includes('"contents":"write"') && !job.includes('"uses":"./')).join() === "propose", "another job writes code"], [ofJob(workflow, (job) => /bin\/deploy|cdk/.test(job)).length === 0, "a job deploys"]),
  "no value of an issue stands in a script": ({ jobs }) => Object.values(jobs).flatMap(({ steps = [] }) => steps).filter(({ run = "" }) => run.includes("${{")).map(({ name }) => name),
};
for (const [name, rule] of Object.entries(RULES)) test(name, () => assert.deepEqual(rule(read(texts)), []));

const FAULTS = [
  [0, "  workflow_dispatch:\n", "  workflow_dispatch:\n  issue_comment:\n"],
  [0, "3-58/5 * * * *", "0 * * * *"],
  [1, "group: operation-watch\n      cancel-in-progress: false", "group: operation-watch\n      cancel-in-progress: true"],
  [1, "permissions:\n  contents: read\n\njobs:\n  watch:", "permissions:\n  contents: read\n\nconcurrency: operation-watch\n\njobs:\n  watch:"],
  [1, "  queue: max\n", ""],
  [0, "  workflow_call:\n", "  issues:\n  workflow_call:\n"],
  [2, "!cancelled() && vars.OPERATION_AGENT == 'on' && needs.watch.outputs.issue", "!cancelled() && needs.watch.outputs.issue"],
  [2, "    if: vars.OPERATION_AGENT == 'on'\n", ""],
  [2, "!cancelled() && vars.OPERATION_AGENT == 'on' }}", "!cancelled() }}"],
  [3, "    timeout-minutes: 15\n    permissions:\n      contents: read\n", "    timeout-minutes: 15\n    permissions:\n      contents: read\n      issues: write\n"],
  [4, "claude -p --restricted", "claude -p"],
  [4, 'Glob,Edit,Write"', 'Glob,Edit,Write,Bash"'],
  [4, ' --disallowedTools "mcp__*"', ""],
  [4, ' --max-budget-usd "$run"', ""],
  [5, "    timeout-minutes: 15\n    permissions:\n      contents: read\n", "    timeout-minutes: 15\n    permissions:\n      contents: write\n"],
  [6, 'run: bin/operation propose "$ISSUE"', "run: bin/operation propose ${{ inputs.issue }}"],
];
for (const [index, from, to] of FAULTS) {
  const [name, rule] = Object.entries(RULES)[index];
  test(`"${name}" finds: ${(to || `no ${from}`).trim().replace(/\s+/g, " ")}`, () => {
    assert.ok(texts.some((text) => text.includes(from)), "the fault has its place");
    // In the last file that has the place.
    const at = texts.findLastIndex((text) => text.includes(from));
    assert.notDeepEqual(rule(read(texts.map((text, index) => (index === at ? text.replace(from, to) : text)))), []);
  });
}

test("the setup makes a role that reads alarms and addresses, and takes it away again", async (t) => {
  const root = layFiles();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { makeWorld: makeAccount } = await import(pathToFileURL(join(root, "test/kit/aws-world.mjs")));
  const without = makeAccount();
  t.after(without.remove);
  const refused = without.run("operation-setup");
  assert.deepEqual([refused.status, refused.writes], [1, []]);
  assert.match(refused.text, /Run bin\/aws-setup first/);

  const { run, read, remove } = makeAccount({ provider: true, bootstrap: true });
  t.after(remove);
  assert.deepEqual(run("operation-setup", "--dry-run").writes, []);
  const done = run("operation-setup");
  assert.equal(done.status, 0, done.text);
  const { roles, variables } = read();
  assert.equal(variables.AWS_OPERATION_ROLE_ARN, "arn:aws:iam::111122223333:role/app-operation");
  const { trust, policies } = roles["app-operation"];
  assert.equal(trust.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"], "repo:owner/app:ref:refs/heads/main");
  assert.equal(trust.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:repository_id"], "34");
  assert.doesNotMatch(JSON.stringify({ trust, policies }), /__[A-Z_]+__/, "each word of the policies is filled");
  for (const { Action, Resource } of policies.operation.Statement) {
    assert.match(Action, /^[a-z]+:Describe[A-Za-z]+$/);
    for (const resource of Resource) assert.match(resource, /:(eu-west-2|us-east-1):111122223333:(alarm:\*|stack\/app-\*\/\*)$/);
  }
  assert.equal(run("operation-setup").status, 0);
  const gone = run("operation-setup", "--remove");
  assert.equal(gone.status, 0, gone.text);
  assert.deepEqual([read().roles, read().variables], [{}, {}]);
  assert.equal(run("operation-setup", "--dryrun").status, 2);
});
