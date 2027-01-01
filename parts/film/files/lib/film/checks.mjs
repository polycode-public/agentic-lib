// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a film must be, from its files: each caption long enough to read, the times in order, and a file that a browser plays.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fromVtt } from "./captions.mjs";
import { probe } from "./encode.mjs";
import { readingTime } from "./pace.mjs";

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
// The times in a file are whole milliseconds.
const ROUNDING = 2;

/** The faults of the captions of a film that is `durationMs` long. `spoken` is the length of the voice of each caption. */
export function captionFaults(cues, durationMs, spoken = []) {
  return cues.flatMap(({ start, end, text }, index) => {
    const faults = [];
    const name = `caption ${index + 1}, "${text}",`;
    const needed = readingTime(text);
    if (end - start < needed - ROUNDING) faults.push(`${name} is up for ${seconds(end - start)}, and a person needs ${seconds(needed)} to read it`);
    if (end - start < (spoken[index] ?? 0) - ROUNDING) faults.push(`${name} ends before its voice, which takes ${seconds(spoken[index])}`);
    if (index > 0 && start < cues[index - 1].end - ROUNDING) faults.push(`${name} starts before the one before it ends`);
    if (end > durationMs + ROUNDING) faults.push(`${name} ends after the film`);
    return faults;
  });
}

export function chapterFaults(chapters, durationMs) {
  const faults = [];
  if (chapters[0]?.start !== 0) faults.push("the first chapter does not start with the film");
  for (const [index, { start, title }] of chapters.entries()) {
    if (index > 0 && start <= chapters[index - 1].start) faults.push(`the chapter "${title}" does not start after the one before it`);
    if (start >= durationMs) faults.push(`the chapter "${title}" starts after the film ends`);
  }
  return faults;
}

export function fileFaults(found, record) {
  const faults = [];
  const same = (what, is, must) => is !== must && faults.push(`the ${what} of the film is ${is}, and must be ${must}`);
  same("codec", found.codec, "h264");
  same("pixel format", found.pixels, "yuv420p");
  same("size", `${found.width}x${found.height}`, `${record.width}x${record.height}`);
  same("frame rate", found.fps, record.fps);
  same("sound", found.sound, record.voice);
  if (Math.abs(found.durationMs - record.durationMs) > 100) faults.push(`the film is ${seconds(found.durationMs)} long, and its record says ${seconds(record.durationMs)}`);
  return faults;
}

/** Reads the folder of a film. */
export function filmFaults(folder) {
  const name = folder.split(/[/\\]/).filter(Boolean).at(-1);
  const at = (file) => join(folder, file);
  if (!existsSync(at(`${name}.film.json`))) throw new Error(`${folder} has no ${name}.film.json, so it is no folder of a film`);
  const record = JSON.parse(readFileSync(at(`${name}.film.json`), "utf8"));
  const files = [record.video, record.captions, record.transcript, ...record.steps.map(({ still }) => still)];
  const missing = files.filter((file) => !existsSync(at(file)));
  if (missing.length > 0) return { record, faults: missing.map((file) => `${file} is missing`) };

  const cues = fromVtt(readFileSync(at(record.captions), "utf8"));
  const transcript = readFileSync(at(record.transcript), "utf8");
  return {
    record,
    faults: [
      ...captionFaults(cues, record.durationMs, record.steps.map(({ voiceMs }) => voiceMs)),
      ...(cues.length === record.steps.length ? [] : [`there are ${cues.length} captions for ${record.steps.length} steps`]),
      ...cues.filter(({ text }) => !transcript.includes(text)).map(({ text }) => `the transcript has no "${text}"`),
      ...chapterFaults(record.chapters, record.durationMs),
      ...fileFaults(probe(at(record.video)), record),
    ],
  };
}
