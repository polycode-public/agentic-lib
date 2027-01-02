// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a film never shows and no log holds, with a real page. These tests need the Chromium of Playwright and ffmpeg.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { film, journey, lay, site, whyNoFilm } from "./world.mjs";

const options = { skip: await whyNoFilm(), concurrency: true };
const PASSWORD = { TEST_USER_PASSWORD: "hidden-value-1" };

async function make(name, page, step = 'await page.goto("./");', env = PASSWORD) {
  const folder = lay();
  journey(folder, name, [["Open", step]], { words: { Open: { caption: "A caption that a person reads for two seconds." } } });
  const result = await film(folder, ["make", name, "--base-url", await site({ "/": page })], env);
  return { ...result, isThere: existsSync(join(folder, "target/film", name)) };
}

// The moment is over some seconds before the last look of the film, and long enough for a slow machine to look at the page in it.
test("a page that shows a secret later, or for a moment, makes no film", options, async () => {
  const show = (from, to) => `<h1>Here</h1><p id="p"></p><script>setTimeout(() => { p.textContent = "hidden-value-1"; }, ${from});${to ? `setTimeout(() => { p.textContent = ""; }, ${to});` : ""}</script>`;
  const results = await Promise.all([make("late", show(1500)), make("moment", show(1500, 3500))]);
  for (const { status, output, isThere } of results) {
    assert.equal(status, 1, output);
    assert.match(output, /shows a secret\. There is no film/);
    assert.doesNotMatch(output, /hidden-value/);
    assert.equal(isThere, false);
  }
});

test("the message of a step that failed holds no query and no fragment of an address", options, async () => {
  const step = 'await page.goto("./"); await page.evaluate(() => history.replaceState(null, "", "/done?code=session-7&x=1#access_token=session-8")); await page.waitForURL("**/other", { timeout: 300 }).catch(async (error) => { throw new Error(error.message + " at " + page.url()); });';
  const { status, output } = await make("address", "<h1>Here</h1>", step);
  assert.equal(status, 1);
  assert.match(output, /\/done\?\.\.\./);
  assert.doesNotMatch(output, /session-/);
});

test("the secrets that a workflow names are in no film, whatever the settings say", options, async () => {
  const env = { ...PASSWORD, TEST_USER_NAME: "test-user@example.com", FILM_SECRETS: "TEST_USER_NAME TEST_USER_PASSWORD" };
  // The style of the page writes the address in capitals.
  const { status, output, isThere } = await make("user", '<p style="text-transform: uppercase">Hello test-user@example.com</p>', undefined, env);
  assert.equal(status, 1, output);
  assert.match(output, /shows a secret\. There is no film/);
  assert.doesNotMatch(output, /test-user/i);
  assert.equal(isThere, false);
});
