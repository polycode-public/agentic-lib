// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The relay process and its listener, with a WebSocket server on this machine and no call to GitHub, AWS or the
// live relay.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";
import { LIMITS, fillGap, holdRelay } from "../../lib/relay/hold.mjs";
import { eventFile, holderOf, listEvents, pathsOf, readEvent, readJson, readMarks, releaseLock, startOf, takeLock, writeEvent } from "../../lib/relay/store.mjs";
import { HERE } from "../../lib/repositories.mjs";

const LISTENER = join(HERE, ".claude/skills/collab-loop/relay-listen.mjs");
const RELAY = join(HERE, "bin/relay");
const START = Date.parse("2027-01-05T12:00:00Z");

const folders = [];
const cleanups = [];
const newFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), "relay-"));
  folders.push(folder);
  return folder;
};
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const idOf = (ms, from = "anvil") => `${String(ms).padStart(16, "0")}.${from}`;
const message = (ms, text, from = "anvil") => ({ type: "message", id: idOf(ms, from), from, to: "coordinator", seq: ms, ts: Math.floor(ms / 1000), sig: "s", body: text });

const until = async (ready, what) => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`not seen: ${what}`);
};

// A holder with a clock that the test moves, and a socket that the test drives.
function harness({ paths = pathsOf(newFolder()), tips = {}, acknowledge, makeUrl } = {}) {
  const clock = { now: START };
  const sockets = [];
  const acked = [];
  const urls = [];
  const state = { tips, reads: 0 };
  class Socket {
    constructor(url) {
      Object.assign(this, { url, closed: false });
      sockets.push(this);
    }
    open() {
      this.onopen();
    }
    send(value) {
      this.onmessage({ data: JSON.stringify(value) });
    }
    drop(code = 1006) {
      this.closed = true;
      this.onclose({ code });
    }
    close() {
      if (!this.closed) this.drop(1000);
    }
  }
  const relay = holdRelay({
    paths,
    makeUrl: makeUrl ?? (async () => urls[urls.push(`ws://relay/${urls.length}`) - 1]),
    acknowledge: acknowledge ?? (async (ids) => void acked.push(...ids.map((id) => ({ id, onDisk: existsSync(eventFile(paths, id)) })))),
    open: async (body) => body,
    readTips: async () => (state.reads++, state.tips),
    WebSocketClass: Socket,
    now: () => clock.now,
  });
  const step = async (ms = 0) => {
    clock.now += ms;
    relay.tick();
    await relay.idle();
  };
  const connect = async () => {
    await step();
    sockets.at(-1).open();
    await relay.idle();
  };
  return { paths, clock, sockets, acked, urls, state, relay, step, connect };
}

test("a message is on disk before it is acknowledged", async () => {
  const { paths, sockets, acked, relay, connect } = harness();
  await connect();
  sockets[0].send(message(START, "claude/anvil-ab1 abc1234 done"));
  sockets[0].send({ type: "ping", ts: 1 });
  await relay.idle();
  assert.deepEqual(acked, [{ id: idOf(START), onDisk: true }]);
  assert.deepEqual(listEvents(paths), [`2027-01-05/${idOf(START)}.json`]);
  assert.equal(readEvent(paths, listEvents(paths)[0]).text, "claude/anvil-ab1 abc1234 done");
  assert.deepEqual(readdirSync(paths.events).filter((name) => name.startsWith(".")), []);
});

test("a message that cannot be written is not acknowledged", async () => {
  const paths = pathsOf(newFolder());
  mkdirSync(paths.events, { recursive: true });
  writeFileSync(join(paths.events, "2027-01-05"), "a file where the day folder goes");
  const { sockets, acked, relay, connect } = harness({ paths });
  await connect();
  sockets[0].send(message(START, "x"));
  await relay.idle();
  assert.deepEqual(acked, []);
});

