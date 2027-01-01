// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the proof asks of git and of GitHub.

import { execFileSync } from "node:child_process";

const RELEASE = "films";

export function git(root) {
  const run = (...words) => execFileSync("git", ["-C", root, ...words], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 2 ** 26 });
  const has = (commit) => {
    try {
      run("cat-file", "-e", `${commit}^{commit}`);
      return true;
    } catch {
      return false;
    }
  };
  return {
    /** The files that differ, a removed one too. Null when the version before is not known. */
    changed: (before, version) => (before && has(before) ? run("diff", "--name-only", "--no-renames", "-z", before, version).split("\0").filter(Boolean) : null),
    /** The commits that the deploy brought to main. */
    commits: (before, version) => (before && has(before) ? run("rev-list", "--first-parent", `${before}..${version}`).split("\n").filter(Boolean) : [version]),
    isOnMain(commit) {
      try {
        run("merge-base", "--is-ancestor", commit, "HEAD");
        return true;
      } catch {
        return false;
      }
    },
  };
}

export class GitHub {
  #repository;

  constructor(repository) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) throw new Error("GITHUB_REPOSITORY does not name a repository.");
    this.#repository = repository;
  }

  #gh(words, input) {
    try {
      return execFileSync("gh", words, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 2 ** 26 });
    } catch (error) {
      throw Object.assign(new Error(`gh ${words.slice(0, 2).join(" ")}: ${(error.stderr || error.message).trim()}`), { isAbsent: /HTTP 404/.test(error.stderr) });
    }
  }
  #api = (path, { method = "GET", body } = {}) => {
    const answer = this.#gh(["api", "--method", method, `repos/${this.#repository}/${path}`, ...(body ? ["--input", "-"] : [])], body && JSON.stringify(body));
    return answer.trim() ? JSON.parse(answer) : undefined;
  };
  #all(path) {
    const all = [];
    for (let page = 1; ; page += 1) {
      const some = this.#api(`${path}?per_page=100&page=${page}`);
      all.push(...some);
      if (some.length < 100) return all;
    }
  }

  /** The deploys of main, the last one that started first. A run that a person started again can be an old one. */
  deploys = () => this.#api("actions/workflows/deploy.yml/runs?branch=main&per_page=50").workflow_runs.sort((one, two) => Date.parse(two.run_started_at) - Date.parse(one.run_started_at));

  /** The release of the films. It is a pre-release, so the newest version of the repository stays "Latest". */
  release(version) {
    try {
      return this.#api(`releases/tags/${RELEASE}`);
    } catch (error) {
      if (!error.isAbsent) throw error;
    }
    const body = "The films that prove the deploys, one for each journey whose pages a deploy changed. The name of a file has the commit that the live address served. This is no version of the software.";
    return this.#api("releases", { method: "POST", body: { tag_name: RELEASE, target_commitish: version, name: "Films of the deploys", body, prerelease: true, make_latest: "false" } });
  }
  assets = (release) => this.#all(`releases/${release.id}/assets`);
  remove = (asset) => this.#api(`releases/assets/${asset.id}`, { method: "DELETE" });
  upload = (files) => this.#gh(["release", "upload", RELEASE, ...files, "--clobber", "--repo", this.#repository]);

  /** The merged pull requests of a commit. */
  pulls = (commit) => this.#all(`commits/${commit}/pulls`).filter(({ merged_at: merged }) => merged).map(({ number }) => number);

  /** Writes the one comment that starts with the mark. A comment of a person with that mark is not it. */
  comment(pull, mark, text) {
    const own = this.#all(`issues/${pull}/comments`).find(({ user, body }) => user.login === "github-actions[bot]" && body.startsWith(mark));
    const body = { body: `${mark}\n${text}` };
    if (own) this.#api(`issues/comments/${own.id}`, { method: "PATCH", body });
    else this.#api(`issues/${pull}/comments`, { method: "POST", body });
  }
}
