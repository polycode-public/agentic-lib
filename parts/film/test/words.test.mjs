// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The words, the times and the places of a film, with no browser and no ffmpeg.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { captionLines, fromVtt, toTranscript, toVtt } from "../files/lib/film/captions.mjs";
import { chapterLines, chaptersOf } from "../files/lib/film/chapters.mjs";
import { captionFaults, chapterFaults, fileFaults } from "../files/lib/film/checks.mjs";
import { readingTime, typing } from "../files/lib/film/pace.mjs";
import { HEADLINE, place } from "../files/lib/film/place.mjs";
import { stepsOfFilm } from "../files/lib/film/script.mjs";

const TEXT = "The contact form asks for two things: your name and your message.";
const step = (name) => ({ name, run: () => {} });
const script = (more) => ({ title: "A title", description: "What it shows.", steps: [step("Open"), step("Send")], ...more });

test("the captions come back from the file as they went in, also with marks of markup", () => {
  const cues = [
    { start: 0, end: 4338, text: TEXT },
    { start: 3661005, end: 3665000, text: "Is 1 < 2 & 3 > 2?" },
  ];
  const vtt = toVtt(cues);
  assert.match(vtt, /^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:04\.338\nThe contact form asks for two things: your\nname and your message\.\n\n2\n01:01:01\.005/);
  assert.deepEqual(fromVtt(vtt), cues);
});

test("a caption that needs three lines is refused", () => {
  assert.equal(captionLines(TEXT).length, 2);
  assert.throws(() => captionLines(`${TEXT} ${TEXT}`), /does not fit in 2 lines/);
});

test("a caption that is too short to read is a fault, and one with its time is not", () => {
  const needed = readingTime(TEXT);
  assert.deepEqual(captionFaults([{ start: 0, end: needed, text: TEXT }], 9000), []);
  const faults = captionFaults([{ start: 0, end: needed - 500, text: TEXT }], 9000);
  assert.equal(faults.length, 1);
  assert.match(faults[0], /caption 1, .* is up for 3\.8 s, and a person needs 4\.3 s to read it/);
});

test("captions that overlap, end after the film or end before their voice are faults", () => {
  const cues = [
    { start: 0, end: 3000, text: "One" },
    { start: 2000, end: 5000, text: "Two" },
  ];
  const faults = captionFaults(cues, 4000, [3500, 0]);
  assert.equal(faults.length, 3);
  assert.match(faults[0], /caption 1, "One", ends before its voice, which takes 3\.5 s/);
  assert.match(faults[1], /caption 2, "Two", starts before the one before it ends/);
  assert.match(faults[2], /caption 2, "Two", ends after the film/);
});

test("the chapters start with the film, in order", () => {
  const chapters = chaptersOf([{ chapter: "One", start: 40 }, { start: 3000 }, { chapter: "Two", start: 65000 }, { chapter: "Three", start: 3725000 }]);
  assert.equal(chapterLines(chapters), "0:00 One\n1:05 Two\n1:02:05 Three");
  assert.deepEqual(chapterFaults(chapters, 4000000), []);
  assert.equal(chapterFaults([{ start: 500, title: "One" }, { start: 500, title: "Two" }, { start: 9000, title: "Three" }], 8000).length, 3);
});

test("a file of another codec, size, rate or length is a fault", () => {
  const record = { width: 1920, height: 1080, fps: 30, durationMs: 5000, voice: false };
  const right = { codec: "h264", pixels: "yuv420p", width: 1920, height: 1080, fps: 30, durationMs: 5000, sound: false };
  assert.deepEqual(fileFaults(right, record), []);
  for (const wrong of [{ codec: "vp9" }, { pixels: "yuvj420p" }, { width: 1280 }, { fps: 25 }, { sound: true }, { durationMs: 4000 }]) {
    assert.equal(fileFaults({ ...right, ...wrong }, record).length, 1, JSON.stringify(wrong));
  }
});

test("a step with no words has its name as the caption, and the film has one chapter", () => {
  const steps = stepsOfFilm(script({ words: { Send: { caption: "Send it." } } }));
  assert.deepEqual(steps.map(({ caption, chapter }) => [caption, chapter]), [["Open", "A title"], ["Send it.", undefined]]);
  assert.match(toTranscript({ title: "A title", description: "What it shows.", steps }), /## A title\n\n- Open\n- Send: Send it\.\n$/);
});

test("words for a step that the journey does not have stop the film", () => {
  assert.throws(() => stepsOfFilm(script({ words: { Sent: { caption: "x" } } })), /words for the step "Sent", and the journey has no such step/);
});

for (const [what, more, message] of [
  ["an unknown key", { sceen: 1 }, /unknown key "sceen"/],
  ["two steps with one name", { steps: [step("Open"), step("Open")] }, /two steps have the name "Open"/],
  ["a key word that is not in the headline", { words: { Open: { headline: "See this", keyWord: "that" } } }, /no word "that"/],
  ["a first chapter that starts late", { words: { Send: { chapter: "Late" } } }, /first step starts no chapter/],
  ["a caption that is too long", { words: { Open: { caption: `${TEXT} ${TEXT}` } } }, /the caption of "Open" does not fit/],
]) {
  test(`a scene script with ${what} is refused`, () => assert.throws(() => stepsOfFilm(script(more)), message));
}

test("a long text is typed in larger pieces, and nothing of it is lost", () => {
  assert.deepEqual(typing("Sam").pieces, ["S", "a", "m"]);
  const long = "word ".repeat(200);
  const { pieces, pause } = typing(long);
  assert.equal(pieces.join(""), long);
  assert.ok(pieces.length * pause <= 2600);
  assert.deepEqual(typing("").pieces, [""]);
});

test("a headline goes where it covers nothing, or else where it covers least", () => {
  const view = { width: 1280, height: 720 };
  const size = { width: 300, height: 60 };
  const bottom = { left: 0, top: 600, width: 1280, height: 120 };
  assert.deepEqual(place(size, view, HEADLINE, []), { left: 490, top: 636, ...size });
  assert.ok(place(size, view, HEADLINE, [bottom]).top < 540);
  const all = [{ left: 0, top: 0, width: 1280, height: 720 }, bottom];
  assert.ok(place(size, view, HEADLINE, all).top < 540);
});
