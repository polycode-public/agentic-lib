// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The package that runs: its folder, its version, and the command that runs that version. package.json is the one place
// of the version: a file of the kit has it as {{kit_version}}.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
export const COMMAND = `npx -y --min-release-age=0 @polycode-public/agentic-lib@${VERSION}`;

// A path as one word of a shell.
export function quoted(path) {
  const escaped = path.replaceAll("'", String.raw`'\''`);
  return /^[\w./-]+$/.test(path) ? path : `'${escaped}'`;
}

// Whether a folder is the current one. A path can go through a link, as each temporary folder of a Mac does, and the current
// folder is then read without it.
export const isHere = (folder) => existsSync(folder) && realpathSync(folder) === realpathSync(process.cwd());

// The command that replaces the person's files, as they can paste it. It names a target that is not the current folder, or
// it would replace files in another repository.
export function adoptCommand(target, words) {
  const command = `${COMMAND} ${words} --adopt`;
  if (isHere(target)) return command;
  return `${command} --target ${quoted(target)}`;
}
