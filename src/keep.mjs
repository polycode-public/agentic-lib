// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// What --adopt replaces or deletes, and where the person finds it after that: in git when the last commit has that text, or
// else in a copy. The copies are in the folder of git, so no commit takes one: a file that git ignores can hold a secret. A worktree
// shares that folder, so the copies stay when the worktree goes.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readState } from "./disk.mjs";
import { git, gitCommand, holdsText } from "./git.mjs";
import { quoted } from "./package.mjs";

// The first free name of a copy, so that a later command does not replace it.
function placeFor(folder, path) {
  for (let number = 1; ; number++) {
    const place = join(folder, number === 1 ? path : `${path}.${number}`);
    if (!existsSync(place)) return place;
  }
}

// `own` is [{ path, line }]. Keeps each file that git does not have, and gives the lines to print. `line` says more of a value.
export function keepOwn(target, own, { dryRun }) {
  return [...new Set(own.map(({ path }) => path))].flatMap((path) => {
    const { bytes } = readState(target, path);
    const lines = own.filter((one) => one.path === path && one.line).map(({ line }) => `yours: ${line}`);
    // With no file there is a value alone, such as a type that package.json would get.
    if (!bytes) return lines;
    if (holdsText(target, path, bytes))
      return [...lines, `yours: to get ${path} back: ${gitCommand(target, "checkout", "HEAD", "--", path)}`];
    const folder = join(git(target, "rev-parse", "--path-format=absolute", "--git-common-dir"), "agentic-lib/replaced");
    const copy = placeFor(folder, path);
    if (!dryRun) {
      mkdirSync(dirname(copy), { recursive: true });
      writeFileSync(copy, bytes, { mode: 0o600 });
    }
    return [...lines, `yours: ${path} ${dryRun ? "would go" : "is"} in ${quoted(copy)}`];
  });
}
