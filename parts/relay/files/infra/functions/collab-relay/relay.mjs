// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The relay between the coordinator and the cloud workers. Every request carries an SSHSIG
// (`ssh-keygen -Y sign -n <namespace>`) over one line that names what it does, so a
// worker needs no AWS credentials:
//   connect|<party>|<ts>                  $connect query string: party, ts, sig
//   send|<from>|<to>|<seq>|<ts>|<body>    POST /send: {from, to, seq, ts, sig, body}
//   ack|<party>|<ts>|<id>,<id>...         POST /ack: {party, ts, ids, sig}
//   register|<party>|<publicKey>|<ts>     POST /register: {party, publicKey, ts, sig}, signed by the coordinator
// The body is ciphertext to the recipient's key; the relay stores and forwards it and never reads it.
// The relay logs fixed event names and counts only, because the log is outside the trust boundary of
// the two parties.

import { parseSshEd25519PublicKey, verifySshSignature } from "./ssh-signature.mjs";

const COORDINATOR = "coordinator";
const CLOCK_WINDOW_SECONDS = 5 * 60;
// An API Gateway WebSocket frame carries at most 128 KB; a larger result travels by git.
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_ACK_IDS = 100;
const PARTY_PATTERN = /^[a-z]{1,32}$/;
const ID_PATTERN = /^\d{16}\.[a-z]{1,32}$/;
// API Gateway opens a connection to @connections only after the $connect answer reaches it, so
// the replay tries again for about three seconds.
export const REPLAY_ATTEMPTS = 6;
const REPLAY_RETRY_MS = 500;

export const signedText = {
  connect: ({ party, ts }) => `connect|${party}|${ts}`,
  send: ({ from, to, seq, ts, body }) => `send|${from}|${to}|${seq}|${ts}|${body}`,
  ack: ({ party, ts, ids }) => `ack|${party}|${ts}|${ids.join(",")}`,
  register: ({ party, publicKey, ts }) => `register|${party}|${publicKey}|${ts}`,
};

const isParty = (value) => typeof value === "string" && PARTY_PATTERN.test(value);
const isGone = (error) => error?.name === "GoneException" || error?.$metadata?.httpStatusCode === 410;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const logJson = (entry) => console.log(JSON.stringify(entry));

function positiveInteger(value) {
  const number = typeof value === "string" && /^\d{1,16}$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

const answer = (statusCode, data) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data),
});
const refuse = (statusCode, error) => answer(statusCode, { error });

