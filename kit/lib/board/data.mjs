// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the page needs beside the state file: the commit that was read, and the rows of the measures.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findings, readLimits } from "../measure/findings.mjs";
import { gitIn } from "../state/checkout.mjs";
import { reading } from "../state/reading.mjs";

const TRACKED = ["NEXT.md", "PLAN_*.md", "WAVE_SET_*.md"];
const ROWS = 30;

// The commit of this folder, whether GitHub has it, and the tracking documents that differ from it. `notOnOrigin` holds
// those that main on GitHub does not have, as the last fetch left it, so the page makes no link to them.
export const readCommit = (run, here, now) =>
  reading(async () => {
    const git = gitIn(run, here);
    const names = (text) => text.split("\n").filter(Boolean);
    const [sha, status, holders, added] = await Promise.all([
      git("rev-parse", "HEAD"),
      git("status", "--porcelain", "--no-renames", "--", ...TRACKED),
      git("for-each-ref", "--contains", "HEAD", "--format=%(refname)", "refs/remotes/origin"),
      git("diff", "--name-only", "--no-renames", "--diff-filter=A", "refs/remotes/origin/main", "--", ...TRACKED),
    ]);
    const untracked = names(status).filter((line) => line.startsWith("??")).map((line) => line.slice(3));
    return { sha: sha.trim(), onOrigin: names(holders).length > 0, changed: names(status).map((line) => line.slice(3)), notOnOrigin: [...names(added), ...untracked] };
  }, now);

// The newest rows of a file of measures, which holds one line of JSON for each.
export const readRows = (here, file, write, now) =>
  reading(async () => {
    const path = join(here, file);
    if (!existsSync(path)) throw new Error(`there is no file \`${file}\`, which \`${write}\` writes`);
    const lines = readFileSync(path, "utf8").split("\n");
    const rows = lines.flatMap((line, index) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line)];
      } catch {
        throw new Error(`line ${index + 1} of \`${file}\` is not JSON`);
      }
    });
    if (rows.length === 0) throw new Error(`\`${file}\` has no row`);
    return rows.slice(-ROWS);
  }, now);

// What is past a limit, by the rows that were read. It is unknown when neither file of rows was read.
const readFindings = (here, daily, waveSets, now) =>
  reading(async () => {
    const limits = readLimits(join(here, "measures/limits.toml"));
    if (!daily.value && !waveSets.value) throw new Error("no row of the measures was read");
    return findings(limits, { daily: daily.value, waveSets: waveSets.value }, now);
  }, now);

export async function pageState(state, { here, commit, everySeconds = null, error = null, now }) {
  const [daily, waveSets] = await Promise.all([readRows(here, "measures/daily.jsonl", "bin/measure daily", now), readRows(here, "measures/wave-sets.jsonl", "bin/measure set", now)]);
  return { ...state, page: { commit, everySeconds, error, measures: { daily, waveSets, findings: await readFindings(here, daily, waveSets, now) } } };
}
