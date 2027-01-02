// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The holding page on the stack hello and on an API that has a sign-in.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { App, Stack } from "aws-cdk-lib";
import { CfnApi, CfnRoute, HttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { Template } from "aws-cdk-lib/assertions";
import { judge } from "../../aws/files/infra/lib/rules.mjs";
import { create } from "../../aws/files/infra/stacks/hello.mjs";
import { ask } from "../../aws/files/infra/lib/proof.mjs";
import { hold, holdingPage } from "../files/infra/lib/holding.mjs";
import { good, smoke } from "../files/lib/deploy/steps.mjs";

const outdir = mkdtempSync(join(tmpdir(), "deploy-holding-"));
after(() => rmSync(outdir, { recursive: true, force: true }));
const env = { account: "111122223333", region: "eu-west-2" };

const routesOf = (template) => Object.values(template.findResources("AWS::ApiGatewayV2::Route")).map(({ Properties }) => Properties);

test("each route of an HTTP API answers 503 with the page, and the stack keeps the rules", async () => {
  const stack = create(new App({ outdir }), { id: "app-hello", env, names: { project: "app" } });
  hold(stack);
  const template = Template.fromStack(stack);
  const [integration] = Object.entries(template.findResources("AWS::ApiGatewayV2::Integration")).filter(([id]) => id.startsWith("HoldingIntegration"));
  const routes = routesOf(template);
  assert.deepEqual(routes.map(({ RouteKey }) => RouteKey).sort(), ["$default", "GET /"]);
  for (const { Target } of routes) assert.deepEqual(Target, { "Fn::Join": ["", ["integrations/", { Ref: integration[0] }]] });
  assert.deepEqual(judge(template.toJSON(), "app"), []);

  const inline = Object.values(template.findResources("AWS::Lambda::Function")).map(({ Properties }) => Properties.Code.ZipFile).find(Boolean);
  const answer = {};
  new Function("exports", inline)(answer);
  const { statusCode, headers, body } = await answer.handler();
  assert.deepEqual([statusCode, headers["cache-control"], body], [503, "no-store", holdingPage()]);
});

test("a route with a sign-in shows the page to each person, and a WebSocket API stays as it is", () => {
  const stack = new Stack(new App({ outdir }), "app-two", { env });
  const http = new HttpApi(stack, "Http", { apiName: "app-two", createDefaultStage: false });
  const socket = new CfnApi(stack, "Socket", { name: "app-two-ws", protocolType: "WEBSOCKET", routeSelectionExpression: "$request.body.action" });
  new CfnRoute(stack, "Private", { apiId: http.apiId, routeKey: "$default", target: "integrations/x", authorizationType: "JWT", authorizerId: "y" });
  new CfnRoute(stack, "Connect", { apiId: socket.ref, routeKey: "$connect", target: "integrations/z" });
  hold(stack);
  const routes = routesOf(Template.fromStack(stack));
  assert.equal(routes.length, 2);
  const [held, connect] = ["$default", "$connect"].map((key) => routes.find(({ RouteKey }) => RouteKey === key));
  assert.deepEqual([held.AuthorizationType, held.AuthorizerId], ["NONE", undefined]);
  assert.equal(connect.Target, "integrations/z");
});

test("with the holding page on, the smoke step passes on that page alone", async (t) => {
  let text = holdingPage();
  const server = createServer((_request, response) => response.writeHead(503).end(text));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const load = async (path) => (path.endsWith("proof.mjs") ? { ask } : { holdingPage });
  const tree = { names: { holding: true }, load };
  const address = `http://127.0.0.1:${server.address().port}/`;
  await smoke(tree, { address });
  text = "Service Unavailable";
  await assert.rejects(smoke(tree, { address }), /another page than deploy\/holding\.html/);
});

test("a holding page leaves no record for a film", (t) => {
  const root = mkdtempSync(join(tmpdir(), "deploy-good-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "target"));
  const kept = [];
  const live = { lastGood: () => ({ version: "a", stacks: {} }), keep: (fact) => kept.push(fact) };
  const done = { version: "b", stacks: { x: "1" }, address: "https://app.example/" };
  good({ root, names: { holding: true, stage: "prod" } }, live, done);
  assert.deepEqual(kept, [{ version: "a", stacks: { x: "1" }, held: true }]);
  assert.ok(!existsSync(join(root, "target/good.json")));
  good({ root, names: { stage: "prod" } }, live, done);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "target/good.json"), "utf8")), { version: "b", before: "a", address: "https://app.example/" });
});
