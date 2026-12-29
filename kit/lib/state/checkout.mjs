// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What git says of one checkout: its main, its worktrees and its branches.

import { reading } from "./reading.mjs";

// One line for each worktree, as `git worktree list` prints it.
export function parseWorktrees(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(.+?)\s+(?:([0-9a-f]{7,40})\s+)?(?:\[(.+?)\]|\((detached HEAD|bare)\))(.*)$/);
      if (!match) throw new Error(`git worktree list has a line of another form: ${line}`);
      const [, path, sha = null, branch = null, , marks] = match;
      return { path, sha, branch, locked: /\blocked\b/.test(marks), prunable: /\bprunable\b/.test(marks) };
    });
}

// git's own words for the tab and the fields. `ahead-behind` answers "<ahead> <behind>".
export const BRANCH_FORMAT = "%(refname)%09%(objectname:short)%09%(committerdate:short)%09%(ahead-behind:refs/remotes/origin/main)";

export function parseBranches(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([ref]) => !/^refs\/(heads\/main|remotes\/origin\/(main|HEAD))$/.test(ref))
    .map(([ref, sha, date, counts]) => ({
      name: ref.replace(/^refs\/(heads|remotes)\//, ""),
      onOrigin: ref.startsWith("refs/remotes/"),
      sha,
      date,
      ahead: Number(counts.split(" ")[0]),
    }));
}

const paths = (text) => text.split("\0").filter(Boolean);

// Whether each file of the first list is absent from the second: the files that a branch changed, and the files
// that differ between the branch and main.
export function sameContent(changed, different) {
  const differs = new Set(different);
  return !changed.some((path) => differs.has(path));
}

// Compares the files that `ref` changed since it left `base` with `base` itself: "yes", "no", or "empty" when it
// changed none. A rename counts as a file that went and a file that came.
export async function contentOn(git, ref, base, except = []) {
  const names = (...args) => git("diff", "--name-only", "--no-renames", "-z", ...args, "--", ".", ...except.map((path) => `:(exclude)${path}`)).then(paths);
  const changed = await names(`${base}...${ref}`);
  if (changed.length === 0) return "empty";
  return sameContent(changed, await names(base, ref)) ? "yes" : "no";
}

async function classOf(git, branch) {
  if (branch.ahead === 0) return { ...branch, state: "merged" };
  try {
    const answer = await contentOn(git, `refs/${branch.onOrigin ? "remotes" : "heads"}/${branch.name}`, "refs/remotes/origin/main");
    return { ...branch, state: answer === "no" ? "ahead" : "content on main" };
  } catch (error) {
    // A branch that holds files of its own, such as the published board page, never left main.
    if (/no merge base/.test(error.message)) return { ...branch, state: "apart from main" };
    return { ...branch, state: "unknown", cause: error.message };
  }
}

export const gitIn = (run, path, options) => (...args) => run("git", ["-C", path, ...args], options);

// FETCH_HEAD belongs to the person or the session that works in the checkout, so the fetch leaves it as it is.
export const fetchOrigin = (run, path) => run("git", ["-C", path, "fetch", "-q", "--prune", "--no-write-fetch-head", "--no-auto-maintenance", "origin"], { seconds: 60 });

// The local part of one repository. After a fetch that failed, its main is unknown, and its branches are those of
// the last fetch.
export async function readCheckout(run, path, fetch, now) {
  const git = gitIn(run, path);
  const [main, worktrees, branches] = await Promise.all([
    reading(async () => {
      if (fetch.unknown) throw new Error(`origin was not fetched: ${fetch.unknown.cause}`);
      const [sha, committedAt, subject] = (await git("log", "-1", "--format=%H%x09%cI%x09%s", "refs/remotes/origin/main")).trim().split("\t");
      return { sha, committedAt, subject };
    }, now),
    reading(async () => parseWorktrees(await git("worktree", "list")), now),
    reading(async () => Promise.all(parseBranches(await git("for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads", "refs/remotes/origin")).map((branch) => classOf(git, branch))), now),
  ]);
  return { main, worktrees, branches };
}
