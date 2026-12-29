// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The Lambda entry: the relay of relay.mjs with the AWS clients. The Node.js runtime of Lambda holds
// the AWS SDK v3, so this folder is the whole asset, with no bundle.

import { ApiGatewayManagementApiClient, PostToConnectionCommand } from "@aws-sdk/client-apigatewaymanagementapi";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { createRelay } from "./relay.mjs";
import { createDynamoDbRepository } from "./repository.mjs";

function required(env, name) {
  const value = env[name];
  if (!value) throw new Error(`the relay needs the environment variable ${name}`);
  return value;
}

/**
 * The relay over DynamoDB, API Gateway's @connections and an asynchronous self-invoke, configured
 * by the function's environment.
 *
 * @param {Record<string, string|undefined>} env
 */
function relayFromEnvironment(env) {
  const tableName = required(env, "COLLAB_RELAY_DYNAMODB_TABLE_NAME");
  const callbackUrl = required(env, "COLLAB_RELAY_CALLBACK_URL");
  const functionName = required(env, "AWS_LAMBDA_FUNCTION_NAME");
  const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const connections = new ApiGatewayManagementApiClient({ endpoint: callbackUrl });
  const lambda = new LambdaClient({});
  return createRelay({
    repository: createDynamoDbRepository({ tableName, client: documentClient }),
    postToConnection: async (connectionId, text) => {
      await connections.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(text) }));
    },
    // API Gateway opens the connection to @connections only after the $connect answer reaches it,
    // so the replay runs in a second invocation that does not hold that answer back.
    startReplay: async (job) => {
      await lambda.send(
        new InvokeCommand({
          FunctionName: functionName,
          InvocationType: "Event",
          Payload: Buffer.from(JSON.stringify({ collabRelayReplay: job })),
        }),
      );
    },
    namespace: required(env, "COLLAB_RELAY_NAMESPACE"),
    coordinatorPublicKey: env.COLLAB_COORDINATOR_PUBLIC_KEY ?? "",
  });
}

let relay;

export async function handler(event) {
  relay ??= relayFromEnvironment(process.env);
  return relay(event);
}
