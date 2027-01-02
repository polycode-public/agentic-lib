// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What bin/film says when a tool or an argument is wrong, and how it chooses the pictures, with no browser.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { frames } from "../files/lib/film/encode.mjs";
import { lay } from "./world.mjs";

const folder = lay();
const run = (args, env = {}) => spawnSync(process.execPath, [join(folder, "bin/film"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });

test("with no ffmpeg, the message says how to get it", () => {
  const { status, stderr } = run(["tools"], { FFMPEG: join(folder, "absent") });
  assert.equal(status, 1);
  assert.match(stderr, /The film needs ffmpeg, .* does not start \(ENOENT\)\. Install it: `brew install ffmpeg` on a Mac, `sudo apt-get install ffmpeg`/);
});

test("an ffmpeg with no H.264 is refused before the film starts", () => {
  const stub = join(folder, "ffmpeg-stub");
  writeFileSync(stub, "#!/bin/sh\necho 'ffmpeg version 0-stub'\n");
  chmodSync(stub, 0o755);
  const { status, stderr } = run(["make", "contact"], { FFMPEG: stub, FFPROBE: stub });
  assert.equal(status, 1);
  assert.match(stderr, /it has no libx264 \(ffmpeg version 0-stub\)/);
});

for (const [what, args] of [
  ["no command", []],
  ["a name that is a path", ["make", "../x"]],
  ["the settings as a film", ["make", "settings"]],
  ["an address that is no web address", ["make", "contact", "--base-url", "file:///etc/passwd"]],
  ["an address with a password", ["make", "contact", "--base-url", "https://a:b@example.org/"]],
  ["a commit that is none", ["make", "contact", "--commit", "main; ls"]],
]) {
  test(`${what} is wrong usage`, () => assert.equal(run(args).status, 2));
}

test("a folder that holds no film is not checked as one", () => {
  mkdirSync(join(folder, "other"));
  assert.match(run(["check", join(folder, "other")]).stderr, /no folder of a film/);
});

test("each frame shows the last picture that the page had drawn, and a page that stands still keeps its picture", () => {
  assert.deepEqual(frames([900, 1000, 1010, 1200], 1000, 400, 10), [1, 2, 3, 3]);
  assert.deepEqual(frames([2000], 1000, 200, 10), [0, 0]);
});
