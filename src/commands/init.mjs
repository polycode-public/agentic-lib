// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { listMissions, runEngine } from "../engine.mjs";
import { requireGit } from "../git.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { PIN_FILE, readPin } from "../pin.mjs";
import { Refusal } from "../refusal.mjs";
import { addParts } from "./add.mjs";

export const help = [
  ["init", "Lay the kit in a repository that has none"],
  ["init --purge", "Reset the repository to the engine's seeds, and clean its GitHub side"],
  ["init --mission <name>", "Lay the engine's seeds with this mission as INTENT.md; 'random' picks one"],
  ["init --list-missions", "List the mission library of the engine"],
];

export function run(args) {
  const { target, dryRun, adopt, ...engine } = readOptions(args, {
    ...DRY_RUN,
    ...ADOPT,
    "purge": { type: "boolean" },
    "mission": { type: "string" },
    "list-missions": { type: "boolean" },
  });
  if (engine["list-missions"]) return listMissions();
  const { purge, mission } = engine;
  // A repository with a pin has the engine as a part, and the pin records what the mission lays.
  if (mission && !purge && readPin(target)) return addParts({ target, names: ["engine"], mission, adopt, dryRun });
  if (purge || mission) return runEngine({ target, dryRun, purge, mission, adopt });
  requireGit(target);
  if (readPin(target)) throw new Refusal(`${PIN_FILE} exists: the kit is laid here. Run update.`);
  const result = change({ target, parts: [], adopt, dryRun, again: "init", asksForHooks: true });
  printChange(result, { dryRun });
  if (result.facts.get("github")?.startsWith("local/")) {
    console.log(`repositories.toml: the repository has no remote "origin". Correct "github", then run update.`);
  }
}
