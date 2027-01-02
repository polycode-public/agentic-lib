#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The calls of RemoteTrigger that set up the supervisor in the cloud for one product, or that stop it. It prints them as
// JSON, in their order, and sends none.
//
//   node .claude/skills/cloud-supervisor/calls.mjs <product> [--environment <env_ id>] [--tick-model <id>]
//                                                            [--worker-model <id>] [--minute <0 to 59>]
//                                                            --app-has-them
//   node .claude/skills/cloud-supervisor/calls.mjs access <product>
//                                                               what a person gives the Claude GitHub App first, in one visit. With
//                                                               each repository there, as GitHub says it, no visit and no
//                                                               --app-has-them
//   node .claude/skills/cloud-supervisor/calls.mjs stop
//   node .claude/skills/cloud-supervisor/calls.mjs form <set>   the address of GitHub's own form, filled in with the
//                                                               command that starts the set
//
// <product> is a short name of repositories.toml. In a repository that is its own supervisor it is `supervisor`. An option
// wins over its key in the table [supervisor]: cloud_environment, cloud_tick_model, cloud_worker_model and cloud_minute. With
// no cloud_environment, the id is that of the part cloud-workers, when it keeps one in new-cloud-session/environment.txt.
//
// made.json holds the ids of the cloud tasks and the events that each one has, because the API lists no events
// and a second copy of an event starts a second session.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { formAddress, makeId, textOf } from "../../../lib/board/send.mjs";
import { HERE, isAlone, readRepositories } from "../../../lib/repositories.mjs";
import { readClaudeApp } from "../../../lib/state/claude-app.mjs";
import { parseCommand } from "../../../lib/state/command-list.mjs";
import { makeRun } from "../../../lib/state/run.mjs";

export const MADE = join(HERE, ".claude/skills/cloud-supervisor/made.json");
const HALF_A_YEAR = 180 * 24 * 60 * 60 * 1000;
const isModel = (value) => /^claude-[a-z0-9.-]+(\[1m\])?$/.test(value);

// Each setting: its key in [supervisor], its option, the value when nobody gives one, and its form.
const SETTINGS = {
  environment: { key: "cloud_environment", option: "environment", fits: (value) => /^env_[A-Za-z0-9]+$/.test(value), is: "the env_ id of a cloud environment" },
  tickModel: { key: "cloud_tick_model", option: "tick-model", other: "claude-haiku-5-5", fits: isModel, is: "the id of a model" },
  workerModel: { key: "cloud_worker_model", option: "worker-model", other: "claude-sonnet-5-6", fits: isModel, is: "the id of a model" },
  minute: { key: "cloud_minute", option: "minute", other: "17", fits: (value) => /^([0-9]|[1-5][0-9])$/.test(value), is: "a minute from 0 to 59" },
};

// The id that `new-cloud-session.sh environment <env_ id>` keeps. lib/pools.sh reads the key and the file in the same order.
export function keptEnvironment(here = HERE) {
  const file = join(here, ".claude/skills/new-cloud-session/environment.txt");
  if (!existsSync(file)) return undefined;
  return readFileSync(file, "utf8").split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("#"))?.split(/\s/)[0];
}

export function settingsOf(supervisor, options = {}, environment = undefined) {
  return Object.fromEntries(
    Object.entries(SETTINGS).map(([name, { key, option, other, fits, is }]) => {
      const value = options[option] ?? supervisor[key] ?? (name === "environment" ? environment : other);
      if (value === undefined) throw new Error(`nothing gives ${is}: write ${key} in the table [supervisor] of repositories.toml, or give --${option}`);
      if (!fits(value)) throw new Error(`${value} is not ${is} (${key}, or --${option})`);
      return [name, value];
    }),
  );
}

// A cloud session clones a repository into a folder with its name on GitHub.
const nameOf = ({ github }) => github.split("/")[1];
const home = (repository) => `/home/user/${nameOf(repository)}`;

// With one source the session loads the hooks of the repository. Its guard refuses a push to main that is not alone in its
// call, so a `cd` in front of one would stop the tick.
const places = (supervisor, product) =>
  product === supervisor
    ? `The repository ${nameOf(supervisor)} is its own supervisor: it holds the board, and it is the product. Its clone is ${home(supervisor)}, and each call of Bash starts there. Its hooks run in this session. Make each push a call of its own, with no \`cd\` before it. When a hook denies a call, do not send the call again in another form.`
    : `The supervisor is the repository ${nameOf(supervisor)}, and its clone is ${home(supervisor)}. The product is ${nameOf(product)}, and its clone is ${home(product)}. No hook runs in this session. Start each call of Bash with \`cd ${home(supervisor)} && \`.`;

const SET_BRANCH = "the branch claude/<set>-set of an approved set, or claude/<set>-set-<n> when its document has a landing number, and open and merge its one pull request, each only by the commands that the skill names";

