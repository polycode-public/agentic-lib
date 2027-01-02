// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Starts the local server that the behaviour tests use, by behaviour/settings.js, and stops it.

import { spawn } from "node:child_process";
import { wait } from "./pace.mjs";

const TIMEOUT = 60000;
const answers = (address) => fetch(address, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

export async function startServer({ command, port }, cwd) {
  const address = `http://127.0.0.1:${port}/`;
  // The film would show that other program.
  if (await answers(address)) throw new Error(`A program answers on port ${port} already. Stop it, or give its address in --base-url.`);
  // A group of its own, so that what the command starts stops with it.
  const server = spawn(command, { cwd, shell: true, detached: true, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  server.stderr.on("data", (data) => (said = (said + data).slice(-2000)));
  let ended = false;
  server.on("exit", () => (ended = true));
  server.on("error", () => (ended = true));
  const stop = () => {
    try {
      process.kill(-server.pid);
    } catch {
      // It has ended.
    }
  };
  process.once("exit", stop);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
  for (const until = Date.now() + TIMEOUT; Date.now() < until && !ended; await wait(100)) if (await answers(address)) return { address, stop };
  stop();
  throw new Error(`The local server, "${command}", ${ended ? "ended" : "does not answer"}. ${said.trim()}`);
}
