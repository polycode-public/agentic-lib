// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The smallest stack. A repository owns its files, so its own tests of them stay here: the template, what the function
// answers, and the proof against an address on this machine.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { handler } from "../files/infra/functions/hello/index.mjs";
import { judge } from "../files/infra/lib/rules.mjs";
import { create, prove } from "../files/infra/stacks/hello.mjs";

let outdir;
let template;
before(() => {
  outdir = mkdtempSync(join(tmpdir(), "aws-hello-"));
  template = Template.fromStack(create(new App({ outdir }), { id: "app-hello", env: { account: "111122223333", region: "eu-west-2" }, names: { project: "app" } }));
});
after(() => rmSync(outdir, { recursive: true, force: true }));

test("one function on Node 24 and arm64, behind an HTTP API with a throttle, with a log of 14 days", () => {
  for (const type of ["AWS::Lambda::Function", "AWS::ApiGatewayV2::Api", "AWS::ApiGatewayV2::Stage", "AWS::ApiGatewayV2::Route", "AWS::Logs::LogGroup", "AWS::IAM::Role", "AWS::IAM::Policy"]) template.resourceCountIs(type, 1);
  template.hasResourceProperties("AWS::Lambda::Function", { FunctionName: "app-hello", Runtime: "nodejs24.x", Architectures: ["arm64"], LoggingConfig: { LogGroup: { Ref: Match.stringLikeRegexp("^Log") } } });
  template.hasResourceProperties("AWS::ApiGatewayV2::Stage", { StageName: "$default", DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 } });
  template.hasResource("AWS::Logs::LogGroup", { Properties: { LogGroupName: "/aws/lambda/app-hello", RetentionInDays: 14 }, DeletionPolicy: "Delete" });
  assert.deepEqual(judge(template.toJSON(), "app"), []);
});

test("the function can write its own log and do nothing else", () => {
  const [{ Properties }] = Object.values(template.findResources("AWS::IAM::Policy"));
  const [{ Action, Resource }, ...others] = Properties.PolicyDocument.Statement;
  assert.deepEqual(others, []);
  assert.deepEqual(Action, ["logs:CreateLogStream", "logs:PutLogEvents"]);
  assert.match(Resource["Fn::GetAtt"][0], /^Log/);
});

test("the proof passes on the answer of the function, and fails on another one", async (t) => {
  process.env.NAME = "app-hello";
  const { body, statusCode, headers } = await handler();
  let text = body;
  const server = createServer((_request, response) => response.writeHead(statusCode, headers).end(text));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const Url = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await prove({ Url }), `${Url} answers as app-hello`);
  text = "{}";
  await assert.rejects(prove({ Url }), /answered \{\}/);
});
