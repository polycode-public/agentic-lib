// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The smallest stack: one Lambda function behind an HTTP API. It proves the way from `main` to a live address. Copy it for a
// first stack of your own, and delete it when it has done its work. The file is yours: the kit laid it once.

import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import { HttpApi, HttpMethod, HttpRoute, HttpRouteKey, HttpStage } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import { ask } from "../lib/proof.mjs";

export function create(app, { id, env, names }) {
  const stack = new Stack(app, id, { env, description: `${names.project}: one function behind an HTTP API` });

  const logGroup = new logs.LogGroup(stack, "Log", {
    logGroupName: `/aws/lambda/${id}`,
    retention: logs.RetentionDays.TWO_WEEKS,
    removalPolicy: RemovalPolicy.DESTROY,
  });
  // A role of its own, because the managed policy that Lambda uses otherwise can write to each log of the account.
  const role = new iam.Role(stack, "Role", { assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"), description: `${id}: the function` });
  logGroup.grantWrite(role);

  const hello = new lambda.Function(stack, "Function", {
    functionName: id,
    runtime: lambda.Runtime.NODEJS_24_X,
    architecture: lambda.Architecture.ARM_64,
    memorySize: 128,
    timeout: Duration.seconds(10),
    code: lambda.Code.fromAsset(fileURLToPath(new URL("../functions/hello", import.meta.url))),
    handler: "index.handler",
    environment: { NAME: id },
    role,
    logGroup,
  });

  const api = new HttpApi(stack, "Api", { apiName: id, createDefaultStage: false });
  // The address is public, so the throttle is the limit of what a stranger can cost.
  new HttpStage(stack, "Stage", { httpApi: api, stageName: "$default", autoDeploy: true, throttle: { rateLimit: 5, burstLimit: 10 } });
  new HttpRoute(stack, "Route", { httpApi: api, routeKey: HttpRouteKey.with("/", HttpMethod.GET), integration: new HttpLambdaIntegration("Integration", hello) });

  new CfnOutput(stack, "Url", { value: api.apiEndpoint });
  return stack;
}

export async function prove({ Url }) {
  const { text } = await ask(Url);
  const { hello } = JSON.parse(text);
  if (!hello) throw new Error(`${Url} answered ${text}`);
  return `${Url} answers as ${hello}`;
}
