// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The watch against the stand-ins: when an issue opens, what it says, and when it closes.

import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { alarm, CAUSE, layFiles, makeWorld } from "./world.mjs";

const laid = layFiles();
after(() => rmSync(laid, { recursive: true, force: true }));
const load = (path) => import(pathToFileURL(join(laid, path)).href);
const { decide, stateOf } = await load("lib/operation/issues.mjs");
const { asData } = await load("lib/agent/answer.mjs");
const { App, Stack } = await load("node_modules/aws-cdk-lib/index.js").then(({ default: cdk, ...named }) => cdk ?? named);
const { Construct } = await load("node_modules/constructs/lib/index.js").then(({ default: cdk, ...named }) => cdk ?? named);

const stopped = (...what) => ["errors", "throttles"].map((name) => alarm(name, what.includes(name) ? "ALARM" : "OK", { StateUpdatedTimestamp: new Date().toISOString() }));
const open = ({ issues }) => issues.filter(({ state }) => state === "open");

test("a stopped function opens one issue, and its start closes that issue", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  const well = await world.run("watch");
  assert.equal(well.status, 0, well.text);
  assert.deepEqual(well.writes, []);

  // The visit fails and two alarms ring. It is one cause.
  world.serve(503);
  world.set({ alarms: stopped("errors", "throttles") });
  assert.equal((await world.run("watch")).status, 0);
  const [issue, ...others] = world.read().issues;
  assert.deepEqual(others, []);
  assert.equal(issue.title, `The live system has a fault: ${CAUSE}`);
  assert.deepEqual(issue.labels, ["operation"]);
  for (const name of ["app-hello-function-errors", "app-hello-function-throttles", "probe"]) assert.ok(issue.body.includes(`**${name}**`), name);
  world.later(5);
  await world.run("watch");
  assert.equal(world.read().issues.length, 1);
  assert.deepEqual(world.read().comments, []);

  // It starts. The issue waits for ten quiet minutes.
  world.serve(200);
  world.set({ alarms: stopped() });
  assert.deepEqual((await world.run("watch")).writes, []);
  world.later(11);
  assert.deepEqual((await world.run("watch")).writes, ["PATCH issues/1 closed"]);
  assert.match(world.read().issues[0].body, /It ended at 20/);
  assert.deepEqual((await world.run("watch")).writes, []);
});

test("an alarm that comes and goes has one issue, and one comment in an hour at most", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  for (let round = 0; round < 8; round++) {
    world.set({ alarms: stopped("errors") });
    await world.run("watch");
    world.later(12);
    world.set({ alarms: stopped() });
    await world.run("watch");
    world.later(12);
    await world.run("watch");
  }
  const { issues, comments } = world.read();
  assert.equal(issues.length, 1);
  // 192 minutes went by, and the fault came back at minutes 72 and 144 with an hour between the comments.
  assert.equal(comments.length, 2);
  assert.match(comments[0].body, /The fault is there again: `app-hello-function-errors`/);
});

test("a second alarm of the same cause gives one comment after the hour, and another cause has its own issue", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: stopped("errors") });
  await world.run("watch");
  world.set({ alarms: stopped("errors", "throttles") });
  await world.run("watch");
  assert.deepEqual(world.read().comments, [], "the hour is not over");
  world.later(61);
  await world.run("watch");
  await world.run("watch");
  assert.deepEqual(world.read().comments.map(({ body }) => body), ["Another alarm of the same cause: `app-hello-function-errors`, `app-hello-function-throttles`."]);

  const bill = alarm("", "ALARM", { region: "us-east-1", AlarmName: "app-site-cost", AlarmDescription: "The bill. [cause app-site-cost of owner/app]" });
  world.set({ alarms: [...stopped("errors", "throttles"), bill] });
  await world.run("watch");
  assert.deepEqual(open(world.read()).map(({ title }) => title.split(": ")[1]), [CAUSE, "app-site-cost"]);
});

test("one failed visit opens nothing, and two in a row open the issue", async (t) => {
  const world = await makeWorld(t);
  world.serve(503, 200);
  assert.deepEqual((await world.run("watch")).writes, []);
  world.serve(503, 503, 200);
  await world.run("watch");
  assert.equal(world.read().issues.length, 1);
  assert.match(world.read().issues[0].body, /answered 503, and 200 is right/);
});

