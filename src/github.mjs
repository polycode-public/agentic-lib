// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The GitHub side of `init --purge`: it closes the open issues and pull requests, and deletes the branches and the runs.
// readGitHub() reads what there is and changes nothing, so that the person hears of it first. A branch can hold their only copy.
// One purge takes the first hundred of each.

import { spawnSync } from "node:child_process";
import { git } from "./git.mjs";

const KEPT = ["main", "master", "template", "gh-pages"];

// gh with its words as they are, and no shell: the name of a branch is the text of whoever pushed it.
function gh(target, ...args) {
  const { status, stdout, stderr, error } = spawnSync("gh", args, { cwd: target, encoding: "utf8", timeout: 30000 });
  if (status !== 0) throw new Error(error?.message ?? (stderr.trim() || `gh ended with ${status}`));
  return stdout;
}

// "owner/name" when the remote `origin` is on github.com. A purge deletes what is there, so the whole name counts: a name can have
// full stops, and a part of it can be another repository.
function slugOf(target) {
  const url = git(target, "remote", "get-url", "origin") ?? "";
  const start = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?(?:www\.|ssh\.)?github\.com(?::\d+)?[:/]/i.exec(url)?.[0];
  const path = start ? url.slice(start.length).replace(/^\//, "") : "";
  return /^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(path)?.[1];
}

const counted = (list, what) =>
  `${list.length} ${what}${list.length === 1 ? "" : what.endsWith("branch") ? "es" : "s"}`;

// What is known of the commits of a branch that would go, against the branches that stay.
function commitsOf(ask, branch, staying) {
  try {
    const isIn = ({ commit }) =>
      commit.sha === branch.commit.sha || ask(`compare/${commit.sha}...${branch.commit.sha}`).ahead_by === 0;
    return staying.some(isIn) ? "" : ", with commits that no branch that stays has";
  } catch (error) {
    return `. Its commits were not compared: ${error.message}`;
  }
}

// { slug, skip, issues, pulls, branches, runs, says }: what a purge would change, and the lines that say so. With `skip` there is
// nothing that it can change. A list that GitHub does not give is empty here, and the purge leaves it alone.
export function readGitHub(target) {
  const nothing = { target, issues: [], pulls: [], branches: [], runs: [], says: [] };
  const slug = slugOf(target);
  if (!slug) return { ...nothing, skip: "no GitHub origin remote detected" };
  if (spawnSync("gh", ["--version"]).error) return { ...nothing, skip: "gh CLI not found" };
  const warnings = [];
  const ask = (path) => JSON.parse(gh(target, "api", `repos/${slug}/${path}`) || "null");
  const read = (what, path, pick = (list) => list) => {
    try {
      return pick(ask(path) ?? []) ?? [];
    } catch (error) {
      warnings.push(`${what} were not read, so they stay: ${error.message}`);
      return [];
    }
  };
  const issues = read("The issues", "issues?state=open&per_page=100", (list) =>
    list.filter((one) => !one.pull_request),
  );
  const pulls = read("The pull requests", "pulls?state=open&per_page=100");
  const all = read("The branches", "branches?per_page=100");
  const isOver = ({ status }) => status !== "in_progress" && status !== "queued";
  const runs = read("The workflow runs", "actions/runs?per_page=100", (answer) => answer.workflow_runs?.filter(isOver));
  // With no commit yet, HEAD still names the branch.
  const keep = new Set([...KEPT, git(target, "symbolic-ref", "--short", "HEAD")]);
  const stays = (branch) => keep.has(branch.name) || branch.protected;
  const branches = all.filter((branch) => !stays(branch));
  const staying = all.filter(stays);
  const says = [
    issues.length > 0 && `close ${counted(issues, "issue")}`,
    pulls.length > 0 && `close ${counted(pulls, "pull request")}`,
    runs.length > 0 && `delete ${counted(runs, "workflow run")}`,
    branches.length > 0 && `delete ${counted(branches, "branch")}:`,
    ...branches.map((one) => `  ${one.name} at ${one.commit?.sha}${commitsOf(ask, one, staying)}`),
  ].filter(Boolean);
  return { target, slug, issues, pulls, branches, runs, says, warnings };
}

// Does what readGitHub() said, and nothing that came after it. Gives the number of its changes.
export function cleanGitHub({ target, slug, skip, issues, pulls, branches, runs, warnings = [] }, { dryRun }) {
  if (skip) {
    console.log(`  SKIP: ${skip}`);
    return 0;
  }
  let changes = 0;
  for (const warning of warnings) console.log(`  WARN: ${warning}`);
  const change = (label, path, ...words) => {
    console.log(`  ${label}`);
    if (dryRun) return;
    try {
      gh(target, "api", `repos/${slug}/${path}`, "-X", ...words);
      changes++;
    } catch (error) {
      console.log(`  WARN: ${label}: ${error.message}`);
    }
  };
  for (const { number } of issues)
    change(
      `CLOSE: issue #${number}`,
      `issues/${number}`,
      "PATCH",
      "-f",
      "state=closed",
      "-f",
      "state_reason=not_planned",
    );
  // The branch of a pull request goes with the branches, and stays when it is one of those that stay.
  for (const { number, head } of pulls)
    change(`CLOSE: PR #${number} (${head?.ref})`, `pulls/${number}`, "PATCH", "-f", "state=closed");
  for (const { id } of runs) change(`DELETE: run ${id}`, `actions/runs/${id}`, "DELETE");
  for (const { name } of branches)
    change(`DELETE: branch ${name}`, `git/refs/heads/${name.split("/").map(encodeURIComponent).join("/")}`, "DELETE");
  if (issues.length + pulls.length + runs.length + branches.length === 0)
    console.log("  Nothing to close or to delete");
  return changes;
}
