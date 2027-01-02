// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The names, the rules of the stacks and the question of a proof, with no package and no network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namesOf, projectOf } from "../../infra/lib/names.mjs";
import { ask } from "../../infra/lib/proof.mjs";
import { judge, problemsOf } from "../../infra/lib/rules.mjs";

const problem = (Type, Properties) => problemsOf({ Resources: { It: { Type, Properties } } }, "app");
const policy = (statement) => problem("AWS::IAM::Policy", { PolicyDocument: { Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::app-x/*", ...statement }] } });

test("the start of the names is the folder, in characters that a stack name can have, and short enough for a role", () => {
  for (const [folder, project] of [
    ["app", "app"],
    ["my.site_2", "my-site-2"],
    ["2048", "r-2048"],
    [".github", "github"],
    ["a".repeat(60), "a".repeat(40)],
    [`${"a".repeat(39)}.b`, "a".repeat(39)],
  ]) assert.equal(projectOf(folder), project);
});

test("a fact that is not there stops only what reads it, and names itself", () => {
  const names = namesOf({ folder: "app", github: "owner/app" });
  assert.equal(names.project, "app");
  assert.throws(() => names.account, /no aws_account in \[supervisor\].*aws-account/);
});

test("prod has the names with no stage, another stage has its own, and a stage that a name cannot hold stops", () => {
  const prefixOf = (stage) => namesOf({ folder: "app", github: "owner/app" }, { DEPLOY_STAGE: stage }).prefix;
  assert.deepEqual([undefined, "", "prod", "ci"].map(prefixOf), ["app", "app", "app", "app-ci"]);
  for (const stage of ["CI", "c", "1st", "a_b", "ci-", "a".repeat(21), "ci; id"]) assert.throws(() => prefixOf(stage), /DEPLOY_STAGE is/);
});

test("a stage can have an account of its own, and each branch has the same one", () => {
  const facts = { folder: "app", github: "owner/app", aws_account: "111122223333", aws_account_ci: "123456789012", aws_account_branches: "000000000000" };
  const accountOf = (stage) => namesOf(facts, { DEPLOY_STAGE: stage }).account;
  assert.deepEqual(["prod", "ci", "b-form-1a2b3c", "demo"].map(accountOf), ["111122223333", "123456789012", "000000000000", "111122223333"]);
});

test("each fault gives its problem", () => {
  assert.deepEqual(policy({}), []);
  assert.deepEqual(policy({ Resource: "*" }), ["It: the resource * for s3:GetObject"]);
  assert.deepEqual(policy({ Resource: ["arn:aws:s3:::app-x", "*"] }), ["It: the resource * for s3:GetObject"]);
  assert.deepEqual(policy({ Effect: "Deny", Resource: "*" }), []);
  assert.deepEqual(policy({ Action: ["s3:*", "s3:GetObject"] }), ["It: the action s3:*"]);
  assert.deepEqual(policy({ Action: undefined, NotAction: "s3:GetObject" }), ["It: a permission by NotAction or NotResource"]);
  const inline = { Policies: [{ PolicyDocument: { Statement: { Effect: "Allow", Action: "*", Resource: "*" } } }] };
  assert.deepEqual(problem("AWS::IAM::Role", inline), ["It: the resource * for *", "It: the action *"]);
  assert.deepEqual(problem("AWS::IAM::Role", { ManagedPolicyArns: ["arn:aws:iam::aws:policy/AdministratorAccess"] }), ["It: a managed policy"]);
  assert.deepEqual(problem("AWS::Lambda::Function", { FunctionName: "app-hello", LoggingConfig: { LogGroup: { Ref: "Log" } } }), []);
  assert.deepEqual(problem("AWS::Lambda::Function", { FunctionName: "apple" }), ["It: the name apple, which does not start with app-", "It: no log group of its own"]);
  assert.deepEqual(problem("AWS::Logs::LogGroup", {}), ["It: no retention"]);
  assert.deepEqual(problem("AWS::ApiGatewayV2::Stage", {}), ["It: no throttle"]);
  assert.deepEqual(problem("AWS::ApiGatewayV2::Stage", { DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 } }), []);
  assert.deepEqual(problem("AWS::ApiGateway::Stage", { MethodSettings: [{ ThrottlingRateLimit: 5 }] }), ["It: no throttle"]);
});

test("an allowed problem passes, and an entry that names no problem does not stay", () => {
  const template = { Resources: { Log: { Type: "AWS::Logs::LogGroup" } } };
  assert.deepEqual(judge(template, "app", { "Log: no retention": "the law wants it" }), []);
  assert.deepEqual(judge({ Resources: {} }, "app", { "Log: no retention": "the law wants it" }), ["allow names a problem that is not there: Log: no retention"]);
});

test("a proof asks again until the status is right, and says what it got when it never is", async () => {
  const answers = [503, 200];
  const get = async () => new Response("text", { status: answers.shift() ?? 500 });
  assert.deepEqual(await ask("https://api.example.com", { fetch: get, wait: 1 }), { status: 200, text: "text" });
  await assert.rejects(ask("https://api.example.com", { fetch: get, wait: 1, tries: 2 }), /GET https:\/\/api\.example\.com: expected 200, and got 500 text/);
});
