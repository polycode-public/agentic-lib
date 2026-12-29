// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The handover file of a session, with the branches and the board labels that it names against the evidence.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gitIn } from "./checkout.mjs";
import { graphql, repositoryField } from "./github.mjs";

// The file names branches, sessions and paths. So it is in git only in a repository that says that it is private, and
// under private/, which git ignores, in every other one.
export const handoverPath = ({ visibility }) => `${visibility === "private" ? "" : "private/"}sessions/HANDOVER.md`;

const LABEL = /\b[A-Z]{2,6}[0-9]+[a-z]?\b/g;
const unique = (values) => [...new Set(values)].sort();

export function parseHandover(text) {
  const sections = [];
  for (const line of text.split("\n")) {
    const name = line.match(/^## ([0-9]+\..*)$/)?.[1];
    if (name) sections.push({ name, entries: 0 });
    else if (sections.length && /^(- |[0-9]+\. |[A-Za-z*`])/.test(line)) sections.at(-1).entries++;
  }
  // `claude/x-*` names a family of branches, and no branch.
  const branches = unique([...text.matchAll(/(?<![.A-Za-z0-9/])claude\/[A-Za-z0-9._/-]*[A-Za-z0-9]/g)].map(([name]) => name)).filter((name) => !text.includes(`${name}-*`));
  return {
    empty: !text.split("\n").some((line) => line.trim() && !/^\s*#/.test(line)),
    written: text.match(/^(?:Written|Rewritten) .*$/m)?.[0].slice(0, 160) ?? null,
    sections,
    branches,
    labels: unique([...text.matchAll(LABEL)].map(([label]) => label)),
  };
}

// The labels of the rows that a patch of NEXT.md adds or removes.
export const labelsOfPatch = (patch) => new Set([...patch.matchAll(/^[-+]- \[ \] \*\*([A-Z]{2,6}[0-9]+[a-z]?)\./gm)].map(([, label]) => label));

// Where each branch is, by the branches that were read: { name, where, mergedIn }.
export function placeBranches(names, repositories, merged) {
  return names.map((name) => ({
    name,
    where: Object.entries(repositories).flatMap(([repository, { branches }]) => {
      const own = branches.unknown ? [] : branches.value;
      if (own.some((branch) => branch.onOrigin && branch.name === `origin/${name}`)) return [{ repository, onOrigin: true }];
      return own.some((branch) => !branch.onOrigin && branch.name === name) ? [{ repository, onOrigin: false }] : [];
    }),
    mergedIn: merged[name] ?? [],
  }));
}

// The repositories in which a merged pull request had each branch as its head, and those that were not read.
async function readMerged(run, names, repositories) {
  if (names.length === 0) return { merged: {}, notRead: [] };
  const list = Object.values(repositories);
  const { data } = await graphql(
    run,
    list.map(({ github }, r) => `${repositoryField(`r${r}`, github)} { ${names.map((name, b) => `b${b}: pullRequests(headRefName: ${JSON.stringify(name)}, states: MERGED, first: 1) { nodes { number } }`).join(" ")} }`),
  );
  return {
    merged: Object.fromEntries(names.map((name, b) => [name, list.flatMap(({ name: repository }, r) => (data[`r${r}`]?.[`b${b}`].nodes ?? []).map(({ number }) => ({ repository, number })))])),
    notRead: list.filter((_, r) => !data[`r${r}`]).map(({ name }) => name),
  };
}

// `read` holds the readings of the repositories, and `rows` is the board's.
export async function readHandover(run, { here, repositories, read, rows }) {
  const path = handoverPath(repositories.supervisor);
  const file = join(here, path);
  if (!existsSync(file)) return { path, file, state: "absent" };
  const { empty, written, sections, branches, labels } = parseHandover(readFileSync(file, "utf8"));
  if (empty) return { path, file, state: "empty" };

  const git = gitIn(run, here);
  const open = labels.filter((label) => rows.some((row) => row.label === label));
  const others = labels.filter((label) => !open.includes(label));
  const patches = others.length ? [gitIn(run, here, { seconds: 40 })("log", "--since=90.days", "-U0", "-p", "--format=", "--", "NEXT.md")] : [];
  const [newer, merged, ...past] = await Promise.all([
    git("rev-list", "--count", "HEAD..refs/remotes/origin/main", "--", path),
    readMerged(run, branches, repositories).catch((error) => ({ merged: {}, notRead: Object.keys(repositories), cause: error.message })),
    ...patches,
  ]);
  const left = new Set(past.flatMap((patch) => [...labelsOfPatch(patch)]));
  return {
    path,
    file,
    state: "full",
    modifiedAt: statSync(file).mtime.toISOString(),
    written,
    newerOnOrigin: newer.trim() !== "0",
    sections,
    branches: placeBranches(branches, read, merged.merged),
    notRead: { branches: Object.keys(read).filter((name) => read[name].branches.unknown || read[name].fetch.unknown), merged: merged.notRead },
    labels: { open, closed: others.filter((label) => left.has(label)) },
  };
}
