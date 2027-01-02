// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The edit list, the count of the frames, the review of the masks, and the start and the end of a recording, with no browser.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { frameFaults, unseen } from "../files/lib/film/recording/checks.mjs";
import { firstEditList, fromTime, readEditList, toTime } from "../files/lib/film/recording/edit-list.mjs";
import { filesOf, start, stop, windows } from "../files/lib/film/recording/mac.mjs";
import { blur, box } from "../files/lib/film/recording/pixels.mjs";
import { clockText, masksOf, pictureAt, planOf, timeOf, totalsOf, totalText } from "../files/lib/film/recording/plan.mjs";
import { lay } from "./world.mjs";

const raw = { durationMs: 600000, width: 1280, height: 720 };
const LIST = { title: "T", description: "D.", recording: "x.mov" };
const listOf = (more) => readEditList({ ...LIST, ...more }, raw);
const span = (from, to, more = {}) => ({ from, to, ...more });

test("a time is read as it is written", () => {
  for (const [text, ms] of [["0:00.0", 0], ["2:03.5", 123500], ["1:02:03.045", 3723045], [12.5, 12500], ["90:00", 5400000]]) assert.equal(fromTime(text), ms);
  for (const wrong of ["12", "1:60", "1.5:00", -1, undefined, null, "a"]) assert.equal(fromTime(wrong), undefined);
  for (const ms of [0, 123500, 3723045, 59990]) assert.equal(fromTime(toTime(ms)), ms);
});

