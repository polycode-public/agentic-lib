// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Reads a recording and a film with ffmpeg alone: what it holds, the time of each picture, and the pictures themselves.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { program, said } from "../encode.mjs";
import { sizeOf } from "./pixels.mjs";

// A plane of colour has half the width and the height, so a picture has even numbers of both.
const EVEN = "crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0";
// Each picture comes out once, at its own time. ffmpeg would else repeat and drop pictures to get a fixed rate, and would round
// the times to that rate.
const AS_IT_IS = ["-map", "0:v:0", "-fps_mode", "passthrough", "-enc_time_base", "1:1000000"];

// The lines of ffmpeg's framecrc: "stream, dts, pts, duration, size, checksum".
function readTimes(text) {
  const [, width, height] = /^#dimensions 0: (\d+)x(\d+)$/m.exec(text) ?? [];
  const rows = text.split("\n").filter((line) => /^0,/.test(line)).map((line) => line.split(",").map(Number));
  return { width: Number(width), height: Number(height), rows: rows.map(([, , pts, duration]) => ({ at: pts / 1000, durationMs: duration / 1000 })) };
}

/**
 * What a file holds, and the time of each picture in milliseconds since the first one. It decodes the whole file, because the
 * times of the packets can differ from those of the pictures.
 */
export function look(file) {
  if (!existsSync(file)) throw new Error(`There is no ${file}`);
  const { stderr: about } = said("ffmpeg", ["-hide_banner", "-i", file], { mayFail: true });
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(about) ?? [];
  const video = /Stream #0:\d+.*?: Video: (\w+).*?, (\w+)(?:\([^)]*\))?, \d+x\d+.*$/m.exec(about);
  if (!video || hours === undefined) throw new Error(`${file} holds no video that ffmpeg can read`);
  const { width, height } = readTimes(said("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", file, "-vf", EVEN, "-frames:v", "1", ...AS_IT_IS, "-f", "framecrc", "-"]).stdout);
  const { rows } = readTimes(said("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", file, "-vf", "scale=16:16:flags=fast_bilinear", ...AS_IT_IS, "-f", "framecrc", "-"]).stdout);
  if (rows.length === 0) throw new Error(`${file} holds no picture`);
  const times = rows.map(({ at }) => at - rows[0].at);
  const last = times.at(-1) + rows.at(-1).durationMs;
  return {
    // The last picture of a recording stays until the recording ends. The file says when, in hundredths of a second.
    durationMs: Math.max(last, (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000),
    times,
    width,
    height,
    codec: video[1],
    pixels: video[2],
    fps: Number(/([\d.]+) fps/.exec(video[0])?.[1]),
    sound: /Stream #0:\d+.*?: Audio:/.test(about),
  };
}

/** Gives { index, data } for each picture of the ranges, which are [first, last] in order. */
export async function* pictures(file, ranges, { width, height }) {
  const wanted = ranges.map(([first, last]) => `between(n,${first},${last})`).join("+");
  const filter = `select='${wanted}',${EVEN},scale=out_range=tv:out_color_matrix=bt709,format=yuv420p`;
  const ffmpeg = spawn(program("ffmpeg"), ["-hide_banner", "-loglevel", "error", "-i", file, "-vf", filter, ...AS_IT_IS, "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  let complaint = "";
  ffmpeg.stderr.on("data", (data) => (complaint += data));
  const ended = new Promise((done) => ffmpeg.on("error", done).on("close", done));
  const indexes = ranges.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, more) => first + more));
  let count = 0;
  let data = Buffer.allocUnsafe(sizeOf(width, height));
  let filled = 0;
  try {
    for await (const chunk of ffmpeg.stdout) {
      for (let used = 0; used < chunk.length; ) {
        const copied = chunk.copy(data, filled, used);
        used += copied;
        filled += copied;
        if (filled < data.length) continue;
        yield { index: indexes[count], data };
        count += 1;
        filled = 0;
        data = Buffer.allocUnsafe(data.length);
      }
    }
    const status = await ended;
    if (status !== 0 || count !== indexes.length) throw new Error(`ffmpeg gave ${count} of ${indexes.length} pictures of ${file} (${status}): ${complaint.trim()}`);
  } finally {
    ffmpeg.kill();
  }
}
