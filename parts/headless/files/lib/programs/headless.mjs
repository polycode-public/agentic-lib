// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/headless, which describes its use.

import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import settings from "../../headless/settings.mjs";
import { dollars } from "../agent/budget.mjs";
import { setVariable, stopRuns } from "../agent/switch.mjs";
import { makeGh } from "../github-settings/gh.mjs";
import { ACCEPTED, CAPS, checkFor, DAILY, FOR, forOf, ON, readCaps, ROLE, SECRET, SHARES, SWITCH } from "../headless/caps.mjs";
import { BRANCH, checkHands, DELETED, lastByHand, makeLedger, pushOf, readMonth, spentOf } from "../headless/ledger.mjs";
import { close, collect, propose, take } from "../headless/run.mjs";
import { HERE, readRepositories } from "../repositories.mjs";

const USAGE = `usage: bin/headless look, on [--run <usd> --day <usd> --month <usd>], off, daily <skill>|off, accept
       in the workflow: take, collect --tree <folder>, close, propose`;

const gh = makeGh();
const { env } = process;
const repository = env.GITHUB_REPOSITORY ?? readRepositories().supervisor.github;
const now = Date.now();
const set = (name, value) => setVariable(gh, repository, name, value);
const give = (file, text) => file && appendFileSync(file, text);

// The variables by name. A run has them in its environment. The organisation's come first, because one of the repository replaces it.
function readVariables() {
  if (env.GITHUB_ACTIONS === "true") return Object.fromEntries([SWITCH, ...Object.values(CAPS), SHARES, DAILY, ACCEPTED, FOR, ROLE].map((name) => [name, env[name] ?? ""]));
  // GitHub gives 30 at a time and no more.
  const all = (kind, page = 1) => {
    const { variables } = gh.read(`repos/${repository}/actions/${kind}?per_page=30&page=${page}`, [404], { variables: [] });
    return variables.length < 30 ? variables : [...variables, ...all(kind, page + 1)];
  };
  return Object.fromEntries(["organization-variables", "variables"].flatMap((kind) => all(kind)).map(({ name, value }) => [name, value]));
}

const ownerOf = () => gh.get(`repos/${repository}`).owner.id;
const isMaySkill = (name) => settings.skills.includes(name);

function look() {
  const variables = readVariables();
  console.log(`switch     ${variables[SWITCH] === "on" ? "on" : "off"}`);
  console.log(`sign-in    ${variables[ROLE] ? `Amazon Bedrock, ${settings.model.bedrock}` : `the secret ${SECRET}, ${settings.model.key}`}`);
  console.log(`each day   ${variables[DAILY] && variables[DAILY] !== "off" ? `/${variables[DAILY]}` : "nothing"}`);
  const { lines } = readMonth(gh, repository, now);
  const spent = spentOf(lines, now);
  for (const { start, run, skill, model, by, cap, cost, result } of lines) console.log(`${start}  /${skill}  ${cost === null ? `${cap} (its cap, the cost is not known)` : cost} USD  ${result}  by ${by}  ${model}  run ${run}`);
  let caps;
  try {
    caps = readCaps({ variables: { ...variables, [SWITCH]: "on" }, settings, repository });
  } catch {
    console.log(`caps       not set. A person sets them: ${ON} (these caps are provisional)`);
    console.log(`taken      ${spent.day} USD today, ${spent.month} USD this month`);
    return;
  }
  console.log(`caps       ${caps.run} USD a run, ${caps.day} a day, ${caps.month} a month`);
  for (const period of ["day", "month"]) console.log(`${period.padEnd(10)} ${spent[period]} USD taken, ${Math.max(0, dollars(caps[period] - spent[period]))} left`);
  for (const [name, check] of [["ledger", () => checkHands(gh, repository, variables[ACCEPTED])], ["owner", () => variables[SWITCH] === "on" && checkFor(ownerOf(), variables)]]) {
    try {
      check();
    } catch (error) {
      console.log(`${name.padEnd(10)} ${error.message}`);
    }
  }
}