test("the same message again writes no second file, and is acknowledged again", async () => {
  let refuse = true;
  const ids = [];
  const { paths, sockets, relay, connect } = harness({
    acknowledge: async (batch) => {
      ids.push(...batch);
      if (refuse) throw new Error("refused");
    },
  });
  await connect();
  sockets[0].send(message(START, "first"));
  await relay.idle();
  refuse = false;
  sockets[0].send(message(START, "second"));
  await relay.idle();
  assert.equal(listEvents(paths).length, 1);
  assert.equal(readEvent(paths, listEvents(paths)[0]).text, "first");
  assert.deepEqual(ids, [idOf(START), idOf(START)]);
});

test("it connects again before a connection is 2 hours old, and closes the old one after the new one opens", async () => {
  const { clock, sockets, urls, state, step, connect } = harness({ tips: { anvil: {} } });
  await connect();
  await step(LIMITS.settle);
  while (clock.now - START < LIMITS.rotate) {
    sockets[0].send({ type: "ping" });
    await step(9 * 60000);
  }
  assert.ok(LIMITS.rotate < 2 * 60 * 60000);
  assert.equal(urls.length, 2, "a new URL for the new connection");
  assert.equal(sockets[0].closed, false, "the old one stays until the new one is open");
  sockets[1].open();
  assert.equal(sockets[0].closed, true);
  await step(LIMITS.settle);
  assert.equal(state.reads, 1, "no gap, so no second comparison");
});

test("after a drop it connects again, with a wait that grows to a limit", async () => {
  const { sockets, urls, step, connect } = harness();
  await connect();
  sockets[0].drop();
  const waits = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    const dropped = sockets.length;
    let waited = 0;
    while (sockets.length === dropped) {
      await step(1000);
      waited += 1000;
    }
    waits.push(waited);
    sockets.at(-1).drop();
  }
  assert.deepEqual(waits.slice(0, 4), [1000, 2000, 4000, 8000]);
  assert.deepEqual(waits.slice(-2), [LIMITS.lastWait, LIMITS.lastWait]);
  assert.equal(urls.length, 13, "each attempt has its own URL");
});

test("a silent connection, a connection that does not open and a URL that fails are tried again", async () => {
  const { paths, sockets, step, connect } = harness();
  await connect();
  await step(LIMITS.silence + 1000);
  assert.equal(sockets[0].closed, true);
  await step(1000);
  assert.equal(sockets.length, 2);
  await step(LIMITS.connect + 1000);
  assert.equal(sockets[1].closed, true);
  await step(2000);
  assert.equal(sockets.length, 3);

  let calls = 0;
  const broken = harness({ makeUrl: async () => Promise.reject(new Error(`no SSO session ${++calls}`)) });
  await broken.step();
  await broken.step(999);
  assert.equal(calls, 1);
  await broken.step(1);
  assert.equal(calls, 2);
  assert.deepEqual([readJson(broken.paths.status).connected, readJson(broken.paths.status).cause], [false, "no SSO session 2"]);
  assert.equal(readJson(paths.status).connected, false);
});

const tipsOf = (tip) => ({ anvil: { "claude/anvil-ab1": { tip, status: "done" } } });

test("after a gap, each tip that no message reported becomes an event", async () => {
  const { paths, sockets, state, relay, step, connect } = harness({ tips: tipsOf("aaaaaaaaa") });
  await connect();
  await step(LIMITS.settle);
  assert.deepEqual(listEvents(paths), [], "the first tips of a worker are its start");

  sockets[0].drop();
  state.tips = tipsOf("bbbbbbbbb");
  await step(1000);
  sockets[1].open();
  await relay.idle();
  await step(LIMITS.settle);
  const [name] = listEvents(paths);
  assert.equal(listEvents(paths).length, 1);
  assert.equal(readEvent(paths, name).text, "claude/anvil-ab1 bbbbbbbbb done");
  assert.equal(readEvent(paths, name).from, "anvil");

  sockets[1].drop();
  state.tips = tipsOf("ccccccccc");
  await step(LIMITS.lastWait);
  sockets[2].open();
  sockets[2].send(message(START, "claude/anvil-ab1 ccccccc done"));
  await relay.idle();
  await step(LIMITS.settle);
  assert.equal(listEvents(paths).length, 2, "the message reported the tip, so no event is added for it");
});

