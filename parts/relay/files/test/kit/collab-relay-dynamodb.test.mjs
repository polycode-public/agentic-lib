// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The relay over the real DynamoDB repository on an in-process dynalite, and the Lambda handler with
// its AWS clients pointed at dynalite and at local stand-ins for @connections and Lambda Invoke.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { after, before, describe, it } from "node:test";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import dynalite from "dynalite";
import { createRelay, signedText } from "../../infra/functions/collab-relay/relay.mjs";
import { createDynamoDbRepository, messageId } from "../../infra/functions/collab-relay/repository.mjs";
import { makeSshTestKey } from "./ssh-signature-test-keys.mjs";

const TABLE = "collab-relay-test";
const HANDLER_TABLE = "collab-relay-handler-test";
const FUNCTION_NAME = "collab-relay-test-function";
const DAY_MS = 24 * 60 * 60 * 1000;
const coordinator = makeSshTestKey("coordinator");
const almanac = makeSshTestKey("almanac");

const servers = [];
const environmentBefore = { ...process.env };
let endpoint;
let dynamoDb;
let repository;
let relay;
const posted = [];
const connectionPosts = [];
const invocations = [];

function listen(server) {
  servers.push(server);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function recordingServer(record, statusCode) {
  return createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      record.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      response.writeHead(statusCode, { "content-type": "application/json" });
      response.end();
    });
  });
}

async function createTable(name) {
  await dynamoDb.send(
    new CreateTableCommand({
      TableName: name,
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
      BillingMode: "PAY_PER_REQUEST",
    }),
  );
}

const httpEvent = (routeKey, body) => ({ routeKey, rawPath: routeKey.split(" ")[1], headers: {}, body: JSON.stringify(body) });
const nowSeconds = () => Math.floor(Date.now() / 1000);
const signed = (key, kind, fields) => ({ ...fields, sig: key.signMessage(signedText[kind](fields)) });

before(async () => {
  endpoint = await listen(dynalite({ createTableMs: 0, deleteTableMs: 0, updateTableMs: 0 }));
  const credentials = { accessKeyId: "test", secretAccessKey: "test" };
  dynamoDb = new DynamoDBClient({ endpoint, region: "eu-west-2", credentials });
  await createTable(TABLE);
  await createTable(HANDLER_TABLE);
  repository = createDynamoDbRepository({ tableName: TABLE, client: DynamoDBDocumentClient.from(dynamoDb) });
  relay = createRelay({
    repository,
    namespace: "app-collab",
    coordinatorPublicKey: coordinator.publicKeyLine,
    postToConnection: async (connectionId, text) => posted.push({ connectionId, frame: JSON.parse(text) }),
    startReplay: async () => {},
    log: () => {},
  });
});

after(async () => {
  dynamoDb?.destroy();
  for (const server of servers) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const name of Object.keys(process.env)) if (!(name in environmentBefore)) delete process.env[name];
  Object.assign(process.env, environmentBefore);
});

describe("the relay on DynamoDB", () => {
  it("registers, relays, refuses a replay, replays the inbox and acknowledges, end to end", async () => {
    const ts = nowSeconds();
    const registration = signed(coordinator, "register", { party: "almanac", publicKey: almanac.publicKeyLine, ts });
    assert.equal((await relay(httpEvent("POST /register", registration))).statusCode, 200);
    assert.equal(await repository.getPartyKey("almanac"), almanac.publicKeyLine);

    const connect = signed(coordinator, "connect", { party: "coordinator", ts });
    const connected = await relay({
      requestContext: { eventType: "CONNECT", connectionId: "coord-1" },
      queryStringParameters: { ...connect, ts: String(ts) },
    });
    assert.equal(connected.statusCode, 200);

    const envelope = signed(almanac, "send", {
      from: "almanac",
      to: "coordinator",
      seq: Date.now(),
      ts,
      body: "-----BEGIN AGE ENCRYPTED FILE-----\nabc\n-----END AGE ENCRYPTED FILE-----\n",
    });
    const sent = await relay(httpEvent("POST /send", envelope));
    const id = messageId("almanac", envelope.seq);
    assert.deepEqual(JSON.parse(sent.body), { id, delivered: 1 });
    assert.deepEqual(posted.at(-1), { connectionId: "coord-1", frame: { type: "message", id, ...envelope } });
    assert.equal((await relay(httpEvent("POST /send", envelope))).statusCode, 409);

    posted.length = 0;
    assert.deepEqual(await relay({ collabRelayReplay: { connectionId: "coord-1", party: "coordinator" } }), { replayed: 1 });
    assert.equal(posted[0].frame.body, envelope.body);

    const ack = signed(coordinator, "ack", { party: "coordinator", ts, ids: [id] });
    assert.equal((await relay(httpEvent("POST /ack", ack))).statusCode, 200);
    assert.deepEqual(await repository.listMessages("coordinator", Date.now()), []);

    await relay({ requestContext: { eventType: "DISCONNECT", connectionId: "coord-1" } });
    assert.deepEqual(await repository.listConnections(undefined, Date.now()), []);
  });

  it("clears the sender's seq on a new key and keeps it on the same key again", async () => {
    assert.equal(await repository.advanceSeq("blurb", 100), true);
    assert.equal(await repository.advanceSeq("blurb", 100), false);
    const blurb = makeSshTestKey("blurb");
    assert.deepEqual(await repository.putPartyKey("blurb", blurb.publicKeyLine, Date.now()), { changed: true });
    assert.equal(await repository.advanceSeq("blurb", 1), true);
    assert.deepEqual(await repository.putPartyKey("blurb", blurb.publicKeyLine, Date.now()), { changed: false });
    assert.equal(await repository.advanceSeq("blurb", 1), false);
  });

  it("hides an expired message and an expired connection that DynamoDB has not removed yet", async () => {
    const eightDaysAgo = Date.now() - 8 * DAY_MS;
    await repository.putMessage({ from: "almanac", to: "compass", seq: 5, ts: 1, sig: "s", body: "b" }, eightDaysAgo);
    assert.deepEqual(await repository.listMessages("compass", Date.now()), []);
    assert.equal((await repository.listMessages("compass", eightDaysAgo)).length, 1);
    await repository.putConnection("old-connection", "compass", eightDaysAgo);
    assert.deepEqual(await repository.listConnections("compass", Date.now()), []);
    assert.equal((await repository.listConnections("compass", eightDaysAgo)).length, 1);
  });
});