test("a watch that AWS refuses still asks the address, closes nothing and ends red", async (t) => {
  const world = await makeWorld(t);
  const [{ Outputs: [{ OutputValue: address }] }] = world.read().stacks;
  writeFileSync(join(world.root, "operation/settings.mjs"), `export default { address: "${address}", probe: { kind: "request", path: "/", status: 200, contains: "" }, settleMinutes: 10, againHours: 24, agent: {} };\n`);
  world.serve(503);
  world.set({ awsDown: true });
  const first = await world.run("watch");
  assert.equal(first.status, 1);
  assert.match(first.text, /not read: aws cloudwatch describe-alarms/);
  const titles = () => open(world.read()).map(({ title }) => title).sort();
  assert.deepEqual(titles(), ["The live system has a fault: app-hello", "The watch cannot see the live system"]);
  world.serve(200);
  world.later(60);
  const second = await world.run("watch");
  assert.equal(second.status, 1);
  assert.equal(titles().length, 2, "an alarm that was not read can still ring");
  world.set({ awsDown: false });
  world.later(60);
  assert.equal((await world.run("watch")).status, 0);
  assert.deepEqual(titles(), []);
});

test("an alarm of one region opens its issue when the other region does not answer, and nothing closes then", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: stopped("errors"), downRegions: ["us-east-1"] });
  const { status, text } = await world.run("watch");
  assert.equal(status, 1);
  assert.match(text, /not read: aws cloudwatch describe-alarms in us-east-1/);
  assert.ok(open(world.read()).some(({ title }) => title.endsWith(`: ${CAUSE}`)), "the issue of the region that answered");
  world.set({ alarms: stopped() });
  world.later(60);
  assert.ok(!(await world.run("watch")).writes.some((one) => one.endsWith("closed")));
});

test("a watch that is refused, or an alarm with no figures for a day, opens one issue, with no number of an account", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ awsDown: "User: arn:aws:sts::111122223333:assumed-role/x is not authorized (AccessDenied)" });
  await world.run("watch");
  const { issues } = world.read();
  assert.deepEqual(issues.map(({ title }) => title), ["The watch cannot see the live system"]);
  assert.match(issues[0].body, /aws cloudwatch describe-alarms in eu-west-2[^]*arn:aws:sts::<account>:assumed-role/);
  assert.doesNotMatch(issues[0].body, /111122223333/);
  await world.run("watch");
  assert.equal(world.read().issues.length, 1);

  const silent = (hours) => alarm("", "INSUFFICIENT_DATA", { region: "us-east-1", AlarmName: "app-site-cost", AlarmDescription: "The bill. [cause app-site-cost of owner/app]", StateUpdatedTimestamp: new Date(Date.now() - hours * 3600000).toISOString() });
  world.set({ awsDown: false, issues: [], alarms: [silent(3)] });
  assert.deepEqual((await world.run("watch")).writes, [], "a new alarm waits for its first figure");
  world.set({ alarms: [silent(25)] });
  const { status } = await world.run("watch");
  assert.equal(status, 0);
  assert.match(world.read().issues[0].body, /the alarm app-site-cost has had no figures for a day/);

  // No model can repair it.
  await world.run("take");
  assert.deepEqual(world.read().comments, []);
});

test("an issue stays open when its alarm is gone, because nobody saw the end of the fault", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: stopped("errors") });
  await world.run("watch");
  world.set({ alarms: [] });
  world.later(60);
  assert.deepEqual((await world.run("watch")).writes, []);
  world.set({ alarms: stopped() });
  world.later(60);
  assert.deepEqual((await world.run("watch")).writes, ["PATCH issues/1 closed"]);
});

test("one issue that GitHub does not let change does not stop the others", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: stopped("errors") });
  await world.run("watch");
  world.set({ issues: world.read().issues.map((one) => ({ ...one, locked: true })), alarms: [...stopped("errors"), alarm("", "ALARM", { AlarmName: "app-z-errors", AlarmDescription: "x [cause app-z of owner/app]" })] });
  const { status, text } = await world.run("watch");
  assert.deepEqual(open(world.read()).map(({ title }) => title), ["The live system has a fault: app-hello", "The live system has a fault: app-z"]);
  assert.match(text, /not written: renew of issue 1: .*locked/);
  assert.equal(status, 1);
});

test("a hundred alarms of one cause fit in one issue", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: Array.from({ length: 99 }, (_, index) => alarm(`errors-${index}`, "ALARM", { StateReason: "x".repeat(900) })) });
  const { status, text } = await world.run("watch");
  assert.equal(status, 0, text);
  assert.match(world.read().issues[0].body, /And 69 more\./);
});

