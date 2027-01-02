// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The watch against the stand-ins: when an issue opens, what it says, and when it closes.

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { alarm, CAUSE, layFiles, makeWorld } from "./world.mjs";

const laid = layFiles();
after(() => rmSync(laid, { recursive: true, force: true }));
const load = (path) => import(pathToFileURL(join(laid, path)).href);
const { asData, decide, stateOf } = await load("lib/operation/issues.mjs");
const { App, Stack } = await load("node_modules/aws-cdk-lib/index.js").then(({ default: cdk, ...named }) => cdk ?? named);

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
  assert.equal(open(world.read()).length, 1);
  world.serve(200);
  world.later(60);
  const second = await world.run("watch");
  assert.equal(second.status, 1);
  assert.equal(open(world.read()).length, 1, "an alarm that was not read can still ring");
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
  for (const words of [[], ["toString"], ["agent"], ["agent", "maybe"], ["prompt", "1; id"], ["watch", "x"]]) assert.equal((await world.run(...words)).status, 2, words.join(" "));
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
  watch(stack, { repository: "owner/app" });
  const alarms = Object.values(app.synth().getStackByName("app-site").template.Resources).filter(({ Type }) => Type === "AWS::CloudWatch::Alarm").map(({ Properties }) => Properties);
  assert.deepEqual(alarms.map(({ AlarmName, MetricName, Threshold, TreatMissingData }) => [AlarmName, MetricName, Threshold, TreatMissingData]), [
    ["app-site-api-errors", "Errors", 3, "notBreaching"],
    ["app-site-api-throttles", "Throttles", 10, "notBreaching"],
    ["app-site-distribution-rate5xx", "5xxErrorRate", 5, "notBreaching"],
  ]);
  for (const { AlarmDescription } of alarms) assert.match(AlarmDescription, /\. \[cause app-site of owner\/app\]$/);
  const { readAlarms } = await load("lib/operation/aws.mjs");
  const read = readAlarms((_words, region) => (region === "us-east-1" ? { MetricAlarms: alarms.map((one) => ({ ...one, StateValue: "INSUFFICIENT_DATA", StateUpdatedTimestamp: "2027-01-01T00:00:00Z" })) } : {}), { repository: "owner/app", prefix: "app", region: "eu-west-2" });
  assert.deepEqual(read.map(({ cause, state }) => [cause, state]), Array(3).fill(["app-site", "unknown"]));
});