test("each fault of the edit list is named with its place", () => {
  const film = [span(0, 10)];
  for (const [more, cause] of [
    [{ film: [] }, /shows no span/],
    [{ film: [span(0, 10), span(20, 30)] }, /film\[1\] starts at 0:20\.0, and the entry before it ends at 0:10\.0: write the part between them as \{ cut/],
    [{ film: [span(0, 10), span(5, 30)] }, /film\[1\] starts at 0:05\.0, before the entry before it ends/],
    [{ film: [span(10, 5)] }, /film\[0\] ends before it starts/],
    [{ film: [span(0, 700)] }, /film\[0\] has to 700, and the recording ends at 10:00\.0/],
    [{ film: [span(0, 10, { speed: 0.5 })] }, /speed from 1 to 100/],
    [{ film: [{ cut: "", from: 0, to: 5 }, span(5, 10)] }, /reason of the cut/],
    [{ film: [span(0, 10, { sped: 2 })] }, /film\[0\] has the key sped/],
    [{ film, captions: [{ at: 20, text: "x" }] }, /captions\[0\] is at 20, which the film does not show/],
    [{ film, masks: [{ from: 0, to: 5, region: [1200, 0, 100, 10] }] }, /masks\[0\] has a region that is not in the recording of 1280x720/],
    [{ film, masks: [{ from: 0, to: 5, region: [0, 0, 10, 10], as: "pixels" }] }, /a mask is a box or a blur/],
    [{ film, looked: [{ from: 0, to: 5, region: "all" }] }, /looked\[0\] needs by/],
    [{ film, clock: "middle" }, /the corners are/],
    [{ film, title: "" }, /needs title/],
  ]) assert.throws(() => listOf(more), cause);
});

test("the first edit list of a recording is one that this program reads", async () => {
  const text = firstEditList({ file: "target/recordings/x.mov", ...raw, durationMs: 599960 });
  const { default: list } = await import(`data:text/javascript,${encodeURIComponent(text)}`);
  assert.deepEqual(readEditList(list, { ...raw, durationMs: 599960 }).film.map(({ from, to }) => [from, to]), [[0, 599960]]);
});

test("the frames of each span are its length at its speed, and many short spans do not move the end of the film", () => {
  // Each span is 7 thirds of a frame and some more, so a program that rounds each length is wrong by many frames at the end.
  const spans = Array.from({ length: 200 }, (_, index) => span(index * 0.777, (index + 1) * 0.777, { speed: 1 + (index % 7) }));
  const list = listOf({ film: spans });
  const { parts, frames, durationMs } = planOf(list, 30);
  const sum = list.film.reduce((ms, { from, to, speed }) => ms + (to - from) / speed, 0);
  const total = parts.at(-1);
  assert.ok(Math.abs((total.firstFrame * 1000) / 30 - sum) <= 500 / 30);
  assert.equal(parts.reduce((count, { firstFrame, endFrame }) => count + endFrame - firstFrame, 0), frames);
  for (const [index, part] of parts.slice(1).entries()) assert.equal(part.firstFrame, parts[index].endFrame);
  assert.equal(durationMs, (frames * 1000) / 30);
});

test("a frame of a span at 8 times is 8 frames of time after the one before it", () => {
  const { parts } = planOf(listOf({ film: [span(0, 1), span(1, 81, { speed: 8 })] }), 30);
  const fast = parts[1];
  assert.equal(timeOf(fast, fast.firstFrame, 30), 1000);
  const steps = Array.from({ length: fast.endFrame - fast.firstFrame - 1 }, (_, more) => timeOf(fast, fast.firstFrame + more + 1, 30) - timeOf(fast, fast.firstFrame + more, 30));
  assert.ok(steps.every((step) => Math.abs(step - 8000 / 30) < 0.001));
});

test("a picture stays until the next one, and a mask counts for each picture that is up in its span", () => {
  const times = [0, 100, 1000, 1033];
  assert.deepEqual([0, 99, 100, 999, 1000, 5000].map((at) => pictureAt(times, at)), [0, 0, 1, 1, 2, 3]);
  const mask = { from: 500, to: 700 };
  assert.deepEqual(masksOf([mask], 100, 1000), [mask]);
  assert.deepEqual(masksOf([mask], 0, 100), []);
  assert.deepEqual(masksOf([mask], 1000, 1033), []);
});

test("the clock jumps over a cut, and the totals count the cut and the time of a person from the mark", () => {
  const film = [span(0, 20, { person: true }), { cut: "a wait", from: 20, to: 200 }, span(200, 280, { speed: 8 }), { cut: "a code", from: 280, to: 300, person: true }];
  const list = listOf({ film, mark: 10 });
  const { parts, cues, chapters } = planOf(list, 30);
  assert.equal(timeOf(parts[1], parts[1].firstFrame, 30) - timeOf(parts[0], parts[0].endFrame, 30), 180000);
  assert.deepEqual(totalsOf(list), { realMs: 290000, personMs: 30000 });
  assert.equal(cues.at(-1).text, "Real time 4:50. A person's time 0:30");
  assert.deepEqual(chapters, []);
  assert.deepEqual([0, 999, 61050, 3723400].map(clockText), ["0:00.0", "0:00.9", "1:01.0", "1:02:03.4"]);
  assert.deepEqual([499, 59600, 3600000].map(totalText), ["0:00", "1:00", "1:00:00"]);
});

test("a caption is up until a person has read it, or the next one comes", () => {
  const film = [span(0, 60, { speed: 2, chapter: "One" })];
  const { cues, chapters } = planOf(listOf({ film, captions: [{ at: 10, text: "First." }, { at: 12, text: "Second." }] }), 30);
  assert.deepEqual(cues.slice(0, 2).map(({ start, end }) => [start, end]), [[5000, 6000], [6000, 8250]]);
  assert.deepEqual(chapters, [{ start: 0, title: "One" }]);
  assert.throws(() => planOf(listOf({ film, captions: [{ at: 1, text: "word ".repeat(30) }] }), 30), /does not fit in 2 lines/);
});

test("the review names each part and the first region that nobody looked at", () => {
  const look = (from, to, region) => ({ from, to, region, by: "Ann" });
  const all = [0, 0, 1280, 720];
  const film = [span(0, 10), { cut: "x", from: 10, to: 20 }, span(20, 30)];
  const of = (looked, masks = []) => unseen(listOf({ film, looked, masks }), raw);
  assert.deepEqual(of([look(0, 10, "all")]), [{ from: 20000, to: 30000, region: all }]);
  assert.deepEqual(of([look(0, 30, "all")]), []);
  // Two halves are the whole, and a mask needs no look.
  assert.deepEqual(of([look(0, 30, [0, 0, 640, 720]), look(0, 30, [640, 0, 640, 720])]), []);
  assert.deepEqual(of([look(0, 30, [0, 0, 1280, 700])], [{ from: 0, to: 30, region: [0, 700, 1280, 20] }]), []);
  // A gap of half a second, and a strip at the edge.
  assert.deepEqual(of([look(0, 5, "all"), look(5.5, 30, "all")]), [{ from: 5000, to: 5500, region: all }]);
  assert.deepEqual(of([look(0, 30, [0, 0, 1280, 719])]), [{ from: 0, to: 10000, region: [0, 719, 1280, 1] }, { from: 20000, to: 30000, region: [0, 719, 1280, 1] }]);
});

test("a film with a frame too few, or with one at a wrong time, is a fault", () => {
  const times = (count) => Array.from({ length: count }, (_, frame) => (frame * 1000) / 30);
  assert.deepEqual(frameFaults({ times: times(90) }, { frames: 90, fps: 30 }), []);
  assert.match(frameFaults({ times: times(89) }, { frames: 90, fps: 30 })[0], /has 89 frames, and its spans need 90/);
  const late = times(90).map((at, frame) => (frame > 40 ? at + 33 : at));
  assert.match(frameFaults({ times: late }, { frames: 90, fps: 30 })[0], /frame 41 of the film is at 0:01\.4/);
});

test("a box and a blur keep nothing of the region, and change nothing beside it", () => {
  const [width, height] = [200, 100];
  // Two pictures that differ in the region alone, which has odd numbers.
  const [x, y, wide, tall] = [3, 5, 101, 71];
  const inside = (index) => {
    const plane = index < width * height ? { at: index, width, by: 1 } : { at: (index - width * height) % ((width * height) / 4), width: width / 2, by: 2 };
    const [column, row] = [(plane.at % plane.width) * plane.by, Math.floor(plane.at / plane.width) * plane.by];
    return column + plane.by > x && column < x + wide && row + plane.by > y && row < y + tall;
  };
  const noise = (secret) => ({ width, height, data: Buffer.from(Uint8Array.from({ length: (width * height * 3) / 2 }, (_, index) => (index * (inside(index) ? secret : 7919)) % 251)) });
  for (const mask of [box, blur]) {
    const [one, other] = [noise(101), noise(6007)];
    assert.notDeepEqual(one.data, other.data);
    mask(one, [x, y, wide, tall]);
    mask(other, [x, y, wide, tall]);
    assert.deepEqual(one.data, other.data, mask.name);
    const plain = noise(101).data;
    // The region grows by one pixel to the even numbers, and no further.
    for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) if (column < x - 1 || column > x + wide || row < y - 1 || row > y + tall) assert.equal(one.data[row * width + column], plain[row * width + column]);
  }
  const full = noise(7919);
  blur(full, [0, 0, width, height]);
  assert.deepEqual(new Set(full.data), new Set([128]));
});

