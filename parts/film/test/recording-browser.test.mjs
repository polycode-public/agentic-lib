// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A film of a recording, from the edit list to its pixels. These tests need the Chromium of Playwright and an ffmpeg with drawbox.
// PROOF_SECONDS=600 makes the long recording of the proof, and prints its five points:
//   PROOF_SECONDS=600 node --test "parts/film/test/recording-browser.test.mjs"

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { drawWords } from "../files/lib/film/recording/letters.mjs";
import { timeOf } from "../files/lib/film/recording/plan.mjs";
import { look } from "../files/lib/film/recording/raw.mjs";
import { bin, clockOf, counterOf, framesOf, fromClock, layRecording, light } from "./recording-world.mjs";
import { whyNoFilm } from "./world.mjs";

const skip = await whyNoFilm();
const SECONDS = Number(process.env.PROOF_SECONDS ?? 60);
const FPS = 30;
const read = (film, name) => JSON.parse(readFileSync(join(film, `${name}.film.json`), "utf8"));

test("the clock of the film is the counter of the recording, through a cut and a span at 8 times", { skip }, async (context) => {
  const at = (part) => (part * SECONDS) / 60;
  const size = { width: 1280, height: 720 };
  const mark = at(1);
  const list = {
    mark,
    film: [
      { card: "A recording", text: "It counts its own time." },
      { from: at(0), to: at(3), person: true, chapter: "At its speed" },
      { cut: "nothing happens", from: at(3), to: at(18) },
      { from: at(18), to: at(42), speed: 8, chapter: "Eight times" },
      { from: at(42), to: at(44), person: true, chapter: "At its speed again" },
    ],
    captions: [{ at: at(0.2), text: "The counter starts." }, { at: at(42), text: "It is slow again." }],
    looked: [{ from: 0, to: at(44), region: "all", by: "Ann", saw: "a counter" }],
  };
  const { folder, film } = layRecording("counter", list, { seconds: SECONDS, ...size });
  const made = bin(folder, "cut", "counter");
  assert.equal(made.status, 0, made.output);
  const record = read(film, "counter");

  // The spans are as long as the edit list says, in frames and in the file.
  const raw = look(join(folder, "target/recordings/counter.mov"));
  const gaps = raw.times.slice(1).map((time, index) => time - raw.times[index]);
  assert.ok(Math.max(...gaps) > 300 && Math.min(...gaps) < 34, "the rate of the recording is not constant");
  assert.deepEqual(record.spans.map(({ frames }) => frames), [at(3) * FPS, at(3) * FPS, at(2) * FPS]);
  const found = look(join(film, "counter.mp4"));
  assert.equal(found.times.length, record.frames);
  assert.ok(Math.abs(found.durationMs - record.durationMs) < 2);

  // Five points: the picture and the clock are read from the pixels of the film.
  const { signs } = await drawWords({ ...size, cards: [] });
  const [slow, fast, last] = record.spans;
  const points = [[slow, 0.5], [slow, 0.9], [fast, 0.1], [fast, 0.77], [last, 0.5]].map(([span, part]) => {
    const firstFrame = Math.round((span.start * FPS) / 1000);
    return { span, frame: firstFrame + Math.floor(span.frames * part) };
  });
  const frames = framesOf(join(film, "counter.mp4"), points.map(({ frame }) => frame), size);
  for (const [index, { span, frame }] of points.entries()) {
    const words = clockOf(frames[index], signs);
    const clock = fromClock(words.at(-1)) + mark * 1000;
    const counter = counterOf(frames[index]);
    const shown = raw.times.findIndex((time, number) => time <= timeOf(span, frame, FPS) && !(raw.times[number + 1] <= timeOf(span, frame, FPS)));
    const age = timeOf(span, frame, FPS) - raw.times[shown];
    context.diagnostic(`frame ${frame}, at ${span.speed}: clock ${words.join(" ")}, recording ${clock.toFixed(0)} ms, counter ${counter.toFixed(0)} ms, difference ${(clock - counter).toFixed(0)} ms, of which the picture was ${age.toFixed(0)} ms old`);
    assert.deepEqual(words.slice(0, -1), span.speed > 1 ? ["8×"] : []);
    assert.ok(Math.abs(counter - raw.times[shown]) < 1, "the picture is the last one of the recording at that time");
    // The clock shows whole tenths, and the picture is as old as the recording's own gap.
    assert.ok(clock - counter <= age + 1 && clock - counter > age - 101, `${clock} and ${counter}`);
  }

  const checked = bin(folder, "check", film);
  assert.equal(checked.status, 0, checked.output);
  assert.equal(record.realMs, at(43) * 1000);
  assert.equal(record.personMs, at(4) * 1000);
  const words = readFileSync(join(film, "counter.transcript.md"), "utf8");
  assert.match(words, SECONDS === 60 ? /Real time 0:43\. A person's time 0:04/ : /Real time/);
  assert.match(words, /## Eight times|## At its speed again/);
});

test("a mask leaves nothing of what is under it, from before its first picture to after its last", { skip }, async () => {
  const secret = [100, 200, 200, 40];
  const list = {
    film: [{ from: 0, to: 6, person: true }],
    masks: [{ from: 2, to: 4, region: secret, why: "a code" }, { from: 5, to: 6, region: secret, as: "blur" }],
  };
  // The screen stands still from 1 s to 3 s: the picture that is up when the mask starts came before it.
  const { folder, film, write } = layRecording("secret", list, { seconds: 6, secret, select: "lt(t,1)+gte(t,3)" });
  const made = bin(folder, "cut", "secret");
  assert.equal(made.status, 0, made.output);
  const size = { width: 640, height: 360 };
  const spread = (frame) => {
    const lights = [];
    for (let y = 204; y < 236; y += 1) for (let x = 104; x < 296; x += 1) lights.push(light(frame, x, y));
    return Math.max(...lights) - Math.min(...lights);
  };
  const frames = framesOf(join(film, "secret.mp4"), [15, 45, 60, 75, 110, 119, 130, 165], size);
  const [before, early, first, still, late, last, after, blurred] = frames.map(spread);
  assert.ok(before > 150 && after > 150, "the stripes are there with no mask");
  assert.ok(Math.max(early, first, still, late, last) < 12, `a box has one colour: ${[early, first, still, late, last]}`);
  assert.ok(blurred < 12, `a blur has the colour beside it: ${blurred}`);

  // Nobody looked yet.
  const unseen = bin(folder, "check", film);
  assert.equal(unseen.status, 1);
  assert.match(unseen.output, /4 faults\n {2}nobody looked at \[0, 0, 640, 360\] from 0:00\.0 to 0:02\.0: look.*\n {2}nobody looked at \[0, 0, 100, 200\] from 0:02\.0 to 0:04\.0/);
  write({ looked: [{ from: 0, to: 5, region: "all", by: "Ann" }] });
  const half = bin(folder, "check", film);
  assert.match(half.output, /1 faults\n {2}nobody looked at .* from 0:05\.0 to 0:06\.0/);
  write({ looked: [{ from: 0, to: 6, region: "all", by: "Ann" }] });
  assert.equal(bin(folder, "check", film).status, 0);
  write({ looked: [{ from: 0, to: 6, region: "all", by: "Ann" }], masks: [] });
  assert.match(bin(folder, "check", film).output, /has changed since the film was made/);
});

test("a recording that took longer than its file is refused, and a folder of other files stays", { skip }, () => {
  const { folder, film } = layRecording("short", { film: [{ from: 0, to: 2 }] }, { seconds: 4 });
  const about = join(folder, "target/recordings/short.recording.json");
  writeFileSync(about, JSON.stringify({ firstFrame: "2027-01-01T10:00:00.000Z", ended: "2027-01-01T10:00:09.000Z" }));
  const refused = bin(folder, "cut", "short");
  assert.equal(refused.status, 1);
  assert.match(refused.output, /is 3\.9 s long, and 9\.0 s passed while it was made/);
  assert.equal(existsSync(film), false);
});