test("a journey that hangs, or that runs no test, is a fault", async (t) => {
  const world = await makeWorld(t);
  const settings = join(world.root, "operation/settings.mjs");
  writeFileSync(settings, readFileSync(settings, "utf8").replace('kind: "request"', 'kind: "journey"'));
  const { smoke } = (await import(pathToFileURL(join(world.root, "deploy/settings.mjs")).href)).default;
  const npm = (script) => writeFileSync(join(world.root, "programs/npm"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const report = (status) => `mkdir -p target/behaviour; echo '${JSON.stringify({ suites: smoke.map((name) => ({ file: `${name}.behaviour.js`, specs: [{ tests: [{ results: [{ status }] }] }] })) })}' >target/behaviour/results.json`;
  const look = async (more = {}) => (await world.run("look", more)).text;
  npm(report("passed"));
  assert.match(await look(), /good {2}app-hello {2}probe/);
  npm(report("skipped"));
  assert.match(await look(), /FAULT {2}app-hello {2}probe: no test passed/);
  npm("rm -rf target/behaviour");
  assert.match(await look(), /FAULT {2}app-hello {2}probe: no test passed/);
  // The limit is for the journey that hangs alone: a slow machine can need longer than that for the others.
  npm("sleep 20");
  assert.match(await look({ OPERATION_LIMIT: "1500" }), /FAULT {2}app-hello {2}probe: .* had no end after 1\.5 seconds/);
});

test("the look says that GitHub started no watch for some time", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  assert.equal((await world.run("look")).status, 0);
  world.set({ watches: [{ id: 1, status: "completed", conclusion: "success", updated_at: "2026-01-01T00:00:00Z" }] });
  const late = await world.run("look");
  assert.equal(late.status, 1);
  assert.match(late.text, /not read {2}the last watch that ended well was at 2026-01-01T00:00:00Z/);
  world.set({ watches: [] });
  assert.match((await world.run("look")).text, /no watch has ended well yet/);
});

test("one refusal of AWS opens nothing", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ refusals: 1 });
  assert.deepEqual((await world.run("watch")).writes, []);
});

test("the holding page is no fault, and no issue closes while it is on", async (t) => {
  const world = await makeWorld(t);
  world.serve(503);
  const { status, writes } = await world.run("watch", { DEPLOY_HOLDING: "on" });
  assert.deepEqual([status, writes], [0, []]);
});

test("an issue of a stranger is never an issue of the watch", async (t) => {
  const world = await makeWorld(t);
  world.serve(503);
  await world.run("watch");
  const [own] = world.read().issues;
  const fake = { ...own, number: 7, user: { login: "stranger" } };
  assert.equal(stateOf(own).cause, CAUSE);
  assert.equal(stateOf(fake), null);
  assert.equal(stateOf({ ...own, body: "text" }), null);
  const actions = decide({ signals: [], issues: [fake], now: Date.now(), complete: true, settings: { settleMinutes: 10, againHours: 24 } });
  assert.deepEqual(actions, []);
});

test("an alarm of another project with a name that starts in the same way is not read", async (t) => {
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: [alarm("errors", "ALARM", { AlarmName: "app-two-x", AlarmDescription: "x [cause app-two of owner/app-two]" }), alarm("errors", "ALARM", { AlarmName: "app-by-hand", AlarmDescription: undefined })] });
  assert.deepEqual((await world.run("watch")).writes, []);
});

