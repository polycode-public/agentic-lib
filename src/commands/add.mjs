// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { layMission, runEngine } from "../engine.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { readPin, requireCurrentPin } from "../pin.mjs";
import { WrongUsage } from "../refusal.mjs";

const ENGINE = "engine";

export const help = [
  ["add <part>...", "Lay a part, and each part that it requires"],
  ["add engine", "Lay the workflows of the delivery engine and their files; --mission <name> also sets INTENT.md"],
];

export function run(args) {
  const { target, dryRun, adopt, mission, names } = readOptions(
    args,
    { ...DRY_RUN, ...ADOPT, mission: { type: "string" } },
    "the name of a part, or more",
  );
  if (mission && !names.includes(ENGINE)) throw new WrongUsage("--mission is an option of add engine.");
  // A repository of the fleet has the engine and no kit. The engine refreshes its own files there and keeps no pin.
  if (names.every((name) => name === ENGINE) && !readPin(target)) return runEngine({ target, dryRun, mission });
  const pin = requireCurrentPin(target);
  const result = change({ target, pin, parts: [...pin.parts, ...names], adopt, dryRun });
  printChange(result, { dryRun });
  const required = result.parts.filter((name) => !pin.parts.includes(name) && !names.includes(name));
  if (required.length > 0) console.log(`With them, because they are required: ${required.join(", ")}.`);
  if (mission) layMission({ target, dryRun, mission });
}
