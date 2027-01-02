// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Makes a film from a recording and its edit list. Each frame of the film is counted here, so no tool changes the length of a span.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toTranscript, toVtt } from "../captions.mjs";
import { encodeFrames } from "../encode.mjs";
import { readEditList } from "./edit-list.mjs";
import { drawWords } from "./letters.mjs";
import { blur, box, put } from "./pixels.mjs";
import { clockText, masksOf, pictureAt, planOf, timeOf } from "./plan.mjs";
import { look, pictures } from "./raw.mjs";

export const FPS = 30;
const [WIDEST, TALLEST] = [1920, 1080];

const even = (number) => 2 * Math.round(number / 2);

/** The size of the film: that of the recording, and not above 1920x1080. */
export function filmSize({ width, height }) {
  const by = Math.min(1, WIDEST / width, TALLEST / height);
  return { width: even(width * by), height: even(height * by) };
}

/** What makes the film what it is. The list `looked` is no part of it, because a person writes it after the film. */
export const markOf = ({ looked: _, ...list }) => createHash("sha256").update(JSON.stringify(list)).digest("hex");

// The factor and the clock, in a corner. A signs picture has a cell for each sign, so the clock is a copy of cells.
function drawClock(picture, signs, corner, { real, speed }) {
  const words = [speed > 1 ? `${speed}×` : "", real >= 0 ? clockText(real) : ""].filter(Boolean);
  if (words.length === 0) return;
  const gap = even(signs.height / 2);
  const wide = (word) => [...word].reduce((sum, sign) => sum + signs.places[sign].width, 0);
  const width = words.reduce((sum, word) => sum + wide(word) + gap, gap);
  const [down, across] = corner.split("-");
  let x = across === "left" ? gap : picture.width - gap - width;
  const y = down === "top" ? gap : picture.height - gap - signs.height;
  // The colour behind the signs is that of the first pixel of their picture.
  const { data, width: row } = signs.picture;
  const light = row * signs.height;
  box(picture, [x, y, width, signs.height], [data[0], data[light], data[(light * 5) / 4]]);
  for (const word of words) {
    x += gap;
    for (const sign of word) {
      const place = signs.places[sign];
      put(picture, signs.picture, { x: place.x, y: 0, width: place.width, height: signs.height }, [x, y]);
      x += place.width;
    }
  }
}

// For each span, the picture of the recording that each frame shows.
function choose(parts, times) {
  let index = 0;
  return parts.map((part) => {
    if (part.kind === "card") return undefined;
    const shown = [];
    for (let frame = part.firstFrame; frame < part.endFrame; frame += 1) {
      index = pictureAt(times, timeOf(part, frame, FPS), index);
      shown.push(index);
    }
    return shown;
  });
}

// The pictures that the film needs, as ranges with no overlap: two spans can share the picture at their border.
function rangesOf(chosen) {
  const ranges = [];
  for (const shown of chosen.filter((indexes) => indexes?.length > 0)) {
    const [first, last] = [shown[0], shown.at(-1)];
    if (ranges.length > 0 && first <= ranges.at(-1)[1]) ranges.at(-1)[1] = Math.max(last, ranges.at(-1)[1]);
    else ranges.push([first, last]);
  }
  return ranges;
}

async function* framesOf({ file, raw, list, plan, words }) {
  const { width, height, times, durationMs } = raw;
  const chosen = choose(plan.parts, times);
  const source = pictures(file, rangesOf(chosen), raw);
  const cards = [...words.cards];
  let current = { index: -1 };
  try {
    for (const [number, part] of plan.parts.entries()) {
      if (part.kind === "card") {
        const { data } = cards.shift();
        for (let frame = part.firstFrame; frame < part.endFrame; frame += 1) yield data;
        continue;
      }
      for (const [more, index] of chosen[number].entries()) {
        while (current.index < index) ({ value: current } = await source.next());
        const at = timeOf(part, part.firstFrame + more, FPS);
        const frame = { width, height, data: Buffer.from(current.data) };
        for (const { region, as } of masksOf(list.masks, times[index], times[index + 1] ?? durationMs)) (as === "blur" ? blur : box)(frame, region);
        drawClock(frame, words.signs, list.clock, { real: at - list.mark, speed: part.speed });
        yield frame.data;
      }
    }
  } finally {
    await source.return();
  }
}