function on(given) {
  const names = Object.keys(CAPS);
  const some = names.filter((name) => given[name] !== undefined);
  if (some.length > 0 && some.length < names.length) throw new Error("give the three caps, or none of them to keep those that are set");
  const variables = readVariables();
  const next = { ...variables, [SWITCH]: "on", ...Object.fromEntries(some.map((name) => [CAPS[name], given[name]])) };
  const caps = readCaps({ variables: next, settings, repository });
  if (!variables[ROLE] && !gh.read(`repos/${repository}/actions/secrets/${SECRET}`, [404], null)) throw new Error(`there is no sign-in to a model. A person makes one: the secret ${SECRET}, or the role of Amazon Bedrock by bin/headless-setup`);
  for (const name of some) set(CAPS[name], given[name]);
  const made = makeLedger(gh, repository);
  if (made) {
    set(ACCEPTED, pushOf(gh, repository, made));
    console.log(`made the branch ${BRANCH}. This month starts at 0`);
  }
  set(FOR, forOf(ownerOf(), variables));
  set(SWITCH, "on");
  console.log(`headless runs are on: ${caps.run} USD a run, ${caps.day} a day, ${caps.month} a month. Nothing starts by itself until bin/headless daily <skill>. bin/headless off stops all`);
}

function off() {
  set(SWITCH, "off");
  const { stopped, left } = stopRuns(gh, repository, "headless.yml");
  if (left.length > 0) throw new Error(`headless runs are off, and ${stopped} were stopped. GitHub did not cancel ${left.join(", ")}. Look whether they ended: gh run list -R ${repository} --workflow headless.yml`);
  console.log(`headless runs are off, and ${stopped} were stopped`);
}

function daily(word) {
  if (word !== "off" && !isMaySkill(word)) throw new Error(`headless/settings.mjs does not let the skill ${word} run`);
  set(DAILY, word);
  console.log(word === "off" ? "nothing starts by itself" : `/${word} starts once a day, while the switch is on`);
}

function accept() {
  const last = lastByHand(gh, repository);
  if (!last) throw new Error("nobody changed the ledger by hand");
  if (last.type === DELETED) throw new Error(`${last.login} deleted the ledger, so there is nothing to accept. bin/headless on makes a new one`);
  set(ACCEPTED, last.id);
  console.log(`accepted the ledger as ${last.login} left it, at ${last.after}`);
}

const commands = {
  look,
  on,
  off,
  daily: ({ word }) => daily(word),
  accept,
  take() {
    const event = { name: env.EVENT, actor: env.ACTOR, label: env.LABEL, issue: env.ISSUE, skill: env.SKILL, words: env.WORDS, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT };
    const values = take({ gh, repository, owner: env.GITHUB_REPOSITORY_OWNER_ID, root: HERE, settings, variables: readVariables(), event, now });
    for (const [name, value] of Object.entries(values ?? {})) give(env.GITHUB_OUTPUT, `${name}=${value}\n`);
    if (values) console.log(`the run has ${values.stop} USD`);
  },
  collect: ({ tree }) => collect(HERE, resolve(tree ?? HERE), [env[SECRET], env.AWS_SECRET_ACCESS_KEY, env.AWS_SESSION_TOKEN]),
  close() {
    const { cost, result } = close({ gh, repository, root: HERE, line: env.LINE });
    console.log(`${result}: ${cost === null ? "the cost is not known, so the run took its cap" : `${cost} USD`}`);
  },
  propose() {
    const { text, seen } = propose({ gh, repository, root: HERE, settings, line: env.LINE, issue: env.ISSUE ?? "" });
    give(env.GITHUB_STEP_SUMMARY, `${text}\n`);
    if (!seen) throw new Error("the change is in no pull request. The summary of this run says why");
  },
};

try {
  const text = { type: "string" };
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { run: text, day: text, month: text, tree: text } });
  const [name, word, ...rest] = positionals;
  const takes = { on: ["run", "day", "month"], collect: ["tree"] }[name] ?? [];
  const isRight = Object.hasOwn(commands, name ?? "") && rest.length === 0 && (name === "daily") === (word !== undefined) && Object.keys(values).every((option) => takes.includes(option));
  if (!isRight) throw Object.assign(new Error(USAGE), { usage: true });
  await commands[name]({ ...values, word });
} catch (error) {
  // A program that this one started gives its exit status as the code.
  const usage = error.usage || String(error.code).startsWith("ERR_PARSE_ARGS");
  console.error(usage ? USAGE : `bin/headless: ${error.message}`);
  process.exitCode = usage ? 2 : 1;
}
