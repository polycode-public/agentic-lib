// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Asks the live system from outside AWS, as a visitor does. One failure can be the network between here and there, so a failure
// counts when the next try fails too.

import { spawnSync } from "node:child_process";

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

function journey(address, { root, smoke }) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^AWS_|TOKEN$|_KEY$/.test(name)));
  const { status } = spawnSync("npm", ["run", "test:behaviour", "--", ...smoke.map((name) => `/${name}\\.behaviour\\.js$`)], { cwd: root, stdio: "inherit", env: { ...env, BASE_URL: address } });
  return status === 0 ? null : `the smoke journey on ${address} failed`;
}

// The signal of the probe. `tries` in a row give the answer: a good one ends it at once.
export async function probe({ address, settings, root, smoke, cause, pause = Number(process.env.OPERATION_PAUSE ?? 60000), now = Date.now }) {
  const { kind, ...rest } = settings.probe;
  if (kind !== "request" && kind !== "journey") throw new Error("operation/settings.mjs: probe.kind must be request or journey");
  const once = () => (kind === "journey" ? journey(address, { root, smoke }) : request(address, rest));
  const signal = (state, text) => ({ cause, name: "probe", state, since: state === "on" ? now() : 0, text });
  if (!(await once())) return signal("off", "");
  await wait(pause);
  const second = await once();
  return second ? signal("on", second) : signal("off", "");
}
