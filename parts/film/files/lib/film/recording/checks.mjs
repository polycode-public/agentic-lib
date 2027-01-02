// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a film of a recording must be before a person publishes it. The faults of the file and its words are those of each film.

import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fromVtt } from "../captions.mjs";
import { captionFaults, chapterFaults, fileFaults } from "../checks.mjs";
import { markOf, readRecord } from "./cut.mjs";
import { readEditList, toTime } from "./edit-list.mjs";
import { look } from "./raw.mjs";

const unique = (numbers) => [...new Set(numbers)].sort((a, b) => a - b);

// The first part of the area that no region covers, as [x, y, width, height].
function uncovered(regions, [width, height]) {
  const xs = unique([0, width, ...regions.flatMap(([x, , wide]) => [x, x + wide])]);
  const ys = unique([0, height, ...regions.flatMap(([, y, , tall]) => [y, y + tall])]);
  for (const [row, y] of ys.slice(0, -1).entries()) {
    for (const [column, x] of xs.slice(0, -1).entries()) {
      const covered = regions.some(([left, top, wide, tall]) => left <= x && x < left + wide && top <= y && y < top + tall);
      if (!covered) return [x, y, xs[column + 1] - x, ys[row + 1] - y];
    }
  }
  return undefined;
}

/**
 * Each part of the film that has a region at which nobody looked. A mask counts as looked at, because nothing of the recording is
 * in it. @returns {{from: number, to: number, region: number[]}[]} with the times of the recording
 */
export function unseen({ film, masks, looked }, { width, height }) {
  const seen = [...looked, ...masks];
  return film
    .filter(({ kind }) => kind === "span")
    .flatMap(({ from, to }) => {
      const edges = unique([from, to, ...seen.flatMap((entry) => [entry.from, entry.to]).filter((at) => at > from && at < to)]);
      const parts = [];
      for (const [index, start] of edges.slice(0, -1).entries()) {
        const end = edges[index + 1];
        const region = uncovered(seen.filter((entry) => entry.from <= start && entry.to >= end).map((entry) => entry.region), [width, height]);
        if (!region) continue;
        const last = parts.at(-1);
        if (last?.to === start && String(last.region) === String(region)) last.to = end;
        else parts.push({ from: start, to: end, region });
      }
      return parts;
    });
}

/** The faults of the frames: a film with a frame that is missing has the right length, and shows one picture too long. */
export function frameFaults({ times }, { frames, fps }) {
  if (times.length !== frames) return [`the film has ${times.length} frames, and its spans need ${frames}`];
  const late = times.findIndex((at, frame) => Math.abs(at - (frame * 1000) / fps) > 2);
  return late < 0 ? [] : [`frame ${late} of the film is at ${toTime(times[late])}, and must be at ${toTime((late * 1000) / fps)}`];
}

/** The faults of a folder that `cut` wrote. `load` gives the edit list of a path, and `recordingOf` the file of its recording. */
export async function recordingFaults(folder, { load, recordingOf }) {
  const name = basename(folder);
  if (!existsSync(join(folder, `${name}.film.json`))) throw new Error(`${folder} has no ${name}.film.json, so it is no folder of a film`);
  const record = readRecord(folder, name);
  if (!record.edit) throw new Error(`${folder} is a film of a journey. Use bin/film check`);
  const missing = [record.video, record.captions, record.transcript].filter((file) => !existsSync(join(folder, file)));
  if (missing.length > 0) return { record, faults: missing.map((file) => `${file} is missing`) };

  const found = look(join(folder, record.video));
  const script = await load(record.edit);
  const raw = look(recordingOf(script));
  const list = readEditList(script, raw);
  const cues = fromVtt(readFileSync(join(folder, record.captions), "utf8"));
  const region = ([x, y, width, height]) => `[${x}, ${y}, ${width}, ${height}]`;
  return {
    record,
    faults: [
      ...(markOf(list) === record.list ? [] : [`${record.edit} has changed since the film was made: run bin/recording cut ${name}`]),
      ...captionFaults(cues, record.durationMs),
      ...(record.chapters.length === 0 ? [] : chapterFaults(record.chapters, record.durationMs)),
      ...fileFaults(found, record),
      ...frameFaults(found, record),
      ...unseen(list, raw).map(({ from, to, region: where }) => `nobody looked at ${region(where)} from ${toTime(from)} to ${toTime(to)}: look, then write a line in looked`),
    ],
  };
}
