// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { factsHere } from "../here.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { requirePin } from "../pin.mjs";
import { WrongUsage } from "../refusal.mjs";

export const help = [
  ["update", "Move the repository to this version of the kit and of its parts"],
  ["update --here", "Also take the owner, the name and the visibility from origin and GitHub"],
];

export function run(args) {
  const { target, dryRun, adopt, here, folder } = readOptions(args, {
    ...DRY_RUN,
    ...ADOPT,
    here: { type: "boolean" },
    folder: { type: "boolean" },
  });
  if (folder && !here) throw new WrongUsage("--folder goes with --here.");
  const pin = requirePin(target);
  const { text: factsText, notes } = here ? factsHere(target, { parts: pin.parts, folder }) : { notes: [] };
  const result = change({ target, pin, parts: pin.parts, adopt, dryRun, factsText });
  for (const note of notes) console.log(note);
  printChange(result, { dryRun, before: pin.version });
}