/** How far the length of the recording is from the time that passed while it was made, as a fault, or nothing. */
export function driftFault({ durationMs }, { firstFrame, ended } = {}) {
  if (!firstFrame || !ended) return [];
  const passed = Date.parse(ended) - Date.parse(firstFrame);
  return Math.abs(passed - durationMs) > Math.max(1000, passed / 100) ? [`the recording is ${(durationMs / 1000).toFixed(1)} s long, and ${(passed / 1000).toFixed(1)} s passed while it was made: its clock cannot be trusted`] : [];
}

function clear(folder, name) {
  if (!existsSync(folder)) return;
  if (readdirSync(folder).length > 0 && !existsSync(join(folder, `${name}.film.json`))) throw new Error(`${folder} holds something that is no film. Give another folder in --out.`);
  rmSync(folder, { recursive: true });
}

/** Makes the film in `<out>/<name>/`, and gives that folder. `capture` is what bin/recording wrote while it recorded. */
export async function cut({ name, edit, script, file, capture, out }) {
  const raw = look(file);
  const drift = driftFault(raw, capture);
  if (drift.length > 0) throw new Error(drift[0]);
  const list = readEditList(script, raw);
  const plan = planOf(list, FPS);
  const folder = join(out, name);
  clear(folder, name);
  mkdirSync(folder, { recursive: true });

  const words = await drawWords({ ...raw, cards: plan.parts.filter(({ kind }) => kind === "card") });
  const [video, captions, transcript] = [`${name}.mp4`, `${name}.vtt`, `${name}.transcript.md`];
  const size = filmSize(raw);
  const frames = framesOf({ file, raw, list, plan, words });
  await encodeFrames({ frames, count: plan.frames, from: raw, ...size, fps: FPS, title: list.title, file: join(folder, video) });

  writeFileSync(join(folder, captions), toVtt(plan.cues));
  const chapterAt = new Map(plan.chapters.map(({ start, title }) => [start, title]));
  const steps = transcriptSteps(plan, chapterAt);
  writeFileSync(join(folder, transcript), toTranscript({ title: list.title, description: list.description, steps }));
  const record = {
    name,
    ...{ title: list.title, description: list.description, video, captions, transcript },
    ...{ ...size, fps: FPS, frames: plan.frames, durationMs: Math.round(plan.durationMs), voice: false },
    ...{ recording: list.recording, edit, list: markOf(list), firstFrame: capture?.firstFrame ?? null },
    chapters: plan.chapters.map(({ start, title }) => ({ start: Math.round(start), title })),
    spans: plan.parts.filter(({ kind }) => kind === "span").map(({ from, to, speed, start, end, firstFrame, endFrame }) => ({ from, to, speed, start: Math.round(start), end: Math.round(end), frames: endFrame - firstFrame })),
    ...plan.totals,
  };
  writeFileSync(join(folder, `${name}.film.json`), `${JSON.stringify(record, null, 2)}\n`);
  return folder;
}

// Each caption under the chapter in which it starts.
function transcriptSteps({ cues }, chapterAt) {
  const starts = [...chapterAt.keys()].sort((a, b) => a - b);
  return cues.map(({ start, text }) => {
    const chapter = starts.length > 0 && starts[0] <= start ? chapterAt.get(starts.splice(0, starts.filter((at) => at <= start).length).at(-1)) : undefined;
    return { name: text, caption: text, ...(chapter && { chapter }) };
  });
}

export const readRecord = (folder, name) => JSON.parse(readFileSync(join(folder, `${name}.film.json`), "utf8"));
