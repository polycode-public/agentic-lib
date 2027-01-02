// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the command asks of git in the target. A target that is not the root of a repository has no answers: a folder
// inside another repository must not read or change that one.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Refusal } from "./refusal.mjs";

export const HOOKS = ".githooks";

// Git gives its hooks variables that name a repository. They would win over the target.
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

// What git answers in the target, or undefined when it fails or the target is not the root of a repository.
export function git(target, ...args) {
  if (!existsSync(join(target, ".git"))) return undefined;
  const { status, stdout } = spawnSync("git", ["-C", target, ...args], {
    encoding: "utf8",
    env: clean,
    maxBuffer: 2 ** 28,
  });
  return status === 0 ? stdout.trim() : undefined;
}

// A command that lays files needs the root of a git repository: git keeps what it lays, and runs its hooks.
export function requireGit(target) {
  if (spawnSync("git", ["--version"]).error)
    throw new Refusal("git is not installed, or not on the PATH. Install it, then run the command again.");
  if (!existsSync(join(target, ".git")))
    throw new Refusal(`${target} is not the root of a git repository. Run git init there, or go to the root.`);
}

// Whether the last commit has this text at a path.
export function holdsText(target, path, bytes) {
  const words = ["-C", target, "cat-file", "blob", `HEAD:./${path}`];
  const { status, stdout } = spawnSync("git", words, { env: clean, maxBuffer: 2 ** 28 });
  return status === 0 && stdout.equals(bytes);
}

// The owner and the name of the remote `origin`, as "owner/name": the last two steps of its path. So a host, a port and the
// folder of a proxy before them change nothing. An address with one step has no owner.
export function originOf(target) {
  const address = git(target, "remote", "get-url", "origin") ?? "";
  const path = address.replace(/^[a-z][a-z+.-]*:\/\/[^/]*/i, "").replace(/^[^/:]+:/, "/");
  return /(?:^|\/)(?!\.{1,2}\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(path)?.[1];
}

// Every file that git has or that it could take, as paths; undefined when the target is not the root of a repository.
export function filesOf(target) {
  const paths = git(target, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
  return paths === undefined ? undefined : [...new Set(paths.split("\0").filter(Boolean))].sort();
}

// Whether git holds a path of the target.
export const isTracked = (target, path) => Boolean(git(target, "ls-files", "--", path));

// Points git at the hooks that the kit laid. The setting is not in git, so each clone needs it. A repository that has
// hooks in another folder keeps them. Gives the line to print, if there is one.
export function useHooks(target, files, dryRun) {
  const laid = [...files.keys()].some((path) => path.startsWith(`${HOOKS}/`));
  if (!laid || !existsSync(join(target, ".git"))) return undefined;
  const now = git(target, "config", "--get", "core.hooksPath");
  if (now === HOOKS) return undefined;
  if (now) return `git reads its hooks from ${now}, so the hooks in ${HOOKS} do not run`;
  if (dryRun) return `would set core.hooksPath to ${HOOKS}`;
  const done = git(target, "config", "core.hooksPath", HOOKS) !== undefined;
  return done
    ? `set core.hooksPath to ${HOOKS}`
    : `git did not take core.hooksPath, so the hooks in ${HOOKS} do not run`;
}
