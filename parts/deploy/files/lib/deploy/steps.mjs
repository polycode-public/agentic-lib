// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The steps of a deploy: change, smoke, good and back. bin/deploy says what each one does.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changedSince, checkReserves, explainAll, lastRefusal, marksOf } from "./causes.mjs";
import { chooseFor, synthesise, treeOf } from "./tree.mjs";

const short = (version) => version.slice(0, 12);

// The line goes to the log and to the page of the run.
export function say(text, { bad = false } = {}) {
  console.log(bad && process.env.GITHUB_ACTIONS ? `::error::${text}` : text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
}

export function run(root, env, program, ...words) {
  const { status, error } = spawnSync(program, words, { cwd: root, stdio: "inherit", env });
  if (error || status !== 0) throw new Error(`${program} ${words.join(" ")} ended with ${error?.message ?? status}`);
}

const withoutKeys = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|PROFILE)$/.test(name)));

export function addressOf({ settings, names }, outputs) {
  const { stack, output } = settings.address;
  const address = outputs[`${names.prefix}-${stack}`]?.[output];
  if (!address) throw new Error(`the stack ${names.prefix}-${stack} has no output ${output}. deploy/settings.mjs names both`);
  return address.endsWith("/") ? address : `${address}/`;
}

// Whether the last good version has this one in its history, and more.
function isOlder(tree, version, good) {
  if (!good || good === version) return false;
  return spawnSync("git", ["-C", tree.root, "merge-base", "--is-ancestor", version, good], { stdio: "ignore" }).status === 0;
}

// Puts the version of the tree live. With no change in any template, the CDK does not run. `force` deploys each stack, for a
// stack that a person changed by hand.
export async function change(tree, live, { force = false } = {}) {
  const good = live.lastGood();
  const version = tree.version();
  // GitHub starts the runs that wait in the order in which each one began to wait. A person can still run an old one again.
  if (isOlder(tree, version, good?.version)) throw new Error(`${good.version} is newer than ${version}, and it is the last good version. To serve an older one, revert the commits after it on main`);
  const { folder, stacks } = await synthesise(tree);
  const parametersFor = await chooseFor(tree.names, live, stacks);
  const changed = stacks.filter(({ name, digest }) => force || good?.stacks[name] !== digest).map(({ id }) => id);
  if (changed.length > 0) checkReserves(live, stacks);
  if (changed.length > 0 || stacks.some(({ publish }) => publish)) live.keep({ version: good?.version ?? null, stacks: {}, tried: { version, at: new Date().toISOString() } });
  if (changed.length > 0) {
    await live.settled(stacks);
    const mine = stacks.filter(({ id }) => changed.includes(id));
    const marks = marksOf(live, mine);
    try {
      run(tree.root, { ...live.signedIn, ...tree.environment }, "npx", "--no-install", "cdk", "deploy", ...changed, "--app", folder, "--require-approval", "never", ...parametersFor((name) => stacks.some((one) => one.name === name && changed.includes(one.id))));
    } catch (error) {
      const why = explainAll(live, () => changedSince(live, mine, marks));
      throw new Error(why || `the CDK stopped, and AWS took no stack back. The lines of the CDK above name the cause (${error.message})`, { cause: error });
    }
  } else console.log("no template changed, so the CDK does not run");

  const outputs = {};
  for (const { name, region, publish } of stacks) {
    outputs[name] = live.outputs({ name, region });
    if (!outputs[name]) throw new Error(`the stack ${name} is not there`);
    if (publish) console.log(`${name}: ${await publish(outputs[name], { as: live.as, names: tree.names, root: tree.root, version })}`);
  }
  const done = { version, address: addressOf(tree, outputs), outputs, stacks: Object.fromEntries(stacks.map(({ name, digest }) => [name, digest])) };
  mkdirSync(join(tree.root, "target"), { recursive: true });
  writeFileSync(join(tree.root, "target/deploy.json"), JSON.stringify(done));
  console.log(`${short(version)} is live at ${done.address}`);
  return done;
}

export const changed = ({ root }) => JSON.parse(readFileSync(join(root, "target/deploy.json"), "utf8"));

// The journeys of `wanted` of which no test passed, by the report of Playwright. It ends well when each test is skipped, and when
// one name of several fits no file.
export function notPassed(wanted, report) {
  const passed = new Set();
  const read = (suite, file) => {
    for (const { tests = [] } of suite.specs ?? []) if (tests.some(({ results = [] }) => results.at(-1)?.status === "passed")) passed.add(file);
    for (const inner of suite.suites ?? []) read(inner, file);
  };
  for (const suite of report.suites ?? []) read(suite, suite.file.split("/").at(-1));
  return wanted.filter((name) => !passed.has(`${name}.behaviour.js`));
}

