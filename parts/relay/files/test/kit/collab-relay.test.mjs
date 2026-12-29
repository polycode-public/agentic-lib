// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { messageId } from "../../infra/functions/collab-relay/repository.mjs";
import { createRelay, MAX_ACK_IDS, MAX_BODY_BYTES, REPLAY_ATTEMPTS, signedText } from "../../infra/functions/collab-relay/relay.mjs";
import { makeSshTestKey } from "./ssh-signature-test-keys.mjs";

const NOW_MS = 1_700_000_000_000;
const NOW = NOW_MS / 1000;

// The repository's contract over plain maps; the test over dynalite proves the DynamoDB one keeps it.
function fakeRepository() {
  const keys = new Map();
  const seqs = new Map();
  const inboxes = new Map();
  const connections = new Map();
  return {
    keys,
    seqs,
    connections,
    getPartyKey: async (party) => keys.get(party) ?? null,
    putPartyKey: async (party, publicKey) => {
      const changed = keys.get(party) !== publicKey;
      keys.set(party, publicKey);
      if (changed) seqs.delete(party);
      return { changed };
    },
    advanceSeq: async (party, seq) => {
      if (seqs.has(party) && seqs.get(party) >= seq) return false;
      seqs.set(party, seq);
      return true;
    },
    putMessage: async (message) => {
      const id = messageId(message.from, message.seq);
      const inbox = inboxes.get(message.to) ?? new Map();
      inbox.set(id, { id, ...message });
      inboxes.set(message.to, inbox);
      return id;
    },
    listMessages: async (party) => [...(inboxes.get(party)?.values() ?? [])].sort((a, b) => a.id.localeCompare(b.id)),
    deleteMessage: async (party, id) => inboxes.get(party)?.delete(id),
    putConnection: async (connectionId, party) => connections.set(connectionId, party),
    deleteConnection: async (connectionId) => connections.delete(connectionId),
    listConnections: async (party) =>
      [...connections.entries()]
        .filter(([, owner]) => party === undefined || owner === party)
        .map(([connectionId, owner]) => ({ connectionId, party: owner })),
  };
}

const coordinator = makeSshTestKey("coordinator");
const almanac = makeSshTestKey("almanac");
const stranger = makeSshTestKey("stranger");

const goneError = () => Object.assign(new Error("gone"), { name: "GoneException", $metadata: { httpStatusCode: 410 } });
const httpEvent = (routeKey, body) => ({ routeKey, rawPath: routeKey.split(" ")[1], headers: {}, body: JSON.stringify(body) });
const connectEvent = (connectionId, query) => ({
  requestContext: { eventType: "CONNECT", routeKey: "$connect", connectionId },
  queryStringParameters: query,
});
const signedConnect = (key, party, ts = NOW) => ({ party, ts: String(ts), sig: key.signMessage(signedText.connect({ party, ts })) });
function signedSend(key, { from = "almanac", to = "coordinator", seq = NOW_MS, ts = NOW, body = "age-ciphertext" } = {}) {
  return { from, to, seq, ts, body, sig: key.signMessage(signedText.send({ from, to, seq, ts, body })) };
}
function signedAck(key, { party = "coordinator", ts = NOW, ids }) {
  return { party, ts, ids, sig: key.signMessage(signedText.ack({ party, ts, ids })) };
}
function signedRegistration(key, party, publicKey, ts = NOW) {
  return { party, publicKey, ts, sig: key.signMessage(signedText.register({ party, publicKey, ts })) };
}
const json = (response) => JSON.parse(response.body);

let repository;
let posted;
let gone;
let replays;
let logs;
let relay;

function makeRelay(overrides = {}) {
  return createRelay({
    repository,
    namespace: "app-collab",
    coordinatorPublicKey: coordinator.publicKeyLine,
    nowMs: () => NOW_MS,
    wait: async () => {},
    log: (entry) => logs.push(JSON.stringify(entry)),
    postToConnection: async (connectionId, text) => {
      if (gone.has(connectionId)) throw goneError();
      posted.push({ connectionId, frame: JSON.parse(text) });
    },
    startReplay: async (job) => replays.push(job),
    ...overrides,
  });
}

