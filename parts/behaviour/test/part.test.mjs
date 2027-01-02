// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The configuration, the example server and the split by time, with no browser.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import settings from "../files/behaviour/settings.js";
import { slug, stepFile } from "../files/behaviour/lib/steps.js";
import { partsByTime, timesOf } from "../files/scripts/behaviour-shard.mjs";

async function config(env) {
  const before = { ...process.env };
  for (const name of ["BASE_URL", "CI", "TEST_USER_PASSWORD"]) delete process.env[name];
  Object.assign(process.env, env);
  const file = `../files/playwright.config.js?${encodeURIComponent(JSON.stringify(env))}`;
  const { default: loaded } = await import(file);
  process.env = before;
  return loaded;
}

test("with no address, the config starts the local server", async () => {
  const loaded = await config({});
  assert.equal(loaded.use.baseURL, `http://127.0.0.1:${settings.port}/`);
  assert.equal(loaded.webServer.command, settings.command);
  assert.equal(loaded.retries, 0);
  assert.equal(loaded.use.trace, "retain-on-failure");
});

test("with BASE_URL, the config starts nothing", async () => {
  const loaded = await config({ BASE_URL: "https://example.org/app/", CI: "true" });
  assert.equal(loaded.use.baseURL, "https://example.org/app/");
  assert.equal(loaded.webServer, undefined);
  assert.equal(loaded.retries, 1);
  assert.equal(loaded.forbidOnly, true);
});

test("a run with a password records no trace", async () => {
  assert.equal((await config({ TEST_USER_PASSWORD: "x" })).use.trace, "off");
});

test("the names of the screenshots sort in the order of the steps", () => {
  assert.equal(slug("Open the form!"), "open-the-form");
  const names = [1, 2, 10].map((number) => stepFile(number, "Step"));
  assert.deepEqual([...names].sort(), names);
});

test("the example server answers the form and escapes the name", async () => {
  const file = fileURLToPath(new URL("../files/site/server.js", import.meta.url));
  const server = spawn(process.execPath, [file], { env: { ...process.env, PORT: "0" } });
  try {
    const address = await new Promise((done) => server.stdout.once("data", (data) => done(String(data).trim())));
    assert.match(await (await fetch(address)).text(), /<h1>Send us a message<\/h1>/);
    const send = (fields) => fetch(address, { method: "POST", body: new URLSearchParams(fields) });
    const sent = await (await send({ name: "<b>$&", message: "hi" })).text();
    assert.match(sent, /Thank you, &#60;b&#62;\$&#38;\./);
    assert.equal((await send({ name: " " })).status, 400);
    assert.equal((await fetch(new URL("nothing", address))).status, 404);
  } finally {
    server.kill();
  }
});

test("the split gives parts of about equal time, and each file once", () => {
  const times = { a: 60, b: 30, c: 20, d: 10 };
  assert.deepEqual(partsByTime(["a", "b", "c", "d", "new"], times, 2), [["a", "c"], ["b", "d", "new"]]);
});

test("the split runs from a path with a symbolic link", () => {
  const folder = mkdtempSync(join(tmpdir(), "behaviour-shard-"));
  try {
    symlinkSync(fileURLToPath(new URL("../files/scripts", import.meta.url)), join(folder, "link"));
    const { status, stderr } = spawnSync(process.execPath, [join(folder, "link/behaviour-shard.mjs")], { encoding: "utf8" });
    assert.equal(status, 1);
    assert.match(stderr, /^Usage: behaviour-shard\.mjs/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the times come from the json report, with the retries", () => {
  const spec = (duration) => ({ tests: [{ results: [{ duration }, { duration }] }] });
  const results = { suites: [{ file: "x.behaviour.js", specs: [spec(500)], suites: [{ specs: [spec(1000)] }] }] };
  assert.deepEqual(timesOf(results), { "behaviour/x.behaviour.js": 3 });
});
