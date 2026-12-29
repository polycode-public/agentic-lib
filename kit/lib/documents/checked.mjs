// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The check of each document, kept outside the documents: one line for each, with the repository, the
// document, the commit of the product that it was checked at and the day of the check.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const CHECKED = "measures/documents-checked.tsv";

export function checkedLines(here) {
  const file = join(here, CHECKED);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [repository, document, commit, day, ...rest] = line.split("\t");
      if (!day || rest.length) throw new Error(`${CHECKED} has a line of another form: ${line}`);
      return { repository, document, commit, day };
    });
}

export function writeCheck(here, check) {
  const others = checkedLines(here).filter(({ repository, document }) => repository !== check.repository || document !== check.document);
  const lines = [...others, check].map(({ repository, document, commit, day }) => [repository, document, commit, day].join("\t"));
  mkdirSync(dirname(join(here, CHECKED)), { recursive: true });
  writeFileSync(join(here, CHECKED), `${lines.sort().join("\n")}\n`);
}

// By document of one repository, the time and the files of the commit that it was checked at. `git` runs in
// that repository. A commit made at or after `before` is left out.
export async function readChecks(git, here, repository, before = Infinity) {
  const checks = new Map();
  for (const { document, commit, repository: of } of checkedLines(here)) {
    if (of !== repository) continue;
    const at = Date.parse((await git("log", "-1", "--format=%cI", commit)).trim());
    if (at >= before) continue;
    const files = new Set((await git("ls-tree", "-r", "-z", "--name-only", commit)).split("\0").filter(Boolean));
    checks.set(document, { commit, at, files });
  }
  return checks;
}
