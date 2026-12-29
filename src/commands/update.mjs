// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { requirePin } from "../pin.mjs";

export const help = [["update", "Move the repository to this version of the kit and of its parts"]];

export function run(args) {
  const { target, dryRun, adopt } = readOptions(args, { ...DRY_RUN, ...ADOPT });
  const pin = requirePin(target);
  printChange(change({ target, pin, parts: pin.parts, adopt, dryRun }), { dryRun, before: pin.version });
}
