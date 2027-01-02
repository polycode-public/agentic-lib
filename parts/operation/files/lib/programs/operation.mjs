// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/operation, which describes its use.

import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import deploy from "../../deploy/settings.mjs";
import { namesOf } from "../../infra/lib/names.mjs";
import settings from "../../operation/settings.mjs";
import { makeGh } from "../github-settings/gh.mjs";
import { HERE, readRepositories } from "../repositories.mjs";
import { collect, keepWritten, propose, SECRET, take, turn } from "../operation/agent.mjs";
import { makeAws, readAddress, readAlarms } from "../operation/aws.mjs";
import { BLIND, decide, readIssues, write } from "../operation/issues.mjs";
import { measure } from "../operation/measures.mjs";
import { probe } from "../operation/probe.mjs";

const USAGE = "usage: bin/operation look|watch|take, measures [--days <count>], agent on|off, propose <issue>, collect <issue> [--tree <folder>]";

const names = namesOf(readRepositories().supervisor, {});
const { repository } = names;
const gh = makeGh();
const giveOutput = (name, value) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);

const PAUSE = Number(process.env.OPERATION_PAUSE ?? 60000);
// One refusal can be a moment of AWS, so a read counts as failed when the next try fails too.
async function again(read) {
  try {
    return read();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
    return read();
  }
}

// An alarm of a new stack, and that of the bill, has its first figure within some hours.
const NO_FIGURES = 24 * 3600000;

// The number of an account is no text for an issue.
const withoutAccount = (text) => text.replace(/\b\d{12}\b/g, "<account>");

// { signals, problems, held }. A problem is a thing that was not read. `held` says that the holding page is on, by the will of a person.
async function signalsNow() {
  const aws = makeAws(names);
  const problems = [];
  const signals = [];
  const alarms = await readAlarms(aws, names, again);
  signals.push(...alarms.signals);
  problems.push(...alarms.problems);
  const held = process.env.DEPLOY_HOLDING === "on";
  if (!held) {
    try {
      const address = settings.address ?? (await again(() => readAddress(aws, names, deploy.address)));
      signals.push(await probe({ address, settings, root: HERE, smoke: deploy.smoke, cause: `${names.prefix}-${deploy.address.stack}` }));
    } catch (error) {
      problems.push(error.message);
    }
  }
  const silent = signals.filter(({ state, since }) => state === "unknown" && Date.now() - since > NO_FIGURES).map(({ name }) => `the alarm ${name} has had no figures for a day`);
  const text = withoutAccount([...problems, ...silent].join("\n"));
  signals.push({ cause: BLIND, name: "watch", state: text ? "on" : "off", since: text ? Date.now() : 0, text });
  return { signals, problems, held };
}

// GitHub starts a schedule late or not at all, and then nothing opens an issue. Answers the problem, or null.
const QUIET = 30 * 60000;
function watchIsQuiet() {
  const { workflow_runs: runs } = gh.get(`repos/${repository}/actions/workflows/operation-watch.yml/runs?branch=main&status=success&per_page=1`);
  if (runs.length === 0) return "no watch has ended well yet. Start one with: gh workflow run operation-watch.yml";
  return Date.now() - Date.parse(runs[0].updated_at) > QUIET ? `the last watch that ended well was at ${runs[0].updated_at}, so a fault after it can have no issue` : null;
}

const commands = {
  async look() {
    const { signals, problems, held } = await signalsNow();
    try {
      problems.push(...[watchIsQuiet()].filter(Boolean));
    } catch (error) {
      problems.push(error.message);
    }
    if (held) console.log("not asked  the address, because the holding page is on");
    for (const { cause, name, state, text } of signals) console.log(`${state === "off" ? "good" : state === "on" ? "FAULT" : "no figures"}  ${cause}  ${name}${state === "on" ? `: ${text}` : ""}`);
    for (const problem of problems) console.log(`not read  ${problem}`);
    if (problems.length > 0 || signals.some(({ state }) => state === "on")) process.exitCode = 1;
  },
  async watch() {
    const { signals, problems, held } = await signalsNow();
    const { GITHUB_SERVER_URL: server, GITHUB_RUN_ID: id } = process.env;
    const actions = decide({ signals, issues: readIssues(gh, repository), now: Date.now(), complete: problems.length === 0 && !held, settings, run: id && `${server}/${repository}/actions/runs/${id}` });
    const { written, problems: refused } = write(gh, repository, actions);
    keepWritten(HERE, written);
    if (actions.length === 0) console.log("nothing to write");
    // A watch that cannot see must not look like a system that is well.
    for (const problem of problems) console.error(`not read: ${problem}`);
    for (const problem of refused) console.error(`not written: ${problem}`);
    if (problems.length + refused.length > 0) process.exitCode = 1;
  },
  take() {
    const number = take(gh, repository, HERE, settings.agent, Date.now());
    giveOutput("issue", number ?? "");
    console.log(number ? `the agent reads issue ${number}` : "no issue for the agent");
  },
  measures({ days }) {
    const count = Number(days ?? 30);
    if (!Number.isInteger(count) || count < 1 || count > 365) throw new Error("--days must be a whole number from 1 to 365");
    console.log(`The last ${count} days of ${repository}`);
    for (const [name, { text }] of Object.entries(measure({ gh, aws: makeAws(names), repository, days: count }))) console.log(`${name}: ${text}`);
  },
  agent: ({ word }) => console.log(turn(gh, repository, settings.agent, word)),
  collect: ({ tree }) => collect(HERE, resolve(tree ?? HERE), process.env[SECRET]),
  propose: ({ word }) => propose(gh, repository, HERE, word),
};

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { days: { type: "string" }, tree: { type: "string" } } });
  const [name, word, ...rest] = positionals;
  const needs = { agent: /^(on|off)$/, collect: /^\d+$/, propose: /^\d+$/ }[name];
  if (!Object.hasOwn(commands, name ?? "") || rest.length > 0 || (needs ? !needs.test(word ?? "") : word !== undefined)) throw Object.assign(new Error(USAGE), { usage: true });
  await commands[name]({ ...values, word });
} catch (error) {
  // A program that this one started gives its exit status as the code.
  const usage = error.usage || String(error.code).startsWith("ERR_PARSE_ARGS");
  console.error(usage ? USAGE : `bin/operation: ${error.message}`);
  process.exitCode = usage ? 2 : 1;
}
