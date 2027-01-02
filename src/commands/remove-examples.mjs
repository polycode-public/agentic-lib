// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

import { applyWrites, readState } from "../disk.mjs";
import { DRY_RUN, readOptions } from "../options.mjs";
import { requireCurrentPin } from "../pin.mjs";
import { readPart } from "../sets.mjs";

export const help = [["remove-examples", "Take away the example files of the parts, but for those that you changed"]];

// The pin keeps the paths. So `update` does not lay an example again, and `check` does not miss it.
export function run(args) {
  const { target, dryRun } = readOptions(args, DRY_RUN);
  const pin = requireCurrentPin(target);
  const examples = pin.parts.flatMap((name) => readPart(name).examples).filter((path) => pin.files[path]);
  const there = examples.map((path) => ({ path, disk: readState(target, path) })).filter(({ disk }) => !disk.absent);
  const isAsLaid = ({ path, disk }) => disk.sha256 === pin.files[path].sha256;
  const writes = there.filter(isAsLaid).map(({ path }) => ({ path, action: "delete" }));
  const kept = there.filter((example) => !isAsLaid(example));
  if (!dryRun) applyWrites(target, writes);
  for (const { path } of writes) console.log(`${dryRun ? "would " : ""}delete ${path}`);
  for (const { path, disk } of kept) console.log(`${path}: ${disk.blocked ?? "you changed it"}, so it stays`);
  console.log(`Examples: ${writes.length} ${dryRun ? "to remove" : "removed"}, ${kept.length} left.`);
}