beforeEach(async () => {
  repository = fakeRepository();
  posted = [];
  gone = new Set();
  replays = [];
  logs = [];
  relay = makeRelay();
  await repository.putPartyKey("almanac", almanac.publicKeyLine);
});

describe("the relay's $connect", () => {
  it("opens a connection with a fresh signature of its party and starts a replay", async () => {
    const response = await relay(connectEvent("c1", signedConnect(coordinator, "coordinator")));
    assert.equal(response.statusCode, 200);
    assert.equal(repository.connections.get("c1"), "coordinator");
    assert.deepEqual(replays, [{ connectionId: "c1", party: "coordinator" }]);
  });

  it("refuses a signature by another key", async () => {
    assert.equal((await relay(connectEvent("c1", signedConnect(stranger, "almanac")))).statusCode, 401);
    assert.equal((await relay(connectEvent("c2", signedConnect(almanac, "coordinator")))).statusCode, 401);
    assert.equal(repository.connections.size, 0);
    assert.deepEqual(replays, []);
  });

  it("refuses a ts outside the five-minute window on either side", async () => {
    for (const ts of [NOW - 301, NOW + 301]) {
      assert.equal((await relay(connectEvent("c1", signedConnect(almanac, "almanac", ts)))).statusCode, 401);
    }
    assert.equal(repository.connections.size, 0);
    assert.equal((await relay(connectEvent("c2", signedConnect(almanac, "almanac", NOW - 300)))).statusCode, 200);
  });

  it("refuses a replayed connect signature once its window has passed", async () => {
    const query = signedConnect(coordinator, "coordinator");
    const later = makeRelay({ nowMs: () => NOW_MS + 301_000 });
    assert.equal((await later(connectEvent("c1", query))).statusCode, 401);
  });

  it("refuses an unregistered party, a malformed party and a missing query string", async () => {
    assert.equal((await relay(connectEvent("c1", signedConnect(stranger, "stranger")))).statusCode, 401);
    assert.equal((await relay(connectEvent("c2", signedConnect(almanac, "Almanac")))).statusCode, 401);
    assert.equal((await relay(connectEvent("c3", undefined))).statusCode, 401);
    assert.equal((await relay(connectEvent("c4", { party: "almanac", ts: String(NOW) }))).statusCode, 401);
    assert.equal(repository.connections.size, 0);
  });

  it("refuses every coordinator connection when the stack gave no coordinator key", async () => {
    const keyless = makeRelay({ coordinatorPublicKey: "" });
    assert.equal((await keyless(connectEvent("c1", signedConnect(coordinator, "coordinator")))).statusCode, 401);
  });
});

