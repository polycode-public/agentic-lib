// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/operation, which describes its use.

import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import deploy from "../../deploy/settings.mjs";
import { namesOf } from "../../infra/lib/names.mjs";
import settings from "../../operation/settings.mjs";
import { makeGh } from "../github-settings/gh.mjs";
import { HERE, readRepositories } from "../repositories.mjs";
import { collect, propose, SECRET, take, turn, writePrompt } from "../operation/agent.mjs";
import { makeAws, readAddress, readAlarms } from "../operation/aws.mjs";
import { decide, readIssues, write } from "../operation/issues.mjs";
import { measure } from "../operation/measures.mjs";
import { probe } from "../operation/probe.mjs";

const USAGE = "usage: bin/operation look|watch|take, measures [--days <count>], agent on|off, prompt|collect|propose <issue>";

const names = namesOf(readRepositories().supervisor, {});
const { repository } = names;
const gh = makeGh();
const giveOutput = (name, value) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);

// { signals, problems }. A problem is a thing that was not read.
async function signalsNow() {
  const aws = makeAws(names);
  const problems = [];
  const signals = [];
  try {
    signals.push(...readAlarms(aws, names));
  } catch (error) {
    problems.push(error.message);
  }
  // The holding page is on by the will of a person.
  if (process.env.DEPLOY_HOLDING === "on") problems.push("the address was not asked, because the holding page is on");
  else {
    try {
      const address = settings.address ?? readAddress(aws, names, deploy.address);
      signals.push(await probe({ address, settings, root: HERE, smoke: deploy.smoke, cause: `${names.prefix}-${deploy.address.stack}` }));
    } catch (error) {
      problems.push(error.message);
    }
  }
  return { signals, problems };
}

const commands = {
  async look() {
    const { signals, problems } = await signalsNow();
    for (const { cause, name, state, text } of signals) console.log(`${state === "off" ? "good" : state === "on" ? "FAULT" : "no figures"}  ${cause}  ${name}${state === "on" ? `: ${text}` : ""}`);
    for (const problem of problems) console.log(`not read  ${problem}`);
    if (problems.length > 0 || signals.some(({ state }) => state === "on")) process.exitCode = 1;
  },
  async watch() {
    const { signals, problems } = await signalsNow();
    const { GITHUB_SERVER_URL: server, GITHUB_RUN_ID: id } = process.env;
    const actions = decide({ signals, issues: readIssues(gh, repository), now: Date.now(), complete: problems.length === 0, settings, run: id && `${server}/${repository}/actions/runs/${id}` });
    write(gh, repository, actions);
    if (actions.length === 0) console.log("nothing to write");
    // A watch that cannot see must not look like a system that is well.
    for (const problem of problems) console.error(`not read: ${problem}`);
    if (problems.length > 0 && process.env.DEPLOY_HOLDING !== "on") process.exitCode = 1;
  },
  take() {
    const number = take(gh, repository, settings.agent, Date.now());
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
  prompt: ({ word }) => writePrompt(gh, repository, HERE, word),
  collect: () => collect(HERE, process.env[SECRET]),
  propose: ({ word }) => propose(gh, repository, HERE, word),
};

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { days: { type: "string" } } });
  const [name, word, ...rest] = positionals;
  const needs = { agent: /^(on|off)$/, prompt: /^\d+$/, collect: /^\d+$/, propose: /^\d+$/ }[name];
  if (!Object.hasOwn(commands, name ?? "") || rest.length > 0 || (needs ? !needs.test(word ?? "") : word !== undefined)) throw Object.assign(new Error(USAGE), { usage: true });
  await commands[name]({ ...values, word });
} catch (error) {
  const usage = error.usage || error.code?.startsWith("ERR_PARSE_ARGS");
  console.error(usage ? USAGE : `bin/operation: ${error.message}`);
  process.exitCode = usage ? 2 : 1;
}