test("a worker that was not read keeps its last tips", () => {
  const paths = pathsOf(newFolder());
  assert.equal(fillGap(paths, tipsOf("aaaaaaaaa"), START), 0);
  assert.equal(fillGap(paths, { bugle: {} }, START), 0);
  assert.equal(fillGap(paths, tipsOf("aaaaaaaaa"), START), 0);
  assert.equal(fillGap(paths, tipsOf("bbbbbbbbb"), START), 1);
  assert.equal(fillGap(paths, tipsOf("bbbbbbbbb"), START), 0);
});

test("the lock names one process, and a lock whose process is gone is taken over", () => {
  const paths = pathsOf(newFolder());
  assert.equal(takeLock(paths), null);
  assert.deepEqual(holderOf(paths), { pid: process.pid, start: startOf(process.pid) });
  assert.equal(takeLock(paths, { pid: 1 }).pid, process.pid, "held");
  releaseLock(paths, 1);
  assert.equal(holderOf(paths).pid, process.pid, "only the holder releases it");
  releaseLock(paths);
  assert.equal(holderOf(paths), null);

  const gone = execFileSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).trim();
  writeFileSync(paths.lock, JSON.stringify({ pid: Number(gone), start: "Mon Jan  4 09:00:00 2027" }));
  assert.equal(holderOf(paths), null);
  assert.equal(takeLock(paths), null);
  assert.equal(holderOf(paths).pid, process.pid);

  writeFileSync(paths.lock, JSON.stringify({ pid: process.pid, start: "Mon Jan  4 09:00:00 2027" }));
  assert.equal(holderOf(paths), null, "another process has the id now");
});

