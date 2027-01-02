// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The voice, which is off until `--voice` asks for it. films/settings.js gives the command that makes it: a service or a
// program on the machine. So this part needs no package and no account of its own.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { probe } from "./encode.mjs";

/** Makes a sound of each caption before the film starts, because a service that is slow would hold the film. */
export function speak(captions, command, folder) {
  if (!Array.isArray(command) || !command.some((word) => word.includes("{text}")) || !command.some((word) => word.includes("{file}"))) {
    throw new Error('films/settings.js gives no voice: set `voice` to a list with the command, with "{text}" and "{file}" in it.');
  }
  return captions.map((caption, index) => {
    const file = join(folder, `voice-${index + 1}.mp3`);
    // No shell reads the words of the caption.
    const [name, ...args] = command.map((word) => word.replaceAll("{text}", () => caption).replaceAll("{file}", () => file));
    const { error, status, stderr } = spawnSync(name, args, { encoding: "utf8" });
    if (error || status !== 0 || !existsSync(file)) throw new Error(`The voice made no sound of "${caption}": ${error?.message ?? (stderr.trim() || `${name} ended with ${status}`)}`);
    return { file, durationMs: probe(file).durationMs };
  });
}
