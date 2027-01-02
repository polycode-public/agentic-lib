// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A film of the example page, from the command to its files. These tests need the Chromium of Playwright and ffmpeg. Where
// one is absent, as in this package's CI, they are skipped:
//   node --test "parts/film/test/*-browser.test.mjs"

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { film, journey, lay, site, whyNoFilm } from "./world.mjs";

const skip = await whyNoFilm();
const options = { skip, concurrency: true };

// A port that is free, below those that a system gives to a server that asks for any. So no other test gets it before the site does.
async function freePort() {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 10000);
    const isFree = await new Promise((done) => {
      const server = createServer().once("error", () => done(false));
      server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
    });
    if (isFree) return port;
  }
}

const record = (folder, name, out = "target/film") => JSON.parse(readFileSync(join(folder, out, name, `${name}.film.json`), "utf8"));

test("the example journey is a film, and one source makes the test and the film", options, async () => {
  const folder = lay();
  const change = (file, from, to) => {
    const text = readFileSync(join(folder, file), "utf8");
    assert.ok(text.includes(from));
    writeFileSync(join(folder, file), text.replaceAll(from, to));
  };
  change("behaviour/settings.js", "port: 3000", `port: ${await freePort()}`);
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const made = await film(folder, ["make", "contact", "--commit", commit, "--out", join(folder, "out")]);
  assert.equal(made.status, 0, made.output);
  const { commit: written, steps, chapters, width, height } = record(folder, "contact", "out");
  assert.deepEqual([written, width, height], [commit, 1920, 1080]);
  assert.deepEqual(chapters.map(({ title }) => title), ["The form", "Your message", "The answer"]);
  for (const { still } of steps) assert.ok(existsSync(join(folder, "out/contact", still)));

  // The check reads the file that a person publishes.
  const vtt = join(folder, "out/contact/contact.vtt");
  const text = readFileSync(vtt, "utf8");
  writeFileSync(vtt, text.replace(/--> 00:00:\d\d\.\d{3}/, "--> 00:00:01.000"));
  const checked = await film(folder, ["check", join(folder, "out/contact")]);
  assert.equal(checked.status, 1);
  assert.match(checked.output, /caption 1, .* is up for 1\.0 s, and a person needs 4\.3 s/);

  change("behaviour/steps/contact.js", 'name: "Send the message"', 'name: "Send it"');
  const stopped = await film(folder, ["make", "contact", "--out", join(folder, "out")]);
  assert.equal(stopped.status, 1);
  assert.match(stopped.output, /words for the step "Send the message", and the journey has no such step/);
});

test("the commit and the time stand in the picture from the first frame to the last", options, async () => {
  const folder = lay();
  journey(folder, "still", [["Open", 'await page.goto("./");']]);
  const address = await site({ "/": "<h1>Here</h1>" });
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const of = (out, ...more) => film(folder, ["make", "still", "--base-url", address, "--commit", commit, "--out", join(folder, out), ...more]);
  const made = await Promise.all([of("plain"), of("stamped", "--served-at", "2027-01-31T09:15:20.000Z")]);
  for (const { status, output } of made) assert.equal(status, 0, output);
  assert.equal(record(folder, "still", "stamped").servedAt, "2027-01-31T09:15:20.000Z");
  assert.equal(record(folder, "still", "stamped").commit, commit);
  // The page stands still. At the end the two films differ by the stamp alone. In the first frame the headline still comes up, and two
  // films can have it at two stages, so there the corner of the stamp counts.
  const grey = (out, at) => spawnSync("ffmpeg", ["-v", "error", ...at, "-i", join(folder, out, "still/still.mp4"), "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"]).stdout;
  for (const at of [[], ["-sseof", "-0.2"]]) {
    const [plain, stamped] = [grey("plain", at), grey("stamped", at)];
    const isHeadline = (index) => at.length === 0 && index < 70 * 640;
    const places = [...plain].flatMap((value, index) => (Math.abs(value - stamped[index]) > 60 && !isHeadline(index) ? [index] : []));
    assert.ok(places.length > 1500, `${places.length} points differ`);
    const [left, top] = [Math.min(...places.map((index) => index % 640)), Math.floor(places[0] / 640)];
    assert.ok(left > 300 && top > 420, `they are in one corner, from ${left}, ${top}`);
  }
});

test("a step that fails makes no film, and leaves a picture of the page", options, async () => {
  const folder = lay();
  journey(folder, "fails", [["Open", 'await page.goto("./"); await page.getByRole("button", { name: "Absent" }).click({ timeout: 300 });']]);
  const { status, output } = await film(folder, ["make", "fails", "--base-url", await site({ "/": "<h1>Here</h1>" })]);
  assert.equal(status, 1);
  assert.match(output, /Absent/);
  assert.ok(existsSync(join(folder, "target/film/fails-failed.png")));
  assert.ok(!existsSync(join(folder, "target/film/fails")));
});

test("the film follows a link to another site, and no step finds the words of the film", options, async () => {
  const folder = lay();
  const other = await site({ "/": '<h1>Second</h1><p id="n">0</p><button onclick="n.textContent = Number(n.textContent) + 1">Add one</button>' });
  const first = await site({ "/": `<h1>First</h1><a href="${other.replace("127.0.0.1", "localhost")}">Go on</a>` });
  journey(
    folder,
    "two",
    [
      ["Open", 'await page.goto("./"); await page.getByText("Go on").click(); await page.getByRole("heading", { name: "Second" }).waitFor();'],
      ["Add", 'await page.getByText("Add one").click(); await page.click("button"); const n = await page.locator("#n").textContent(); if (n !== "2") throw new Error("pressed " + n);'],
    ],
    { words: { Open: { headline: "Go on" }, Add: { headline: "Add one" } } },
  );
  const { status, output } = await film(folder, ["make", "two", "--base-url", first]);
  assert.equal(status, 0, output);
});

test("the voice is off until the command asks for it, and then the film holds its sound", options, async () => {
  const folder = lay();
  // A sound of three seconds stands in for the voice, longer than the caption needs.
  const voice = ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=duration=3", "-metadata", "title={text}", "{file}"];
  journey(folder, "said", [["Open", 'await page.goto("./");']], { words: { Open: { caption: "Short." } }, settings: { voice } });
  const address = await site({ "/": "<h1>Here</h1>" });
  const quiet = await film(folder, ["make", "said", "--base-url", address]);
  assert.equal(quiet.status, 0, quiet.output);
  assert.equal(record(folder, "said").voice, false);
  const loud = await film(folder, ["make", "said", "--base-url", address, "--voice"]);
  assert.equal(loud.status, 0, loud.output);
  const { steps, voice: has } = record(folder, "said");
  assert.equal(has, true);
  assert.ok(steps[0].voiceMs >= 2900 && steps[0].end - steps[0].start >= steps[0].voiceMs);
  const { stderr } = spawnSync("ffmpeg", ["-i", join(folder, "target/film/said/said.mp4"), "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  assert.ok(Number(/max_volume: (-?[\d.]+) dB/.exec(stderr)[1]) > -40, stderr);
});

test("a folder that holds something else is never replaced", options, async () => {
  const folder = lay();
  journey(folder, "site", [["Open", 'await page.goto("./");']]);
  const mine = join(folder, "site/index.html");
  const before = readFileSync(mine, "utf8");
  const { status, output } = await film(folder, ["make", "site", "--out", folder, "--base-url", "http://127.0.0.1:9/"]);
  assert.equal(status, 1);
  assert.match(output, /holds something that is no film/);
  assert.equal(readFileSync(mine, "utf8"), before);
});