// A recorder that writes what recorder.swift writes.
const STAND_IN = `#!/usr/bin/env node
const [command, , file, ...what] = process.argv.slice(2);
const say = (values) => console.log(JSON.stringify(values));
if (process.env.STAND_IN === "permission") { say({ error: "permission" }); process.exit(3); }
if (command === "list") { say({ window: 42, app: "Browser", title: "A page", width: 1200, height: 800 }); process.exit(0); }
if (what.join(" ") === "--window 7") { say({ error: "there is no window 7 on the screen" }); process.exit(1); }
say({ width: 2400, height: 1600 });
setTimeout(() => say({ first: "2027-01-01T10:00:00.250Z", hostClock: true }), 100);
process.on("SIGINT", () => { require("fs").writeFileSync(file, "film"); say({ ended: "2027-01-01T10:00:09.000Z", pictures: 120, refused: 0 }); process.exit(0); });
setInterval(() => {}, 1000);
`;
const folder = mkdtempSync(join(tmpdir(), "recorder-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const program = join(folder, "recorder");
writeFileSync(program, STAND_IN);
chmodSync(program, 0o755);
const mac = { folder: join(folder, "recordings"), platform: "darwin", recorder: () => program };

test("a recording starts with the wall clock of its first picture, goes on, and ends with its file", async () => {
  const started = await start({ ...mac, name: "one", what: ["--window", "42"] });
  assert.deepEqual([started.firstFrame, started.width, started.height], ["2027-01-01T10:00:00.250Z", 2400, 1600]);
  await assert.rejects(start({ ...mac, name: "one", what: ["--window", "42"] }), /is there already/);
  await sleep(100);
  process.kill(started.pid, 0);
  const ended = await stop({ ...mac, name: "one" });
  assert.deepEqual([ended.ended, ended.pictures], ["2027-01-01T10:00:09.000Z", 120]);
  assert.ok(existsSync(ended.video));
  assert.equal(JSON.parse(readFileSync(filesOf(mac.folder, "one").about, "utf8")).ended, ended.ended);
  await assert.rejects(stop({ ...mac, name: "one" }), /has ended already/);
  await assert.rejects(stop({ ...mac, name: "two" }), /No recording has the name two/);
});

test("the cause of a recorder that stops is in the message, and a missing permission says where to give it", async () => {
  await assert.rejects(start({ ...mac, name: "three", what: ["--window", "7"] }), /there is no window 7 on the screen/);
  assert.deepEqual(windows(mac).map(({ window, app }) => [window, app]), [[42, "Browser"]]);
  process.env.STAND_IN = "permission";
  try {
    await assert.rejects(start({ ...mac, name: "four", what: ["--window", "42"] }), /Privacy & Security > Screen & System Audio Recording .*quit it, open it again/);
  } finally {
    delete process.env.STAND_IN;
  }
});

const laid = lay();
const bin = (args, env = {}) =>
  new Promise((done) => execFile(process.execPath, [join(laid, "bin/recording"), ...args], { env: { ...process.env, ...env } }, (error, _stdout, stderr) => done({ status: error?.code ?? 0, stderr })));

test("start never takes a whole screen by itself, and a wrong command is wrong usage", async () => {
  const wrong = [[], ["start", "x"], ["start", "x", "--window", "1", "--screen", "main"], ["start", "../x", "--window", "1"], ["cut", "X"], ["check"], ["film"]];
  const answers = await Promise.all(wrong.map((args) => bin(args)));
  assert.deepEqual(answers.map(({ status }) => status), wrong.map(() => 2));
  assert.match(answers[1].stderr, /say what to record: one of --window, --region and --screen/);
});

test("on another system the recording says that it works on a Mac", { skip: process.platform === "darwin" && "this is a Mac" }, async () => {
  for (const { status, stderr } of await Promise.all([["windows"], ["start", "x", "--window", "1"], ["stop", "x"]].map((args) => bin(args)))) {
    assert.equal(status, 1);
    assert.match(stderr, /works on a Mac, and this is linux\. The commands new, cut and check work here/);
  }
});

test("a recording needs no ffprobe, and no ffmpeg says what to install", async () => {
  const missing = join(laid, "absent");
  assert.match((await bin(["new", "x", "--from", "x.mov"], { FFMPEG: missing })).stderr, /The film needs ffmpeg.*brew install ffmpeg/);
  const { stderr } = await bin(["new", "x", "--from", "x.mov"], { FFPROBE: missing });
  assert.doesNotMatch(stderr, /ffprobe/);
});
