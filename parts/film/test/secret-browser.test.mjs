// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A film shows no secret. Two films of one journey differ only in the secret, which has the same number of characters. So a
// still that shows one letter of it differs between them. They need what film-browser.test.mjs needs.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { film, journey, lay, site, whyNoFilm } from "./world.mjs";

const options = { skip: await whyNoFilm(), concurrency: true };
const SECRETS = ["iiii-llll-iiii", "WWWW-MMMM-WWWW"];

const FORM = `<label>User <input id="user"></label><label>Password <input id="password" type="password"></label>
<label>Code <input id="code" autocomplete="one-time-code"></label><label>Plain <input id="plain"></label>
<button onclick="password.type = 'text'">Show password</button>`;
const TYPE = 'await page.goto("./"); await page.locator("#user").fill("Sam");';
const typed = (selector) => `await page.locator("${selector}").fill(process.env.VALUE);`;

// The film of the steps with each secret. `env` gives the variable that has the value.
async function both(steps, variable = "OTHER") {
  const folder = lay();
  journey(folder, "signs", steps);
  const address = await site({ "/": FORM });
  const films = await Promise.all(
    SECRETS.map(async (secret, index) => {
      const out = `out${index}`;
      const { status, output } = await film(folder, ["make", "signs", "--base-url", address, "--out", join(folder, out)], { VALUE: secret, [variable]: secret });
      assert.equal(status, 0, output);
      const at = join(folder, out, "signs");
      const texts = [output, ...["signs.vtt", "signs.transcript.md", "signs.film.json"].map((file) => readFileSync(join(at, file), "utf8"))];
      for (const text of texts) assert.ok(!text.includes(secret));
      return readdirSync(join(at, "stills")).map((file) => readFileSync(join(at, "stills", file)));
    }),
  );
  return films[0].map((still, index) => still.equals(films[1][index]));
}

test("a field for a password shows dots, also after the page is asked to show the password", options, async () => {
  const steps = [
    ["Type it", `${TYPE} ${typed("#password")}`],
    ["Show it", 'await page.getByRole("button", { name: "Show password" }).click();'],
  ];
  assert.deepEqual(await both(steps), [true, true]);
});

test("a one-time code shows dots, and so does a field that gets the value of a secret variable", options, async () => {
  assert.deepEqual(await both([["Type it", `${TYPE} ${typed("#code")}`]]), [true]);
  assert.deepEqual(await both([["Type it", `${TYPE} ${typed("#plain")}`]], "TEST_USER_PASSWORD"), [true]);
});

test("a value that is no secret is in the picture, so these stills can show a difference", options, async () => {
  assert.deepEqual(await both([["Type it", `${TYPE} ${typed("#plain")}`]]), [false]);
});

test("a page that writes the password in its text makes no film, and the message does not give it", options, async () => {
  const folder = lay();
  const [secret] = SECRETS;
  journey(folder, "echo", [["Type it", `await page.goto("./"); ${typed("#p")} await page.getByRole("button").click();`]]);
  const address = await site({ "/": '<input id="p" type="password"><button onclick="o.textContent = `You wrote ${p.value}`">Go</button><p id="o"></p>' });
  const { status, output } = await film(folder, ["make", "echo", "--base-url", address], { VALUE: secret });
  assert.equal(status, 1);
  assert.match(output, /shows a secret\. There is no film\./);
  assert.ok(!output.includes(secret));
  assert.ok(!existsSync(join(folder, "target/film")));
});

test("an action that fails does not print the password", options, async () => {
  const folder = lay();
  const [secret] = SECRETS;
  journey(folder, "late", [["Type it", 'await page.goto("./"); await page.locator("#shut").fill(process.env.VALUE, { timeout: 900 });']]);
  const { status, output } = await film(folder, ["make", "late", "--base-url", await site({ "/": "<input id=shut disabled>" })], { VALUE: secret, TEST_USER_PASSWORD: secret });
  assert.equal(status, 1);
  assert.match(output, /#shut/);
  assert.ok(!output.includes(secret));
});
