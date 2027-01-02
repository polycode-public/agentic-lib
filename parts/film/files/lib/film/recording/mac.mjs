// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Starts and ends the recording on a Mac. recorder.swift does the work, and the Mac compiles it the first time.
//
// Three tools can record a screen on a Mac. Their documentation says:
// - `screencapture -v` names no time of its first picture, and no command that ends it.
// - ffmpeg's avfoundation names a device alone, and no window or region. So each picture of the whole screen goes through it.
// - ScreenCaptureKit takes one window or one rectangle, and gives each picture with its time. So this uses it.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const SOURCE = new URL("recorder.swift", import.meta.url);
const PERMISSION = `macOS has not let this application record the screen. Open System Settings > Privacy & Security > Screen & System Audio Recording (Screen Recording before macOS 15). Turn on the application that runs this terminal, quit it, open it again, and start once more.`;

export const filesOf = (folder, name) => ({ video: join(folder, `${name}.mov`), about: join(folder, `${name}.recording.json`), log: join(folder, `${name}.log`) });

function needMac(platform) {
  if (platform !== "darwin") throw new Error(`The recording of a screen works on a Mac, and this is ${platform}. The commands new, cut and check work here.`);
}

/** The program that records, compiled when the source is new. */
export function buildRecorder(folder) {
  const source = readFileSync(SOURCE);
  const program = join(folder, `recorder-${createHash("sha256").update(source).digest("hex").slice(0, 12)}`);
  if (existsSync(program)) return program;
  mkdirSync(folder, { recursive: true });
  const { error, status, stderr } = spawnSync("xcrun", ["swiftc", "-O", "-parse-as-library", SOURCE.pathname, "-o", `${program}.new`], { encoding: "utf8" });
  if (error || status !== 0) throw new Error(`The recorder does not compile. It needs the command line tools of Xcode: xcode-select --install\n${error?.message ?? stderr.trim()}`);
  renameSync(`${program}.new`, program);
  return program;
}

const lines = (text) => text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
const refusal = ({ error }) => new Error(error === "permission" ? PERMISSION : `The recorder stopped: ${error}`);

export function windows({ platform = process.platform, recorder }) {
  needMac(platform);
  const found = lines(spawnSync(recorder(), ["list"], { encoding: "utf8" }).stdout);
  const fault = found.find(({ error }) => error);
  if (fault) throw refusal(fault);
  return found;
}

// A complete line of the log for which `test` holds. A line that is half written waits for its end.
async function waitFor(log, test, seconds, alive) {
  for (const end = Date.now() + seconds * 1000; ; ) {
    const ended = !alive();
    const text = readFileSync(log, "utf8");
    const events = lines(text.slice(0, text.lastIndexOf("\n") + 1));
    const found = events.find(test);
    if (found) return { found, events };
    const fault = events.find(({ error }) => error);
    if (fault) throw refusal(fault);
    if (ended) throw new Error(`The recorder ended and said nothing. Its output is ${log}`);
    if (Date.now() > end) return { events };
    await sleep(50);
  }
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Starts a recording that goes on after this program ends.
 * @param {{folder: string, name: string, what: string[], recorder: () => string, platform?: string}} options `what` is such as ["--window", "42"]
 */
export async function start({ folder, name, what, recorder, platform = process.platform }) {
  needMac(platform);
  const { video, about, log } = filesOf(folder, name);
  if (existsSync(video) || existsSync(about)) throw new Error(`${video} is there already. Give another name, or delete it and ${about}`);
  const program = recorder();
  mkdirSync(folder, { recursive: true });
  const output = openSync(log, "w");
  const child = spawn(program, ["record", "--out", video, ...what], { detached: true, stdio: ["ignore", output, output] });
  closeSync(output);
  let ended = false;
  child.on("exit", () => (ended = true));
  child.on("error", () => (ended = true));
  const { found, events } = await waitFor(log, ({ first }) => first, 15, () => !ended);
  if (!found) {
    child.kill("SIGINT");
    throw new Error("The recorder started, and macOS sent no picture in 15 seconds");
  }
  const size = events.find(({ width }) => width);
  const record = { pid: child.pid, program, what, firstFrame: found.first, ...(found.hostClock === false && { approximate: true }), width: size?.width, height: size?.height };
  writeFileSync(about, `${JSON.stringify(record, null, 2)}\n`);
  child.unref();
  return record;
}

/** Ends a recording, and gives what it holds. */
export async function stop({ folder, name, platform = process.platform }) {
  needMac(platform);
  const { video, about, log } = filesOf(folder, name);
  if (!existsSync(about)) throw new Error(`No recording has the name ${name}`);
  const record = JSON.parse(readFileSync(about, "utf8"));
  if (record.ended) throw new Error(`The recording ${name} has ended already, at ${record.ended}`);
  // A recorder that stopped by itself left its number, and another program can have it now.
  const { stdout } = spawnSync("ps", ["-p", String(record.pid), "-o", "command="], { encoding: "utf8" });
  if (stdout.includes(record.program)) process.kill(record.pid, "SIGINT");
  const { found } = await waitFor(log, ({ ended }) => ended, 60, () => isAlive(record.pid));
  if (!found) throw new Error(`The recorder ${record.pid} has not ended after 60 seconds. Its output is ${log}`);
  const done = { ...record, ended: found.ended, pictures: found.pictures, refused: found.refused };
  writeFileSync(about, `${JSON.stringify(done, null, 2)}\n`);
  return { ...done, video };
}
