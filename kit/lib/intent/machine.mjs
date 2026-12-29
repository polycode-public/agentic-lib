// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The facts of the machine that the size of a wave set comes from.

import { availableParallelism, loadavg, totalmem } from "node:os";
import { readPools } from "../state/workers.mjs";

const GB = 2 ** 30;

// These variables mean that each request has a price. Only whether one is set is read, and never its value.
const BILLED = ["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];

export function readMachine(env = process.env) {
  // A container can have less than the machine that it is on. With no limit the answer is 0 or larger than the machine.
  const limit = process.constrainedMemory?.() || Infinity;
  const [one, five] = loadavg();
  return {
    place: env.CLAUDE_CODE_REMOTE === "true" ? "cloud" : "laptop",
    cores: availableParallelism(),
    memory: Math.min(totalmem(), limit) / GB,
    // The lower one, so that neither a short peak nor work that has just ended counts.
    load: Math.min(one, five),
    billed: BILLED.some((name) => Boolean(env[name])),
  };
}

// The cloud workers in the pools of repositories.toml.
export const countWorkers = (here, repositories) => Object.values(readPools(here, repositories)).flat().length;
