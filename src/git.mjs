// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the command asks of git in the target. A target that is not the root of a repository has no answers: a folder
// inside another repository must not read or change that one.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { quoted } from "./package.mjs";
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

// A command of git for the target, as the person types it.
export const gitCommand = (target, ...words) =>
  ["git", ...(target === process.cwd() ? [] : ["-C", target]), ...words].map(quoted).join(" ");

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

// The hooks of the person that run now, and that stop when git reads those of the kit: { line, back }, or undefined. `line` names
// them, and `back` is the words of git that make them run again. An example of git, which ends with .sample, is no hook.
function ownHooks(target) {
  const now = git(target, "config", "--get", "core.hooksPath");
  if (now === HOOKS) return undefined;
  if (now) {
    const isHere = git(target, "config", "--local", "--get", "core.hooksPath") !== undefined;
    return {
      line: `git reads its hooks from ${now}`,
      back: isHere ? ["core.hooksPath", now] : ["--unset", "core.hooksPath"],
    };
  }
  // The answer is a path from the target, or an absolute one in a worktree.
  const folder = resolve(target, git(target, "rev-parse", "--git-common-dir"), "hooks");
  const names = existsSync(folder) ? readdirSync(folder).filter((name) => !name.endsWith(".sample")) : [];
  if (names.length === 0) return undefined;
  return {
    line: `these hooks are in ${relative(target, folder)}: ${names.sort().join(", ")}`,
    back: ["--unset", "core.hooksPath"],
  };
}

// What `init` and `add` do with the hooks that the kit laid. Git must read them from the folder HOOKS, and the setting is not in git, so
// each clone needs it. With hooks of the person, `own` names them, and only `adopt` takes their place. Each other command gives no
// `asks` and leaves them. Gives { own, set, lines }, and changes nothing.
export function planHooks(target, files, { adopt, asks, dryRun }) {
  const isLaid = [...files.keys()].some((path) => path.startsWith(`${HOOKS}/`));
  if (!isLaid || !existsSync(join(target, ".git"))) return { lines: [] };
  if (git(target, "config", "--get", "core.hooksPath") === HOOKS) return { lines: [] };
  const own = ownHooks(target);
  if (own && !asks) return { lines: [`${own.line}, so the hooks in ${HOOKS} do not run`] };
  if (own && !adopt) return { own: `${own.line}, and they would stop, because git reads one folder`, lines: [] };
  const lines = own ? [`yours: ${own.line}. To run them again: ${gitCommand(target, "config", ...own.back)}`] : [];
  return { set: true, lines: [...lines, ...(dryRun ? [`would set core.hooksPath to ${HOOKS}`] : [])] };
}

// Points git at the hooks of the kit. Gives the line to print.
export const setHooks = (target) =>
  git(target, "config", "core.hooksPath", HOOKS) === undefined
    ? `git did not take core.hooksPath, so the hooks in ${HOOKS} do not run`
    : `set core.hooksPath to ${HOOKS}`;