describe("the relay's POST /send", () => {
  it("stores the envelope and pushes it to every open connection of the recipient", async () => {
    await repository.putConnection("coord-1", "coordinator");
    await repository.putConnection("coord-2", "coordinator");
    await repository.putConnection("almanac-1", "almanac");
    const envelope = signedSend(almanac);
    const response = await relay(httpEvent("POST /send", envelope));
    assert.equal(response.statusCode, 200);
    assert.deepEqual(json(response), { id: messageId("almanac", NOW_MS), delivered: 2 });
    assert.deepEqual(posted.map((post) => post.connectionId).sort(), ["coord-1", "coord-2"]);
    assert.deepEqual(posted[0].frame, { type: "message", id: messageId("almanac", NOW_MS), ...envelope });
    assert.equal((await repository.listMessages("coordinator")).length, 1);
  });

  it("drops a connection that API Gateway reports gone and still stores the message", async () => {
    await repository.putConnection("coord-old", "coordinator");
    gone.add("coord-old");
    const response = await relay(httpEvent("POST /send", signedSend(almanac)));
    assert.equal(json(response).delivered, 0);
    assert.equal(repository.connections.has("coord-old"), false);
    assert.equal((await repository.listMessages("coordinator")).length, 1);
  });

  it("refuses a replayed envelope and any seq that is not newer", async () => {
    const first = signedSend(almanac, { seq: 10 });
    assert.equal((await relay(httpEvent("POST /send", first))).statusCode, 200);
    assert.equal((await relay(httpEvent("POST /send", first))).statusCode, 409);
    assert.equal((await relay(httpEvent("POST /send", signedSend(almanac, { seq: 9 })))).statusCode, 409);
    assert.equal((await relay(httpEvent("POST /send", signedSend(almanac, { seq: 11 })))).statusCode, 200);
    assert.equal((await repository.listMessages("coordinator")).length, 2);
  });

  it("refuses a signature that does not match from, or a changed body, without using the seq", async () => {
    assert.equal((await relay(httpEvent("POST /send", signedSend(stranger, { seq: 20 })))).statusCode, 401);
    const tampered = { ...signedSend(almanac, { seq: 20 }), body: "other" };
    assert.equal((await relay(httpEvent("POST /send", tampered))).statusCode, 401);
    const redirected = { ...signedSend(almanac, { seq: 20 }), to: "almanac" };
    assert.equal((await relay(httpEvent("POST /send", redirected))).statusCode, 401);
    assert.equal(repository.seqs.has("almanac"), false);
    assert.equal((await relay(httpEvent("POST /send", signedSend(almanac, { seq: 20 })))).statusCode, 200);
  });

  it("refuses an old ts, an unknown recipient, a large body and a malformed envelope", async () => {
    assert.equal((await relay(httpEvent("POST /send", signedSend(almanac, { ts: NOW - 301 })))).statusCode, 401);
    assert.equal((await relay(httpEvent("POST /send", signedSend(almanac, { ts: NOW + 301 })))).statusCode, 401);
    assert.equal((await relay(httpEvent("POST /send", signedSend(almanac, { to: "nobody" })))).statusCode, 404);
    const large = signedSend(almanac, { body: "x".repeat(MAX_BODY_BYTES + 1) });
    assert.equal((await relay(httpEvent("POST /send", large))).statusCode, 413);
    assert.equal((await relay(httpEvent("POST /send", { from: "almanac" }))).statusCode, 400);
    assert.equal((await relay(httpEvent("POST /send", { ...signedSend(almanac), seq: -1 }))).statusCode, 400);
    assert.equal((await relay(httpEvent("POST /send", { ...signedSend(almanac), body: { nested: true } }))).statusCode, 400);
    assert.equal((await relay({ routeKey: "POST /send", rawPath: "/send", headers: {}, body: "{not json" })).statusCode, 400);
    assert.equal((await relay({ routeKey: "POST /send", rawPath: "/send", headers: {}, body: "[1]" })).statusCode, 400);
    assert.equal((await relay({ routeKey: "POST /send", rawPath: "/send", headers: {} })).statusCode, 400);
    assert.equal((await repository.listMessages("coordinator")).length, 0);
  });

  it("reads a base64-encoded body as API Gateway passes it", async () => {
    const event = httpEvent("POST /send", signedSend(almanac));
    const encoded = { ...event, body: Buffer.from(event.body).toString("base64"), isBase64Encoded: true };
    assert.equal((await relay(encoded)).statusCode, 200);
  });

  it("lets the coordinator send to a registered worker", async () => {
    const response = await relay(httpEvent("POST /send", signedSend(coordinator, { from: "coordinator", to: "almanac" })));
    assert.equal(response.statusCode, 200);
    assert.equal((await repository.listMessages("almanac")).length, 1);
  });

  it("refuses a send signed as the coordinator when the stack gave no coordinator key", async () => {
    const keyless = makeRelay({ coordinatorPublicKey: "" });
    const response = await keyless(httpEvent("POST /send", signedSend(coordinator, { from: "coordinator", to: "almanac" })));
    assert.equal(response.statusCode, 401);
  });

  it("answers 500 when the repository fails, and logs only the error name", async () => {
    const failing = makeRelay({
      repository: {
        ...repository,
        advanceSeq: async () => {
          throw Object.assign(new Error("almanac secret detail"), { name: "ProvisionedThroughputExceededException" });
        },
      },
    });
    const response = await failing(httpEvent("POST /send", signedSend(almanac)));
    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(logs.at(-1)), { event: "failed", route: "POST /send", error: "ProvisionedThroughputExceededException" });
  });
});

