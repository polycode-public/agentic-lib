// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import "./own-env.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { CollabRelayStack, create, prove, readCoordinatorPublicKey } from "../../infra/stacks/collab-relay.mjs";
import { relayNamesOf } from "../../lib/relay/names.mjs";
import { makeSshTestKey } from "./ssh-signature-test-keys.mjs";

const coordinatorKey = makeSshTestKey("coordinator").publicKeyLine;

function synth(work, coordinatorPublicKey) {
  const app = new App({ outdir: mkdtempSync(join(work, "cdk.out-")) });
  const stack = create(app, { env: { account: "111122223333", region: "eu-west-2" }, names: { project: "app" }, relay: relayNamesOf({ folder: "app" }), coordinatorPublicKey });
  return Template.fromStack(stack);
}

// The logical ids that a template value refers to, by Ref, Fn::GetAtt or Fn::Sub.
function references(value, found = new Set()) {
  if (Array.isArray(value)) value.forEach((item) => references(item, found));
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      if (key === "Ref" && typeof inner === "string") found.add(inner);
      else if (key === "Fn::GetAtt") found.add(Array.isArray(inner) ? inner[0] : String(inner).split(".")[0]);
      else if (key === "Fn::Sub") {
        const text = Array.isArray(inner) ? inner[0] : inner;
        for (const match of String(text).matchAll(/\$\{([^}.!]+)/g)) found.add(match[1]);
        references(inner, found);
      } else references(inner, found);
    }
  }
  return found;
}

function findCycle(resources) {
  const edges = new Map(
    Object.entries(resources).map(([id, resource]) => {
      const targets = references(resource.Properties ?? {});
      for (const dependency of [resource.DependsOn ?? []].flat()) targets.add(dependency);
      return [id, [...targets].filter((target) => target in resources)];
    }),
  );
  const state = new Map();
  const visit = (id, path) => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "open") return [...path, id];
    state.set(id, "open");
    for (const target of edges.get(id)) {
      const cycle = visit(target, [...path, id]);
      if (cycle) return cycle;
    }
    state.set(id, "done");
    return null;
  };
  for (const id of edges.keys()) {
    const cycle = visit(id, []);
    if (cycle) return cycle;
  }
  return null;
}

