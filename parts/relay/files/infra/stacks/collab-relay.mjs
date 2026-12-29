// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The relay, the second example of a stack. The part relay lays it beside those of the repository.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import { HttpApi, HttpMethod, HttpRoute, HttpRouteKey, HttpStage, WebSocketApi, WebSocketStage } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration, WebSocketLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import { parseSshEd25519PublicKey } from "../functions/collab-relay/ssh-signature.mjs";
import { relayNamesOf } from "../../lib/relay/names.mjs";
import { readRepositories } from "../../lib/repositories.mjs";
import { ask } from "../lib/proof.mjs";

const RELAY_FUNCTION_DIR = fileURLToPath(new URL("../functions/collab-relay", import.meta.url));
const COORDINATOR_PUBLIC_KEY_FILE = fileURLToPath(new URL("../../worker/coordinator.pub", import.meta.url));
const WEBSOCKET_STAGE_NAME = "relay";
const HTTP_ROUTES = ["/send", "/ack", "/register"];
// API Gateway closes a WebSocket connection after 10 idle minutes.
const PING_INTERVAL = Duration.minutes(9);
const THROTTLE = { rateLimit: 5, burstLimit: 10 };

/**
 * The first ssh-ed25519 line of the coordinator's public key file, or "" when the file is absent.
 * A file that holds no valid ssh-ed25519 line throws, because a relay with a broken key would
 * refuse every coordinator request with no sign of the cause.
 *
 * @param {string} [path]
 */
export function readCoordinatorPublicKey(path = COORDINATOR_PUBLIC_KEY_FILE) {
  if (!existsSync(path)) return "";
  const line = readFileSync(path, "utf8")
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.startsWith("ssh-ed25519 "));
  if (!line || !parseSshEd25519PublicKey(line)) throw new Error(`${path} holds no valid ssh-ed25519 public key line`);
  return line;
}

/**
 * The relay between the coordinator and the cloud workers: a WebSocket API for the coordinator's
 * open connection, an HTTP API for POST /send, /ack and /register, one Lambda behind both, one
 * table, and a rule that pings every connection. The Lambda checks the SSH signature of every
 * request, so neither API has an authorizer.
 */
export class CollabRelayStack extends Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const { coordinatorPublicKey, project, namespace } = props;
    if (typeof coordinatorPublicKey !== "string") {
      throw new Error("CollabRelayStack needs coordinatorPublicKey, the key line or an empty string");
    }
    // The function's own role grants it the invoke by this name, so the name is fixed.
    const name = id;

    // The table holds ciphertext for seven days at most, so it has no backup and goes with the stack.
    const table = new dynamodb.Table(this, "RelayTable", {
      tableName: name,
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "expiresAt",
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Made before the function, so the callback URL and the @connections grant refer to the API
    // alone and not to the routes, which refer to the function.
    const webSocketApi = new WebSocketApi(this, "RelayWebSocketApi", {
      apiName: `${name}-ws`,
      description: `${project} relay: the coordinator's open connection`,
    });
    const callbackUrl = `https://${webSocketApi.apiId}.execute-api.${this.region}.amazonaws.com/${WEBSOCKET_STAGE_NAME}`;

    const logGroup = new logs.LogGroup(this, "RelayLogGroup", {
      logGroupName: `/aws/lambda/${name}`,
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // An own role with no managed policy: AWSLambdaBasicExecutionRole writes logs on any resource.
    const role = new iam.Role(this, "RelayRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: `${project} relay function`,
    });
    logGroup.grantWrite(role);
    table.grant(role, "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query");
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ["execute-api:ManageConnections"],
        resources: [
          `arn:${this.partition}:execute-api:${this.region}:${this.account}:${webSocketApi.apiId}/${WEBSOCKET_STAGE_NAME}/POST/@connections/*`,
        ],
      }),
    );
    // Built from the name, because a reference to the function from its own role is a cycle.
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ["lambda:InvokeFunction"],
        resources: [`arn:${this.partition}:lambda:${this.region}:${this.account}:function:${name}`],
      }),
    );

    const environment = { COLLAB_RELAY_DYNAMODB_TABLE_NAME: table.tableName, COLLAB_RELAY_CALLBACK_URL: callbackUrl, COLLAB_RELAY_NAMESPACE: namespace };
    if (coordinatorPublicKey) environment.COLLAB_COORDINATOR_PUBLIC_KEY = coordinatorPublicKey;

    const relayFunction = new lambda.Function(this, "RelayFunction", {
      functionName: name,
      description: `${project} relay: signed messages between the coordinator and the cloud workers`,
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(29),
      code: lambda.Code.fromAsset(RELAY_FUNCTION_DIR),
      handler: "handler.handler",
      role,
      logGroup,
      environment,
    });

    webSocketApi.addRoute("$connect", { integration: new WebSocketLambdaIntegration("RelayConnect", relayFunction) });
    webSocketApi.addRoute("$disconnect", { integration: new WebSocketLambdaIntegration("RelayDisconnect", relayFunction) });
    const webSocketStage = new WebSocketStage(this, "RelayWebSocketStage", {
      webSocketApi,
      stageName: WEBSOCKET_STAGE_NAME,
      autoDeploy: true,
      throttle: THROTTLE,
    });

    const httpApi = new HttpApi(this, "RelayHttpApi", {
      apiName: `${name}-http`,
      description: `${project} relay: signed messages from the cloud workers and the coordinator`,
      createDefaultStage: false,
    });
    new HttpStage(this, "RelayHttpStage", { httpApi, stageName: "$default", autoDeploy: true, throttle: THROTTLE });
    const httpIntegration = new HttpLambdaIntegration("RelayHttp", relayFunction, { timeout: Duration.seconds(29) });
    for (const path of HTTP_ROUTES) {
      new HttpRoute(this, `RelayRoute${path.replace("/", "-")}`, {
        httpApi,
        routeKey: HttpRouteKey.with(path, HttpMethod.POST),
        integration: httpIntegration,
      });
    }

    new events.Rule(this, "RelayPing", {
      ruleName: `${name}-ping`,
      description: "Sends a ping frame to every relay connection inside the 10-minute idle limit of API Gateway",
      schedule: events.Schedule.rate(PING_INTERVAL),
      targets: [new targets.LambdaFunction(relayFunction)],
    });

    this.table = table;
    this.relayFunction = relayFunction;

    new CfnOutput(this, "CollabRelayWebSocketUrl", { value: webSocketStage.url });
    new CfnOutput(this, "CollabRelayHttpUrl", { value: httpApi.apiEndpoint });
    new CfnOutput(this, "CollabRelayTableName", { value: table.tableName });
  }
}

// With no worker/coordinator.pub the relay deploys without the key. It then refuses each registration, and each request that is
// signed as the coordinator.
export function create(app, { env, names, relay = relayNamesOf(readRepositories().supervisor), coordinatorPublicKey = readCoordinatorPublicKey() }) {
  return new CollabRelayStack(app, relay.stack, {
    env,
    project: names.project,
    namespace: relay.namespace,
    coordinatorPublicKey,
    description: `${names.project}: the signed message relay between the coordinator and the cloud workers`,
  });
}

export async function prove({ CollabRelayHttpUrl }) {
  const { status } = await ask(`${CollabRelayHttpUrl}/send`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", status: [400, 401] });
  return `it refuses a message with no signature (${status})`;
}