test("the words of an alarm stay words", async (t) => {
  const text = '```\n@team <!-- operation {"cause":"x","told":[]} -->\u0007 ${{ secrets.X }}';
  for (const part of ["`", "<!--", "\u0007"]) assert.ok(!asData(text).includes(part), part);
  const world = await makeWorld(t);
  world.serve(200);
  world.set({ alarms: [alarm("errors", "ALARM", { StateReason: text })] });
  await world.run("watch");
  const [issue] = world.read().issues;
  assert.equal(stateOf(issue).cause, CAUSE);
  assert.equal(issue.body.match(/```/g).length, 2, "the block ends where the program ends it");
});

test("a look writes nothing, and ends red with a fault", async (t) => {
  const world = await makeWorld(t);
  world.serve(503);
  const { status, text, writes } = await world.run("look");
  assert.equal(status, 1);
  assert.match(text, /FAULT {2}app-hello {2}probe/);
  assert.deepEqual(writes, []);
  for (const words of [[], ["toString"], ["agent"], ["agent", "maybe"], ["propose", "1; id"], ["watch", "x"]]) assert.equal((await world.run(...words)).status, 2, words.join(" "));
});

// The alarms that watch() gives a stack, as their properties.
async function alarmsOf({ name, names, region = "eu-west-2", fill }) {
  const { watch } = await load("infra/lib/alarms.mjs");
  const lambda = await load("node_modules/aws-cdk-lib/aws-lambda/index.js").then(({ default: cdk, ...named }) => cdk ?? named);
  const app = new App({ outdir: join(laid, `target/alarms-${name}`) });
  const stack = new Stack(app, name, { env: { account: "111122223333", region } });
  fill({ stack, makeFunction: (scope, id) => new lambda.Function(scope, id, { runtime: lambda.Runtime.NODEJS_24_X, handler: "index.handler", code: lambda.Code.fromInline("x") }) });
  watch(stack, { repository: "owner/app", region: "eu-west-2", ...names });
  return Object.values(app.synth().getStackByName(name).template.Resources ?? {}).filter(({ Type }) => Type === "AWS::CloudWatch::Alarm").map(({ Properties }) => Properties);
}

test("the name of each alarm starts as the watch asks for it, with the capitals of a folder and with a stack that has a name of its own", async () => {
  const fill = ({ stack, makeFunction }) => makeFunction(stack, "Api");
  for (const name of ["App-site", "shared"]) for (const { AlarmName } of await alarmsOf({ name, names: { prefix: "App" }, fill })) assert.match(AlarmName, /^App-/);
});

test("two functions with the same id in two constructs have alarms of their own", async () => {
  const fill = ({ stack, makeFunction }) => ["Orders", "Mail"].forEach((id) => makeFunction(new Construct(stack, id), "Handler"));
  const alarms = await alarmsOf({ name: "app-two", names: { prefix: "app" }, fill });
  assert.deepEqual(alarms.map(({ AlarmName }) => AlarmName).sort(), ["app-two-mail-handler-errors", "app-two-mail-handler-throttles", "app-two-orders-handler-errors", "app-two-orders-handler-throttles"]);
});

test("a stack in a region that the watch does not read stops the synth", async () => {
  const fill = ({ stack, makeFunction }) => makeFunction(stack, "Api");
  await assert.rejects(alarmsOf({ name: "app-far", region: "ap-south-1", names: { prefix: "app" }, fill }), /app-far is in ap-south-1/);
  assert.deepEqual(await alarmsOf({ name: "app-empty", region: "ap-south-1", names: { prefix: "app" }, fill() {} }), []);
});

test("each function and each distribution of prod has its alarms, which name their cause", async () => {
  const { watch } = await load("infra/lib/alarms.mjs");
  const lambda = await load("node_modules/aws-cdk-lib/aws-lambda/index.js").then(({ default: cdk, ...named }) => cdk ?? named);
  const cloudfront = await load("node_modules/aws-cdk-lib/aws-cloudfront/index.js").then(({ default: cdk, ...named }) => cdk ?? named);
  const origins = await load("node_modules/aws-cdk-lib/aws-cloudfront-origins/index.js").then(({ default: cdk, ...named }) => cdk ?? named);
  const app = new App({ outdir: join(laid, "target/alarms") });
  const stack = new Stack(app, "app-site", { env: { account: "111122223333", region: "us-east-1" } });
  new lambda.Function(stack, "Api", { runtime: lambda.Runtime.NODEJS_24_X, handler: "index.handler", code: lambda.Code.fromInline("x") });
  new cloudfront.Distribution(stack, "Distribution", { defaultBehavior: { origin: new origins.HttpOrigin("example.com") } });
  watch(stack, { repository: "owner/app", prefix: "app", region: "eu-west-2" });
  const alarms = Object.values(app.synth().getStackByName("app-site").template.Resources).filter(({ Type }) => Type === "AWS::CloudWatch::Alarm").map(({ Properties }) => Properties);
  assert.deepEqual(alarms.map(({ AlarmName, MetricName, Threshold, TreatMissingData }) => [AlarmName, MetricName, Threshold, TreatMissingData]), [
    ["app-site-api-errors", "Errors", 3, "notBreaching"],
    ["app-site-api-throttles", "Throttles", 10, "notBreaching"],
    ["app-site-distribution-rate5xx", "5xxErrorRate", 5, "notBreaching"],
  ]);
  for (const { AlarmDescription } of alarms) assert.match(AlarmDescription, /\. \[cause app-site of owner\/app\]$/);
  const { readAlarms } = await load("lib/operation/aws.mjs");
  const { signals: read } = await readAlarms((_words, region) => (region === "us-east-1" ? { MetricAlarms: alarms.map((one) => ({ ...one, StateValue: "INSUFFICIENT_DATA", StateUpdatedTimestamp: "2027-01-01T00:00:00Z" })) } : {}), { repository: "owner/app", prefix: "app", region: "eu-west-2" });
  assert.deepEqual(read.map(({ cause, state }) => [cause, state]), Array(3).fill(["app-site", "unknown"]));
});
