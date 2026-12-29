// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What git says: the commits of main and their files.

import { DAY, startOf } from "./numbers.mjs";

export const LOG_FORMAT = "%x01%H%x02%P%x02%cI%x02%an%x02%s";

export function parseLog(text) {
  return text
    .split("\x01")
    .filter(Boolean)
    .map((part) => {
      const [head, ...lines] = part.split("\n");
      const [sha, parents, at, author, subject] = head.split("\x02");
      // A line of `--raw` is ":<mode> <mode> <old blob> <new blob> <status><tab><file>".
      const changed = lines.filter((line) => line.startsWith(":")).map((line) => line.split("\t"));
      const files = changed.map(([, file]) => file);
      const writes = changed.map(([about, file]) => `${file}\0${about.split(" ")[3]}`).filter((write) => !/\0(0+)$/.test(write));
      return { sha, parents: parents.split(" ").filter(Boolean), at: Date.parse(at), author, subject, files, writes };
    });
}

const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|uv\.lock|poetry\.lock|Cargo\.lock|go\.sum)$|(^|\/)(dist|build|generated)\/|\.min\.(js|css)$/;
const FACTORY = /^([^/]+\.md$|\.claude\/|\.agentic-lib\/|sessions\/|operator\/|plans\/|measures\/|commands\/|tasks\/)/;
// `agentic-lib` writes this file in each change that it makes, and nothing else does.
const PIN = ".agentic-lib/kit.json";
const DEPENDENCY = /(^|\/)(package(-lock)?\.json|pom\.xml)$|^\.mvn\//;
const TEST = /(^|\/)(test|tests|[a-z]+-tests|test-helpers|__tests__)\/|(^|\/)test_|[._-](test|spec)\.|Test\.java$/;
const CODE = /^(app|web|mcp|infra|src|lib|bin|scripts|packages)\/.*\.(js|mjs|cjs|jsx|ts|tsx|java|kt|py|go|rs|rb|cs|html|sh)$|^bin\/[^.]+$/;

export const isGenerated = (file) => GENERATED.test(file);
export const isTest = (file) => TEST.test(file);
export const isCode = (file) => CODE.test(file) && !isTest(file) && !isGenerated(file);

// "merge", "dependency", "generated", "factory" or "hand". A merge commit has no files of its own.
export function kindOf({ parents, author, files }) {
  if (parents.length > 1) return "merge";
  if (/dependabot/.test(author) || (files.length && files.every((file) => DEPENDENCY.test(file)))) return "dependency";
  if (/\[bot\]|github-actions/.test(author) || (files.length && files.every(isGenerated))) return "generated";
  if (files.includes(PIN) || (files.length && files.every((file) => FACTORY.test(file)))) return "factory";
  return "hand";
}

const inWindow = (commits, from, to) => commits.filter(({ at }) => at >= from && at < to);
const hand = (commits) => commits.filter((commit) => kindOf(commit) === "hand");

export const commitKinds = {
  name: "commits",
  definition: "Commits of the day on main, by kind: hand, factory (only board, plan and skill files, or a new version of the kit), generated, dependency. Merge commits are left out.",
  of(commits, from, to) {
    const count = { hand: 0, factory: 0, generated: 0, dependency: 0 };
    for (const commit of inWindow(commits, from, to)) {
      const kind = kindOf(commit);
      if (kind !== "merge") count[kind]++;
    }
    return count;
  },
};

export const factoryCommits = {
  name: "factoryAgainstProduct",
  definition: "Factory: factory commits of the products and every commit of the supervisor. Product: hand commits of the products. A repository that stands alone is a product, and its commits are classed by their files.",
  of(productCommits, supervisorCommits, from, to) {
    const products = productCommits.map((commits) => commitKinds.of(commits, from, to));
    const supervisor = inWindow(supervisorCommits, from, to).filter((commit) => kindOf(commit) !== "merge").length;
    return { factory: supervisor + products.reduce((sum, count) => sum + count.factory, 0), product: products.reduce((sum, count) => sum + count.hand, 0) };
  },
};

export const codeWithTest = {
  name: "codeCommitsWithTest",
  definition: "Hand commits of the day that change a source file, and those of them that change a test file too.",
  of(commits, from, to) {
    const code = hand(inWindow(commits, from, to)).filter(({ files }) => files.some(isCode));
    return { code: code.length, withTest: code.filter(({ files }) => files.some(isTest)).length };
  },
};

export const changedAgain = {
  name: "changedAgain",
  definition: "Changes by hand commits of the day to a file (not generated, not of the factory), and those to a file that a hand commit changed in the 7 days before.",
  of(commits, from, to) {
    const last = new Map();
    let changes = 0;
    let again = 0;
    for (const { at, files } of hand(inWindow(commits, from - 7 * DAY, to)).sort((a, b) => a.at - b.at)) {
      for (const file of new Set(files.filter((name) => !isGenerated(name) && !FACTORY.test(name)))) {
        if (at >= from) {
          changes++;
          if (last.has(file) && at - last.get(file) <= 7 * DAY) again++;
        }
        last.set(file, at);
      }
    }
    return { changes, again };
  },
};

export const hotFiles = {
  name: "filesThatChangeMost",
  definition: "The 5 files in most hand commits of the 30 days up to the day (not generated, not Markdown), each with the 3 files that changed with it most.",
  of(commits, to) {
    const lists = hand(inWindow(commits, to - 30 * DAY, to)).map(({ files }) => [...new Set(files.filter((file) => !isGenerated(file) && !file.endsWith(".md")))]);
    const count = new Map();
    for (const files of lists) for (const file of files) count.set(file, (count.get(file) ?? 0) + 1);
    const most = (map, size) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, size);
    return most(count, 5).map(([file, times]) => {
      const beside = new Map();
      for (const files of lists) if (files.includes(file)) for (const other of files) if (other !== file) beside.set(other, (beside.get(other) ?? 0) + 1);
      return { file, commits: times, with: most(beside, 3).map(([other, together]) => ({ file: other, commits: together })) };
    });
  },
};

export const faultsFound = {
  name: "faultsFoundAt",
  definition: "Fix commits of the day, by the stage in their `Found-by:` trailer: worker, review, gate, ci, prod or customer.",
  of(trailers) {
    const count = {};
    for (const stage of trailers.split("\n").map((line) => line.trim().toLowerCase()).filter(Boolean)) count[stage] = (count[stage] ?? 0) + 1;
    if (Object.keys(count).length === 0) throw new Error("no commit of the day has a Found-by trailer");
    return count;
  },
};

export const dayWindow = (day) => [startOf(day), startOf(day) + DAY];
