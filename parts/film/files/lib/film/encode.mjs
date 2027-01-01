// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// ffmpeg: whether it is there, the film from its pictures, and what a file holds.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const HOW = "Install it: `brew install ffmpeg` on a Mac, `sudo apt-get install ffmpeg` on Debian and Ubuntu. Or give its path in FFMPEG and FFPROBE.";
const program = (name) => process.env[name.toUpperCase()] || name;

function run(name, args) {
  const { error, status, stdout, stderr } = spawnSync(program(name), args, { encoding: "utf8", maxBuffer: 2 ** 26 });
  if (error) throw new Error(`The film needs ${name}, and "${program(name)}" does not start (${error.code}). ${HOW}`);
  if (status !== 0) throw new Error(`${name} ended with ${status}: ${stderr.trim().split("\n").slice(-3).join("\n")}`);
  return stdout;
}

/** Throws, with what to do, when a tool is absent or cannot write H.264. */
export function checkTools() {
  const [version] = run("ffmpeg", ["-hide_banner", "-version"]).split("\n");
  if (!/\blibx264\b/.test(run("ffmpeg", ["-hide_banner", "-encoders"]))) throw new Error(`This ffmpeg cannot write H.264: it has no libx264 (${version}). ${HOW}`);
  run("ffprobe", ["-version"]);
  return version;
}

/** The index of the picture that each frame of the film shows: the last one that the page had drawn at the time of the frame. */
export function frames(times, start, durationMs, fps) {
  const chosen = [];
  let index = 0;
  for (let frame = 0; frame < Math.ceil((durationMs * fps) / 1000); frame += 1) {
    const at = start + (frame * 1000) / fps;
    while (index + 1 < times.length && times[index + 1] <= at) index += 1;
    chosen.push(index);
  }
  return chosen;
}

function* read(pictures, chosen) {
  let last;
  let data;
  for (const index of chosen) {
    if (index !== last) data = readFileSync(pictures[index].file);
    last = index;
    yield data;
  }
}

// Each clip starts at its own time. normalize=0, or the first clip is quiet and the last one is loud.
function soundOf(clips) {
  if (clips.length === 0) return ["-map", "0:v"];
  const late = clips.map(({ start }, index) => `[${index + 1}:a]adelay=${Math.round(start)}:all=1[a${index}]`);
  const mix = `${clips.map((_, index) => `[a${index}]`).join("")}amix=inputs=${clips.length}:normalize=0,apad[sound]`;
  return ["-filter_complex", [...late, mix].join(";"), "-map", "0:v", "-map", "[sound]", "-c:a", "aac", "-b:a", "128k"];
}

/**
 * Writes the film. It is H.264 with a fixed frame rate and its index first, so that a page can play it while it loads.
 * @param {{pictures: {file: string, at: number}[], start: number, durationMs: number, fps: number, width: number, height: number, clips?: {file: string, start: number}[], title: string, file: string}} film
 */
export async function encode({ pictures, start, durationMs, fps, width, height, clips = [], title, file }) {
  if (pictures.length === 0) throw new Error("The browser sent no picture of the page.");
  const chosen = frames(pictures.map(({ at }) => at), start, durationMs, fps);
  const args = [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "pipe:0"],
    ...clips.flatMap((clip) => ["-i", clip.file]),
    ...soundOf(clips),
    // A picture is JPEG, with its own range and matrix of colours. A player expects those of bt709.
    ...["-vf", `scale=${width}:${height}:flags=lanczos:in_range=full:out_range=tv:out_color_matrix=bt709,setsar=1,format=yuv420p`],
    ...["-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-tune", "animation", "-crf", "20", "-g", String(fps * 2)],
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"],
    ...["-metadata", `title=${title}`, "-t", (chosen.length / fps).toFixed(3), "-movflags", "+faststart", file],
  ];
  const ffmpeg = spawn(program("ffmpeg"), args, { stdio: ["pipe", "ignore", "pipe"] });
  let said = "";
  ffmpeg.stderr.on("data", (data) => (said += data));
  const ended = new Promise((done, failed) => ffmpeg.on("error", failed).on("close", done));
  // When ffmpeg stops early the pipe breaks. What ffmpeg says is the cause, and not the pipe.
  const sent = pipeline(Readable.from(read(pictures, chosen)), ffmpeg.stdin).catch((error) => error);
  const [status, broken] = await Promise.all([ended, sent]);
  if (status !== 0 || broken) throw new Error(`ffmpeg did not write the film (${status}): ${said.trim() || broken?.message}`);
}

/** What a film or a sound holds. */
export function probe(file) {
  const { streams, format } = JSON.parse(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file]));
  const video = streams.find(({ codec_type: type }) => type === "video");
  const [count, seconds] = (video?.r_frame_rate ?? "0/1").split("/").map(Number);
  return {
    durationMs: Math.round(Number(format.duration) * 1000),
    codec: video?.codec_name,
    pixels: video?.pix_fmt,
    width: video?.width,
    height: video?.height,
    fps: count / seconds,
    sound: streams.some(({ codec_type: type }) => type === "audio"),
  };
}