describe("the relay stack template", () => {
  let work;
  let template;
  let keyless;

  before(() => {
    work = mkdtempSync(join(tmpdir(), "app-relay-cdk-"));
    template = synth(work, coordinatorKey);
    keyless = synth(work, "");
  });
  after(() => rmSync(work, { recursive: true, force: true }));

  it("expires table items by TTL, bills per request and destroys the table with the stack", () => {
    template.resourceCountIs("AWS::DynamoDB::Table", 1);
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "app-collab-relay",
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
      TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
    });
    template.hasResource("AWS::DynamoDB::Table", { DeletionPolicy: "Delete", UpdateReplacePolicy: "Delete" });
    template.hasResource("AWS::Logs::LogGroup", { DeletionPolicy: "Delete" });
  });

  it("gives the WebSocket API $connect and $disconnect and the HTTP API the three POST routes, with no authorizer", () => {
    template.resourceCountIs("AWS::ApiGatewayV2::Api", 2);
    template.hasResourceProperties("AWS::ApiGatewayV2::Api", { ProtocolType: "WEBSOCKET", Name: "app-collab-relay-ws" });
    template.hasResourceProperties("AWS::ApiGatewayV2::Api", { ProtocolType: "HTTP", Name: "app-collab-relay-http" });
    const routeKeys = Object.values(template.findResources("AWS::ApiGatewayV2::Route")).map((route) => route.Properties.RouteKey);
    assert.deepEqual(routeKeys.sort(), ["$connect", "$disconnect", "POST /ack", "POST /register", "POST /send"]);
    for (const route of Object.values(template.findResources("AWS::ApiGatewayV2::Route"))) {
      assert.ok([undefined, "NONE"].includes(route.Properties.AuthorizationType));
    }
    template.resourceCountIs("AWS::ApiGatewayV2::Authorizer", 0);
  });

  it("throttles both stages at 5 requests a second with a burst of 10", () => {
    template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      StageName: "relay",
      AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
    });
    template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      StageName: "$default",
      AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
    });
  });

  it("runs the ping rule every 9 minutes against the function", () => {
    template.hasResourceProperties("AWS::Events::Rule", {
      ScheduleExpression: "rate(9 minutes)",
      State: "ENABLED",
      Targets: [Match.objectLike({ Arn: { "Fn::GetAtt": [Match.stringLikeRegexp("^RelayFunction"), "Arn"] } })],
    });
  });

  it("runs the relay handler with the coordinator key, the table name and the callback URL", () => {
    template.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "app-collab-relay",
      Handler: "handler.handler",
      Runtime: "nodejs24.x",
      Architectures: ["arm64"],
      MemorySize: 256,
      Timeout: 29,
      Environment: {
        Variables: {
          COLLAB_COORDINATOR_PUBLIC_KEY: coordinatorKey,
          COLLAB_RELAY_DYNAMODB_TABLE_NAME: { Ref: Match.stringLikeRegexp("^RelayTable") },
          COLLAB_RELAY_NAMESPACE: "app-collab",
          COLLAB_RELAY_CALLBACK_URL: {
            "Fn::Join": [
              "",
              ["https://", { Ref: Match.stringLikeRegexp("^RelayWebSocketApi") }, ".execute-api.eu-west-2.amazonaws.com/relay"],
            ],
          },
        },
      },
      LoggingConfig: { LogGroup: { Ref: Match.stringLikeRegexp("^RelayLogGroup") } },
    });
    template.hasResourceProperties("AWS::Logs::LogGroup", {
      LogGroupName: "/aws/lambda/app-collab-relay",
      RetentionInDays: 14,
    });
  });

  it("lets the function write its log, use its table, post to its stage's connections and invoke itself, and nothing else", () => {
    const policies = Object.values(template.findResources("AWS::IAM::Policy"));
    assert.equal(policies.length, 1);
    const statements = policies[0].Properties.PolicyDocument.Statement;
    assert.deepEqual(
      statements.map((statement) => statement.Action),
      [
        ["logs:CreateLogStream", "logs:PutLogEvents"],
        ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        "execute-api:ManageConnections",
        "lambda:InvokeFunction",
      ],
    );
    assert.match(statements[0].Resource["Fn::GetAtt"][0], /^RelayLogGroup/);
    assert.match(statements[1].Resource[0]["Fn::GetAtt"][0], /^RelayTable/);
    assert.equal(statements[1].Resource.length, 1);
    const [connectionsArn] = statements[2].Resource["Fn::Join"][1].slice(-1);
    assert.equal(connectionsArn, "/relay/POST/@connections/*");
    assert.match(
      statements[3].Resource["Fn::Join"][1].at(-1),
      /:lambda:eu-west-2:111122223333:function:app-collab-relay$/,
    );
    for (const statement of statements) {
      assert.equal(statement.Effect, "Allow");
      assert.notEqual(statement.Resource, "*");
      assert.ok(![statement.Resource].flat().includes("*"));
    }
    const roles = Object.values(template.findResources("AWS::IAM::Role"));
    assert.equal(roles.length, 1);
    assert.equal(roles[0].Properties.ManagedPolicyArns, undefined);
    assert.deepEqual(roles[0].Properties.AssumeRolePolicyDocument.Statement, [
      { Action: "sts:AssumeRole", Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } },
    ]);
  });

  it("leaves the coordinator key variable out when there is no key", () => {
    const [relayFunction] = Object.values(keyless.findResources("AWS::Lambda::Function"));
    const variables = relayFunction.Properties.Environment.Variables;
    assert.equal("COLLAB_COORDINATOR_PUBLIC_KEY" in variables, false);
    assert.ok(variables.COLLAB_RELAY_DYNAMODB_TABLE_NAME);
  });

  it("has no circular reference between its resources", () => {
    const cyclic = { A: { Properties: { Role: { "Fn::GetAtt": ["B", "Arn"] } } }, B: { Properties: {}, DependsOn: ["A"] } };
    assert.deepEqual(findCycle(cyclic), ["A", "B", "A"]);
    for (const each of [template, keyless]) assert.equal(findCycle(each.toJSON().Resources), null);
  });

  it("outputs the WebSocket URL, the HTTP URL and the table name", () => {
    template.hasOutput("CollabRelayWebSocketUrl", {
      Value: {
        "Fn::Join": [
          "",
          ["wss://", { Ref: Match.stringLikeRegexp("^RelayWebSocketApi") }, ".execute-api.eu-west-2.", { Ref: "AWS::URLSuffix" }, "/relay"],
        ],
      },
    });
    template.hasOutput("CollabRelayHttpUrl", { Value: { "Fn::GetAtt": [Match.stringLikeRegexp("^RelayHttpApi"), "ApiEndpoint"] } });
    template.hasOutput("CollabRelayTableName", { Value: { Ref: Match.stringLikeRegexp("^RelayTable") } });
  });

  it("refuses a stack with no coordinator key argument", () => {
    const app = new App({ outdir: mkdtempSync(join(work, "cdk.out-")) });
    assert.throws(() => new CollabRelayStack(app, "app-collab-relay", {}), /coordinatorPublicKey/);
  });
});

describe("readCoordinatorPublicKey", () => {
  let work;
  before(() => {
    work = mkdtempSync(join(tmpdir(), "app-relay-key-"));
    mkdirSync(join(work, "worker"));
  });
  after(() => rmSync(work, { recursive: true, force: true }));

  it("reads the first ssh-ed25519 line of worker/coordinator.pub", () => {
    const second = makeSshTestKey("second").publicKeyLine;
    const path = join(work, "worker", "coordinator.pub");
    writeFileSync(path, `# the coordinator\n\n${coordinatorKey}\n${second}\n`);
    assert.equal(readCoordinatorPublicKey(path), coordinatorKey);
  });

  it("answers empty when the file is absent", () => {
    assert.equal(readCoordinatorPublicKey(join(work, "worker", "absent.pub")), "");
  });

  it("throws when the file holds no valid ssh-ed25519 line", () => {
    const path = join(work, "worker", "broken.pub");
    writeFileSync(path, "ssh-rsa AAAAB3NzaC1yc2E= coordinator\nssh-ed25519 AAAA coordinator\n");
    assert.throws(() => readCoordinatorPublicKey(path), /no valid ssh-ed25519/);
  });
});

describe("the names and the proof of the relay", () => {
  it("start with the folder, and a repository that had a relay before keeps its own", () => {
    assert.deepEqual(relayNamesOf({ folder: "my.app" }), { stack: "my-app-collab-relay", namespace: "my-app-collab", key: "my-app-collab-coordinator" });
    assert.deepEqual(relayNamesOf({ folder: "app", relay_stack: "app-relay", relay_namespace: "old", relay_key: "old-key" }), { stack: "app-relay", namespace: "old", key: "old-key" });
  });

  it("passes when the relay refuses a message with no signature", async (t) => {
    const asked = [];
    t.mock.method(globalThis, "fetch", async (url, { method }) => {
      asked.push(`${method} ${url}`);
      return new Response("{}", { status: 400 });
    });
    assert.equal(await prove({ CollabRelayHttpUrl: "https://api.example.com" }), "it refuses a message with no signature (400)");
    assert.deepEqual(asked, ["POST https://api.example.com/send"]);
  });
});
