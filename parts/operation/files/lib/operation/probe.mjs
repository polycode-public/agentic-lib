// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Asks the live system from outside AWS, as a visitor does. One failure can be the network between here and there, so a failure
// counts when the next try fails too.

import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { notPassed } from "../deploy/steps.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(address, { path, status: right, contains }) {
  const url = new URL(path, address);
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000), headers: { "cache-control": "no-cache" } });
    const text = await response.text();
    if (response.status !== right) return `GET ${url} answered ${response.status}, and ${right} is right`;
    return text.includes(contains) ? null : `GET ${url} answered without the text that it must have`;
  } catch (error) {
    return `GET ${url} got no answer: ${error.cause?.code ?? error.name}`;
  }
}

async function journey(address, { root, smoke, limit }) {
  if (smoke.length === 0) throw new Error("deploy/settings.mjs names no smoke journey, so the probe has nothing to follow");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^AWS_|TOKEN$|_KEY$/.test(name)));
  const report = join(root, "target/behaviour/results.json");
  rmSync(report, { force: true });
  // A group of its own, so that the end of the time also ends the browser.
  const child = spawn("npm", ["run", "test:behaviour", "--", ...smoke.map((name) => `/${name}\\.behaviour\\.js$`)], { cwd: root, stdio: "inherit", detached: true, env: { ...env, BASE_URL: address } });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    process.kill(-child.pid, "SIGKILL");
  }, limit);
  const status = await new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
  clearTimeout(timer);
  if (late) return `the smoke journey on ${address} had no end after ${limit / 1000} seconds`;
  if (status !== 0) return `the smoke journey on ${address} failed`;
  const missing = notPassed(smoke, existsSync(report) ? JSON.parse(readFileSync(report, "utf8")) : {});
  return missing.length === 0 ? null : `no test passed in the smoke journey ${missing.join(", ")} on ${address}`;
}

// The signal of the probe. `tries` in a row give the answer: a good one ends it at once.
// A journey has `limit`, so that two of them end before the time of the job.
export async function probe({ address, settings, root, smoke, cause, pause = Number(process.env.OPERATION_PAUSE ?? 60000), limit = Number(process.env.OPERATION_LIMIT ?? 240000), now = Date.now }) {
  const { kind, ...rest } = settings.probe;
  if (kind !== "request" && kind !== "journey") throw new Error("operation/settings.mjs: probe.kind must be request or journey");
  const once = () => (kind === "journey" ? journey(address, { root, smoke, limit }) : request(address, rest));
  const signal = (state, text) => ({ cause, name: "probe", state, since: state === "on" ? now() : 0, text });
  if (!(await once())) return signal("off", "");
  await wait(pause);
  const second = await once();
  return second ? signal("on", second) : signal("off", "");
}
