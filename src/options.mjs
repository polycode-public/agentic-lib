// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads the arguments of a command. An option that the command does not name is a wrong usage.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Refusal, WrongUsage } from "./refusal.mjs";

const COMMON = { target: { type: "string" } };

// `names` says what the names beside the options are. A command that gives none takes no names.
export function readOptions(args, options = {}, names = undefined) {
  let read;
  try {
    read = parseArgs({ args, options: { ...COMMON, ...options }, allowPositionals: names !== undefined });
  } catch (error) {
    throw new WrongUsage(error.message);
  }
  if (names && read.positionals.length === 0) throw new WrongUsage(`Give ${names}.`);
  const target = resolve(read.values.target ?? process.cwd());
  if (!existsSync(target)) throw new Refusal(`Target directory does not exist: ${target}`);
  return { ...read.values, target, names: read.positionals, dryRun: read.values["dry-run"] === true };
}

export const DRY_RUN = { "dry-run": { type: "boolean" } };
export const ADOPT = { adopt: { type: "boolean" } };