// A WebSocket server: enough of the protocol to send text frames and to see a client close.
async function relayServer(onConnection) {
  const sockets = new Set();
  const server = createServer();
  server.on("upgrade", (request, socket) => {
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.on("data", (data) => {
      if ((data[0] & 0x0f) === 8) socket.end(Buffer.from([0x88, 0]));
    });
    onConnection({
      send(value) {
        const text = Buffer.from(JSON.stringify(value));
        const length = text.length < 126 ? [text.length] : [126, text.length >> 8, text.length & 255];
        socket.write(Buffer.concat([Buffer.from([0x81, ...length]), text]));
      },
      drop: () => socket.destroy(),
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return `ws://127.0.0.1:${server.address().port}/`;
}

test("a dropped connection to a server is made again, with the WebSocket of Node", async () => {
  const connections = [];
  const url = await relayServer((connection) => connections.push(connection));
  const paths = pathsOf(newFolder());
  const relay = holdRelay({ paths, makeUrl: async () => url, acknowledge: async () => {}, open: async (body) => body, readTips: async () => ({}) });
  const timer = setInterval(relay.tick, 50);
  cleanups.push(() => {
    clearInterval(timer);
    relay.stop();
  });
  await until(() => readJson(paths.status)?.connected, "the first connection");
  connections[0].send(message(START, "one"));
  await until(() => listEvents(paths).length === 1, "the first message");
  connections[0].drop();
  await until(() => connections.length === 2 && readJson(paths.status).connected, "the second connection");
  connections[1].send(message(START + 1, "two"));
  await until(() => listEvents(paths).length === 2, "the second message");
  clearInterval(timer);
  relay.stop();
});

// The environment of a relay process that reaches nothing outside this machine: its relay script and its gh are
// programs of the test.
function sandbox(url) {
  const root = newFolder();
  const bin = join(root, "fake");
  mkdirSync(bin);
  const program = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
    return join(bin, name);
  };
  const script = program("relay.sh", `case "$1" in relay-url) echo '${url}' ;; relay-ack) shift; echo "$@" >>'${join(root, "acks")}' ;; *) exit 1 ;; esac`);
  program("gh", "exit 1");
  program("age", "cat");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, COLLAB_RELAY_DIR: root, COLLAB_RELAY_SCRIPT: script, COLLAB_COORDINATOR_KEY: join(root, "no-key") };
  const relay = (command) =>
    promisify(execFile)(process.execPath, [RELAY, command], { env, encoding: "utf8" }).then(
      ({ stdout }) => ({ code: 0, stdout }),
      (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
    );
  cleanups.push(() => relay("stop"));
  return { root, env, paths: pathsOf(root), relay };
}

test("a process that ended, and whose parent has not asked for its result, does not run", async () => {
  // The shell starts a child, prints its id and becomes a program that never asks for the child's result.
  const parent = spawn("sh", ["-c", "sleep 0.2 & echo $!; exec sleep 20"], { stdio: ["ignore", "pipe", "ignore"] });
  cleanups.push(() => parent.kill());
  const pid = Number(await new Promise((resolve) => parent.stdout.once("data", resolve)));
  assert.match(startOf(parent.pid), /^\w{3} \w{3} +\d+ [\d:]{8} \d{4}$/);
  await until(() => spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim().startsWith("Z"), "the end of the child");
  assert.equal(startOf(pid), null);
});

test("start, status, run and stop act on the one process that the lock names", async () => {
  const connections = [];
  const { paths, relay } = sandbox(await relayServer((connection) => connections.push(connection)));
  assert.equal((await relay("status")).code, 1);
  assert.match((await relay("stop")).stdout, /no relay runs/);

  assert.match((await relay("start")).stdout, /the relay runs, process \d+/);
  const { pid } = holderOf(paths);
  assert.match((await relay("start")).stdout, new RegExp(`runs already, process ${pid}`));
  const second = await relay("run");
  assert.deepEqual([second.code, second.stderr.trim()], [1, `bin/relay: process ${pid} runs already`]);
  await until(() => readJson(paths.status)?.connected, "the connection");
  assert.match((await relay("status")).stdout, new RegExp(`process ${pid}.*connected since`));

  assert.match((await relay("stop")).stdout, new RegExp(`stopped process ${pid}`));
  assert.equal(startOf(pid), null);
  assert.equal(existsSync(paths.lock), false);
});

// A listener as a Monitor runs it: its lines, until the test stops it.
function listen(env) {
  const child = spawn(process.execPath, [LISTENER], { env, stdio: ["ignore", "pipe", "pipe"] });
  const output = { text: "" };
  child.stdout.on("data", (data) => (output.text += data));
  child.stderr.on("data", (data) => (output.text += data));
  const stop = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", resolve);
      child.kill();
    });
  cleanups.push(stop);
  return { lines: () => output.text.split("\n").filter(Boolean), stop };
}

test("a new session prints what no session has read, then each new event, and a second one prints nothing twice", async () => {
  const connections = [];
  const { env, paths, relay, root } = sandbox(await relayServer((connection) => connections.push(connection)));
  writeEvent(paths, { id: idOf(START + 5), from: "anvil", text: "claude/anvil-ab2 def5678 wip\u0007" });
  writeEvent(paths, { id: idOf(START, "bugle"), from: "bugle", text: "x".repeat(700) });

  const first = listen(env);
  await until(() => first.lines().length === 2 && readJson(paths.status)?.connected, "the unread events and the connection");
  assert.deepEqual(first.lines(), [`relay bugle ${idOf(START, "bugle")} ${"x".repeat(600)}…`, `relay anvil ${idOf(START + 5)} claude/anvil-ab2 def5678 wip`]);
  assert.ok(holderOf(paths), "the listener started the relay");
  connections[0].send(message(START + 9, "claude/anvil-ab2 def5678 done"));
  await until(() => first.lines().length === 3, "the new event");
  assert.equal(first.lines()[2], `relay anvil ${idOf(START + 9)} claude/anvil-ab2 def5678 done`);
  await until(() => existsSync(join(root, "acks")), "the acknowledgement");
  assert.equal(readFileSync(join(root, "acks"), "utf8").trim(), idOf(START + 9));
  // The mark comes after the line. A listener that stops between the two prints the line again, and that is right.
  await until(() => readMarks(paths).size === 3, "the mark of the new event");
  await first.stop();
  assert.ok(holderOf(paths), "the relay outlives the listener");

  const second = listen(env);
  connections[0].send(message(START + 10, "next"));
  await until(() => second.lines().length === 1, "the next event");
  assert.deepEqual(second.lines(), [`relay anvil ${idOf(START + 10)} next`]);
  await second.stop();
  await relay("stop");
});
