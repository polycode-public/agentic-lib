// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { runEngine } from "../engine.mjs";
import { DRY_RUN, readOptions } from "../options.mjs";

export const help = [["reset", "The same as init --purge"]];

export function run(args) {
  const { target, dryRun, mission } = readOptions(args, {
    ...DRY_RUN,
    mission: { type: "string" },
    purge: { type: "boolean" },
  });
  return runEngine({ target, dryRun, purge: true, mission });
}