// Throws when the live system is wrong.
export async function smoke(tree, { address, outputs }) {
  if (tree.names.holding) {
    const { ask } = await tree.load("infra/lib/proof.mjs");
    const { holdingPage } = await tree.load("infra/lib/holding.mjs");
    const { text } = await ask(address, { status: [503], wait: Number(process.env.DEPLOY_PAUSE ?? 5000) });
    if (text.trim() !== holdingPage().trim()) throw new Error(`${address} answers 503 with another page than deploy/holding.html`);
    return;
  }
  const { stacks } = await synthesise(tree);
  for (const { name, prove } of stacks) console.log(`${name}: ${await prove(outputs[name])}`);
  const wanted = tree.settings.smoke;
  if (wanted.length === 0) throw new Error("deploy/settings.mjs names no smoke journey, so nothing says that this version is good");
  const report = join(tree.root, "target/behaviour/results.json");
  rmSync(report, { force: true });
  // A journey needs no key of AWS, so it gets none.
  run(tree.root, { ...withoutKeys(process.env), BASE_URL: address }, "npm", "run", "test:behaviour", "--", ...wanted.map((name) => `/${name}\\.behaviour\\.js$`));
  const missing = notPassed(wanted, existsSync(report) ? JSON.parse(readFileSync(report, "utf8")) : {});
  if (missing.length > 0) throw new Error(`no test passed in the smoke journey ${missing.join(", ")}`);
}

// A holding page passes no journey, so the last good version stays the one before it.
//
// target/good.json is for the workflow deploy-film: what serves now, and what served before.
export function good(tree, live, { version, stacks, address }) {
  const held = tree.names.holding;
  const before = live.lastGood()?.version ?? null;
  live.keep(held ? { version: before, stacks, held } : { version, stacks });
  say(held ? `The holding page serves. The last good version stays as it was.` : `${version} serves. It is the last good version of ${tree.names.stage}.`);
  if (!held) writeFileSync(join(tree.root, "target/good.json"), JSON.stringify({ version, before, address }));
}

// Answers whether a version that passed the smoke journey serves at the end.
export async function back(tree, live, { load = treeOf } = {}) {
  const now = tree.version();
  const last = live.lastGood();
  // Before the way back, because it changes the stacks.
  // A run that stopped before its first change has no refusal, and that of an earlier run is not its fault.
  const why = (last?.tried?.version === now && lastRefusal(live, tree.names, Date.parse(last.tried.at))) || "The last lines of the job deploy name the fault";
  if (!last?.version) {
    say(`${now} did not become good. There is nothing to go back to, because no version before it passed the smoke journey. ${why}. Correct that and push to main: the next deploy starts again by itself.`, { bad: true });
    return false;
  }
  const { version } = last;
  if (Object.keys(last.stacks).length > 0 && version === now && !last.held) {
    say(`${now} passed the smoke journeys, serves, and is the last good version. A step after them failed.`, { bad: true });
    return true;
  }
  if (Object.keys(last.stacks).length > 0) {
    say(`${now} did not become good. Its run changed nothing that is live, so ${last.held ? "the holding page" : version} still serves. ${why}.`, { bad: true });
    return true;
  }
  const git = (...words) => run(tree.root, process.env, "git", ...words);
  const root = join(tree.root, "target/last-good");
  try {
    git("merge-base", "--is-ancestor", version, now);
    rmSync(root, { recursive: true, force: true });
    git("worktree", "prune");
    git("worktree", "add", "--detach", root, version);
    for (const words of [["ci"], ["run", "build", "--if-present"]]) run(root, withoutKeys(process.env), "npm", ...words);
    const old = await load(root, { stage: tree.names.stage });
    const done = await change(old, live);
    // After the deploy: a browser that does not arrive must not leave the bad version live.
    run(root, withoutKeys(process.env), "npx", "playwright", "install", "--with-deps", "chromium");
    await smoke(old, done);
    live.keep({ version, stacks: done.stacks, ...(old.names.holding && { held: true }) });
  } catch (error) {
    say(`${now} did not become good, and the way back to ${version} failed: ${error.message}. It is not known that what serves is good. A person must look now.`, { bad: true });
    return false;
  }
  const again = tree.names.holding ? `The holding page serves, in front of ${version}, the last good version.` : `${version}, the last good version, serves again.`;
  say(`${now} did not become good. ${again} ${why}.`, { bad: true });
  return true;
}