describe("the relay's replay and POST /ack", () => {
  it("replays the messages not yet acknowledged, oldest first, and an ack removes them", async () => {
    const blurb = makeSshTestKey("blurb");
    await repository.putPartyKey("blurb", blurb.publicKeyLine);
    const sent = [
      await relay(httpEvent("POST /send", signedSend(almanac, { seq: 3, body: "third" }))),
      await relay(httpEvent("POST /send", signedSend(blurb, { from: "blurb", seq: 2, body: "second" }))),
    ];
    assert.deepEqual(
      sent.map((response) => response.statusCode),
      [200, 200],
    );
    assert.deepEqual(await relay({ collabRelayReplay: { connectionId: "c9", party: "coordinator" } }), { replayed: 2 });
    assert.deepEqual(
      posted.map((post) => post.frame.body),
      ["second", "third"],
    );
    const ids = [messageId("blurb", 2)];
    assert.deepEqual(json(await relay(httpEvent("POST /ack", signedAck(coordinator, { ids })))), { acknowledged: 1 });
    assert.deepEqual(
      (await repository.listMessages("coordinator")).map((message) => message.body),
      ["third"],
    );
  });

  it("retries while the new connection is not open yet", async () => {
    await relay(httpEvent("POST /send", signedSend(almanac, { seq: 2 })));
    gone.add("c9");
    let waits = 0;
    const retrying = makeRelay({
      wait: async () => {
        waits += 1;
        if (waits === 2) gone.delete("c9");
      },
    });
    assert.deepEqual(await retrying({ collabRelayReplay: { connectionId: "c9", party: "coordinator" } }), { replayed: 1 });
    assert.equal(waits, 2);
  });

  it("stops after six tries and forgets a connection that never opens", async () => {
    await relay(httpEvent("POST /send", signedSend(almanac, { seq: 2 })));
    await repository.putConnection("c9", "coordinator");
    gone.add("c9");
    let waits = 0;
    const retrying = makeRelay({ wait: async () => (waits += 1) });
    assert.deepEqual(await retrying({ collabRelayReplay: { connectionId: "c9", party: "coordinator" } }), { replayed: 0 });
    assert.equal(waits, REPLAY_ATTEMPTS - 1);
    assert.equal(repository.connections.has("c9"), false);
  });

  it("refuses an ack signed by another party, out of its window, with a malformed id or too many ids", async () => {
    await relay(httpEvent("POST /send", signedSend(almanac, { seq: 2 })));
    const ids = [messageId("almanac", 2)];
    assert.equal((await relay(httpEvent("POST /ack", signedAck(almanac, { ids })))).statusCode, 401);
    assert.equal((await relay(httpEvent("POST /ack", signedAck(coordinator, { ids, ts: NOW - 301 })))).statusCode, 401);
    assert.equal((await relay(httpEvent("POST /ack", signedAck(coordinator, { ids: ["../x"] })))).statusCode, 400);
    const tooMany = Array.from({ length: MAX_ACK_IDS + 1 }, (_, index) => messageId("almanac", index + 1));
    assert.equal((await relay(httpEvent("POST /ack", signedAck(coordinator, { ids: tooMany })))).statusCode, 400);
    assert.equal((await relay(httpEvent("POST /ack", signedAck(coordinator, { ids: [] })))).statusCode, 400);
    assert.equal((await repository.listMessages("coordinator")).length, 1);
  });
});