const tickPrompt = (supervisor, product, model) => {
  const pushes = product === supervisor ? `You may push the branches main and tick. You may also push ${SET_BRANCH}.` : `In the supervisor you may push the branches main and tick. In the product you may push ${SET_BRANCH}.`;
  return `You are one tick of the supervisor, in the cloud. ${places(supervisor, product)} First read .claude/skills/tick/SKILL.md there, whole. Then do one tick as it says, with the section "The lanes of a set in the cloud", and end. Your model id is ${model}. ${pushes} Never push with force, and push nothing else.`;
};

const workerPrompt = (supervisor, product, model) => {
  const pushes = product === supervisor ? "You may push one branch claude/<set>-<task> and nothing else, and never main. Leave the clone on main: bin/lane claim makes a worktree for the task." : "You may push one branch claude/<set>-<task> of the product and nothing else. Write nothing to the supervisor.";
  return `You are one worker of the supervisor, in the cloud. ${places(supervisor, product)} Read .claude/skills/tick/worker.md there, whole, do one task as it says, and end. Your model id is ${model}. ${pushes} Never push with force.`;
};

const jobOf = (sources, environment, model, content) => ({
  ccr: {
    environment_id: environment,
    events: [{ data: { message: { content, role: "user" }, parent_tool_use_id: null, session_id: "", type: "user", uuid: randomUUID() } }],
    session_context: {
      allowed_tools: ["Bash", "Read", "Write", "Edit", "Glob", "Grep"],
      model,
      sources: sources.map(({ github }) => ({ git_repository: { url: `https://github.com/${github}` } })),
    },
  },
});

const idOf = (made, task) => made[task].id ?? `<the id that the create call of the ${task} answers>`;
// The record of an event is its name and the address of its repository, because a table of repositories.toml can get another repository, and a copy of a
// template has the made.json of the template. A record of an earlier version has the name alone, and counts for the repository that the table has now.
const recordOf = (event, { github }) => `${event}=${github.toLowerCase()}`;
const hasEvent = (made, [task, event], repository) => [recordOf(event, repository), event].some((one) => made[task].events.includes(one));
const eventCall = (does, made, [task, event], repository, clauses) =>
  !hasEvent(made, [task, event], repository) && {
    does,
    records: [task, recordOf(event, repository)],
    action: "create_webhook_trigger",
    body: { hook_type: "app", source: "github", scope_id: `github.com/${repository.github}`, events: ["push"], routine_trigger_id: idOf(made, task), filter: { clauses } },
  };
// Each call that switches a task on takes the connectors away, because somebody can have added one on claude.ai since.
const updateCall = (does, id, body) => ({ does, action: "update", trigger_id: id, body: { enabled: true, clear_mcp_connections: true, ...body } });
const createCall = (does, task, body) => ({ does, makes: task, action: "create", body: { name: `supervisor: ${task}`, enabled: true, clear_mcp_connections: true, ...body } });
const onMain = (path) => [
  { field: "push.branch", op: "FILTER_OP_EQ", values: ["main"] },
  { field: "push.paths_changed", op: "FILTER_OP_GLOB", values: [path] },
];

function productOf(repositories, name) {
  const alone = isAlone(repositories);
  const product = Object.hasOwn(repositories, name) ? repositories[name] : null;
  if (!product) throw new Error(`${name} is no repository of repositories.toml`);
  if (alone !== (name === "supervisor")) throw new Error("supervisor is a product only when repositories.toml has no other table: name one of the others");
  if (product.own_merge_gate === "yes") throw new Error(`${name} has a merge gate that a cloud session cannot run, so its sets do not merge in the cloud`);
  // bin/lane looks for a product at its folder, and the cloud gives the clone its name on GitHub.
  if (!alone && product.folder !== nameOf(product)) throw new Error(`the folder of ${name} is ${product.folder}, and a cloud session clones it as ${nameOf(product)}: bin/lane would not find it there`);
  return product;
}

export function setUpCalls(productName, { made, repositories, settings, now = new Date() }) {
  const { supervisor } = repositories;
  const product = productOf(repositories, productName);
  const sources = [...new Set([supervisor, product])];
  const { environment, tickModel, workerModel, minute } = settings;
  const tick = { cron_expression: `${minute} * * * *`, job_config: jobOf(sources, environment, tickModel, tickPrompt(supervisor, product, tickModel)) };
  const worker = { job_config: jobOf(sources, environment, workerModel, workerPrompt(supervisor, product, workerModel)) };
  // claude.ai wants a schedule also for a task that an event starts, so the one date of the worker is half a year away.
  // A task is switched off after its one date, so each set-up moves it.
  const noSchedule = { run_once_at: `${new Date(now.getTime() + HALF_A_YEAR).toISOString().slice(0, 10)}T12:00:00Z` };
  return [
    !made.tick.id && createCall("makes the tick, switched off until the last call", "tick", { ...tick, enabled: false }),
    // Before the rest, because claude.ai refuses it when the Claude GitHub App has no access to the product, and nothing runs then.
    eventCall("a worker's push starts the tick", made, ["tick", `branches:${productName}`], product, [{ field: "push.branch", op: "FILTER_OP_GLOB", values: ["claude/*"] }]),
    made.worker.id ? updateCall("the worker gets the product and a new date, and goes on", made.worker.id, { ...noSchedule, ...worker }) : createCall("makes the worker. Its one date is half a year away, because a task file starts it", "worker", { ...noSchedule, ...worker }),
    eventCall("a task file on main starts the worker", made, ["worker", "tasks"], supervisor, onMain("tasks/**")),
    eventCall("a command on main starts the tick", made, ["tick", "commands"], supervisor, onMain("commands/**")),
    updateCall("the tick gets the product and goes on, with one run an hour for a push that was lost", idOf(made, "tick"), tick),
  ].filter(Boolean);
}

