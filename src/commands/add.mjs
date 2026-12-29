// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// `add` in general, `remove` and the catalogue are the next lane's (src/README.md). `add engine` is complete.

import { change, printChange } from "../change.mjs";
import { layMission, runEngine } from "../engine.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { VERSION } from "../package.mjs";
import { PIN_FILE, readPin } from "../pin.mjs";
import { Refusal, WrongUsage } from "../refusal.mjs";

const ENGINE = "engine";

export const help = [
  ["add engine", "Lay the workflows of the delivery engine and their files; --mission <name> also sets INTENT.md"],
];

export function run(args) {
  const { target, dryRun, adopt, mission, names } = readOptions(
    args,
    { ...DRY_RUN, ...ADOPT, mission: { type: "string" } },
    ["the name of a part"],
  );
  const [name] = names;
  if (mission && name !== ENGINE) throw new WrongUsage("--mission is an option of add engine.");
  const pin = readPin(target);
  // A repository of the fleet has the engine and no kit. The engine refreshes its own files there and keeps no pin.
  if (name === ENGINE && !pin) return runEngine({ target, dryRun, mission });
  if (!pin) throw new Refusal(`${PIN_FILE} is missing: the kit is not laid here. Run init first.`);
  if (pin.version !== VERSION)
    throw new Refusal(`${PIN_FILE} pins ${pin.version}, and this command is ${VERSION}. Run update first.`);
  const parts = [...new Set([...pin.parts, name])];
  printChange(change({ target, pin, parts, adopt, dryRun }), { dryRun });
  if (mission) layMission({ target, dryRun, mission });
}
