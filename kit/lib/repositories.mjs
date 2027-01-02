// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads repositories.toml: tables of string values, which is all that the file holds. [supervisor] is this repository,
// and each other table is a repository beside it. A repository that stands alone has [supervisor] and no other table.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The main checkout of a git worktree, and the folder itself when it is no worktree.
export function mainCheckout(folder) {
  const link = join(folder, ".git");
  if (!existsSync(link) || statSync(link).isDirectory()) return folder;
  const main = readFileSync(link, "utf8").match(/^gitdir: (.+)\/\.git\/worktrees\/[^/\n]+\s*$/)?.[1];
  return main ? resolve(folder, main) : folder;
}

export const HERE = dirname(dirname(fileURLToPath(import.meta.url)));
export const WORKSPACE = dirname(mainCheckout(HERE));

export function readRepositories(file = join(HERE, "repositories.toml")) {
  const repositories = {};
  let current;
  for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
    const text = line.trim();
    if (text === "" || text.startsWith("#")) continue;
    const table = text.match(/^\[([a-z0-9-]+)\]$/);
    const value = text.match(/^([a-z_]+) = "([^"\\]*)"$/);
    if (table) current = repositories[table[1]] = { name: table[1] };
    else if (value && current) current[value[1]] = value[2];
    else throw new Error(`${file}:${index + 1} is neither a table nor a string value: ${text}`);
  }
  // This repository is where its file is, whatever the name of the folder is. The others are beside its main checkout.
  const here = dirname(resolve(file));
  const workspace = dirname(mainCheckout(here));
  for (const repository of Object.values(repositories)) repository.path = repository.name === "supervisor" ? here : join(workspace, repository.folder);
  return repositories;
}

// "owner/name" of the remote `origin`, from the last two steps of its address, so a proxy before them changes nothing.
// Undefined with no such remote. agentic-lib reads it the same way for `update --here`.
export function originOf(folder) {
  const { status, stdout } = spawnSync("git", ["-C", folder, "remote", "get-url", "origin"], { encoding: "utf8" });
  const path = (status === 0 ? stdout.trim() : "").replace(/^[a-z][a-z+.-]*:\/\/[^/]*/i, "").replace(/^[^/:]+:/, "/");
  return /(?:^|\/)(?!\.{1,2}\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(path)?.[1];
}

// "owner/name" of `origin` when repositories.toml names another repository, and null when they agree or there is no origin. GitHub copies a
// template whole, so a copy has the facts of the template until somebody corrects them.
export function otherOrigin({ path, github }) {
  const here = originOf(path);
  return here && here.toLowerCase() !== github.toLowerCase() ? here : null;
}
export const saysOther = (github, here) =>
  `repositories.toml here names ${github}, and origin is ${here}. In a copy of a template, run this in the worktree with the corrected facts until its branch is merged. When GitHub gave this repository a new name, correct the address of origin`;

export const isAlone = (repositories) => Object.keys(repositories).every((name) => name === "supervisor");

// The repositories that the measures and the documents read: every one but the supervisor and those that GitHub holds
// read-only. A repository that stands alone is its own product.
export const productsOf = (repositories) => (isAlone(repositories) ? Object.keys(repositories) : Object.values(repositories).filter(({ name, archived }) => name !== "supervisor" && archived !== "yes").map(({ name }) => name));

// The products and the supervisor, each once.
export const productsAndSupervisor = (repositories) => [...new Set([...productsOf(repositories), "supervisor"])];

// How a command of the session names a repository to git. A session starts at the root of the supervisor.
export const gitOf = ({ name, folder }) => (name === "supervisor" ? "git" : `git -C ../${folder}`);

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

// The folders of a repository: its checkout, and the folder of its worktrees that bin/worktree-add uses.
function foldersOf({ name, path, folder, worktrees }) {
  if (name !== "supervisor") return [path, join(dirname(path), `worktrees-${folder}`)];
  const main = mainCheckout(path);
  return [path, main, resolve(main, worktrees ?? `../worktrees-${basename(main)}`)];
}

// The repository that holds a folder, or undefined. A worktree under .claude/worktrees or in the folder of the
// repository's worktrees is in its repository.
export function repositoryOf(folder, repositories = readRepositories()) {
  const inside = real(folder);
  const holds = (path) => {
    const step = relative(real(path), inside);
    return step === "" || (!step.startsWith("..") && !step.startsWith("/"));
  };
  return Object.values(repositories).find((repository) => foldersOf(repository).some(holds));
}
