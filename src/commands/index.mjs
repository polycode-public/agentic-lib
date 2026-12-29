// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { applyWrites, readState } from "../disk.mjs";
import { INDEX_FILE, takeInventory } from "../inventory.mjs";
import { DRY_RUN, readOptions } from "../options.mjs";
import { Refusal } from "../refusal.mjs";

export const help = [
  ["index", `Write ${INDEX_FILE}: the skills, programs, hooks, workflows and npm scripts that the repository has`],
  ["index --check", "End with 1 when that file is behind, or when a thing in it has no description"],
];

export function run(args) {
  const { target, dryRun, check } = readOptions(args, { ...DRY_RUN, check: { type: "boolean" } });
  const { text, count, silent } = takeInventory(target);
  const disk = readState(target, INDEX_FILE);
  if (disk.blocked) throw new Refusal(`${INDEX_FILE}: ${disk.blocked}`);
  const behind = disk.bytes?.toString("utf8") !== text;
  for (const path of silent) console.log(`${path}: it does not say what it does. Write that in its first comment`);
  if (check) {
    if (behind) console.log(`${INDEX_FILE}: it is ${disk.absent ? "missing" : "behind"}. Run agentic-lib index`);
    if (behind || silent.length > 0) return 1;
  } else if (behind) {
    if (!dryRun) applyWrites(target, [{ path: INDEX_FILE, bytes: Buffer.from(text) }]);
    console.log(`${dryRun ? "would write" : "write"} ${INDEX_FILE}`);
  }
  console.log(`${INDEX_FILE}: ${count} things, ${silent.length} with no description.`);
}
