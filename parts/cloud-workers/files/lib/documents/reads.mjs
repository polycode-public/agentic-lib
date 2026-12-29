// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the main of each repository says of its documents.

import { existsSync } from "node:fs";
import { documentStates, isDocument, parseNamed, writeOrder } from "../measure/documents.mjs";
import { LOG_FORMAT, parseLog } from "../measure/git.mjs";
import { productsOf } from "../repositories.mjs";
import { fetchOrigin, gitIn } from "../state/checkout.mjs";
import { readChecks } from "./checked.mjs";

export const MAIN = "refs/remotes/origin/main";

// Only a repository with a pool of workers has a clone that a worker can read.
export const withWorkers = (repositories) => Object.values(repositories).filter(({ workers, archived }) => workers && archived !== "yes");

export function makeReader({ run, here, repositories, fetch = true }) {
  const git = (name) => gitIn(run, repositories[name].path, { seconds: 60 });
  const known = [...productsOf(repositories), "supervisor"].filter((name) => repositories[name] && existsSync(repositories[name].path));
  const filesOf = async (name, commit) => new Set((await git(name)("ls-tree", "-r", "-z", "--name-only", commit)).split("\0").filter(Boolean));

  let held;
  const fetched = () => (held ??= fetch ? Promise.all(known.map((name) => fetchOrigin(run, repositories[name].path))) : Promise.resolve());

  async function read(name) {
    await fetched();
    const own = git(name);
    const sha = (await own("rev-parse", "--verify", MAIN)).trim();
    const files = await filesOf(name, sha);
    const siblings = {};
    for (const other of known.filter((each) => each !== name)) siblings[repositories[other].folder] = await filesOf(other, MAIN);
    const changedAt = new Map();
    for (const commit of parseLog(await own("log", `--format=${LOG_FORMAT}`, "--raw", "--no-abbrev", "--no-renames", sha))) {
      for (const file of commit.files) if (!(changedAt.get(file) >= commit.at)) changedAt.set(file, commit.at);
    }
    // git ends with status 1 when it finds nothing.
    const named = parseNamed(await own("grep", "-I", "-o", "-E", "`[^`]+`", sha, "--", "*.md").catch((error) => (error.stdout === "" ? "" : Promise.reject(error))));
    const checked = await readChecks(own, here, name);
    const states = documentStates(named, files, changedAt, siblings, checked);
    return { name, sha, files, siblings, changedAt, checked, states, order: writeOrder(states, changedAt, siblings, checked) };
  }

  return {
    read,
    git,
    fetched,
    documentsOf: async (name, commit = MAIN) => [...(await filesOf(name, commit))].filter(isDocument),
    show: (name, ref, file) => git(name)("show", `${ref}:${file}`),
  };
}
