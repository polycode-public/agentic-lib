// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { requireGit } from "../git.mjs";
import { factsHere } from "../here.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { VERSION } from "../package.mjs";
import { isOlder, PIN_FILE, requirePin } from "../pin.mjs";
import { Refusal, WrongUsage } from "../refusal.mjs";

export const help = [
  ["update", "Move the repository to this version of the kit and of its parts"],
  ["update --here", "Also take the owner, the name and the visibility from origin and GitHub"],
  ["update --here --folder", "The same, and the folder name, which parts such as aws name things after"],
  ["update --back", "Go back to this version, which is older than the pinned one"],
];

export function run(args) {
  const { target, dryRun, adopt, here, folder, back } = readOptions(args, {
    ...DRY_RUN,
    ...ADOPT,
    here: { type: "boolean" },
    folder: { type: "boolean" },
    back: { type: "boolean" },
  });
  if (folder && !here) throw new WrongUsage("--folder goes with --here.");
  requireGit(target);
  const pin = requirePin(target);
  if (isOlder(VERSION, pin.version) && !back) {
    throw new Refusal(
      `${PIN_FILE} pins ${pin.version}, and this command is ${VERSION}, which is older. Run ${pin.version}, or give --back to go back.`,
    );
  }
  const again = ["update", here && "--here", folder && "--folder", back && "--back"].filter(Boolean).join(" ");
  const { text: factsText, notes } = here ? factsHere(target, { parts: pin.parts, folder }) : { notes: [] };
  const result = change({ target, pin, parts: pin.parts, adopt, dryRun, factsText, again });
  for (const note of notes) console.log(note);
  printChange(result, { dryRun, before: pin.version });
  if (result.newPackages) console.log("Before the next push, run: npm install");
}
