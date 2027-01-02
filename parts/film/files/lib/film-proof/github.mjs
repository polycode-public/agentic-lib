// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the proof asks of git and of GitHub.

import { execFileSync } from "node:child_process";

const RELEASE = "films";
/** The name of the workflows on GitHub. */
export const BOT = "github-actions[bot]";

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

  /**
   * The deploys of main, the last one that started first. A run that a person started again can be an old one. The list of GitHub also
   * has the runs of a pull request whose branch is the main of a fork.
   */
  deploys = () => this.#api("actions/workflows/deploy.yml/runs?branch=main&per_page=50").workflow_runs.filter(({ head_repository: from, event }) => from?.full_name === this.#repository && !event.startsWith("pull_request")).sort((one, two) => Date.parse(two.run_started_at) - Date.parse(one.run_started_at));

  /** Whether a run is one of main of this repository, for this version. A person gives the id of a run by hand, and a pull request of a fork can have an artifact with any name. */
  isOfMain(run, version) {
    const { head_repository: from, head_branch: branch, head_sha: commit, event } = this.#api(`actions/runs/${run}`);
    return from?.full_name === this.#repository && branch === "main" && commit === version && !event.startsWith("pull_request");
  }

  /**
   * The release of the films. It is a pre-release, so the newest version of the repository stays "Latest". Its tag goes to the newest
   * commit of the default branch, because GitHub refuses another commit whose workflows differ, when the token has no right on workflows:
   * https://docs.github.com/en/rest/releases/releases#create-a-release
   */
  release() {
    let found;
    try {
      found = this.#api(`releases/tags/${RELEASE}`);
    } catch (error) {
      if (!error.isAbsent) throw error;
    }
    if (found && found.author?.login !== BOT) throw new Error(`The release "${RELEASE}" is not one of this workflow. Give it another tag, and start deploy-film again.`);
    if (found) return found;
    const body = "The films that prove the deploys, one for each journey whose pages a deploy changed. The name of a file has the commit that the live address served. This is no version of the software.";
    return this.#api("releases", { method: "POST", body: { tag_name: RELEASE, name: "Films of the deploys", body, prerelease: true, make_latest: "false" } });
  }
  assets = (release) => this.#all(`releases/${release.id}/assets`);
  remove = (asset) => this.#api(`releases/assets/${asset.id}`, { method: "DELETE" });
  upload = (files) => this.#gh(["release", "upload", RELEASE, ...files, "--clobber", "--repo", this.#repository]);

  /** The pull requests that brought a commit to main. */
  pulls = (commit) => this.#all(`commits/${commit}/pulls`).filter(({ merged_at: merged, base }) => merged && base.ref === "main").map(({ number }) => number);

  /** Writes the one comment that starts with the mark. A comment of a person with that mark is not it. */
  comment(pull, mark, text) {
    const own = this.#all(`issues/${pull}/comments`).find(({ user, body }) => user.login === BOT && body.startsWith(mark));
    const body = { body: `${mark}\n${text}` };
    if (own) this.#api(`issues/comments/${own.id}`, { method: "PATCH", body });
    else this.#api(`issues/${pull}/comments`, { method: "POST", body });
  }
}