describe("the relay's Lambda handler", () => {
  it("starts the replay by an asynchronous self-invoke and posts frames to @connections", async () => {
    const callbackUrl = `${await listen(recordingServer(connectionPosts, 200))}/relay`;
    const lambdaUrl = await listen(recordingServer(invocations, 202));
    Object.assign(process.env, {
      AWS_REGION: "eu-west-2",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
      AWS_CONFIG_FILE: join(tmpdir(), "collab-relay-test-no-config"),
      AWS_SHARED_CREDENTIALS_FILE: join(tmpdir(), "collab-relay-test-no-credentials"),
      AWS_ENDPOINT_URL_DYNAMODB: endpoint,
      AWS_ENDPOINT_URL_LAMBDA: lambdaUrl,
      AWS_LAMBDA_FUNCTION_NAME: FUNCTION_NAME,
      COLLAB_RELAY_DYNAMODB_TABLE_NAME: HANDLER_TABLE,
      COLLAB_RELAY_CALLBACK_URL: callbackUrl,
      COLLAB_RELAY_NAMESPACE: "app-collab",
      COLLAB_COORDINATOR_PUBLIC_KEY: coordinator.publicKeyLine,
    });
    delete process.env.AWS_PROFILE;
    delete process.env.AWS_SESSION_TOKEN;
    const { handler } = await import("../../infra/functions/collab-relay/handler.mjs");

    const ts = nowSeconds();
    const registration = signed(coordinator, "register", { party: "almanac", publicKey: almanac.publicKeyLine, ts });
    assert.equal((await handler(httpEvent("POST /register", registration))).statusCode, 200);

    const connect = signed(coordinator, "connect", { party: "coordinator", ts });
    const connected = await handler({
      requestContext: { eventType: "CONNECT", connectionId: "conn=1" },
      queryStringParameters: { ...connect, ts: String(ts) },
    });
    assert.equal(connected.statusCode, 200);
    assert.equal(invocations.length, 1);
    assert.equal(invocations[0].url, `/2015-03-31/functions/${FUNCTION_NAME}/invocations`);
    assert.equal(invocations[0].headers["x-amz-invocation-type"], "Event");
    assert.deepEqual(JSON.parse(invocations[0].body), { collabRelayReplay: { connectionId: "conn=1", party: "coordinator" } });

    const envelope = signed(almanac, "send", { from: "almanac", to: "coordinator", seq: Date.now(), ts, body: "ciphertext" });
    const sent = await handler(httpEvent("POST /send", envelope));
    assert.deepEqual(JSON.parse(sent.body), { id: messageId("almanac", envelope.seq), delivered: 1 });
    assert.equal(connectionPosts.length, 1);
    assert.equal(connectionPosts[0].method, "POST");
    assert.equal(decodeURIComponent(connectionPosts[0].url), "/relay/@connections/conn=1");
    assert.deepEqual(JSON.parse(connectionPosts[0].body), { type: "message", id: messageId("almanac", envelope.seq), ...envelope });
  });
});
