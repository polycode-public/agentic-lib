// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What each stack of this repository keeps to, read from its synthesised template: least permission, a throttle on each API,
// logs that end, and names that say whose they are. test/kit/aws-stacks.test.mjs runs the rules on each file of infra/stacks/.

// The property that gives a resource its own name. With no such property, the name starts with the name of the stack.
const NAMED = {
  "AWS::ApiGatewayV2::Api": "Name",
  "AWS::DynamoDB::Table": "TableName",
  "AWS::Events::Rule": "RuleName",
  "AWS::IAM::Role": "RoleName",
  "AWS::Lambda::Function": "FunctionName",
  "AWS::S3::Bucket": "BucketName",
  "AWS::SNS::Topic": "TopicName",
  "AWS::SQS::Queue": "QueueName",
};

const listOf = (value) => (value === undefined ? [] : [value].flat());

function* statementsOf({ Type, Properties = {} }) {
  if (Type === "AWS::IAM::Policy" || Type === "AWS::IAM::ManagedPolicy") yield* listOf(Properties.PolicyDocument?.Statement);
  if (Type === "AWS::IAM::Role") for (const { PolicyDocument } of Properties.Policies ?? []) yield* listOf(PolicyDocument?.Statement);
}

function* problemsOfOne(resource, project) {
  const { Type, Properties = {} } = resource;
  for (const { Effect, Action, NotAction, Resource, NotResource } of statementsOf(resource)) {
    if (Effect !== "Allow") continue;
    const actions = listOf(Action).join(" ");
    if (listOf(Resource).includes("*")) yield `the resource * for ${actions}`;
    for (const action of listOf(Action)) if (/^(\*|[a-z0-9-]+:\*)$/i.test(action)) yield `the action ${action}`;
    if (NotAction || NotResource) yield "a permission by NotAction or NotResource";
  }
  if (Type === "AWS::IAM::Role" && listOf(Properties.ManagedPolicyArns).length > 0) yield "a managed policy";

  const name = Properties[NAMED[Type]];
  if (typeof name === "string" && !name.startsWith(`${project}-`)) yield `the name ${name}, which does not start with ${project}-`;

  if (Type === "AWS::Lambda::Function" && !Properties.LoggingConfig?.LogGroup) yield "no log group of its own";
  if (Type === "AWS::Logs::LogGroup" && !Properties.RetentionInDays) yield "no retention";

  const throttles = { "AWS::ApiGatewayV2::Stage": [Properties.DefaultRouteSettings], "AWS::ApiGateway::Stage": Properties.MethodSettings ?? [] }[Type];
  if (throttles && !throttles.some((settings) => settings?.ThrottlingRateLimit > 0 && settings?.ThrottlingBurstLimit > 0)) yield "no throttle";
}

// The problems of a template, each as "<logical id>: <problem>".
export const problemsOf = (template, project) =>
  Object.entries(template.Resources ?? {}).flatMap(([id, resource]) => [...problemsOfOne(resource, project)].map((problem) => `${id}: ${problem}`));

// The problems that `allow` does not name, and each entry of `allow` that names no problem.
export function judge(template, project, allow = {}) {
  const problems = problemsOf(template, project);
  return [...problems.filter((problem) => !allow[problem]), ...Object.keys(allow).filter((entry) => !problems.includes(entry)).map((entry) => `allow names a problem that is not there: ${entry}`)];
}
