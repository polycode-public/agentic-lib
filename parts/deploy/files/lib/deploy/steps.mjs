// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The steps of a deploy: change, smoke, good and back. bin/deploy says what each one does.

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { synthesise, treeOf } from "./tree.mjs";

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

// Puts the version of the tree live. With no change in any template, the CDK does not run. `force` deploys each stack, for a
// stack that a person changed by hand.
export async function change(tree, live, { force = false } = {}) {
  const good = live.lastGood();
  const { folder, stacks } = await synthesise(tree);
  const changed = stacks.filter(({ name, digest }) => force || good?.stacks[name] !== digest).map(({ name }) => name);
  const version = tree.version();
  if (changed.length > 0 || stacks.some(({ publish }) => publish)) live.keep({ version: good?.version ?? null, stacks: {} });
  if (changed.length > 0) {
    await live.settled(stacks);
    run(tree.root, { ...live.signedIn, ...tree.environment }, "npx", "--no-install", "cdk", "deploy", ...changed, "--app", folder, "--require-approval", "never");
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
  // A journey needs no key of AWS, so it gets none.
  run(tree.root, { ...withoutKeys(process.env), BASE_URL: address }, "npm", "run", "test:behaviour", "--", ...tree.settings.smoke.map((name) => `/${name}\\.behaviour\\.js$`));
}

// A holding page passes no journey, so the last good version stays the one before it.
//
// target/good.json is for the workflow deploy-film: what serves now, and what served before.
export function good(tree, live, { version, stacks, address }) {
  const held = tree.names.holding;
  const before = live.lastGood()?.version ?? null;
  live.keep({ version: held ? before : version, stacks });
  say(held ? `The holding page serves. The last good version stays as it was.` : `${version} serves. It is the last good version of ${tree.names.stage}.`);
  if (!held) writeFileSync(join(tree.root, "target/good.json"), JSON.stringify({ version, before, address }));
}

// Answers whether a version that passed the smoke journey serves at the end.
export async function back(tree, live, { load = treeOf } = {}) {
  const now = tree.version();
  const last = live.lastGood();
  if (!last?.version) {
    say(`${now} did not become good, and no version before it passed the smoke journey. There is nothing to go back to.`, { bad: true });
    return false;
  }
  const { version } = last;
  if (Object.keys(last.stacks).length > 0) {
    say(`${now} did not become good. Its run changed nothing that is live, so ${version} still serves.`, { bad: true });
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
    run(root, withoutKeys(process.env), "npx", "playwright", "install", "--with-deps", "chromium");
    const old = await load(root, { stage: tree.names.stage });
    const done = await change(old, live);
    await smoke(old, done);
    live.keep({ version, stacks: done.stacks });
  } catch (error) {
    say(`${now} did not become good, and the way back to ${version} failed: ${error.message}. It is not known that what serves is good. A person must look now.`, { bad: true });
    return false;
  }
  say(`${now} did not become good. ${version}, the last good version, serves again.`, { bad: true });
  return true;
}