function jsonBody(event) {
  if (typeof event.body !== "string") return null;
  try {
    const text = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
    const payload = JSON.parse(text);
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * The relay, with every outside call passed in, so the tests run it without AWS.
 *
 * @param {object} deps
 * @param {object} deps.repository the functions of repository.mjs
 * @param {(connectionId: string, text: string) => Promise<void>} deps.postToConnection
 * @param {(job: {connectionId: string, party: string}) => Promise<void>} deps.startReplay
 * @param {string} deps.namespace the name that every request is signed with
 * @param {string} deps.coordinatorPublicKey the coordinator's OpenSSH public key line, or empty
 * @param {() => number} [deps.nowMs]
 * @param {(milliseconds: number) => Promise<void>} [deps.wait]
 * @param {(entry: object) => void} [deps.log]
 */
export function createRelay({
  repository,
  postToConnection,
  startReplay,
  namespace,
  coordinatorPublicKey,
  nowMs = Date.now,
  wait = sleep,
  log = logJson,
}) {
  const coordinatorKey = parseSshEd25519PublicKey(coordinatorPublicKey) ? coordinatorPublicKey.trim() : null;
  const nowSeconds = () => Math.floor(nowMs() / 1000);
  const fresh = (ts) => Math.abs(nowSeconds() - ts) <= CLOCK_WINDOW_SECONDS;

  async function publicKeyOf(party) {
    if (party === COORDINATOR) return coordinatorKey;
    return repository.getPartyKey(party, nowMs());
  }

  async function signedBy(party, message, signature) {
    const publicKeyLine = await publicKeyOf(party);
    return Boolean(publicKeyLine) && verifySshSignature({ publicKeyLine, namespace, message, signature });
  }

  // Answers false, and forgets the connection, when API Gateway says that it is gone.
  async function deliver(connectionId, frame) {
    try {
      await postToConnection(connectionId, JSON.stringify(frame));
      return true;
    } catch (error) {
      if (!isGone(error)) throw error;
      await repository.deleteConnection(connectionId);
      return false;
    }
  }

  const messageFrame = ({ id, from, to, seq, ts, sig, body }) => ({ type: "message", id, from, to, seq, ts, sig, body });

  async function connect(event) {
    const { party, ts: tsText, sig } = event.queryStringParameters ?? {};
    const ts = positiveInteger(tsText);
    if (!isParty(party) || !ts || typeof sig !== "string") {
      log({ event: "connect-refused", reason: "malformed" });
      return { statusCode: 401 };
    }
    if (!fresh(ts)) {
      log({ event: "connect-refused", reason: "clock" });
      return { statusCode: 401 };
    }
    if (!(await signedBy(party, signedText.connect({ party, ts }), sig))) {
      log({ event: "connect-refused", reason: "signature" });
      return { statusCode: 401 };
    }
    const { connectionId } = event.requestContext;
    await repository.putConnection(connectionId, party, nowMs());
    await startReplay({ connectionId, party });
    log({ event: "connected" });
    return { statusCode: 200 };
  }

  async function disconnect(event) {
    await repository.deleteConnection(event.requestContext.connectionId);
    return { statusCode: 200 };
  }

  async function replay({ connectionId, party }) {
    let replayed = 0;
    for (const message of await repository.listMessages(party, nowMs())) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await postToConnection(connectionId, JSON.stringify(messageFrame(message)));
          break;
        } catch (error) {
          if (!isGone(error)) throw error;
          if (attempt === REPLAY_ATTEMPTS) {
            await repository.deleteConnection(connectionId);
            log({ event: "replay-gone", replayed });
            return { replayed };
          }
          await wait(REPLAY_RETRY_MS);
        }
      }
      replayed += 1;
    }
    log({ event: "replayed", replayed });
    return { replayed };
  }

  async function send(payload) {
    const { from, to, sig, body } = payload;
    const seq = positiveInteger(payload.seq);
    const ts = positiveInteger(payload.ts);
    if (!isParty(from) || !isParty(to) || !seq || !ts || typeof body !== "string" || typeof sig !== "string") {
      return refuse(400, "send needs from, to, seq, ts, sig and body");
    }
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return refuse(413, `the body is over ${MAX_BODY_BYTES} bytes; send the result by git`);
    if (!fresh(ts)) return refuse(401, "ts is outside the five-minute window");
    if (!(await signedBy(from, signedText.send({ from, to, seq, ts, body }), sig))) return refuse(401, "sig does not verify for from");
    if (!(await publicKeyOf(to))) return refuse(404, "to is not a registered party");
    if (!(await repository.advanceSeq(from, seq))) return refuse(409, "seq is not newer than the last seq from this sender");
    const id = await repository.putMessage({ from, to, seq, ts, sig, body }, nowMs());
    let delivered = 0;
    for (const { connectionId } of await repository.listConnections(to, nowMs())) {
      if (await deliver(connectionId, messageFrame({ id, from, to, seq, ts, sig, body }))) delivered += 1;
    }
    log({ event: "relayed", delivered });
    return answer(200, { id, delivered });
  }

  async function ack(payload) {
    const { party, sig, ids } = payload;
    const ts = positiveInteger(payload.ts);
    const idsValid =
      Array.isArray(ids) && ids.length > 0 && ids.length <= MAX_ACK_IDS && ids.every((id) => typeof id === "string" && ID_PATTERN.test(id));
    if (!isParty(party) || !ts || typeof sig !== "string" || !idsValid) {
      return refuse(400, `ack needs party, ts, sig and 1 to ${MAX_ACK_IDS} message ids`);
    }
    if (!fresh(ts)) return refuse(401, "ts is outside the five-minute window");
    if (!(await signedBy(party, signedText.ack({ party, ts, ids }), sig))) return refuse(401, "sig does not verify for party");
    for (const id of ids) await repository.deleteMessage(party, id);
    log({ event: "acknowledged", acknowledged: ids.length });
    return answer(200, { acknowledged: ids.length });
  }

  async function register(payload) {
    const { party, publicKey, sig } = payload;
    const ts = positiveInteger(payload.ts);
    if (!isParty(party) || !ts || typeof sig !== "string" || typeof publicKey !== "string") {
      return refuse(400, "register needs party, publicKey, ts and sig");
    }
    if (party === COORDINATOR) return refuse(403, "the coordinator key comes from the stack");
    if (!parseSshEd25519PublicKey(publicKey)) return refuse(400, "publicKey is not an ssh-ed25519 key");
    if (!coordinatorKey) return refuse(403, "the relay has no coordinator key");
    if (!fresh(ts)) return refuse(401, "ts is outside the five-minute window");
    if (!(await signedBy(COORDINATOR, signedText.register({ party, publicKey, ts }), sig))) {
      return refuse(401, "sig does not verify for the coordinator");
    }
    const { changed } = await repository.putPartyKey(party, publicKey.trim(), nowMs());
    log({ event: "registered", changed });
    return answer(200, { party, changed });
  }

  async function ping() {
    let pinged = 0;
    for (const { connectionId } of await repository.listConnections(undefined, nowMs())) {
      if (await deliver(connectionId, { type: "ping", ts: nowSeconds() })) pinged += 1;
    }
    log({ event: "pinged", pinged });
    return { pinged };
  }

  const httpRoutes = { "POST /send": send, "POST /ack": ack, "POST /register": register };

  return async function handle(event) {
    const context = event?.requestContext;
    if (context?.eventType === "CONNECT") return connect(event);
    if (context?.eventType === "DISCONNECT") return disconnect(event);
    const route = Object.hasOwn(httpRoutes, event?.routeKey ?? "") ? httpRoutes[event.routeKey] : undefined;
    if (route) {
      const payload = jsonBody(event);
      if (!payload) return refuse(400, "the body is not a JSON object");
      try {
        return await route(payload);
      } catch (error) {
        log({ event: "failed", route: event.routeKey, error: error?.name ?? "Error" });
        return refuse(500, "the relay failed");
      }
    }
    if (!context && event?.collabRelayReplay) return replay(event.collabRelayReplay);
    if (!context && event?.source === "aws.events") return ping();
    throw new Error("the relay cannot handle this event");
  };
}