describe("the relay's POST /register", () => {
  it("takes a worker key signed by the coordinator", async () => {
    const blurb = makeSshTestKey("blurb");
    const response = await relay(httpEvent("POST /register", signedRegistration(coordinator, "blurb", blurb.publicKeyLine)));
    assert.deepEqual(json(response), { party: "blurb", changed: true });
    assert.equal(repository.keys.get("blurb"), blurb.publicKeyLine);
  });

  it("refuses one a worker signed, one for the coordinator, and a key that is not ssh-ed25519", async () => {
    const blurb = makeSshTestKey("blurb");
    assert.equal((await relay(httpEvent("POST /register", signedRegistration(almanac, "blurb", blurb.publicKeyLine)))).statusCode, 401);
    assert.equal(
      (await relay(httpEvent("POST /register", signedRegistration(coordinator, "coordinator", blurb.publicKeyLine)))).statusCode,
      403,
    );
    const rsa = "ssh-rsa AAAAB3NzaC1yc2E= x";
    assert.equal((await relay(httpEvent("POST /register", signedRegistration(coordinator, "blurb", rsa)))).statusCode, 400);
    const stale = signedRegistration(coordinator, "blurb", blurb.publicKeyLine, NOW - 301);
    assert.equal((await relay(httpEvent("POST /register", stale))).statusCode, 401);
    assert.equal(repository.keys.has("blurb"), false);
  });

  it("refuses every registration when the stack gave no coordinator key", async () => {
    const keyless = makeRelay({ coordinatorPublicKey: "" });
    const blurb = makeSshTestKey("blurb");
    const response = await keyless(httpEvent("POST /register", signedRegistration(coordinator, "blurb", blurb.publicKeyLine)));
    assert.equal(response.statusCode, 403);
    assert.equal(repository.keys.has("blurb"), false);
  });
});

describe("the relay's ping", () => {
  it("sends a ping frame to every connection and drops the gone ones", async () => {
    await repository.putConnection("a", "coordinator");
    await repository.putConnection("b", "almanac");
    gone.add("b");
    assert.deepEqual(await relay({ "source": "aws.events", "detail-type": "Scheduled Event" }), { pinged: 1 });
    assert.deepEqual(posted, [{ connectionId: "a", frame: { type: "ping", ts: NOW } }]);
    assert.equal(repository.connections.has("b"), false);
  });
});

describe("the relay's $disconnect", () => {
  it("forgets the connection", async () => {
    await repository.putConnection("a", "coordinator");
    await relay({ requestContext: { eventType: "DISCONNECT", routeKey: "$disconnect", connectionId: "a" } });
    assert.equal(repository.connections.size, 0);
  });
});

describe("the relay's log", () => {
  it("holds no value from any request", async () => {
    const blurb = makeSshTestKey("blurb");
    const body = "-----BEGIN AGE ENCRYPTED FILE-----\nsecretcipher\n-----END AGE ENCRYPTED FILE-----\n";
    await repository.putConnection("coord-conn", "coordinator");
    const registration = signedRegistration(coordinator, "blurb", blurb.publicKeyLine);
    const envelope = signedSend(almanac, { seq: 77, body });
    const connectQuery = signedConnect(coordinator, "coordinator");
    const ack = signedAck(coordinator, { ids: [messageId("almanac", 77)] });
    await relay(httpEvent("POST /register", registration));
    await relay(connectEvent("conn-secret", connectQuery));
    await relay(connectEvent("conn-refused", signedConnect(stranger, "almanac")));
    await relay(httpEvent("POST /send", envelope));
    await relay(httpEvent("POST /send", envelope));
    await relay({ collabRelayReplay: { connectionId: "conn-secret", party: "coordinator" } });
    await relay(httpEvent("POST /ack", ack));
    await relay({ source: "aws.events" });
    assert.ok(logs.length >= 6, "the relay logs each event");
    const values = [
      "almanac",
      "blurb",
      "coord-conn",
      "conn-secret",
      "conn-refused",
      "secretcipher",
      blurb.publicKeyLine.split(" ")[1],
      registration.sig,
      envelope.sig,
      connectQuery.sig,
      ack.sig,
      ack.ids[0],
      String(envelope.seq).padStart(16, "0"),
    ];
    for (const line of logs) {
      for (const value of values) assert.ok(!line.includes(value), `the log line ${line} holds a request value`);
    }
  });
});

describe("the relay's dispatch", () => {
  it("throws on an event it does not know, without the event's values in the message", async () => {
    await assert.rejects(relay({ routeKey: "GET /secret-route" }), { message: "the relay cannot handle this event" });
    await assert.rejects(relay({ routeKey: "constructor" }), { message: "the relay cannot handle this event" });
  });
});
