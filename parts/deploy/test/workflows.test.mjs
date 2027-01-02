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
// The files that the deploy role trusts.
const TRUST = JSON.parse(readFileSync(new URL("../../aws/files/infra/iam/trust-deploy.json", import.meta.url), "utf8"));
const TRUSTED = TRUST.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:job_workflow_ref"].map((ref) => ref.match(/^__REPOSITORY__\/\.github\/workflows\/(.+)@refs\/heads\/main$/)[1]);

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
    const { queue, "cancel-in-progress": cancels } = read("deploy.yml", all).concurrency;
    if (cancels !== false) problems.push("deploy.yml can be cancelled");
    if (queue !== "max") problems.push("a later run drops a waiting deploy");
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
    for (const [name, job] of Object.entries({ "way-back": back, deploy })) if (job.steps[0].with["fetch-depth"] !== 0) problems.push(`${name} does not have each version`);
    const order = ["playwright install", "configure-aws", "deploy change", "deploy smoke", "deploy good"].map((what) => deploy.steps.findIndex((step) => `${step.uses} ${step.run}`.includes(what)));
    if (order.some((at, index) => at < 0 || at <= (order[index - 1] ?? -1))) problems.push("the order of the steps");
    return problems;
  },
  "the options are off until a variable says on": (all) => {
    const problems = [];
    for (const [name, job] of [...jobsOf(read("deploy-branch.yml", all)).filter(([, { needs }]) => !needs), ["ci", read("deploy.yml", all).jobs.ci], ["film", read("deploy-film.yml", all).jobs.film]])
      if (!new RegExp(`vars\\.DEPLOY_${{ ci: "CI", film: "FILM" }[name] ?? "BRANCHES"} == 'on'`).test(job.if)) problems.push(`${name} is on by itself`);
    return problems;
  },
  "a film is a run of its own, and holds no deploy": (all) => {
    const problems = [];
    for (const name of ["deploy.yml", "deploy-stage.yml"]) if (/film-proof|deploy-film\.yml$/m.test(all[name].replace(/^\s*#.*$/gm, ""))) problems.push(`${name} makes a film`);
    const { steps } = read("deploy-stage.yml", all).jobs.deploy;
    const good = steps.findIndex(({ run }) => run?.includes("deploy good"));
    const keep = steps.findIndex(({ with: given }) => given?.path === "target/good.json");
    if (keep <= good) problems.push("the record is kept before the version is good");
    if (steps[keep]["continue-on-error"] !== true) problems.push("the record can make the deploy red");
    if (!steps[keep].if.includes("vars.DEPLOY_FILM == 'on'")) problems.push("the record is on by itself");
    const { on, jobs } = read("deploy-film.yml", all);
    if (JSON.stringify(on.workflow_run) !== '{"workflows":["deploy"],"types":["completed"]}') problems.push("the trigger");
    if (!jobs.film.if.includes("startsWith(github.event.workflow_run.path, '.github/workflows/deploy.yml')")) problems.push("another workflow with the name deploy starts it");
    for (const needed of ["conclusion == 'success'", "head_repository.full_name == github.repository", "head_branch == 'main'", "event == 'push'"]) if (!jobs.film.if.includes(`github.event.workflow_run.${needed}`)) problems.push(`the film does not ask for ${needed}`);
    if (jobs.publish.if !== "${{ !cancelled() && needs.film.outputs.films != '' }}") problems.push("the comment does not come after a film that failed");
    if (/continue-on-error/.test(JSON.stringify(jobs.film.steps.filter(({ run }) => run)))) problems.push("a film that failed is green");
    if (!read("deploy-film.yml", all).concurrency.group.includes("github.event.workflow_run.id")) problems.push("GitHub can drop the film of a deploy");
    if (/issue (create|edit)|issues: write/.test(all["deploy-film.yml"])) problems.push("it opens an issue");
    return problems;
  },
  "the job that films has no right to write, and the job that writes runs no package": (all) => {
    const { film, publish } = read("deploy-film.yml", all).jobs;
    const problems = [];
    if (JSON.stringify(film.permissions) !== '{"actions":"read","contents":"read"}') problems.push("the rights of the film");
    if (JSON.stringify(publish.permissions) !== '{"contents":"write","pull-requests":"write"}') problems.push("the rights of the comment");
    if (publish.steps.some(({ run = "" }) => /npm|npx|film-proof make/.test(run))) problems.push("a package in the job that writes");
    if (/secrets\./.test(JSON.stringify(publish))) problems.push("a secret in the job that writes");
    for (const { uses = "", with: given } of [...film.steps, ...publish.steps]) if (uses.startsWith("actions/checkout@") && given["persist-credentials"] !== false) problems.push("the token stays in the checkout");
    return problems;
  },
  "the code of a branch runs in no job that can sign in": (all) => {
    const problems = [];
    for (const [name, { steps = [], permissions }] of ["deploy-branch.yml", "deploy-branch-stage.yml"].flatMap((file) => jobsOf(read(file, all)))) {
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
  "each job that takes the deploy role is in a called workflow that the role trusts": (all) => {
    const problems = [];
    for (const file of Object.keys(all).filter((name) => /role-to-assume:.*AWS_DEPLOY_ROLE_ARN/.test(all[name]))) {
      const { on } = read(file, all);
      if (Object.keys(on).join() !== "workflow_call") problems.push(`${file} has another trigger than a call, and then GitHub does not say what the claim holds`);
      if (!TRUSTED.includes(file)) problems.push(`the role does not trust ${file}`);
    }
    // The trust takes the file of main alone, so AWS refuses the deploy of a call by another ref. A call with ./ has the ref of its caller.
    for (const file of Object.keys(all)) {
      for (const [, called] of all[file].matchAll(/^\s*uses: (\S*\/(?:deploy-stage|deploy-branch-stage)\.yml\S*)/gm)) {
        if (!/^\.\/\.github\/workflows\/[\w-]+\.yml$/.test(called)) problems.push(`${file} calls ${called}, and not the file of its own commit`);
      }
    }
    // A caller that runs elsewhere than on main is refused. GitHub runs a schedule and a delete on the default branch.
    for (const [file, job] of Object.keys(all).flatMap((name) => jobsOf(read(name, all)).map(([, one]) => [name, one]))) {
      if (!TRUSTED.some((trusted) => job.uses?.endsWith(`/${trusted}`))) continue;
      const first = job.needs && !job.if ? read(file, all).jobs[job.needs] : job;
      if (!/github\.ref == 'refs\/heads\/main'/.test(first.if) && !/github\.event_name != 'workflow_dispatch'/.test(first.if)) problems.push(`${file} can call ${job.uses} on a branch`);
    }
    for (const file of TRUSTED) if (!all[file]) problems.push(`the role trusts ${file}, which is not there`);
    return problems;
  },
};

// Whether a push that changes one file starts deploy.yml, by GitHub's rules: "**" is any text, "*" any text with no "/", and the
// last pattern that fits decides. https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#filter-pattern-cheat-sheet
function isDeployed(file, all = texts) {
  const { paths } = read("deploy.yml", all).on.push;
  const fits = (pattern) => new RegExp(`^${pattern.split("**").map((part) => part.split("*").map(RegExp.escape).join("[^/]*")).join(".*")}$`).test(file);
  return paths.reduce((now, pattern) => (fits(pattern.replace(/^!/, "")) ? !pattern.startsWith("!") : now), false);
}

test("a push that changes what is live is deployed, and a push of text, a command or a task is not", () => {
  for (const file of ["infra/stacks/site.mjs", "package-lock.json", "site/public/index.html", "site/public/terms.md", "site/public/docs/a.md", "site/settings.mjs"]) assert.ok(isDeployed(file), file);
  for (const file of ["README.md", "infra/stacks/README.md", ".claude/settings.json", ".agentic-lib/kit.json", "measures/2027-01-01.json", "commands/20270101T000000Z-a.json", "tasks/heron/a.json"]) assert.ok(!isDeployed(file), file);
});

for (const [name, rule] of Object.entries(RULES)) test(name, () => assert.deepEqual(rule(texts), []));

const FAULTS = [
  [0, "deploy-check.yml", "  pull_request:\n", '  pull_request:\n    paths: ["infra/**"]\n'],
  [0, "deploy-check.yml", "    runs-on:", "    if: vars.X == 'on'\n    runs-on:"],
  [0, "deploy-check.yml", "    permissions:\n", "    permissions:\n      id-token: write\n"],
  [1, "deploy.yml", "cancel-in-progress: false", "cancel-in-progress: true"],
  [1, "deploy.yml", "  queue: max\n", ""],
  [1, "deploy-branch.yml", "group: deploy-branch-${{ inputs.branch || 'sweep' }}", "group: deploy"],
  [1, "deploy-stage.yml", "cancel-in-progress: false", "cancel-in-progress: true"],
  [2, "deploy.yml", "(needs.ci.result == 'skipped' && vars.DEPLOY_CI != 'on')", "needs.ci.result == 'skipped'"],
  [3, "deploy-stage.yml", "always() && inputs.way-back", "failure() && inputs.way-back"],
  [3, "deploy-stage.yml", "fetch-depth: 0", "fetch-depth: 1"],
  [3, "deploy-stage.yml", "run: bin/deploy smoke", "run: true"],
  [4, "deploy-branch.yml", "vars.DEPLOY_BRANCHES == 'on' && github.event_name != ", "github.event_name != "],
  [4, "deploy.yml", "vars.DEPLOY_CI == 'on' && ", ""],
  [4, "deploy-film.yml", "vars.DEPLOY_FILM == 'on' && ", ""],
  [5, "deploy-stage.yml", "        continue-on-error: true\n", ""],
  [5, "deploy-stage.yml", "vars.DEPLOY_FILM == 'on' && ", ""],
  [5, "deploy-stage.yml", "        run: bin/deploy good --stage", "        run: bin/film-proof make; bin/deploy good --stage"],
  [5, "deploy-film.yml", "github.event.workflow_run.conclusion == 'success' && ", ""],
  [5, "deploy-film.yml", "startsWith(github.event.workflow_run.path, '.github/workflows/deploy.yml') &&", ""],
  [5, "deploy-film.yml", "github.event.workflow_run.head_repository.full_name == github.repository &&", ""],
  [5, "deploy-film.yml", "${{ !cancelled() && needs.film.outputs.films != '' }}", "needs.film.outputs.films != ''"],
  [5, "deploy-film.yml", "        run: bin/film-proof make", "        continue-on-error: true\n        run: bin/film-proof make"],
  [5, "deploy-film.yml", "deploy-film-${{ inputs.run || github.event.workflow_run.id }}", "deploy-film"],
  [6, "deploy-film.yml", "      actions: read\n      contents: read\n", "      actions: read\n      contents: write\n"],
  [6, "deploy-film.yml", "        run: bin/film-proof publish", "        run: npm ci && bin/film-proof publish"],
  [7, "deploy-branch.yml", "    permissions:\n      contents: read\n    outputs:", "    permissions:\n      id-token: write\n      contents: read\n    outputs:"],
  [8, "deploy-stage.yml", "    timeout-minutes: 55\n", ""],
  [8, "deploy-branch.yml", 'stage-of "$BRANCH"', "stage-of ${{ inputs.branch }}"],
  [9, "deploy-branch-stage.yml", "  workflow_call:\n", "  workflow_dispatch:\n  workflow_call:\n"],
  [9, "deploy-branch.yml", "uses: ./.github/workflows/deploy-branch-stage.yml", "uses: owner/app/.github/workflows/deploy-branch-stage.yml@other"],
  [9, "deploy.yml", "vars.DEPLOY_CI == 'on' && github.ref == 'refs/heads/main'", "vars.DEPLOY_CI == 'on'"],
  [9, "deploy-branch.yml", " && github.ref == 'refs/heads/main'", ""],
  [9, "deploy.yml", "jobs:\n", "# role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}\njobs:\n"],
  [8, "deploy-check.yml", "@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7", "@v7"],
];
for (const [index, file, from, to] of FAULTS) {
  const [name, rule] = Object.entries(RULES)[index];
  test(`"${name}" finds the fault "${(to || `no ${from}`).trim().replace(/\s+/g, " ")}" in ${file}`, () => {
    assert.ok(texts[file].includes(from), "the fault has its place");
    assert.notDeepEqual(rule({ ...texts, [file]: texts[file].replace(from, to) }), []);
  });
}
