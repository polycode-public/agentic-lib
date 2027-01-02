// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What each frame of the film shows, from the edit list. The functions count, and read no file.
//
// The length of an entry and the frames of it come from the edit list alone. The start of an entry is the exact sum of those
// before it, and only a frame number is rounded. So the film is never more than half a frame from the sum of its spans.

import { captionLines } from "../captions.mjs";
import { chaptersOf } from "../chapters.mjs";
import { readingTime } from "../pace.mjs";

const CARD = 3000;

/** "1:02:03.4": the whole tenths that have passed. */
export function clockText(ms) {
  const tenths = Math.floor(ms / 100);
  const pad = (number) => String(number).padStart(2, "0");
  const [hours, minutes, seconds] = [Math.floor(tenths / 36000), Math.floor(tenths / 600) % 60, Math.floor(tenths / 10) % 60];
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds)}.${tenths % 10}`;
}

/** "1:02:03", to the nearest second. */
export const totalText = (ms) => clockText(Math.round(ms / 1000) * 1000).slice(0, -2);

/** The real time from the mark to the end of the last entry, and the part of it in which a person was at work. */
export function totalsOf({ film, mark }) {
  const parts = film.filter(({ kind }) => kind !== "card").map(({ from, to, person }) => ({ from: Math.max(from, mark), to: Math.max(to, mark), person }));
  const sum = (some) => some.reduce((ms, { from, to }) => ms + to - from, 0);
  return { realMs: sum(parts), personMs: sum(parts.filter(({ person }) => person)) };
}

const cardText = ({ title, text }) => [title, text].filter(Boolean).join(". ").replace(/([.!?])\. /g, "$1 ");

/**
 * The film: its parts with their times and frames, its captions and its chapters. The last part is the card of the totals.
 * @returns {{parts: object[], frames: number, durationMs: number, cues: object[], chapters: object[], totals: object}}
 */
export function planOf(list, fps) {
  const totals = totalsOf(list);
  const total = { kind: "card", total: true, title: `Real time ${totalText(totals.realMs)}`, text: `A person's time ${totalText(totals.personMs)}` };
  let start = 0;
  const parts = [...list.film, total]
    .filter(({ kind }) => kind !== "cut")
    .map((entry) => {
      const durationMs = entry.kind === "span" ? (entry.to - entry.from) / entry.speed : (entry.durationMs ?? Math.max(CARD, readingTime(cardText(entry))));
      const part = { ...entry, start, end: start + durationMs, firstFrame: Math.round((start * fps) / 1000) };
      start += durationMs;
      return { ...part, endFrame: Math.round((start * fps) / 1000) };
    });
  const frames = parts.at(-1).endFrame;
  // An mp4 holds whole frames, and the film is as long as they are.
  const durationMs = (frames * 1000) / fps;
  return { parts, frames, durationMs, cues: cuesOf(list, parts, durationMs), chapters: chaptersOf(parts), totals };
}

function cuesOf({ captions }, parts, durationMs) {
  const spoken = captions.map(({ at, text }) => {
    const { start, from, speed } = parts.find(({ kind, from, to }) => kind === "span" && at >= from && at < to);
    return { start: start + (at - from) / speed, text };
  });
  const cards = parts.filter(({ kind }) => kind === "card").map((card) => ({ start: card.start, end: card.end, text: cardText(card) }));
  const all = [...spoken, ...cards].sort((a, b) => a.start - b.start);
  for (const { text } of all) {
    try {
      captionLines(text);
    } catch (error) {
      throw new Error(`The caption "${text}" ${error.message}`);
    }
  }
  return all.map(({ start, end, text }, index) => ({ start, end: Math.min(end ?? start + readingTime(text) * 1.5, all[index + 1]?.start ?? Infinity, durationMs), text }));
}

/** The time of the recording that a frame of a span shows. */
export function timeOf({ from, to, start, speed }, frame, fps) {
  const at = from + ((frame * 1000) / fps - start) * speed;
  return Math.min(Math.max(at, from), to);
}

/** The index of the last picture that was on the screen at `at`. `times` is in order, and `index` is where to start. */
export function pictureAt(times, at, index = 0) {
  let found = index;
  while (found + 1 < times.length && times[found + 1] <= at) found += 1;
  return found;
}

/**
 * The masks for a picture that was on the screen from `shown` until `gone`. A picture stays until the next one comes, so a mask
 * counts for each picture that was on the screen in its span, also when that picture came before the mask starts.
 */
export const masksOf = (masks, shown, gone) => masks.filter(({ from, to }) => from < gone && to > shown);
