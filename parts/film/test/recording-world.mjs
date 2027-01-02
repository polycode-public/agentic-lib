// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Recordings that ffmpeg makes, and the eyes of the tests: what a frame shows of the recording's own time, and what its clock says.

import "../../../kit/test/kit/own-env.mjs";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { lay } from "./world.mjs";

export const RATE = 30;
const BITS = 15;
const SIDE = 32;
const CODE_Y = 40;

function ffmpeg(args, options = {}) {
  const { status, stdout, stderr } = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args], { maxBuffer: 2 ** 29, ...options });
  if (status !== 0) throw new Error(String(stderr));
  return stdout;
}

// Which pictures a screen sends: some parts at 30 in a second, some at 7.5, and some at 2.7. So the rate is not constant.
const UNEVEN = "not(mod(n,4))*lt(mod(t,20),8)+between(mod(t,20),8,12)+not(mod(n,11))*gte(mod(t,20),12)";

/**
 * Makes a recording whose pictures each hold their own number as a row of 15 squares, white for 1. The number divided by 30 is the
 * time of the picture in seconds. `select` chooses the pictures. `secret` is a region of fine stripes.
 */
export function recording(file, { seconds, width = 640, height = 360, select = UNEVEN, secret }) {
  mkdirSync(dirname(file), { recursive: true });
  const squares = Array.from({ length: BITS }, (_, bit) => `drawbox=x=${bit * SIDE}:y=${CODE_Y}:w=${SIDE}:h=${SIDE}:color=white:t=fill:enable='mod(floor(n/${2 ** bit}),2)'`);
  const stripes = secret ? [`geq=lum='if(between(X,${secret[0]},${secret[0] + secret[2] - 1})*between(Y,${secret[1]},${secret[1] + secret[3] - 1}),if(mod(floor(X/4),2),235,16),lum(X,Y))':cb=128:cr=128`] : [];
  const filter = [...stripes, ...squares, `select='${select}'`].join(",");
  ffmpeg(["-y", "-f", "lavfi", "-i", `color=c=black:size=${width}x${height}:rate=${RATE}:duration=${seconds}`, "-vf", filter, "-fps_mode", "passthrough", "-enc_time_base", "1:90000", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", file]);
  return file;
}

/** The pictures of a film with these numbers, in yuv420p. */
export function framesOf(file, numbers, { width, height }) {
  const wanted = numbers.map((number) => `eq(n,${number})`).join("+");
  const data = ffmpeg(["-i", file, "-vf", `select='${wanted}',format=yuv420p`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"]);
  const size = (width * height * 3) / 2;
  return numbers.map((_, index) => ({ width, height, data: data.subarray(index * size, (index + 1) * size) }));
}

export const light = ({ width, data }, x, y) => data[y * width + x];

/** The time of the recording that a frame shows, in milliseconds. */
export function counterOf(frame) {
  let number = 0;
  for (let bit = 0; bit < BITS; bit += 1) if (light(frame, bit * SIDE + SIDE / 2, CODE_Y + SIDE / 2) > 128) number += 2 ** bit;
  return (number * 1000) / RATE;
}

// The mean difference of the light of a sign and of a place in the frame.
function difference(frame, signs, place, left, top) {
  let sum = 0;
  for (let y = 0; y < signs.height; y += 1) for (let x = 0; x < place.width; x += 1) sum += Math.abs(light(frame, left + x, top + y) - light(signs.picture, place.x + x, y));
  return sum / (signs.height * place.width);
}

/** What the clock in the corner at the bottom right says, read from the light of the frame: "8×" and "3:07.4", from the right. */
export function clockOf(frame, signs) {
  const gap = 2 * Math.ceil(signs.height / 4);
  const top = frame.height - gap - signs.height;
  const words = [];
  for (let right = frame.width - 2 * gap; words.length < 2; right -= gap) {
    let word = "";
    for (;;) {
      const [best] = Object.entries(signs.places)
        .map(([sign, place]) => ({ sign, width: place.width, off: right - place.width < 0 ? 255 : difference(frame, signs, place, right - place.width, top) }))
        .sort((a, b) => a.off - b.off);
      if (best.off > 8) break;
      word = best.sign + word;
      right -= best.width;
    }
    if (word === "") break;
    words.unshift(word);
  }
  return words;
}

export function fromClock(text) {
  return text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;
}

/** A repository with the part, a recording and its edit list. */
export function layRecording(name, list, options) {
  const folder = lay();
  const file = `target/recordings/${name}.mov`;
  if (options) recording(join(folder, file), options);
  const edit = { title: "A test", description: "A person tests it.", recording: file, ...list };
  const write = (changed = {}) => {
    mkdirSync(join(folder, "recordings"), { recursive: true });
    writeFileSync(join(folder, `recordings/${name}.js`), `export default ${JSON.stringify({ ...edit, ...changed }, null, 2)};\n`);
  };
  write();
  return { folder, write, film: join(folder, "target/film", name) };
}

export const bin = (folder, ...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, "bin/recording"), ...args], { cwd: folder, encoding: "utf8" });
  return { status, output: stdout + stderr };
};
