// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The steps of a deploy on main, in the order of deploy-stage.yml, against the stand-in for AWS and a live address on this machine.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { BAD, GOOD, makeRepository } from "./world.mjs";

const FUNCTION = "infra/functions/hello/index.mjs";

// What deploy-stage.yml does: the three steps of the job deploy, then the job way-back when one of them failed.
async function push(world, more) {
  const results = [];
  for (const step of ["change", "smoke", "good"]) {
    const result = await world.deploy([step], more);
    results.push(result);
    if (result.status !== 0) return { red: true, failed: step, back: await world.deploy(["back"], more), results };
  }
  return { red: false, results };
}

describe("a deploy of main", { concurrency: 3 }, () => {
test("a bad change is found by the smoke journey, and the last good version serves again", async (t) => {
  const world = await makeRepository(t);
  world.write(FUNCTION, GOOD("first"));
  const first = world.commit("first");
  const one = await push(world);
  assert.equal(one.red, false, one.results.at(-1).text);
  assert.equal(world.fact().version, first);
  assert.match(await world.serves(), /first/);
  const record = () => JSON.parse(readFileSync(`${world.root}/target/good.json`, "utf8"));
  assert.deepEqual(record(), { version: first, before: null, address: `${world.address}/` });

  world.write(FUNCTION, BAD);
  const bad = world.commit("bad");
  const two = await push(world);
  assert.equal(two.red, true);
  assert.equal(two.failed, "smoke");
  assert.match(two.results.at(-1).text, /app-hello: .* answers as Traceback/, "the question of the stack sees no fault");
  assert.match(two.results.at(-1).text, /stack trace/);
  assert.equal(two.back.status, 0, two.back.text);
  assert.ok(two.back.text.includes(`${bad} did not become good. ${first}, the last good version, serves again.`), two.back.text);
  assert.match(await world.serves(), /first/);
  assert.equal(world.fact().version, first);

  // What serves is known again, so the repair deploys, and a change of text alone does not run the CDK.
  world.write(FUNCTION, GOOD("third"));
  const third = world.commit("repair");
  assert.equal((await push(world)).red, false);
  assert.match(await world.serves(), /third/);
  assert.equal(world.fact().version, third);
  assert.deepEqual(record(), { version: third, before: first, address: `${world.address}/` });

  world.write("NOTES.txt", "text");
  const fourth = world.commit("no stack changes");
  const four = await push(world);
  assert.equal(four.red, false);
  assert.deepEqual(four.results[0].writes, []);
  assert.match(four.results[0].text, /the CDK does not run/);
  assert.equal(world.fact().version, fourth);
  assert.deepEqual((await world.deploy(["change", "--force"])).writes, ["aws ssm put-parameter", "cdk deploy"]);
});

test("a deploy that stops in the middle goes back, and waits for CloudFormation first", async (t) => {
  const world = await makeRepository(t);
  // A second stack, which comes after hello.
  world.write("infra/stacks/second.mjs", readFileSync(`${world.root}/infra/stacks/hello.mjs`, "utf8"));
  world.write(FUNCTION, GOOD("first"));
  const first = world.commit("first");
  assert.equal((await push(world)).red, false);

  world.write(FUNCTION, GOOD("half"));
  world.commit("half");
  world.set({ failing: "app-second" });
  const change = await world.deploy(["change"]);
  assert.equal(change.status, 1, change.text);
  assert.match(await world.serves(), /half/, "the first stack has the new version");
  assert.deepEqual(world.fact(), { version: first, stacks: {} });

  world.set({ stacks: world.read().stacks.map((stack) => ({ ...stack, StackStatus: "UPDATE_IN_PROGRESS" })) });
  const back = await world.deploy(["back"]);
  assert.equal(back.status, 0, back.text);
  assert.match(await world.serves(), /first/);
  const calls = world.read().calls.map(({ call }) => call);
  const last = calls.lastIndexOf("cdk deploy");
  assert.ok(calls.slice(0, last).filter((call) => call === "aws cloudformation describe-stacks").length >= 3);
});

test("the way back says what is so when nothing can go back, when nothing changed, and when it fails", async (t) => {
  const world = await makeRepository(t);
  world.write(FUNCTION, BAD);
  const bad = world.commit("bad");
  const first = await push(world);
  assert.equal(first.red, true);
  assert.equal(first.back.status, 1);
  assert.match(first.back.text, /There is nothing to go back to/);

  world.write(FUNCTION, GOOD("good"));
  const good = world.commit("good");
  assert.equal((await push(world)).red, false);
  const untouched = await world.deploy(["back"]);
  assert.equal(untouched.status, 0);
  assert.match(untouched.text, new RegExp(`changed nothing that is live, so ${good} still serves`));
  assert.deepEqual(untouched.writes, []);

  // A fact that names a commit outside main chooses no deploy.
  world.git("checkout", "-q", "-b", "side", bad);
  const side = world.commit("side");
  world.git("checkout", "-q", "main");
  world.set({ parameters: { "/app/prod/last-good": JSON.stringify({ version: side, stacks: {} }) } });
  const refused = await world.deploy(["back"]);
  assert.equal(refused.status, 1);
  assert.match(refused.text, /A person must look now/);
  assert.deepEqual(refused.writes, []);
});

test("a role with no permission for the fact stops the deploy before a change", async (t) => {
  const world = await makeRepository(t);
  world.commit("first");
  world.set({ denied: true });
  const { status, text, writes } = await world.deploy(["change"]);
  assert.equal(status, 1);
  assert.match(text, /Run bin\/aws-setup again/);
  assert.deepEqual(writes, []);
});

test("a stack that publishes files does so in the version that goes live, also on the way back", async (t) => {
  const world = await makeRepository(t);
  const hello = readFileSync(`${world.root}/infra/stacks/hello.mjs`, "utf8");
  world.write("infra/stacks/hello.mjs", `${hello}
import { readFileSync, writeFileSync } from "node:fs";
export async function publish({ Url }, { as, root, names, version }) {
  const keys = as("arn:aws:iam::111122223333:role/app-hello-publish");
  writeFileSync(${JSON.stringify(`${world.root}/../published`)}, [readFileSync(root + "/page.txt", "utf8").trim(), names.stage, version, keys.AWS_SECRET_ACCESS_KEY].join(" "));
  return "copied to " + Url;
}
`);
  const published = () => readFileSync(`${world.root}/../published`, "utf8").split(" ");
  world.write("page.txt", "one");
  const first = world.commit("first");
  assert.equal((await push(world)).red, false);
  assert.deepEqual(published(), ["one", "prod", first, "arn:aws:iam::111122223333:role/app-hello-publish"]);

  // The files change and no stack does.
  world.write("page.txt", "two");
  world.write("behaviour/steps/smoke.js", 'export const openTheAddress = [{ name: "Fail", run: () => { throw new Error("seeded"); } }];\n');
  world.commit("second");
  const { red, results, back } = await push(world);
  assert.equal(red, true);
  assert.deepEqual(results[0].writes, ["aws ssm put-parameter"]);
  assert.equal(back.status, 0, back.text);
  assert.deepEqual(published().slice(0, 3), ["one", "prod", first]);
});

test("the holding page serves with a deploy, and is never the last good version", async (t) => {
  const world = await makeRepository(t);
  const first = world.commit("first");
  assert.equal((await push(world)).red, false);
  const holding = { DEPLOY_HOLDING: "on" };
  assert.equal((await world.deploy(["change"], holding)).status, 0);
  // The stand-in serves the function of the stack, which is not the holding page, so the step must see that.
  const wrong = await world.deploy(["smoke"], holding);
  assert.equal(wrong.status, 1, wrong.text);
  assert.equal((await world.deploy(["good"], holding)).status, 0);
  assert.equal(world.fact().version, first);
  const off = await world.deploy(["change"]);
  assert.ok(off.writes.includes("cdk deploy"), off.text);
});
});
