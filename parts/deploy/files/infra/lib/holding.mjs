// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The holding page, an option of the part deploy. With the repository variable DEPLOY_HOLDING=on, each route of each HTTP API
// answers 503 with deploy/holding.html. The functions and the data behind the routes stay as they are. A stack that serves in
// another way, such as CloudFront, reads `names.holding` in its own file and serves holdingPage().

import { readFileSync } from "node:fs";
import { Duration, RemovalPolicy } from "aws-cdk-lib";
import { CfnIntegration, CfnRoute, HttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";

export const holdingPage = () => readFileSync(new URL("../../deploy/holding.html", import.meta.url), "utf8");

const source = (page) => `exports.handler = async () => ({
  statusCode: 503,
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "600" },
  body: ${JSON.stringify(page)},
});
`;

export function hold(stack) {
  const apis = stack.node.findAll().filter((one) => one instanceof HttpApi);
  if (apis.length === 0) return;
  const logGroup = new logs.LogGroup(stack, "HoldingLog", { retention: logs.RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY });
  const role = new iam.Role(stack, "HoldingRole", { assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"), description: `${stack.stackName}: the holding page` });
  logGroup.grantWrite(role);
  const page = new lambda.Function(stack, "Holding", {
    runtime: lambda.Runtime.NODEJS_24_X,
    architecture: lambda.Architecture.ARM_64,
    timeout: Duration.seconds(5),
    code: lambda.Code.fromInline(source(holdingPage())),
    handler: "index.handler",
    role,
    logGroup,
  });
  const routes = stack.node.findAll().filter((one) => one instanceof CfnRoute);
  for (const [index, api] of apis.entries()) {
    page.addPermission(`Api${index}`, { principal: new iam.ServicePrincipal("apigateway.amazonaws.com"), sourceArn: stack.formatArn({ service: "execute-api", resource: api.apiId, resourceName: "*" }) });
    const integration = new CfnIntegration(stack, `HoldingIntegration${index}`, { apiId: api.apiId, integrationType: "AWS_PROXY", integrationUri: page.functionArn, payloadFormatVersion: "2.0" });
    const target = `integrations/${integration.ref}`;
    const own = routes.filter(({ apiId }) => stack.resolve(apiId).Ref === stack.resolve(api.apiId).Ref);
    // A person with no sign-in sees the page too.
    for (const route of own) Object.assign(route, { target, authorizationType: "NONE", authorizerId: undefined });
    if (!own.some(({ routeKey }) => routeKey === "$default")) new CfnRoute(stack, `HoldingRoute${index}`, { apiId: api.apiId, routeKey: "$default", target });
  }
}
