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
  const { version, stacks } = world.fact();
  assert.deepEqual({ version, stacks }, { version: first, stacks: {} });

  world.set({ stacks: world.read().stacks.map((stack) => ({ ...stack, StackStatus: "UPDATE_IN_PROGRESS" })) });
  const back = await world.deploy(["back"]);
  assert.equal(back.status, 0, back.text);
  assert.match(await world.serves(), /first/);
  const calls = world.read().calls.map(({ call }) => call);
  const last = calls.lastIndexOf("cdk deploy");
  assert.ok(calls.slice(0, last).filter((call) => call === "aws cloudformation describe-stacks").length >= 3);
});

test("a new stack whose deploy was cancelled before it began does not stop the next deploy", async (t) => {
  const world = await makeRepository(t);
  world.commit("first");
  world.set({ stacks: [{ region: "eu-west-2", StackName: "app-hello", StackId: "x", StackStatus: "REVIEW_IN_PROGRESS", Tags: [] }] });
  const { status, text } = await world.deploy(["change"]);
  assert.equal(status, 0, text);
  assert.equal(world.read().stacks[0].StackStatus, "UPDATE_COMPLETE");
});

test("the way back serves the last good version also when no browser arrives, and says when its packages do not install", async (t) => {
  const world = await makeRepository(t);
  world.write(FUNCTION, GOOD("first"));
  world.commit("first");
  assert.equal((await push(world)).red, false);
  world.write(FUNCTION, GOOD("second"));
  world.commit("second");
  assert.equal((await world.deploy(["change"])).status, 0);

  const stuck = await world.deploy(["back"], { NO_PACKAGES: "1" });
  assert.equal(stuck.status, 1);
  assert.match(stuck.text, /npm ci ended with 1\. It is not known that what serves is good\. A person must look now/);
  assert.match(await world.serves(), /second/);

  const unproved = await world.deploy(["back"], { NO_BROWSER: "1" });
  assert.equal(unproved.status, 1);
  assert.match(unproved.text, /A person must look now/);
  assert.match(await world.serves(), /first/);
  assert.deepEqual(world.fact().stacks, {});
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
  const after = await world.deploy(["back"]);
  assert.equal(after.status, 0);
  assert.match(after.text, new RegExp(`${good} passed the smoke journeys, serves, and is the last good version`));
  assert.doesNotMatch(after.text, /did not become good/);
  world.commit("later");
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

test("an older commit of main does not replace a newer good one, also when a person starts it", async (t) => {
  const world = await makeRepository(t);
  world.write(FUNCTION, GOOD("first"));
  const first = world.commit("first");
  assert.equal((await push(world)).red, false);
  world.write(FUNCTION, GOOD("second"));
  const second = world.commit("second");
  assert.equal((await push(world)).red, false);

  world.git("checkout", "-q", first);
  for (const words of [["change"], ["change", "--force"]]) {
    const late = await world.deploy(words);
    assert.equal(late.status, 1, late.text);
    assert.match(late.text, new RegExp(`${second} is newer than ${first}`));
    assert.deepEqual(late.writes, []);
  }
  assert.ok((await world.deploy(["back"])).text.includes(`${second} still serves`));
  assert.match(await world.serves(), /second/);
});

test("a version is not good when a smoke journey is skipped, is not there, or is not named", async (t) => {
  const world = await makeRepository(t);
  const settings = readFileSync(`${world.root}/deploy/settings.mjs`, "utf8");
  const journey = readFileSync(`${world.root}/behaviour/smoke.behaviour.js`, "utf8");
  world.commit("first");
  assert.equal((await world.deploy(["change"])).status, 0);
  const smokeWith = async (names, text) => {
    world.write("deploy/settings.mjs", settings.replace('smoke: ["smoke"]', `smoke: ${JSON.stringify(names)}`));
    world.write("behaviour/smoke.behaviour.js", text);
    return world.deploy(["smoke"]);
  };
  for (const [names, text, cause] of [
    [["smoke"], journey.replace('test("', 'test.skip("'), /no test passed in the smoke journey smoke/],
    [["smoke", "pay"], journey, /no test passed in the smoke journey pay/],
    [[], journey, /names no smoke journey/],
  ]) {
    const { status, text: said } = await smokeWith(names, text);
    assert.equal(status, 1, said);
    assert.match(said, cause);
  }
  const passed = await smokeWith(["smoke"], journey);
  assert.equal(passed.status, 0, passed.text);
});

test("a stack whose name is not its id in the CDK is deployed", async (t) => {
  const world = await makeRepository(t);
  const hello = readFileSync(`${world.root}/infra/stacks/hello.mjs`, "utf8");
  world.write("infra/stacks/hello.mjs", hello.replace("new Stack(app, id, { env,", 'new Stack(app, "Site", { stackName: id, env,'));
  for (const word of ["first", "second"]) {
    world.write(FUNCTION, GOOD(word));
    world.commit(word);
    const { red, results } = await push(world);
    assert.equal(red, false, results.at(-1).text);
    assert.match(await world.serves(), new RegExp(word));
  }
});

test("the stage ci stops when one of its stacks has the name of a stack of prod", async (t) => {
  const world = await makeRepository(t);
  world.write("infra/stacks/ci-hello.mjs", readFileSync(`${world.root}/infra/stacks/hello.mjs`, "utf8"));
  world.commit("first");
  const { status, text, writes } = await world.deploy(["change", "--stage", "ci"]);
  assert.equal(status, 1, text);
  assert.match(text, /hello\.mjs in the stage ci has the name of infra\/stacks\/ci-hello\.mjs in prod/);
  assert.deepEqual(writes, []);
  assert.equal((await world.deploy(["change"])).status, 0);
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
  assert.match((await world.deploy(["status"])).text, /the holding page serves, and not that version/);
  assert.match((await world.deploy(["back"], holding)).text, /so the holding page still serves/);
  world.commit("second");
  const failed = await world.deploy(["back"], holding);
  assert.match(failed.text, /changed nothing that is live, so the holding page still serves/);
  const off = await world.deploy(["change"]);
  assert.ok(off.writes.includes("cdk deploy"), off.text);
});

test("a refusal of AWS is said in plain words by the deploy and by the way back, with what comes next", async (t) => {
  const world = await makeRepository(t);
  world.write(FUNCTION, GOOD("first"));
  world.commit("first");
  const reason = `Resource handler returned message: "Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value of [10]. (Service: Lambda, Status Code: 400, Request ID: 1)" (RequestToken: 2, HandlerErrorCode: InvalidRequest)`;
  world.set({ refusal: { stack: "app-hello", id: "Function76856677", type: "AWS::Lambda::Function", reason } });
  const one = await push(world);
  assert.equal(one.failed, "change");
  for (const { text } of [one.results.at(-1), one.back]) {
    const last = text.trim().split("\n").at(-1);
    assert.match(last, /AWS refused Function76856677 \(AWS::Lambda::Function\) of the stack app-hello: Specified ReservedConcurrentExecutions .* of \[10\]\. It is a new stack, and AWS took away what it had made\. The next deploy makes it again/);
    assert.match(last, /The quota of this account is too small .* `concurrency: null` in site\/settings\.mjs.*https:\/\/eu-west-2\.console\.aws\.amazon\.com\/servicequotas/);
    assert.doesNotMatch(last, /older fault|cancelled|RequestToken/);
  }
  assert.match(one.back.text, /There is nothing to go back to, .*Correct that and push to main: the next deploy starts again by itself\.\n$/);

  world.set({ refusal: null });
  world.commit("repair");
  assert.equal((await push(world)).red, false, "the empty stack is no obstacle");

  world.write(FUNCTION, GOOD("second"));
  world.commit("second");
  world.set({ refusal: { stack: "app-hello", id: "Site", type: "AWS::CloudFront::Distribution", reason: "Access denied for operation: Your account must be verified before you can add new CloudFront resources." } });
  const change = await world.deploy(["change"]);
  assert.match(change.text, /AWS put the stack back to what it was before\. AWS has not verified this account yet\..*support\/home\n$/);
  world.set({ refusal: null });
  const back = await world.deploy(["back"]);
  assert.equal(back.status, 0, back.text);
  assert.match(back.text, /the last good version, serves again\. AWS refused Site /);
});

test("a fault that is no refusal of AWS is not told as the refusal of an earlier deploy", async (t) => {
  const world = await makeRepository(t);
  world.write(FUNCTION, GOOD("first"));
  world.commit("first");
  world.set({ refusal: { stack: "app-hello", id: "Site", type: "AWS::S3::Bucket", reason: "x already exists" } });
  assert.match((await push(world)).back.text, /AWS refused Site /);

  // The next one stops at the CDK, before AWS changes the stack, such as at an upload.
  world.set({ refusal: null, failing: "app-hello" });
  world.commit("second");
  const change = await world.deploy(["change"]);
  assert.match(change.text, /the CDK stopped, and AWS took no stack back\. The lines of the CDK above name the cause \(npx .* ended with \d+\)\n$/);
  for (const { text } of [change, await world.deploy(["back"])]) assert.doesNotMatch(text, /AWS refused/);

  // And the one after it stops before it changes anything.
  const hello = readFileSync(`${world.root}/infra/stacks/hello.mjs`, "utf8");
  world.write("infra/stacks/hello.mjs", hello.replace("memorySize: 128,", "memorySize: 128,\n    reservedConcurrentExecutions: 5,"));
  world.commit("third");
  world.set({ quota: 10 });
  const third = await push(world);
  assert.match(third.results[0].text, /nothing was changed/);
  assert.match(third.back.text, /The last lines of the job deploy name the fault/);
  assert.doesNotMatch(third.back.text, /AWS refused/);
});

test("a reserve that the quota of the account cannot give is said before anything changes", async (t) => {
  const world = await makeRepository(t);
  const hello = readFileSync(`${world.root}/infra/stacks/hello.mjs`, "utf8");
  world.write("infra/stacks/hello.mjs", hello.replace("memorySize: 128,", "memorySize: 128,\n    reservedConcurrentExecutions: 5,"));
  world.write(FUNCTION, GOOD("first"));
  world.commit("first");
  for (const quota of [10, 14]) {
    world.set({ quota });
    const { status, text, writes } = await world.deploy(["change"]);
    assert.equal(status, 1);
    assert.match(text, new RegExp(`nothing was changed\\. app-hello reserves 5 .* can run ${quota} at once in eu-west-2`));
    assert.deepEqual(writes, []);
  }
  for (const more of [{ quota: 15 }, { quota: 10, refused: ["lookup-role-111122223333-eu-west-2"] }]) {
    world.set(more);
    const { status, text } = await world.deploy(["change", "--force"]);
    assert.equal(status, 0, text);
  }
});
});
