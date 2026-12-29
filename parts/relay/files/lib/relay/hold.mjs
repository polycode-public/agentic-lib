// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Holds the relay connection and writes each message to disk. Each call that goes to the network is given by the
// caller: makeUrl, acknowledge, open (the text of a body), readTips and the WebSocket class.

import { MESSAGE_ID, listEvents, readEvent, readJson, writeEvent, writeJson } from "./store.mjs";

const MINUTE = 60000;
export const LIMITS = {
  // A connection ends after 2 hours.
  rotate: 100 * MINUTE,
  // The relay pings each 9 minutes, so a longer silence is a dead connection.
  silence: 20 * MINUTE,
  connect: MINUTE,
  firstWait: 1000,
  lastWait: 5 * MINUTE,
  stable: MINUTE,
  // The relay sends what it stored after the connection opens. The tips are compared after that.
  settle: 30000,
  tipsAgain: 5 * MINUTE,
};
const MOST_ACKS = 100;

const sameTip = (a, b) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

const reported = (paths, branch, tip) =>
  listEvents(paths).some((name) => {
    const [first, second] = String(readEvent(paths, name)?.text ?? "").split(/\s+/);
    return first === branch && sameTip(second ?? "", tip);
  });

// `tips` is { worker: { branch: { tip, status } } } for the workers that were read. A worker that was never read
// gives its first tips with no event.
export function fillGap(paths, tips, nowMs) {
  const seen = readJson(paths.tips) ?? {};
  let written = 0;
  for (const [worker, branches] of Object.entries(tips)) {
    const known = seen[worker];
    for (const [branch, { tip, status }] of Object.entries(branches)) {
      if (known && known[branch] !== tip && !reported(paths, branch, tip)) {
        const id = `${String(nowMs).padStart(16, "0")}.${worker}`;
        const event = { id: `${id}.${tip}`, from: worker, text: `${branch} ${tip} ${status}` };
        if (writeEvent(paths, event)) written++;
      }
    }
    seen[worker] = { ...known, ...Object.fromEntries(Object.entries(branches).map(([branch, { tip }]) => [branch, tip])) };
  }
  writeJson(paths, paths.tips, seen);
  return written;
}

export function holdRelay({ paths, makeUrl, acknowledge, open, readTips, WebSocketClass = globalThis.WebSocket, now = Date.now, log = () => {}, limits = LIMITS }) {
  let current = null;
  let pending = null;
  let connecting = false;
  let stopped = false;
  let retryAt = 0;
  let failures = 0;
  let gapAt = null;
  let gapDue = true;
  let gapBusy = false;
  let writes = Promise.resolve();
  let acks = Promise.resolve();
  let unacked = [];
  const busy = new Set();

  const track = (promise) => {
    busy.add(promise);
    promise.finally(() => busy.delete(promise));
    return promise;
  };

  const setStatus = (connected, cause) => writeJson(paths, paths.status, { connected, cause, failures, at: new Date(now()).toISOString() });

  function fail(cause) {
    failures++;
    retryAt = now() + Math.min(limits.firstWait * 2 ** (failures - 1), limits.lastWait);
    log(`no connection (${failures}): ${cause}`);
    if (!current) setStatus(false, cause);
  }

  function lost(link, cause) {
    if (link !== current) return;
    current = null;
    gapDue = true;
    gapAt = null;
    if (now() - link.openedAt >= limits.stable) failures = 0;
    fail(cause);
  }

  function flushAcks() {
    acks = acks.then(async () => {
      while (unacked.length) {
        const ids = unacked.splice(0, MOST_ACKS);
        try {
          await acknowledge(ids);
        } catch (error) {
          // The relay sends a message again until it is acknowledged, and then the acknowledgement is tried again.
          log(`acknowledgement failed for ${ids.join(" ")}: ${error.message}`);
        }
      }
    });
    track(acks);
  }

  async function keep(message) {
    const { id, from, seq, ts, body } = message;
    let text = null;
    try {
      text = await open(body);
    } catch (error) {
      log(`the text of ${id} did not open: ${error.message}`);
    }
    if (writeEvent(paths, { id, from, seq, ts, ...(text === null ? { body } : { text }) })) log(`message ${id}`);
    unacked.push(id);
    flushAcks();
  }

  function receive(data) {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message?.type !== "message" || !MESSAGE_ID.test(message.id ?? "")) return;
    writes = writes.then(() => keep(message)).catch((error) => log(`message ${message.id} was not written: ${error.message}`));
    track(writes);
  }

  function attach(socket) {
    const link = { socket, startedAt: now(), openedAt: null, heardAt: now() };
    socket.onopen = () => {
      if (link !== pending) return;
      pending = null;
      const old = current;
      current = link;
      link.openedAt = link.heardAt = now();
      old?.socket.close();
      if (gapDue) gapAt = now() + limits.settle;
      setStatus(true);
      log("connected");
    };
    socket.onmessage = (event) => {
      link.heardAt = now();
      receive(event.data);
    };
    socket.onerror = (event) => log(`socket error: ${event.message ?? ""}`);
    socket.onclose = (event) => {
      if (link === pending) {
        pending = null;
        fail(`closed ${event.code} before it opened`);
      } else lost(link, `closed ${event.code}`);
    };
    return link;
  }

  async function connect() {
    connecting = true;
    try {
      const url = await makeUrl();
      if (!stopped) pending = attach(new WebSocketClass(url));
    } catch (error) {
      fail(error.message);
    } finally {
      connecting = false;
    }
  }

  async function compareTips() {
    gapBusy = true;
    try {
      await writes;
      const tips = await readTips();
      if (Object.keys(tips).length === 0) throw new Error("no worker was read");
      const missed = fillGap(paths, tips, now());
      gapDue = false;
      gapAt = null;
      if (missed) log(`${missed} missed tips written`);
    } catch (error) {
      log(`the tips were not compared: ${error.message}`);
      gapAt = now() + limits.tipsAgain;
    } finally {
      gapBusy = false;
    }
  }

  function tick() {
    if (stopped) return;
    const time = now();
    if (current && time - current.heardAt > limits.silence) {
      const dead = current;
      lost(dead, "silent");
      dead.socket.close();
    }
    if (pending && time - pending.startedAt > limits.connect) {
      const slow = pending;
      pending = null;
      slow.socket.close();
      fail("it did not open in time");
    }
    const due = !current || time - current.openedAt >= limits.rotate;
    if (due && !pending && !connecting && time >= retryAt) track(connect());
    if (current && gapDue && gapAt !== null && time >= gapAt && !gapBusy) track(compareTips());
  }

  return {
    tick,
    // Waits until no write, acknowledgement, comparison or new URL is in progress.
    async idle() {
      while (busy.size) await Promise.allSettled([...busy]);
    },
    stop() {
      stopped = true;
      for (const link of [current, pending]) link?.socket.close();
      current = pending = null;
      setStatus(false, "stopped");
    },
  };
}
