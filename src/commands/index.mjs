// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { applyWrites, readState } from "../disk.mjs";
import { isTracked } from "../git.mjs";
import { INDEX_FILE, isIndex, takeInventory } from "../inventory.mjs";
import { DRY_RUN, readOptions } from "../options.mjs";
import { Refusal } from "../refusal.mjs";

export const help = [
  ["index", `Write ${INDEX_FILE}: the skills, programs, hooks, workflows and npm scripts that the repository has`],
  ["index --check", "End with 1 when that file is there and behind, or when a thing has no description"],
];

// The index that is there. It stops at a file that this command did not write.
function readIndex(target) {
  const disk = readState(target, INDEX_FILE);
  if (disk.blocked) throw new Refusal(`${INDEX_FILE}: ${disk.blocked}`);
  if (disk.bytes && !isIndex(disk.bytes.toString("utf8")))
    throw new Refusal(`${INDEX_FILE} is yours: this command did not write it. Move it, then run the command again.`);
  return disk;
}

export function run(args) {
  const { target, dryRun, check } = readOptions(args, { ...DRY_RUN, check: { type: "boolean" } });
  const { text, count, silent } = takeInventory(target);
  const disk = readIndex(target);
  const behind = disk.bytes?.toString("utf8") !== text;
  if (isTracked(target, INDEX_FILE))
    console.log(`${INDEX_FILE}: git holds it, so two branches conflict in it. Run git rm --cached ${INDEX_FILE}`);
  for (const path of silent) console.log(`${path}: it does not say what it does. Write that in its first comment`);
  if (check) {
    // A clone and a CI run do not have the file, because git does not hold it.
    const isOld = behind && !disk.absent;
    if (isOld) console.log(`${INDEX_FILE}: it is behind. Run agentic-lib index`);
    if (isOld || silent.length > 0) return 1;
  } else if (behind) {
    if (!dryRun) applyWrites(target, [{ path: INDEX_FILE, bytes: Buffer.from(text) }]);
    console.log(`${dryRun ? "would write" : "write"} ${INDEX_FILE}`);
  }
  console.log(`${INDEX_FILE}: ${count} things, ${silent.length} with no description.`);
}
