// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/relay, which describes its use.

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { holdRelay } from "../relay/hold.mjs";
import { liveCalls } from "../relay/live.mjs";
import { holderOf, pathsOf, readJson, releaseLock, takeLock } from "../relay/store.mjs";

const paths = pathsOf();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);

function run() {
  const holder = takeLock(paths);
  if (holder) {
    console.error(`bin/relay: process ${holder.pid} runs already`);
    process.exit(1);
  }
  const relay = holdRelay({ paths, ...liveCalls(), log });
  const timer = setInterval(relay.tick, 1000);
  const end = async (signal) => {
    clearInterval(timer);
    relay.stop();
    await Promise.race([relay.idle(), pause(5000)]);
    releaseLock(paths);
    log(`stopped by ${signal}`);
    process.exit(0);
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(signal, () => end(signal));
  log(`process ${process.pid} holds the relay`);
  relay.tick();
}

async function start() {
  const holder = holderOf(paths);
  if (holder) return console.log(`the relay runs already, process ${holder.pid}`);
  mkdirSync(dirname(paths.log), { recursive: true });
  const out = openSync(paths.log, "a");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "run"], { detached: true, stdio: ["ignore", out, out] });
  closeSync(out);
  let ended = false;
  child.once("exit", () => (ended = true));
  for (let attempt = 0; attempt < 100 && !ended; attempt++) {
    const running = holderOf(paths);
    if (running) {
      child.unref();
      return console.log(`the relay runs, process ${running.pid}, log ${paths.log}`);
    }
    await pause(100);
  }
  child.kill();
  console.error(`bin/relay: it did not start\n${readFileSync(paths.log, "utf8").split("\n").slice(-8).join("\n")}`);
  process.exitCode = 1;
}

async function stop() {
  const holder = holderOf(paths);
  if (!holder) return console.log("no relay runs");
  process.kill(holder.pid, "SIGTERM");
  for (let attempt = 0; attempt < 100; attempt++) {
    await pause(100);
    if (holderOf(paths)?.pid !== holder.pid) return console.log(`stopped process ${holder.pid}`);
  }
  console.error(`bin/relay: process ${holder.pid} did not end`);
  process.exitCode = 1;
}

function status() {
  const holder = holderOf(paths);
  if (!holder) {
    console.log("no relay runs");
    process.exitCode = 1;
    return;
  }
  const state = readJson(paths.status);
  const connection = state ? `${state.connected ? "connected" : `not connected (${state.cause})`} since ${state.at}` : "no connection yet";
  console.log(`the relay runs, process ${holder.pid}, started ${holder.start} UTC: ${connection}`);
}

const commands = { run, start, stop, status };
const [command, ...rest] = process.argv.slice(2);
if (rest.length || !Object.hasOwn(commands, command ?? "")) {
  console.error(`usage: bin/relay ${Object.keys(commands).join(" | ")}`);
  process.exit(2);
}
await commands[command]();
