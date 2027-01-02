// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The reads of the measures. Every process goes through `run` of lib/state, which limits how many run at once.

import { JOB_FIELDS, PULL_FIELDS, RUN_FIELDS } from "./ci.mjs";
import { LOG_FORMAT, parseLog } from "./git.mjs";
import { openWork } from "../state/work.mjs";

export function makeSources(run) {
  let rest = 0;
  const git = (repository, ...args) => run("git", ["-C", repository.path, "-c", "core.quotePath=false", ...args], { seconds: 60 });
  const api = async (path, jq) => {
    rest++;
    return JSON.parse(await run("gh", ["api", path, "--jq", jq], { seconds: 40 }));
  };
  const works = new Map();

  return {
    restCalls: () => rest,
    git,

    log: async (repository, since) => parseLog(await git(repository, "log", `--since=${new Date(since).toISOString()}`, `--format=${LOG_FORMAT}`, "--raw", "--no-abbrev", "--no-renames", "refs/remotes/origin/main")),

    async runs(repository, day) {
      const all = [];
      for (let page = 1; ; page++) {
        const { total, runs } = await api(`repos/${repository.github}/actions/runs?created=${day}&per_page=100&page=${page}`, RUN_FIELDS);
        all.push(...runs);
        if (total > 1000) throw new Error(`GitHub lists only 1000 of the ${total} runs of ${day}`);
        if (all.length >= total || runs.length === 0) return all;
      }
    },

    // The jobs of each check suite, with the attempts that a rerun replaced. By REST, which a cloud session has too.
    async jobs(repository, suites) {
      const read = async (suite) => {
        const all = [];
        for (let page = 1; ; page++) {
          const { total, jobs } = await api(`repos/${repository.github}/check-suites/${suite}/check-runs?filter=all&per_page=100&page=${page}`, JOB_FIELDS);
          all.push(...jobs);
          if (all.length >= total || jobs.length === 0) return [suite, all];
        }
      };
      return new Map(await Promise.all(suites.map(read)));
    },

    // The pull requests merged on a day. A merge is also an update, so the list ends at the first one that was last updated before
    // the day. GitHub's search would ask for less, and it takes 30 questions a minute alone. An update while this reads moves the others
    // down the list, so one can come on two pages.
    async merged(repository, day) {
      const all = new Map();
      for (let page = 1; ; page++) {
        const pulls = await api(`repos/${repository.github}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`, PULL_FIELDS);
        for (const { number, createdAt, mergedAt } of pulls) if (mergedAt?.startsWith(day)) all.set(number, { createdAt, mergedAt });
        if (pulls.length < 100 || pulls.at(-1).updatedAt.slice(0, 10) < day) return [...all.values()];
      }
    },

    async setPulls(repository) {
      return api(`repos/${repository.github}/pulls?state=closed&per_page=100`, "[.[] | select(.merged_at) | {headRefName: .head.ref, mergedAt: .merged_at}]");
    },

    // The versions of the file of a wave set on main, the oldest first. The commit that moves it to the archive has none. In a shallow clone its
    // oldest commit looks like the one that wrote each file, so the rest of the history comes first.
    async setVersions(repository, file) {
      if ((await git(repository, "rev-parse", "--is-shallow-repository")).trim() === "true") await git(repository, "fetch", "-q", "--unshallow", "origin", "+refs/heads/main:refs/remotes/origin/main");
      const commits = (await git(repository, "log", "--reverse", "--format=%H %cI", "refs/remotes/origin/main", "--", file)).split("\n").filter(Boolean);
      const versions = await Promise.all(
        commits.map(async (line) => {
          const [sha, time] = line.split(" ");
          const isThere = (await git(repository, "ls-tree", "--name-only", sha, "--", file)).trim();
          return isThere ? { at: Date.parse(time), text: await git(repository, "cat-file", "blob", `${sha}:${file}`) } : null;
        }),
      );
      return versions.filter(Boolean);
    },

    deploysAfter: async (repository, mergedAt) => {
      const range = `${mergedAt.slice(0, 10)}..${new Date(Date.parse(mergedAt) + 3 * 86400000).toISOString().slice(0, 10)}`;
      const { runs } = await api(`repos/${repository.github}/actions/workflows/${repository.deploy ?? "deploy.yml"}/runs?branch=main&status=success&created=${range}&per_page=100`, RUN_FIELDS);
      return runs;
    },

    // One cloud worker of a repository, read by one fetch of its work repository. `here` is the folder of the supervisor.
    worker(here, repository, github) {
      works.has(github) || works.set(github, openWork(run, { here, repository, github }));
      const work = works.get(github);
      // The first one who reads it gets the cause. Until then a failure waits here, and does not end the program.
      work.catch(() => {});
      return {
        createdAt: async () => Date.parse(await api(`repos/${github}`, ".created_at | tojson")),

        // The versions of its task file since a time.
        versions: async (name, since) => (await work).versions(`.collab/${name}.md`, [`--since=${new Date(since).toISOString()}`]),

        // The branch of each task: { task: { oid, committedDate, message, commits } }.
        async taskBranches(name, tasks) {
          const { tips, commits } = await work;
          const there = [...new Set(tasks)].map((task) => [task, `claude/${name}-${task}`]).filter(([, branch]) => tips[branch]);
          return Object.fromEntries(await Promise.all(there.map(async ([task, branch]) => [task, { ...tips[branch], commits: await commits(branch, 20) }])));
        },

        // The files that each commit of those branches writes, by commit.
        async writesOf(branches) {
          const commits = new Set(Object.values(branches).flatMap((branch) => branch.commits.map(({ oid }) => oid)));
          if (commits.size === 0) return new Map();
          const log = await run("git", ["-C", (await work).folder, "-c", "core.quotePath=false", "log", "--stdin", "--no-walk=unsorted", `--format=${LOG_FORMAT}`, "--raw", "--no-abbrev", "--no-renames"], { seconds: 60, input: `${[...commits].join("\n")}\n` });
          return new Map(parseLog(log).map(({ sha, writes }) => [sha, writes]));
        },

        // Each branch claude/*, by its name after that, with its newest four commits.
        async branches() {
          const { tips, commits } = await work;
          const names = Object.keys(tips).filter((name) => name.startsWith("claude/"));
          return Promise.all(names.map(async (name) => ({ name, commits: await commits(name, 4) })));
        },
      };
    },
  };
}