const APP_PAGE = "https://github.com/apps/claude/installations/select_target";

// The repositories for which nothing proves that the Claude GitHub App has them. claude.ai refuses a task for a private repository that the app
// lacks, and an event for each one that it lacks. So a recorded event is a proof, and so is what GitHub
// says of the app, when the person may read it (`found`, from lib/state/claude-app.mjs).
export function withoutProof(productName, { made, repositories, found = {} }) {
  const { supervisor } = repositories;
  const product = productOf(repositories, productName);
  const proven = new Set();
  if (hasEvent(made, ["tick", `branches:${productName}`], product)) proven.add(product);
  if (hasEvent(made, ["worker", "tasks"], supervisor) || hasEvent(made, ["tick", "commands"], supervisor)) proven.add(supervisor);
  return [...new Set([supervisor, product])].filter((one) => !proven.has(one) && found[one.github]?.answer !== "has");
}

// The one visit of the person, as text. Two owners are two pages.
export function accessSteps(productName, { made, repositories, found = {} }) {
  const missing = withoutProof(productName, { made, repositories, found });
  const known = Object.entries(found).filter(([github]) => missing.length === 0 || missing.some((one) => one.github === github)).map(([github, { answer, why }]) => `${answer} ${github}: ${why}`);
  if (missing.length === 0) return ["The Claude GitHub App has each repository, so no visit is needed.", ...(known.length ? known : ["An event of each is made."])].join("\n");
  const owners = Object.groupBy(missing, ({ github }) => github.split("/")[0]);
  // The key is the page of this repository's owner.
  const pageOf = (owner) => (owner === repositories.supervisor.github.split("/")[0] && repositories.supervisor.claude_app) || APP_PAGE;
  const steps = Object.entries(owners).flatMap(([owner, list]) => [
    `Open ${pageOf(owner)} and choose ${owner}.`,
    `Under "Repository access" choose "Only select repositories", and add ${list.map(nameOf).join(" and ")}. "All repositories" has them too.`,
    "Press Save. A repository that the page only offers in its search is not in the list yet.",
  ]);
  return [`The Claude GitHub App needs ${missing.map(({ github }) => github).join(" and ")} before the first call:`, ...steps.map((step, index) => `${index + 1}. ${step}`), ...(known.length ? ["What GitHub says:", ...known] : [])].join("\n");
}

export const stopCalls = ({ tick, worker }) => [tick, worker].filter(({ id }) => id).map(({ id }) => ({ does: "off", action: "update", trigger_id: id, body: { enabled: false } }));

// GitHub's own form for a new file, filled in with the command start-set. Only a person can press Commit there.
export function startForm(set, { github, now = new Date() }) {
  const text = textOf({ command: "start-set", set });
  const { wrong } = parseCommand(text);
  if (wrong) throw new Error(wrong);
  return formAddress(github, makeId(now), text).address;
}

async function main() {
  const text = { type: "string" };
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { ...Object.fromEntries(Object.values(SETTINGS).map(({ option }) => [option, text])), "app-has-them": { type: "boolean" } } });
  const [what, set, ...rest] = positionals;
  if (!what || rest.length || ["form", "access"].includes(what) !== Boolean(set)) throw new Error("give one product of repositories.toml, access <product>, stop, or form <set>");
  const repositories = readRepositories();
  if (what === "form") {
    const file = `WAVE_SET_${set.toUpperCase()}.md`;
    if (!existsSync(join(HERE, file))) throw new Error(`there is no ${file} here`);
    return startForm(set, repositories.supervisor);
  }
  const made = JSON.parse(readFileSync(MADE, "utf8"));
  const product = what === "access" ? set : what;
  const ask = async () => ({ made, repositories, found: await readClaudeApp(makeRun(), withoutProof(product, { made, repositories }).map(({ github }) => github)) });
  if (what === "access") return accessSteps(product, await ask());
  if (what !== "stop" && !values["app-has-them"]) {
    const about = await ask();
    if (withoutProof(product, about).length > 0) throw new Error(`a call would fail part-way. ${accessSteps(product, about)}\nWhen the person did this, give --app-has-them`);
  }
  return JSON.stringify(what === "stop" ? stopCalls(made) : setUpCalls(what, { made, repositories, settings: settingsOf(repositories.supervisor, values, keptEnvironment()) }), null, 2);
}

// Node gives the module its real path, and keeps a symbolic link in argv.
if (existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1])) {
  try {
    console.log(await main());
  } catch (error) {
    console.error(`calls.mjs: ${error.message}`);
    process.exit(1);
  }
}
