// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { DRY_RUN, readOptions } from "../options.mjs";
import { neededBy } from "../parts.mjs";
import { PIN_FILE, readPin, requireCurrentPin } from "../pin.mjs";
import { Refusal } from "../refusal.mjs";

export const help = [["remove <part>...", "Take a part away: its files, its merged values, and nothing of yours"]];

export function run(args) {
  const { target, dryRun, names } = readOptions(args, DRY_RUN, "the name of a part, or more");
  if (names.includes("engine") && !readPin(target)) {
    throw new Refusal(
      `${PIN_FILE} is missing, so nothing records what "add engine" laid here and what was yours. Take its files away with git.`,
    );
  }
  const pin = requireCurrentPin(target);
  const absent = names.filter((name) => !pin.parts.includes(name));
  if (absent.length > 0)
    throw new Refusal(`Not added here: ${absent.join(", ")}. The parts here are: ${pin.parts.join(", ") || "none"}.`);
  const parts = pin.parts.filter((name) => !names.includes(name));
  const needed = names.flatMap((name) =>
    neededBy(name, parts).map((other) => `${other} requires ${name}. Remove ${other} too, or keep ${name}`),
  );
  if (needed.length > 0) throw new Refusal("Nothing is written: another part needs it.", needed);
  printChange(change({ target, pin, parts, dryRun }), { dryRun });
  // A part that came only because one of these required it stays, because the pin does not record who asked for it.
  for (const name of parts.filter((one) => names.some((gone) => neededBy(one, [gone]).length > 0))) {
    if (neededBy(name, parts).length === 0) console.log(`${name} stays, and no other part requires it.`);
  }
}
